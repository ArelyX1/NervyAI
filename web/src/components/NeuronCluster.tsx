import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

import HeroNeuron from "./HeroNeuron";
import { createDotTexture } from "./dotTexture";
import { motionTracker, TRACK_LABELS } from "./motionTracking";
import { smoothstep, timelineTime } from "./timeline";

interface NodeConfig {
  seed: number;
  position: [number, number, number];
  rotation: [number, number, number];
  scale: number;
  detail: number;
}

interface Pulse {
  curve: number;
  t: number;
  speed: number;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

// More neurons, smaller, spread farther apart so the final frame breathes.
function buildNodes(): NodeConfig[] {
  const random = seededRandom(0x4e155);
  const nodes: NodeConfig[] = [
    {
      seed: 101,
      position: [0.2, 0.1, -20.5],
      rotation: [0.02, -0.06, 0.02],
      scale: 0.19,
      detail: 2,
    },
  ];

  const count = 33;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + (random() - 0.5) * 0.5;
    const ring = 2.6 + random() * 5.6;
    const x = Math.cos(angle) * ring + (random() - 0.5) * 2.8;
    const y = (random() - 0.5) * 6.2;
    const z = -19.0 - random() * 8.5; // depth spread keeps them separated
    // wider size variation: tiny to medium
    const r = random();
    const scale = 0.045 + r * r * 0.14;
    nodes.push({
      seed: 200 + i * 37 + Math.floor(random() * 90),
      position: [x, y, z],
      rotation: [
        (random() - 0.5) * 1.2,
        (random() - 0.5) * Math.PI * 1.2,
        (random() - 0.5) * 1.1,
      ],
      scale,
      detail: i % 4 === 0 ? 2 : 1,
    });
  }
  // nudge apart any neurons that ended up too close
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i].position;
      const b = nodes[j].position;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const dz = b[2] - a[2];
      const d = Math.hypot(dx, dy, dz) || 0.001;
      const min = 1.6;
      if (d < min) {
        const push = (min - d) / 2;
        const nx = dx / d;
        const ny = dy / d;
        const nz = dz / d;
        a[0] -= nx * push;
        a[1] -= ny * push;
        a[2] -= nz * push;
        b[0] += nx * push;
        b[1] += ny * push;
        b[2] += nz * push;
      }
    }
  }

  // bias right-side neurons slightly left; keep already-left ones in place
  for (const n of nodes) {
    const x = n.position[0];
    if (x > 1.0) n.position[0] = x - 1.1;
    else if (x > 0.0) n.position[0] = x - 0.7;
    else if (x > -1.0) n.position[0] = x - 0.25;
  }
  return nodes;
}

export const NODES: NodeConfig[] = buildNodes();

// Approximate local endpoints of HeroNeuron's anatomy (in local space).
// Axon exits to the right; dendrites fan out to the left.
export function axonTerminal(node: NodeConfig): THREE.Vector3 {
  const r = 0.68;
  // matches HeroNeuron axonEnd base direction, scaled to node
  const local = new THREE.Vector3((r * 0.7 + 4.8) * node.scale, -0.9 * node.scale, 0);
  return local.add(new THREE.Vector3(...node.position));
}

export function dendriteTarget(node: NodeConfig, pick: number): THREE.Vector3 {
  const r = 0.68 * node.scale;
  // spread contact points across the dendritic field (left side)
  const angle = -0.9 + (pick % 5) * 0.45;
  const dist = r * (1.8 + (pick % 3) * 0.45);
  const local = new THREE.Vector3(
    -Math.abs(Math.cos(angle)) * dist - r * 0.2,
    Math.sin(angle) * dist * 0.9,
    ((pick % 3) - 1) * r * 0.25
  );
  return local.add(new THREE.Vector3(...node.position));
}

export type { NodeConfig };

function Synapses() {
  const lineMaterial = useRef<THREE.LineBasicMaterial>(null);
  const pointsMaterial = useRef<THREE.PointsMaterial>(null);
  const pointsGeometry = useRef<THREE.BufferGeometry>(null);
  const junctionGeometry = useRef<THREE.BufferGeometry>(null);
  const junctionMaterial = useRef<THREE.PointsMaterial>(null);
  const group = useRef<THREE.Group>(null);

  const dotTexture = useMemo(() => createDotTexture(), []);
  const projected = useMemo(() => new THREE.Vector3(), []);

  const { lineGeometry, curves, pulses, pulsePositions, junctionPositions } = useMemo(() => {
    const random = seededRandom(0x7e4a);
    const curves: THREE.QuadraticBezierCurve3[] = [];
    const junctions: number[] = [];

    // Build directed "axon -> dendrite" links so connections read as real.
    const links: Array<{ from: number; to: number; pick: number }> = [];
    const seen = new Set<string>();
    NODES.forEach((node, i) => {
      const nearest = NODES.map((other, j) => ({
        j,
        d: Math.hypot(
          node.position[0] - other.position[0],
          node.position[1] - other.position[1],
          node.position[2] - other.position[2]
        ),
      }))
        .filter(({ j }) => j !== i)
        .sort((a, b) => a.d - b.d);

      const count = i === 0 ? 5 : i % 3 === 0 ? 4 : 3;
      for (let k = 0; k < Math.min(count, nearest.length); k++) {
        const j = nearest[k].j;
        // Prefer wiring that goes roughly forward (rightward axon -> leftward dendrite)
        const dx = NODES[j].position[0] - node.position[0];
        const to = dx >= -1.2 ? j : i;
        const from = dx >= -1.2 ? i : j;
        if (from === to) continue;
        const key = `${from}->${to}`;
        if (seen.has(key)) continue;
        seen.add(key);
        links.push({ from, to, pick: k + i });
      }
    });

    // Guarantee every neuron has at least one incoming or outgoing link.
    NODES.forEach((_, i) => {
      const has = links.some((l) => l.from === i || l.to === i);
      if (has || i === 0) return;
      const j = (i + 1) % NODES.length;
      const key = `${i}->${j}`;
      if (!seen.has(key)) links.push({ from: i, to: j, pick: i });
    });

    links.forEach((link, index) => {
      const fromNode = NODES[link.from];
      const toNode = NODES[link.to];
      const a = axonTerminal(fromNode);
      const b = dendriteTarget(toNode, link.pick);
      const mid = a.clone().lerp(b, 0.5);

      // Lift the curve slightly so it reads as an axon arc, not a straight wire.
      const lift = 0.15 + random() * 0.45;
      const side = (index % 2 === 0 ? 1 : -1) * (0.08 + random() * 0.25);
      const control = mid.clone();
      control.y += lift;
      control.z += side;
      control.x += (random() - 0.5) * 0.3;

      curves.push(new THREE.QuadraticBezierCurve3(a, control, b));
      // Small synapse junction marker near the dendrite contact.
      junctions.push(b.x, b.y, b.z);
    });

    const positions: number[] = [];
    curves.forEach((curve) => {
      const points = curve.getPoints(18);
      for (let i = 0; i < points.length - 1; i++) {
        positions.push(
          points[i].x,
          points[i].y,
          points[i].z,
          points[i + 1].x,
          points[i + 1].y,
          points[i + 1].z
        );
      }
    });

    const lineGeometry = new THREE.BufferGeometry();
    lineGeometry.setAttribute(
      "position",
      new THREE.BufferAttribute(new Float32Array(positions), 3)
    );

    const pulses: Pulse[] = Array.from({ length: Math.max(28, curves.length) }, (_, i) => ({
      curve: i % Math.max(1, curves.length),
      t: random(),
      speed: 0.04 + random() * 0.09,
    }));

    return {
      lineGeometry,
      curves,
      pulses,
      pulsePositions: new Float32Array(pulses.length * 3),
      junctionPositions: new Float32Array(junctions),
    };
  }, []);

  useFrame(({ clock, camera, size }, delta) => {
    const t = timelineTime(clock.elapsedTime);
    const reveal = smoothstep(10, 14, t);

    if (group.current) group.current.visible = reveal > 0.001;
    if (lineMaterial.current) lineMaterial.current.opacity = reveal * 0.75;
    if (pointsMaterial.current) pointsMaterial.current.opacity = reveal * 0.95;
    if (junctionMaterial.current) junctionMaterial.current.opacity = reveal * 0.55;
    motionTracker.visible = true;

    const step = Math.min(delta, 0.05);
    for (let i = 0; i < pulses.length; i++) {
      const pulse = pulses[i];
      pulse.t += pulse.speed * step;
      if (pulse.t > 1) pulse.t -= 1;
      const point = curves[pulse.curve].getPoint(pulse.t);
      pulsePositions[i * 3] = point.x;
      pulsePositions[i * 3 + 1] = point.y;
      pulsePositions[i * 3 + 2] = point.z;
    }
    if (pointsGeometry.current?.attributes.position) {
      pointsGeometry.current.attributes.position.needsUpdate = true;
    }

    // Feed the DOM overlay with real projected positions.
    if (reveal < 0.3 || curves.length === 0) return;
    const count = motionTracker.points.length;
    for (let i = 0; i < count; i++) {
      const tracked = motionTracker.points[i];
      const pulse = pulses[i % pulses.length];
      projected.copy(curves[pulse.curve].getPoint(pulse.t)).project(camera);
      tracked.x = (projected.x * 0.5 + 0.5) * size.width;
      tracked.y = (-projected.y * 0.5 + 0.5) * size.height;
      tracked.active =
        projected.z < 1 &&
        Math.abs(projected.x) < 1.05 &&
        Math.abs(projected.y) < 1.05;
      tracked.label = TRACK_LABELS[(Math.floor(t * 0.9) + i) % TRACK_LABELS.length];
    }
  });

  return (
    <group ref={group}>
      <lineSegments geometry={lineGeometry}>
        <lineBasicMaterial
          ref={lineMaterial}
          color="#2c4433"
          transparent
          opacity={0}
          depthWrite={false}
        />
      </lineSegments>
      <points>
        <bufferGeometry ref={pointsGeometry}>
          <bufferAttribute attach="attributes-position" args={[pulsePositions, 3]} />
        </bufferGeometry>
        <pointsMaterial
          ref={pointsMaterial}
          map={dotTexture}
          color="#1d3324"
          size={0.22}
          sizeAttenuation
          transparent
          opacity={0}
          depthWrite={false}
        />
      </points>
      <points>
        <bufferGeometry ref={junctionGeometry}>
          <bufferAttribute attach="attributes-position" args={[junctionPositions, 3]} />
        </bufferGeometry>
        <pointsMaterial
          ref={junctionMaterial}
          color="#5f7a5c"
          size={0.1}
          sizeAttenuation
          transparent
          opacity={0}
          depthWrite={false}
        />
      </points>
    </group>
  );
}

export default function NeuronCluster() {
  return (
    <group>
      {NODES.map((node) => (
        <HeroNeuron
          key={node.seed}
          seed={node.seed}
          position={node.position}
          rotation={node.rotation}
          scale={node.scale}
          detail={node.detail}
        />
      ))}
      <Synapses />
    </group>
  );
}
