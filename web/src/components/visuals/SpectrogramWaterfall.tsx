import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

export type SpectrogramProps = {
  analyser: AnalyserNode | null;
  /** number of frequency columns */
  bins?: number;
  /** number of time rows */
  rows?: number;
  /** width in world units */
  width?: number;
  /** depth in world units */
  depth?: number;
  /** max height */
  height?: number;
  /** "log" or "linear" frequency axis */
  freqScale?: "log" | "linear";
  /** 0..1 noise floor */
  noiseFloor?: number;
  /** inferno-like or viridis-like */
  colorMap?: "inferno" | "viridis";
};

function clamp01(v: number) {
  return Math.min(1, Math.max(0, v));
}

/** Small perceptually-inspired color maps (t 0..1). */
function inferno(t: number): [number, number, number] {
  const x = clamp01(t);
  const r = clamp01(0.02 + 4.2 * x - 4.8 * x * x + 1.8 * x * x * x);
  const g = clamp01(-0.05 + 1.55 * x - 0.35 * x * x);
  const b = clamp01(0.35 + 1.1 * x - 2.8 * x * x + 2.2 * x * x * x);
  return [clamp01(r * 0.95 + x * 0.15), clamp01(g * 0.75), clamp01(b * 0.9)];
}

function viridis(t: number): [number, number, number] {
  const x = clamp01(t);
  return [
    clamp01(0.25 + 0.9 * x - 0.2 * x * x),
    clamp01(0.02 + 1.25 * x - 0.35 * x * x),
    clamp01(0.35 + 0.35 * x - 0.8 * x * x),
  ];
}

function sampleColor(map: "inferno" | "viridis", t: number): [number, number, number] {
  return map === "viridis" ? viridis(t) : inferno(t);
}

/**
 * Reusable 3D spectrogram waterfall surface (Three.js/R3F).
 * Feed it an AnalyserNode and it renders a scrolling frequency landscape.
 */
export default function SpectrogramWaterfall({
  analyser,
  bins = 128,
  rows = 120,
  width = 4.8,
  depth = 4.2,
  height = 1.4,
  freqScale = "log",
  noiseFloor = 0.12,
  colorMap = "inferno",
}: SpectrogramProps) {
  const meshRef = useRef<THREE.Mesh>(null);
  const dbRef = useRef<Float32Array | null>(null);
  const historyRef = useRef<Float32Array>(new Float32Array(bins * rows));

  useEffect(() => {
    if (!analyser) return;
    dbRef.current = new Float32Array(analyser.frequencyBinCount);
  }, [analyser]);

  useEffect(() => {
    historyRef.current = new Float32Array(bins * rows);
  }, [bins, rows]);

  // geometry is recreated when dims change
  const geometry = useMemo(() => {
    const geo = new THREE.PlaneGeometry(width, depth, bins - 1, rows - 1);
    geo.rotateX(-Math.PI / 2);
    // add vertex colors
    const colors = new Float32Array(bins * rows * 3);
    for (let i = 0; i < bins * rows; i++) {
      const [r, g, b] = sampleColor("inferno", 0);
      colors[i * 3] = r;
      colors[i * 3 + 1] = g;
      colors[i * 3 + 2] = b;
    }
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    return geo;
  }, [width, depth, bins, rows]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  useFrame(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const geo = mesh.geometry as THREE.BufferGeometry;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const col = geo.attributes.color as THREE.BufferAttribute;
    const history = historyRef.current;
    const db = dbRef.current;

    // Scroll history back one row (older moves to row 0)
    history.copyWithin(0, bins, bins * rows);

    // Write newest spectrum into the last row
    const rowOffset = (rows - 1) * bins;
    if (analyser && db) {
      analyser.getFloatFrequencyData(db as unknown as Float32Array<ArrayBuffer>);
      const binHz = analyser.context.sampleRate / analyser.fftSize;
      const maxHz = Math.min(16000, analyser.context.sampleRate / 2);
      const minHz = 40;
      const floor = clamp01(noiseFloor);

      for (let c = 0; c < bins; c++) {
        const hz =
          freqScale === "log"
            ? minHz * Math.pow(maxHz / minHz, c / (bins - 1))
            : minHz + ((maxHz - minHz) * c) / (bins - 1);
        const idx = Math.min(db.length - 1, Math.max(0, Math.round(hz / binHz)));
        const dbv = db[idx]; // -Infinity..0
        let v = (dbv + 95) / 80; // approx -95dB..-15dB -> 0..1
        v = (v - floor) / Math.max(0.0001, 1 - floor);
        v = clamp01(v);
        history[rowOffset + c] = Math.pow(v, 0.85);
      }
    } else {
      // idle decay
      for (let c = 0; c < bins; c++) history[rowOffset + c] *= 0.92;
    }

    // Apply heights + colors
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < bins; c++) {
        const i = r * bins + c;
        const v = history[i] || 0;
        pos.setY(i, v * height);
        const [cr, cg, cb] = sampleColor(colorMap, v);
        col.setXYZ(i, cr, cg, cb);
      }
    }

    pos.needsUpdate = true;
    col.needsUpdate = true;
    geo.computeVertexNormals();
  });

  return (
    <mesh ref={meshRef} geometry={geometry} position={[0, -0.45, 0]}>
      <meshStandardMaterial
        vertexColors
        roughness={0.55}
        metalness={0.08}
        side={THREE.DoubleSide}
        flatShading={false}
      />
    </mesh>
  );
}
