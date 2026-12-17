#!/usr/bin/env python3
"""
Stream GADM sources into geo.boundary on nai-usr.

Supported inputs:
  * FileGDB (.gdb)          read the `gadm` layer
  * GeoPackage (.gpkg)      read every ADM_* layer
  * zipped Shapefile (.zip) read every .shp inside the zip
  * KMZ (.kmz)              read the KML inside the zip

The dataset is never loaded whole into memory: features are read one at a
time and streamed as CSV to PostgreSQL COPY through a temporary staging table.

The GADM country files do not carry a UID. IDs are resolved by the deepest
available GID: if geo.boundary already has that GID at that level, its
gadm_id is reused; otherwise a new sequential gadm_id is allocated.

Example:
    PGPASSWORD=... python import_gadm_nai_usr.py \
        --source /path/to/gadm_410.gdb \
        --source /path/to/gadm41_KOR.gpkg \
        --dsn "host=127.0.0.1 port=55432 dbname=nai-usr user=arelyxl"
"""
from __future__ import annotations

import argparse
import csv
import io
import os
import sys
import tempfile
import time
import zipfile
from pathlib import Path
from typing import Iterable, Iterator

# Target column -> GADM source field. gadm_id and geom are handled separately.
COLUMN_MAP: list[tuple[str, str]] = [
    ("gid_0", "GID_0"),
    ("name_0", "NAME_0"),
    ("varname_0", "VARNAME_0"),
    ("gid_1", "GID_1"),
    ("name_1", "NAME_1"),
    ("varname_1", "VARNAME_1"),
    ("nl_name_1", "NL_NAME_1"),
    ("iso_1", "ISO_1"),
    ("hasc_1", "HASC_1"),
    ("cc_1", "CC_1"),
    ("type_1", "TYPE_1"),
    ("engtype_1", "ENGTYPE_1"),
    ("validfr_1", "VALIDFR_1"),
    ("gid_2", "GID_2"),
    ("name_2", "NAME_2"),
    ("varname_2", "VARNAME_2"),
    ("nl_name_2", "NL_NAME_2"),
    ("hasc_2", "HASC_2"),
    ("cc_2", "CC_2"),
    ("type_2", "TYPE_2"),
    ("engtype_2", "ENGTYPE_2"),
    ("validfr_2", "VALIDFR_2"),
    ("gid_3", "GID_3"),
    ("name_3", "NAME_3"),
    ("varname_3", "VARNAME_3"),
    ("nl_name_3", "NL_NAME_3"),
    ("hasc_3", "HASC_3"),
    ("cc_3", "CC_3"),
    ("type_3", "TYPE_3"),
    ("engtype_3", "ENGTYPE_3"),
    ("validfr_3", "VALIDFR_3"),
    ("gid_4", "GID_4"),
    ("name_4", "NAME_4"),
    ("type_4", "TYPE_4"),
    ("engtype_4", "ENGTYPE_4"),
    ("gid_5", "GID_5"),
    ("name_5", "NAME_5"),
    ("type_5", "TYPE_5"),
    ("engtype_5", "ENGTYPE_5"),
    ("sovereign", "SOVEREIGN"),
    ("governed_by", "GOVERNEDBY"),
    ("disputed_by", "DISPUTEDBY"),
    ("region", "REGION"),
    ("continent", "CONTINENT"),
    ("country", "COUNTRY"),
    ("shape_length", "Shape_Length"),
    ("shape_area", "Shape_Area"),
]

TARGET_COLUMNS = ["gadm_id"] + [column for column, _ in COLUMN_MAP]
COPY_COLUMNS = TARGET_COLUMNS + ["geom_wkt"]


def normalize(value):
    if value is None:
        return None
    if isinstance(value, (list, tuple)):
        return "|".join(str(item) for item in value) if value else None
    text = str(value).strip()
    if not text or text.upper() == "NA":
        return None
    return text


def csv_lines(rows: Iterable[list]) -> Iterator[str]:
    """Yield one CSV line at a time without buffering the whole dataset."""
    buffer = io.StringIO()
    writer = csv.writer(buffer, lineterminator="\n")
    for row in rows:
        writer.writerow(row)
        yield buffer.getvalue()
        buffer.seek(0)
        buffer.truncate(0)


class CsvStream:
    """Minimal read() adapter so psycopg2 copy_expert can consume a generator."""

    def __init__(self, lines: Iterable[str]):
        self._lines = iter(lines)
        self._buffer = ""

    def read(self, size: int = -1) -> str:
        if size is None or size < 0:
            rest = "".join(self._lines)
            data, self._buffer = self._buffer + rest, ""
            return data
        while len(self._buffer) < size:
            try:
                self._buffer += next(self._lines)
            except StopIteration:
                break
        data = self._buffer[:size]
        self._buffer = self._buffer[size:]
        return data


class IdResolver:
    """Reuse gadm_id by deepest GID, or allocate a new sequential id."""

    def __init__(self, connection):
        self.cache: dict[int, dict[str, int]] = {level: {} for level in range(6)}
        self.next_id = 1

        with connection.cursor(name="gid_cache") as cursor:
            cursor.itersize = 10000
            cursor.execute(
                """
                SELECT gadm_id,
                       CASE
                           WHEN gid_5 IS NOT NULL THEN 5
                           WHEN gid_4 IS NOT NULL THEN 4
                           WHEN gid_3 IS NOT NULL THEN 3
                           WHEN gid_2 IS NOT NULL THEN 2
                           WHEN gid_1 IS NOT NULL THEN 1
                           ELSE 0
                       END AS level,
                       coalesce(gid_5, gid_4, gid_3, gid_2, gid_1, gid_0) AS gid
                FROM geo.boundary
                """
            )
            for gadm_id, level, gid in cursor:
                if gid:
                    self.cache[level].setdefault(gid, gadm_id)

        with connection.cursor() as cursor:
            cursor.execute("SELECT COALESCE(MAX(gadm_id), 0) + 1 FROM geo.boundary")
            self.next_id = cursor.fetchone()[0]

    def resolve(self, properties: dict) -> tuple[int, bool]:
        for level in range(5, -1, -1):
            gid = normalize(properties.get(f"GID_{level}"))
            if not gid:
                continue
            existing = self.cache[level].get(gid)
            if existing is not None:
                return existing, True
            new_id = self.next_id
            self.next_id += 1
            self.cache[level][gid] = new_id
            return new_id, False

        new_id = self.next_id
        self.next_id += 1
        return new_id, False


# ---------------------------------------------------------------------------
# Source readers: each one yields (properties, shapely geometry)
# ---------------------------------------------------------------------------
def iter_gdb(path: Path, layer: str) -> Iterator[tuple[dict, object]]:
    import fiona

    with fiona.open(str(path), layer=layer) as source:
        for feature in source:
            yield dict(feature["properties"] or {}), feature["geometry"]


def iter_gpkg(path: Path) -> Iterator[tuple[dict, object]]:
    import fiona

    layers = fiona.listlayers(str(path))
    selected = [layer for layer in layers if "ADM" in layer.upper()] or layers
    for layer in selected:
        print(f"  layer {layer}", file=sys.stderr)
        with fiona.open(str(path), layer=layer) as source:
            for feature in source:
                yield dict(feature["properties"] or {}), feature["geometry"]


def iter_shp_zip(path: Path) -> Iterator[tuple[dict, object]]:
    import fiona

    with tempfile.TemporaryDirectory(prefix="gadm-shp-") as tmp:
        with zipfile.ZipFile(path) as archive:
            archive.extractall(tmp)
        shapefiles = sorted(Path(tmp).rglob("*.shp"))
        if not shapefiles:
            raise RuntimeError(f"no .shp files inside {path}")
        for shapefile in shapefiles:
            print(f"  shapefile {shapefile.name}", file=sys.stderr)
            with fiona.open(str(shapefile)) as source:
                for feature in source:
                    yield dict(feature["properties"] or {}), feature["geometry"]


KML_NS = "{http://www.opengis.net/kml/2.2}"


def _ring_coordinates(ring) -> list[tuple[float, float]]:
    coordinates = ring.find(KML_NS + "coordinates")
    if coordinates is None or not coordinates.text:
        return []
    points = []
    for chunk in coordinates.text.replace("\n", " ").split():
        parts = chunk.split(",")
        if len(parts) >= 2:
            points.append((float(parts[0]), float(parts[1])))
    return points


def _polygon_from_kml(polygon_element):
    from shapely.geometry import Polygon

    shell = []
    holes = []
    for outer in polygon_element.findall(KML_NS + "outerBoundaryIs"):
        for ring in outer.findall(KML_NS + "LinearRing"):
            shell = _ring_coordinates(ring)
    for inner in polygon_element.findall(KML_NS + "innerBoundaryIs"):
        for ring in inner.findall(KML_NS + "LinearRing"):
            hole = _ring_coordinates(ring)
            if hole:
                holes.append(hole)
    if len(shell) < 3:
        return None
    return Polygon(shell, holes)


def _kml_properties(simple_data: dict, description: str | None) -> dict:
    """Best-effort mapping for GADM KMZ exports.

    GADM's KMZ SimpleData is shifted: the level-3 GID appears in NAME_2 and the
    names appear in the previous fields. We preserve the useful values and
    derive the parent GIDs from the level-3 GID.
    """
    properties = {
        "GID_3": normalize(simple_data.get("NAME_2")),
        "NAME_0": normalize(description),
        "NAME_1": normalize(simple_data.get("ID_0")),
        "NAME_2": normalize(simple_data.get("NAME_1")),
        "NAME_3": normalize(simple_data.get("NL_NAME_2")),
        "TYPE_3": normalize(simple_data.get("VARNAME_3")),
        "ENGTYPE_3": normalize(simple_data.get("NL_NAME_3")),
        "COUNTRY": normalize(description),
    }
    gid_3 = properties["GID_3"]
    if gid_3:
        parts = gid_3.split(".")
        if len(parts) >= 4:
            properties["GID_0"] = parts[0]
            properties["GID_1"] = ".".join(parts[:2]) + "_1"
            properties["GID_2"] = ".".join(parts[:3]) + "_1"
    return properties


def iter_kmz(path: Path) -> Iterator[tuple[dict, object]]:
    import xml.etree.ElementTree as ET
    from shapely.geometry import MultiPolygon

    with zipfile.ZipFile(path) as archive:
        kml_name = next(
            (name for name in archive.namelist() if name.lower().endswith(".kml")),
            None,
        )
        if kml_name is None:
            raise RuntimeError(f"no .kml inside {path}")
        kml_bytes = archive.read(kml_name)

    for event, element in ET.iterparse(io.BytesIO(kml_bytes), events=("end",)):
        if element.tag != KML_NS + "Placemark":
            continue

        simple_data: dict[str, str | None] = {}
        for data in element.iter(KML_NS + "SimpleData"):
            simple_data[data.attrib.get("name", "")] = data.text

        description = None
        description_element = element.find(KML_NS + "description")
        if description_element is not None:
            description = description_element.text

        polygons = []
        for polygon_element in element.iter(KML_NS + "Polygon"):
            polygon = _polygon_from_kml(polygon_element)
            if polygon is not None and not polygon.is_empty:
                polygons.append(polygon)

        if polygons:
            geometry = (
                polygons[0]
                if len(polygons) == 1
                else MultiPolygon(polygons)
            )
            yield _kml_properties(simple_data, description), geometry

        element.clear()


def source_features(source: Path) -> Iterator[tuple[dict, object]]:
    suffix = source.suffix.lower()
    if suffix == ".gdb":
        yield from iter_gdb(source, "gadm")
    elif suffix == ".gpkg":
        yield from iter_gpkg(source)
    elif suffix == ".zip":
        yield from iter_shp_zip(source)
    elif suffix == ".kmz":
        yield from iter_kmz(source)
    else:
        raise RuntimeError(f"unsupported source format: {source}")


# ---------------------------------------------------------------------------
# Import
# ---------------------------------------------------------------------------
def iter_rows(
    sources: list[Path],
    limit: int | None,
    stats: dict,
    resolver: IdResolver,
) -> Iterator[list]:
    from shapely.geometry import shape

    for source in sources:
        print(f"reading {source}", file=sys.stderr)
        source_rows = 0
        for properties, raw_geometry in source_features(source):
            if limit is not None and source_rows >= limit:
                break
            source_rows += 1

            geometry_wkt = None
            if raw_geometry:
                try:
                    geometry = shape(raw_geometry)
                    if not geometry.is_empty:
                        geometry_wkt = geometry.wkt
                except Exception as exc:  # pragma: no cover - defensive
                    stats["geometry_errors"] += 1
                    print(f"  geometry error: {exc}", file=sys.stderr)
                    continue

            gadm_id, matched = resolver.resolve(properties)
            stats["matched" if matched else "new"] += 1
            stats["rows"] += 1

            row = [gadm_id]
            row.extend(
                normalize(properties.get(source_field))
                for _, source_field in COLUMN_MAP
            )
            row.append(geometry_wkt)
            yield row

            if stats["rows"] % 10000 == 0:
                print(
                    f"  streamed {stats['rows']} features "
                    f"(matched={stats['matched']} new={stats['new']})...",
                    file=sys.stderr,
                )


def merge_sql() -> str:
    insert_columns = ", ".join(TARGET_COLUMNS + ["geom"])
    select_columns = ", ".join(
        TARGET_COLUMNS + ["ST_Multi(ST_GeomFromText(geom_wkt, 4326))"]
    )
    update_columns = [column for column in TARGET_COLUMNS if column != "gadm_id"]
    updates = ",\n        ".join(
        f"{column} = EXCLUDED.{column}" for column in update_columns + ["geom"]
    )
    return f"""
INSERT INTO geo.boundary ({insert_columns})
SELECT {select_columns}
FROM boundary_stage
WHERE geom_wkt IS NOT NULL
ON CONFLICT (gadm_id) DO UPDATE
SET
        {updates}
"""


def run(args) -> int:
    import psycopg2

    stats = {"rows": 0, "matched": 0, "new": 0, "geometry_errors": 0}
    started = time.monotonic()

    print(f"connecting to: {args.dsn}", file=sys.stderr)
    connection = psycopg2.connect(args.dsn)
    connection.autocommit = False

    try:
        resolver = IdResolver(connection)

        with connection.cursor() as cursor:
            # Keep the database session well under the 2 GiB pod limit.
            cursor.execute("SET work_mem = '32MB'")
            cursor.execute("SET maintenance_work_mem = '256MB'")
            cursor.execute("SET synchronous_commit = off")
            cursor.execute("SET statement_timeout = 0")

            cursor.execute(
                "CREATE TEMP TABLE boundary_stage "
                "AS SELECT * FROM geo.boundary WITH NO DATA"
            )
            cursor.execute("ALTER TABLE boundary_stage DROP COLUMN geom")
            cursor.execute("ALTER TABLE boundary_stage ADD COLUMN geom_wkt text")

            copy_sql = (
                f"COPY boundary_stage ({', '.join(COPY_COLUMNS)}) "
                "FROM STDIN WITH (FORMAT csv)"
            )
            rows = iter_rows(args.sources, args.limit, stats, resolver)
            print(f"streaming into staging table ({copy_sql})...", file=sys.stderr)
            cursor.copy_expert(copy_sql, CsvStream(csv_lines(rows)))

            cursor.execute(
                "SELECT count(*), count(DISTINCT gadm_id), "
                "count(*) FILTER (WHERE geom_wkt IS NULL) FROM boundary_stage"
            )
            staged, distinct_ids, null_geoms = cursor.fetchone()
            print(
                f"staged={staged} distinct_ids={distinct_ids} "
                f"null_geoms={null_geoms} streamed={stats['rows']} "
                f"matched={stats['matched']} new={stats['new']} "
                f"geometry_errors={stats['geometry_errors']}",
                file=sys.stderr,
            )
            if staged != stats["rows"]:
                raise RuntimeError(
                    f"staging count {staged} does not match streamed count {stats['rows']}"
                )

            print("merging staging table into geo.boundary...", file=sys.stderr)
            cursor.execute(merge_sql())
            merged = cursor.rowcount
            cursor.execute("ANALYZE geo.boundary")
        connection.commit()

        elapsed = time.monotonic() - started
        print(
            f"done: merged={merged} staged={staged} "
            f"matched={stats['matched']} new={stats['new']} elapsed={elapsed:.1f}s",
            file=sys.stderr,
        )
        return 0
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--source",
        dest="sources",
        action="append",
        required=True,
        help="GADM source (.gdb, .gpkg, .zip of shapefiles or .kmz). Repeatable.",
    )
    parser.add_argument(
        "--dsn",
        default=os.getenv("NAI_USR_DSN", ""),
        help="psycopg2 DSN (or set NAI_USR_DSN)",
    )
    parser.add_argument("--limit", type=int, default=None, help="Max features per source")
    args = parser.parse_args()

    if not args.dsn:
        parser.error("--dsn or NAI_USR_DSN is required")
    args.sources = [Path(source).expanduser() for source in args.sources]
    for source in args.sources:
        if not source.exists():
            parser.error(f"source not found: {source}")

    return run(args)


if __name__ == "__main__":
    raise SystemExit(main())
