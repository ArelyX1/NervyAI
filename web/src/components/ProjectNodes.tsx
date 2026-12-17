import { useEffect, useMemo, useRef } from "react";
import { useFrame, useLoader } from "@react-three/fiber";
import * as THREE from "three";

import { NODES, dendriteTarget } from "./NeuronCluster";
import { smoothstep, timelineTime } from "./timeline";

interface ProjectDef {
  src: string;
  nodeIndex: number; // which neuron this project feeds into
  pick: number; // which dendrite contact
  // frame position (world) - kept near center/safe area
  position: [number, number, number];
  scale: number;
}

// Project "windows" wired into neuron dendrites (inputs).
// Frame sits near center; a synapse line connects frame -> dendrite.
const PROJECTS: ProjectDef[] = [
  { src: "/adan_creation_art.avif", nodeIndex: 0, pick: 0, position: [-3.2, 1.9, -20.8], scale: 0.82 },
  { src: "/adan_creation_art.avif", nodeIndex: 6, pick: 1, position: [2.4, 1.8, -21.4], scale: 0.72 },
  { src: "/adan_creation_art.avif", nodeIndex: 12, pick: 2, position: [-3.4, -1.8, -22.0], scale: 0.74 },
  { src: "/adan_creation_art.avif", nodeIndex: 18, pick: 3, position: [2.2, -1.9, -22.8], scale: 0.66 },
  { src: "/adan_creation_art.avif", nodeIndex: 24, pick: 4, position: [-0.2, 2.8, -23.4], scale: 0.62 },
  { src: "/adan_creation_art.avif", nodeIndex: 9, pick: 1, position: [-0.1, -2.8, -21.0], scale: 0.64 },
  { src: "/adan_creation_art.avif", nodeIndex: 3, pick: 2, position: [-1.8, 0.9, -20.2], scale: 0.58 },
  { src: "/adan_creation_art.avif", nodeIndex: 15, pick: 0, position: [1.2, 0.8, -22.4], scale: 0.56 },
  { src: "/adan_creation_art.avif", nodeIndex: 21, pick: 3, position: [-2.2, -0.6, -23.6], scale: 0.6 },
  { src: "/adan_creation_art.avif", nodeIndex: 27, pick: 1, position: [1.3, -0.7, -20.6], scale: 0.54 },
  { src: "/adan_creation_art.avif", nodeIndex: 30, pick: 2, position: [-0.8, 1.5, -24.2], scale: 0.52 },
  { src: "/adan_creation_art.avif", nodeIndex: 33, pick: 4, position: [0.2, -1.4, -24.0], scale: 0.52 },
  { src: "/adan_creation_art.avif", nodeIndex: 11, pick: 0, position: [2.0, 2.7, -23.2], scale: 0.5 },
];

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// Monochrome green tint + scanlines + vignette so images match the aesthetic.
const FRAG = /* glsl */ `
  uniform sampler2D uMap;
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;
  void main() {
    vec2 uv = vUv;
    vec4 tex = texture2D(uMap, uv);
    float luma = dot(tex.rgb, vec3(0.299, 0.587, 0.114));
    // green-ink monochrome
    vec3 ink = vec3(0.18, 0.28, 0.20);
    vec3 paper = vec3(0.91, 0.92, 0.87);
    vec3 toned = mix(ink, paper, smoothstep(0.05, 0.95, luma));
    // subtle scanlines
    float scan = 0.96 + 0.04 * sin(uv.y * 420.0 + uTime * 0.8);
    // vignette
    vec2 d = uv - 0.5;
    float vig = 1.0 - dot(d, d) * 0.55;
    vec3 color = toned * scan * vig;
    color.g *= 1.06;
    gl_FragColor = vec4(color, uOpacity);
  }
`;

function ProjectFrame({ def, index }: { def: ProjectDef; index: number }) {
  const texture = useLoader(THREE.TextureLoader, def.src);
  const group = useRef<THREE.Group>(null);
  const material = useRef<THREE.ShaderMaterial>(null);
  const lineMat = useRef<THREE.LineBasicMaterial>(null);
  const borderMat = useRef<THREE.LineBasicMaterial>(null);
  const dotMat = useRef<THREE.MeshBasicMaterial>(null);

  useEffect(() => {
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
  }, [texture]);

  const uniforms = useMemo(
    () => ({
      uMap: { value: texture },
      uTime: { value: 0 },
      uOpacity: { value: 0 },
    }),
    [texture]
  );

  const { lineGeom, borderGeom, anchor, frameEdge } = useMemo(() => {
    const node = NODES[def.nodeIndex % NODES.length];
    // Connect INTO the dendrite field (input side of neuron).
    const anchor = dendriteTarget(node, def.pick);

    // Frame center and its edge point facing the neuron.
    const center = new THREE.Vector3(...def.position);
    const toAnchor = anchor.clone().sub(center);
    const dist = toAnchor.length() || 1;
    const dir = toAnchor.clone().multiplyScalar(1 / dist);

    // Edge of the frame (so the line plugs into the frame, not its center).
    const hw = 0.8 * def.scale;
    const hh = 0.5 * def.scale;
    const tEdge = 1 / Math.max(Math.abs(dir.x) / hw, Math.abs(dir.y) / hh, 0.001);
    const frameEdge = center.clone().add(dir.clone().multiplyScalar(Math.min(tEdge, dist * 0.45)));

    // Curve from frame edge -> dendrite anchor (tight, direct fiber).
    const mid = frameEdge.clone().lerp(anchor, 0.5);
    mid.y += (index % 2 === 0 ? 1 : -1) * 0.08;
    mid.z += 0.05;
    const curve = new THREE.QuadraticBezierCurve3(frameEdge, mid, anchor);
    const pts = curve.getPoints(16);
    const lineGeom = new THREE.BufferGeometry().setFromPoints(pts);

    // Frame border.
    const w = 1.6 * def.scale;
    const h = 1.0 * def.scale;
    const z = 0.01;
    const borderPts = [
      new THREE.Vector3(-w / 2 - 0.06, -h / 2 - 0.2, z),
      new THREE.Vector3(w / 2 + 0.06, -h / 2 - 0.2, z),
      new THREE.Vector3(w / 2 + 0.06, h / 2 + 0.06, z),
      new THREE.Vector3(-w / 2 - 0.06, h / 2 + 0.06, z),
      new THREE.Vector3(-w / 2 - 0.06, -h / 2 - 0.2, z),
    ];
    const borderGeom = new THREE.BufferGeometry().setFromPoints(borderPts);
    return { lineGeom, borderGeom, anchor, frameEdge };
  }, [def, index]);

  useEffect(() => {
    return () => {
      lineGeom.dispose();
      borderGeom.dispose();
      material.current?.dispose();
    };
  }, [lineGeom, borderGeom]);

  useFrame((state) => {
    const t = timelineTime(state.clock.elapsedTime);
    const reveal = smoothstep(12.5 + index * 0.35, 14.2 + index * 0.35, t);
    if (group.current) {
      group.current.visible = reveal > 0.001;
      // gentle float, very cheap
      group.current.position.y =
        def.position[1] + Math.sin(t * 0.35 + index) * 0.04;
    }
    if (material.current) {
      material.current.uniforms.uTime.value = t;
      material.current.uniforms.uOpacity.value = reveal * 0.92;
    }
    if (lineMat.current) lineMat.current.opacity = reveal * 0.45;
    if (borderMat.current) borderMat.current.opacity = reveal * 0.85;
    if (dotMat.current) dotMat.current.opacity = reveal * 0.9;
  });

  const w = 1.6 * def.scale;
  const h = 1.0 * def.scale;

  return (
    <group>
      {/* input fiber: project frame -> neuron dendrite */}
      <line>
        <primitive attach="geometry" object={lineGeom} />
        <lineBasicMaterial
          ref={lineMat}
          color="#3f5a45"
          transparent
          opacity={0}
          depthWrite={false}
        />
      </line>

      {/* synapse dot where it plugs into the dendrite */}
      <mesh position={anchor}>
        <circleGeometry args={[0.04, 8]} />
        <meshBasicMaterial ref={dotMat} color="#2f4a37" transparent opacity={0} />
      </mesh>

      <group ref={group} position={[def.position[0], def.position[1], def.position[2]]}>
        {/* window frame border */}
        <line>
          <primitive attach="geometry" object={borderGeom} />
          <lineBasicMaterial
            ref={borderMat}
            color="#1a2a1e"
            transparent
            opacity={0}
            depthWrite={false}
          />
        </line>
        {/* title bar */}
        <mesh position={[0, h / 2 + 0.16, 0]}>
          <planeGeometry args={[w + 0.12, 0.2]} />
          <meshBasicMaterial color="#18251b" transparent opacity={0.9} />
        </mesh>
        {/* image */}
        <mesh>
          <planeGeometry args={[w, h]} />
          <shaderMaterial
            ref={material}
            uniforms={uniforms}
            vertexShader={VERT}
            fragmentShader={FRAG}
            transparent
            depthWrite={false}
          />
        </mesh>
        {/* small connector nub on frame edge */}
        <mesh position={[frameEdge.x - def.position[0], frameEdge.y - def.position[1], 0.01]}>
          <circleGeometry args={[0.025, 8]} />
          <meshBasicMaterial color="#3f5a45" transparent opacity={0.8} />
        </mesh>
      </group>
    </group>
  );
}

export default function ProjectNodes() {
  return (
    <group>
      {PROJECTS.map((def, i) => (
        <ProjectFrame key={`${def.nodeIndex}-${i}`} def={def} index={i} />
      ))}
    </group>
  );
}
