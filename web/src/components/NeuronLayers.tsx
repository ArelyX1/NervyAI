import { useEffect, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

import {
  buildSynapseGeometry,
  createNeuralField,
  pointOnCurve,
  type Neuron,
  type Pulse,
  type Synapse,
  type Vec3,
} from "./neuralField";
import { createDotTexture } from "./dotTexture";
import { motionTracker, TRACK_LABELS } from "./motionTracking";
import { smoothstep, timelineTime } from "./timeline";

const LAYER_COUNT = 5;
const LAYER_GAP = 3.5;
const FIRST_LAYER_Z = -8;

interface Layer {
  z: number;
  lineGeometry: THREE.BufferGeometry;
  somaGeometry: THREE.BufferGeometry;
  pulseGeometry: THREE.BufferGeometry;
  lineMaterial: THREE.LineBasicMaterial;
  somaMaterial: THREE.PointsMaterial;
  pulseMaterial: THREE.PointsMaterial;
  neurons: Neuron[];
  synapses: Synapse[];
  pulses: Pulse[];
  pulsePositions: Float32Array;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pushSegment(
  positions: number[],
  a: Vec3,
  b: Vec3
) {
  positions.push(a[0], a[1], a[2], b[0], b[1], b[2]);
}

// Short branching stubs around each soma, so the field reads as tissue rather
// than a constellation of dots.
function buildDendriteStubs(
  neurons: Neuron[],
  random: () => number
): Float32Array {
  const positions: number[] = [];
  const segments = 5;

  neurons.forEach(({ position }) => {
    const branches = 3 + Math.floor(random() * 3);
    for (let b = 0; b < branches; b++) {
      const angle = random() * Math.PI * 2;
      const tilt = (random() - 0.5) * 0.8;
      const length = 0.55 + random() * 0.75;
      let current: Vec3 = [position[0], position[1], position[2]];
      let direction: Vec3 = [
        Math.cos(angle) * 0.35,
        Math.sin(angle) * 0.35,
        tilt * 0.25,
      ];

      for (let s = 0; s < segments; s++) {
        const next: Vec3 = [
          current[0] + direction[0] * (length / segments),
          current[1] + direction[1] * (length / segments),
          current[2] + direction[2] * (length / segments),
        ];
        pushSegment(positions, current, next);
        current = next;
        const bend = (random() - 0.5) * 0.28;
        direction = [
          direction[0] * 0.94 + Math.cos(angle + bend) * 0.06,
          direction[1] * 0.94 + Math.sin(angle + bend) * 0.06,
          direction[2] * 0.94,
        ];
      }
    }
  });

  return new Float32Array(positions);
}

function buildLayer(index: number, dotTexture: THREE.Texture): Layer {
  const random = seededRandom(0x9e37 + index * 7919);
  const field = createNeuralField({
    seed: 0x51a7e + index * 104729,
    width: 34,
    height: 20,
    minDistance: 2.8,
    maxLinks: 3,
    maxLinkDistance: 7.5,
    longLinkChance: 0.16,
    pulseCount: 7,
    depth: 1.6,
  });

  const synapse = buildSynapseGeometry(field.synapses, field.neurons);
  const stubs = buildDendriteStubs(field.neurons, random);

  const combined = new Float32Array(
    synapse.positions.length + stubs.length
  );
  combined.set(synapse.positions);
  combined.set(stubs, synapse.positions.length);

  const lineGeometry = new THREE.BufferGeometry();
  lineGeometry.setAttribute(
    "position",
    new THREE.BufferAttribute(combined, 3)
  );

  const somaGeometry = new THREE.BufferGeometry();
  somaGeometry.setAttribute(
    "position",
    new THREE.BufferAttribute(
      new Float32Array(field.neurons.flatMap((n) => n.position)),
      3
    )
  );

  const pulsePositions = new Float32Array(field.pulses.length * 3);
  const pulseGeometry = new THREE.BufferGeometry();
  const pulseAttribute = new THREE.BufferAttribute(pulsePositions, 3);
  pulseAttribute.setUsage(THREE.DynamicDrawUsage);
  pulseGeometry.setAttribute("position", pulseAttribute);

  const lineMaterial = new THREE.LineBasicMaterial({
    color: "#2f4636",
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    fog: true,
  });

  const somaMaterial = new THREE.PointsMaterial({
    map: dotTexture,
    color: "#233a2b",
    size: 0.55,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    fog: true,
  });

  const pulseMaterial = new THREE.PointsMaterial({
    map: dotTexture,
    color: "#15251b",
    size: 0.4,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
    fog: true,
  });

  return {
    z: FIRST_LAYER_Z - index * LAYER_GAP,
    lineGeometry,
    somaGeometry,
    pulseGeometry,
    lineMaterial,
    somaMaterial,
    pulseMaterial,
    neurons: field.neurons,
    synapses: field.synapses,
    pulses: field.pulses,
    pulsePositions,
  };
}

function LayerView({ layer, index }: { layer: Layer; index: number }) {
  const group = useRef<THREE.Group>(null);

  useEffect(
    () => () => {
      layer.lineGeometry.dispose();
      layer.somaGeometry.dispose();
      layer.pulseGeometry.dispose();
      layer.lineMaterial.dispose();
      layer.somaMaterial.dispose();
      layer.pulseMaterial.dispose();
    },
    [layer]
  );

  useFrame(({ clock }, delta) => {
    const t = timelineTime(clock.elapsedTime);
    const appear = smoothstep(7.0 + index * 0.18, 9.2 + index * 0.18, t);
    // Give the stage to the detailed cluster once it starts to arrive.
    const fadeOut = 1 - smoothstep(13.5, 16.5, t);
    const visibility = appear * fadeOut;
    layer.lineMaterial.opacity = visibility * 0.85;
    layer.somaMaterial.opacity = visibility * 0.95;
    layer.pulseMaterial.opacity = visibility * 0.9;

    if (group.current) {
      group.current.visible = visibility > 0.001;
      const scale = 0.94 + appear * 0.06;
      group.current.scale.setScalar(scale);
    }

    if (visibility <= 0.001) return;

    const step = Math.min(delta, 0.05);
    layer.pulses.forEach((pulse, i) => {
      pulse.t += pulse.speed * step;
      if (pulse.t > 1) {
        pulse.t = 0;
        pulse.synapse = Math.floor(Math.random() * layer.synapses.length);
      }
      const synapse = layer.synapses[pulse.synapse];
      const point = pointOnCurve(
        layer.neurons[synapse.a].position,
        synapse.control,
        layer.neurons[synapse.b].position,
        pulse.t
      );
      layer.pulsePositions[i * 3] = point[0];
      layer.pulsePositions[i * 3 + 1] = point[1];
      layer.pulsePositions[i * 3 + 2] = point[2];
    });
    layer.pulseGeometry.attributes.position.needsUpdate = true;
  });

  return (
    <group ref={group} position={[0, 0, layer.z]} visible={false}>
      <lineSegments
        geometry={layer.lineGeometry}
        material={layer.lineMaterial}
      />
      <points geometry={layer.somaGeometry} material={layer.somaMaterial} />
      <points geometry={layer.pulseGeometry} material={layer.pulseMaterial} />
    </group>
  );
}

export default function NeuronLayers() {
  const dotTexture = useMemo(() => createDotTexture(), []);
  const layers = useMemo(
    () =>
      Array.from({ length: LAYER_COUNT }, (_, i) =>
        buildLayer(i, dotTexture)
      ),
    [dotTexture]
  );
  const scratch = useMemo(
    () => ({
      world: new THREE.Vector3(),
      view: new THREE.Vector3(),
      ndc: new THREE.Vector3(),
      // Reused candidate slots so the tracking pass allocates no objects per
      // frame.
      pool: Array.from({ length: 160 }, () => ({ x: 0, y: 0, depth: 0 })),
    }),
    []
  );

  // Single tracking pass for the whole field: only points that are actually in
  // front of the camera and inside the viewport become tracker targets. This
  // keeps the boxes on screen while the camera flies through the layers.
  useFrame(({ clock, camera, size }) => {
    const t = timelineTime(clock.elapsedTime);
    if (t < 7 || t > 14) return;

    camera.updateMatrixWorld();
    const inverse = camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    const { pool } = scratch;
    let count = 0;

    const consider = (x: number, y: number, z: number) => {
      if (count >= pool.length) return;
      scratch.world.set(x, y, z);
      scratch.view.copy(scratch.world).applyMatrix4(inverse);
      // Skip anything behind or almost on the camera plane, where projection
      // blows up to absurd coordinates.
      if (scratch.view.z > -0.4) return;
      scratch.ndc.copy(scratch.world).project(camera);
      if (Math.abs(scratch.ndc.x) > 0.95 || Math.abs(scratch.ndc.y) > 0.95) {
        return;
      }
      const slot = pool[count++];
      slot.x = (scratch.ndc.x * 0.5 + 0.5) * size.width;
      slot.y = (-scratch.ndc.y * 0.5 + 0.5) * size.height;
      slot.depth = -scratch.view.z;
    };

    layers.forEach((layer, index) => {
      const appear = smoothstep(7.0 + index * 0.18, 9.2 + index * 0.18, t);
      const fadeOut = 1 - smoothstep(13.5, 16.5, t);
      if (appear * fadeOut <= 0.05) return;
      layer.neurons.forEach((neuron) =>
        consider(
          neuron.position[0],
          neuron.position[1],
          neuron.position[2] + layer.z
        )
      );
      for (let k = 0; k < layer.pulses.length; k++) {
        consider(
          layer.pulsePositions[k * 3],
          layer.pulsePositions[k * 3 + 1],
          layer.pulsePositions[k * 3 + 2] + layer.z
        );
      }
    });

    const candidates = pool.slice(0, count).sort((a, b) => a.depth - b.depth);
    motionTracker.points.forEach((tracked, i) => {
      const candidate = candidates[i];
      if (candidate) {
        tracked.x = candidate.x;
        tracked.y = candidate.y;
        tracked.active = true;
        tracked.label = TRACK_LABELS[i % TRACK_LABELS.length];
      } else {
        tracked.active = false;
      }
    });
  });

  return (
    <group>
      {layers.map((layer, i) => (
        <LayerView key={i} layer={layer} index={i} />
      ))}
    </group>
  );
}
