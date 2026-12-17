import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Line } from "@react-three/drei";
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { smoothstep, timelineTime } from "./timeline";

const Z_AXIS = new THREE.Vector3(0, 0, 1);
const X_AXIS = new THREE.Vector3(1, 0, 0);

let cachedToonGradient: THREE.DataTexture | null = null;

// Four hard steps give the neurons a screen-printed, pop-art shading ramp
// while still keeping readable depth.
function getToonGradient(): THREE.DataTexture {
  if (cachedToonGradient) return cachedToonGradient;
  const steps = [0, 84, 168, 255];
  const data = new Uint8Array(steps.length * 4);
  steps.forEach((value, i) => {
    data[i * 4] = value;
    data[i * 4 + 1] = value;
    data[i * 4 + 2] = value;
    data[i * 4 + 3] = 255;
  });
  const texture = new THREE.DataTexture(
    data,
    steps.length,
    1,
    THREE.RGBAFormat
  );
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  cachedToonGradient = texture;
  return texture;
}

interface HeroNeuronProps {
  seed?: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
  scale?: number;
  detail?: number;
}

const PALETTES = [
  {
    soma: "#3c5644",
    dendrite: "#2f4636",
    axon: "#4a5f40",
    myelin: "#c9d2bd",
    terminal: "#5f7a5c",
    sketch: "#7d9a84",
  },
  {
    soma: "#31483a",
    dendrite: "#263b2e",
    axon: "#3f5538",
    myelin: "#d2d8c6",
    terminal: "#55704f",
    sketch: "#6f8d76",
  },
  {
    soma: "#45604b",
    dendrite: "#365040",
    axon: "#526a48",
    myelin: "#c2ccb8",
    terminal: "#6b8664",
    sketch: "#8aa78f",
  },
  {
    soma: "#2b4033",
    dendrite: "#22352a",
    axon: "#38502f",
    myelin: "#d7ddcb",
    terminal: "#4e6a4a",
    sketch: "#64836b",
  },
];

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function tube(
  points: THREE.Vector3[],
  radius: number,
  tubularSegments = 10,
  radialSegments = 5
): THREE.TubeGeometry {
  return new THREE.TubeGeometry(
    new THREE.CatmullRomCurve3(points),
    tubularSegments,
    radius,
    radialSegments,
    false
  );
}

function capsuleBetween(
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number
): THREE.CapsuleGeometry {
  const direction = b.clone().sub(a);
  const length = direction.length();
  // low-seg capsule keeps the pop-art silhouette but is cheaper at scale
  const geometry = new THREE.CapsuleGeometry(radius, length, 2, 6);
  const quaternion = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0),
    direction.clone().normalize()
  );
  const midpoint = a.clone().add(b).multiplyScalar(0.5);
  geometry.applyMatrix4(
    new THREE.Matrix4().compose(
      midpoint,
      quaternion,
      new THREE.Vector3(1, 1, 1)
    )
  );
  return geometry;
}

interface DendriteOptions {
  start: THREE.Vector3;
  direction: THREE.Vector3;
  length: number;
  radius: number;
  depth: number;
  random: () => number;
  out: THREE.BufferGeometry[];
}

function growDendrite({
  start,
  direction,
  length,
  radius,
  depth,
  random,
  out,
}: DendriteOptions) {
  const points = [start.clone()];
  let point = start.clone();
  let dir = direction.clone().normalize();

  for (let i = 0; i < 4; i++) {
    dir.applyAxisAngle(Z_AXIS, (random() - 0.5) * 0.55);
    dir.applyAxisAngle(X_AXIS, (random() - 0.5) * 0.35);
    point = point.clone().addScaledVector(dir, length / 4);
    points.push(point.clone());
  }

  out.push(tube(points, radius, 14, 6));

  if (depth > 0) {
    const branches = 2;
    for (let b = 0; b < branches; b++) {
      const angle =
        (b / Math.max(1, branches - 1) - 0.5) * 1.25 +
        (random() - 0.5) * 0.35;
      const nextDirection = dir
        .clone()
        .applyAxisAngle(Z_AXIS, angle)
        .applyAxisAngle(X_AXIS, (random() - 0.5) * 0.35);
      growDendrite({
        start: point,
        direction: nextDirection,
        length: length * (0.62 + random() * 0.1),
        radius: radius * 0.66,
        depth: depth - 1,
        random,
        out,
      });
    }
  }
}

export default function HeroNeuron({
  seed = 0x4a17c,
  position = [0, 0, -23],
  rotation = [0, 0, 0],
  scale = 0.45,
  detail = 2,
}: HeroNeuronProps) {
  const group = useRef<THREE.Group>(null);
  const pulseRefs = useRef<Array<THREE.Mesh | null>>([]);

  const palette = PALETTES[Math.abs(seed) % PALETTES.length];

  const materials = useMemo(() => {
    const gradientMap = getToonGradient();
    return {
      soma: new THREE.MeshToonMaterial({
        color: palette.soma,
        gradientMap,
        transparent: true,
        opacity: 0.82,
        depthWrite: false,
      }),
      nucleus: new THREE.MeshBasicMaterial({ color: "#101a12" }),
      lumen: new THREE.MeshBasicMaterial({
        color: "#0f1a12",
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      }),
      dendrite: new THREE.MeshToonMaterial({
        color: palette.dendrite,
        gradientMap,
      }),
      axon: new THREE.MeshToonMaterial({
        color: palette.axon,
        gradientMap,
      }),
      myelin: new THREE.MeshToonMaterial({
        color: palette.myelin,
        gradientMap,
      }),
      terminal: new THREE.MeshToonMaterial({
        color: palette.terminal,
        gradientMap,
      }),
      sketch: new THREE.MeshBasicMaterial({
        color: "#1a2a1e",
        transparent: true,
        opacity: 0.8,
        depthWrite: false,
      }),
      ghost: new THREE.MeshBasicMaterial({
        color: palette.sketch,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
      }),
      signal: new THREE.MeshBasicMaterial({ color: "#1b3021" }),
    };
  }, [palette]);

  const {
    somaGeometry,
    nucleusGeometry,
    sketchGeometry,
    lumenGeometry,
    dendriteGeometry,
    axonGeometry,
    myelinGeometry,
    terminalGeometry,
    axonCurve,
    axonEnd,
    sigmoidPoints,
  } = useMemo(() => {
    const random = seededRandom(seed);

    const somaRadius = 0.68 + random() * 0.18;
    const somaDetail = detail > 2 ? 3 : 2;
    const soma = new THREE.IcosahedronGeometry(somaRadius, somaDetail);
    const position = soma.attributes.position as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    const n = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i);
      n.copy(v).normalize();
      const wobble =
        1 +
        0.07 * Math.sin(n.x * 5.1 + n.y * 2.3) +
        0.05 * Math.cos(n.y * 6.2 - n.z * 3.1);
      v.copy(n).multiplyScalar(somaRadius * wobble);
      v.x *= 1.12;
      v.y *= 0.96;
      // 2.5D: flatten the soma so it reads as a sketched disc, not a ball.
      v.z *= 0.5;
      position.setXYZ(i, v.x, v.y, v.z);
    }
    soma.computeVertexNormals();

    const nucleus = new THREE.SphereGeometry(somaRadius * 0.44, 10, 8);
    nucleus.scale(1, 0.9, 0.45);
    nucleus.translate(somaRadius * 0.2, somaRadius * 0.08, somaRadius * 0.22);

    // Sketch rings around the soma: a few loose outlines (cheap 2.5D ink).
    const sketchParts: THREE.BufferGeometry[] = [];
    const ringCount = detail > 1 ? 3 : 2;
    for (let i = 0; i < ringCount; i++) {
      const ring = new THREE.TorusGeometry(
        somaRadius * (0.92 + i * 0.08),
        0.018,
        3,
        28
      );
      ring.rotateX((random() - 0.5) * 0.45);
      ring.rotateY((random() - 0.5) * 0.45);
      ring.rotateZ(random() * Math.PI);
      sketchParts.push(ring);
    }
    const sketchGeometry = mergeGeometries(sketchParts)!;
    sketchParts.forEach((geometry) => geometry.dispose());

    // Lumen: dark inner channel that makes the soma read as hollow (2.5D).
    const lumenGeometry = new THREE.TorusGeometry(
      somaRadius * 0.52,
      0.018,
      3,
      24
    );

    // Dendritic tree, varied per seed. Kept light for many-neuron scenes.
    const dendrites: THREE.BufferGeometry[] = [];
    const rootCount = 3 + Math.floor(random() * 5) + (detail > 1 ? 1 : 0);
    const dendriteLength = 1.0 + random() * 0.9;
    for (let i = 0; i < rootCount; i++) {
      const angle = (i / rootCount) * Math.PI * 2 + (random() - 0.5) * 0.7;
      const tilt = (random() - 0.5) * 1.1;
      const direction = new THREE.Vector3(
        Math.cos(angle) * (0.8 + random() * 0.4),
        Math.sin(angle) * (0.65 + random() * 0.5) + tilt * 0.2,
        (random() - 0.5) * 0.7
      ).normalize();
      growDendrite({
        start: direction.clone().multiplyScalar(somaRadius * 0.8),
        direction,
        length: dendriteLength * (0.75 + random() * 0.55),
        radius: 0.05 + random() * 0.035,
        depth: Math.min(detail, 2),
        random,
        out: dendrites,
      });
    }
    const dendriteGeometry = mergeGeometries(dendrites)!;
    dendrites.forEach((geometry) => geometry.dispose());

    // Axon with a varied, organic S curve.
    const axonEnd = new THREE.Vector3(
      3.9 + random() * 1.5,
      -0.55 - random() * 0.95,
      (random() - 0.5) * 1.0
    );
    const axonCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(somaRadius * 0.7, -0.12, 0),
      new THREE.Vector3(axonEnd.x * 0.32, 0.15, 0.08),
      new THREE.Vector3(axonEnd.x * 0.64, axonEnd.y * 0.55, -0.08),
      axonEnd,
    ]);
    const axonGeometry = new THREE.TubeGeometry(
      axonCurve,
      28,
      0.056,
      5,
      false
    );

    // Myelin sheaths with nodes of Ranvier in between.
    const myelin: THREE.BufferGeometry[] = [];
    const myelinCount = 3 + Math.floor(random() * 2);
    const span = 0.62 / myelinCount;
    for (let i = 0; i < myelinCount; i++) {
      const t0 = 0.16 + i * span;
      const t1 = t0 + span * 0.62;
      myelin.push(
        capsuleBetween(
          axonCurve.getPoint(t0),
          axonCurve.getPoint(t1),
          0.13
        )
      );
    }
    const myelinGeometry = mergeGeometries(myelin)!;
    myelin.forEach((geometry) => geometry.dispose());

    // Sketchy circular boutons at the axon terminals.
    const terminals: THREE.BufferGeometry[] = [];
    const end = axonCurve.getPoint(1);
    const terminalCount = 2 + Math.floor(random() * 2);
    for (let i = 0; i < terminalCount; i++) {
      const tip = new THREE.Vector3(
        axonEnd.x + 0.7 + random() * 1.0,
        axonEnd.y - 0.3 - random() * 0.9,
        (random() - 0.5) * 1.6
      );
      const mid = end
        .clone()
        .lerp(tip, 0.5)
        .add(new THREE.Vector3(0, (random() - 0.5) * 0.5, 0));
      terminals.push(tube([end.clone(), mid, tip.clone()], 0.038, 8, 4));

      const ring = new THREE.TorusGeometry(0.13, 0.013, 3, 10);
      ring.rotateX((random() - 0.5) * 1.2);
      ring.rotateY((random() - 0.5) * 1.2);
      ring.translate(tip.x, tip.y, tip.z);
      terminals.push(ring);
    }
    const terminalGeometry = mergeGeometries(terminals)!;
    terminals.forEach((geometry) => geometry.dispose());

    // Small sigmoid inset near the axon.
    const sigmoidPoints: THREE.Vector3[] = [];
    const sigY = axonEnd.y * 0.4 + 0.5;
    for (let i = 0; i <= 32; i++) {
      const x = -3 + (6 * i) / 32;
      const y = 1 / (1 + Math.exp(-x));
      sigmoidPoints.push(
        new THREE.Vector3(
          axonEnd.x * 0.72 + (i / 32) * 1.3,
          sigY + (y - 0.5) * 0.75,
          0.45
        )
      );
    }

    return {
      somaGeometry: soma,
      nucleusGeometry: nucleus,
      sketchGeometry,
      dendriteGeometry,
      axonGeometry,
      myelinGeometry,
      terminalGeometry,
      axonCurve,
      axonEnd,
      sigmoidPoints,
    };
  }, [seed, detail]);

  // Release per-seed GPU buffers when this neuron unmounts.
  useEffect(
    () => () => {
      somaGeometry.dispose();
      nucleusGeometry.dispose();
      sketchGeometry.dispose();
      lumenGeometry.dispose();
      dendriteGeometry.dispose();
      axonGeometry.dispose();
      myelinGeometry.dispose();
      terminalGeometry.dispose();
    },
    [
      somaGeometry,
      nucleusGeometry,
      sketchGeometry,
      lumenGeometry,
      dendriteGeometry,
      axonGeometry,
      myelinGeometry,
      terminalGeometry,
    ]
  );

  useFrame((state) => {
    const t = timelineTime(state.clock.elapsedTime);
    const reveal = smoothstep(8, 16, t);
    if (group.current) {
      const phase = seed * 0.013;
      group.current.visible = t > 8;
      group.current.position.set(
        position[0] + Math.sin(t * 0.26 + phase) * 0.1,
        position[1] + Math.cos(t * 0.31 + phase) * 0.1,
        position[2] + Math.sin(t * 0.19 + phase * 2) * 0.14
      );
      group.current.rotation.y =
        rotation[1] - 0.06 + state.pointer.x * 0.035 +
        Math.sin(t * 0.22 + phase) * 0.05;
      group.current.rotation.x =
        rotation[0] + 0.02 + state.pointer.y * 0.025 +
        Math.cos(t * 0.18 + phase) * 0.04;
      group.current.rotation.z =
        rotation[2] + Math.sin(t * 0.24 + phase) * 0.04;
      const breathe = 1 + Math.sin(t * 0.55 + phase) * 0.012;
      group.current.scale.setScalar(
        scale * (0.3 + 0.7 * reveal) * breathe
      );
    }

    pulseRefs.current.forEach((mesh, i) => {
      if (!mesh) return;
      const offset = i / pulseRefs.current.length;
      const p = (t * 0.11 + offset) % 1;
      const point = axonCurve.getPoint(p);
      mesh.position.copy(point);
      const material = mesh.material as THREE.MeshBasicMaterial;
      material.opacity = Math.sin(p * Math.PI) * 0.9;
    });
  });

  return (
    <group
      ref={group}
      position={position}
      rotation={rotation}
      scale={scale}
    >
      <mesh
        geometry={nucleusGeometry}
        material={materials.nucleus}
        renderOrder={1}
      />
      <mesh
        geometry={somaGeometry}
        material={materials.soma}
        renderOrder={2}
      />
      <mesh
        geometry={sketchGeometry}
        material={materials.sketch}
        renderOrder={3}
      />
      <mesh geometry={lumenGeometry} material={materials.lumen} />
      <mesh geometry={dendriteGeometry} material={materials.dendrite} />
      <group scale={[1.045, 1.045, 1.045]} position={[0.02, 0.02, 0.06]}>
        <mesh geometry={dendriteGeometry} material={materials.ghost} />
      </group>
      <mesh geometry={axonGeometry} material={materials.axon} />
      <mesh geometry={myelinGeometry} material={materials.myelin} />
      <mesh geometry={terminalGeometry} material={materials.terminal} />

      {[0, 1, 2].map((i) => (
        <mesh
          key={i}
          ref={(el) => {
            pulseRefs.current[i] = el;
          }}
          material={materials.signal}
        >
          <sphereGeometry args={[0.055, 8, 8]} />
        </mesh>
      ))}

      <Line
        points={sigmoidPoints}
        color="#3c5744"
        lineWidth={1.4}
        transparent
        opacity={0.9}
      />
      <Line
        points={[
          [axonEnd.x * 0.7, sigmoidPoints[0].y - 0.35, 0.45],
          [axonEnd.x * 0.7 + 1.4, sigmoidPoints[0].y - 0.35, 0.45],
        ]}
        color="#8aa18f"
        lineWidth={0.7}
      />
      <Line
        points={[
          [axonEnd.x * 0.7, sigmoidPoints[0].y - 0.4, 0.45],
          [axonEnd.x * 0.7, sigmoidPoints[0].y + 0.55, 0.45],
        ]}
        color="#8aa18f"
        lineWidth={0.7}
      />

    </group>
  );
}
