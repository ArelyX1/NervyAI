import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import * as THREE from "three";

import { motionTracker, TRACK_LABELS } from "./motionTracking";
import { smoothstep, timelineTime } from "./timeline";

const MODEL_URL = "/twia_brain/scene.gltf";
const TARGET_SIZE = 4.2;

export default function BrainIntro() {
  const group = useRef<THREE.Group>(null);

  const { scene } = useGLTF(MODEL_URL);

  // Normal-based shading reads as real volume through the ASCII pass: every
  // fold gets a different glyph density instead of one flat silhouette.
  const material = useMemo(
    () =>
      new THREE.MeshNormalMaterial({
        flatShading: false,
        transparent: true,
        opacity: 1,
      }),
    []
  );

  const wireMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: "#9db8a3",
        wireframe: true,
        transparent: true,
        opacity: 0.13,
      }),
    []
  );

  const model = useMemo(() => {
    const clone = scene.clone(true);
    const box = new THREE.Box3().setFromObject(clone);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxSize = Math.max(size.x, size.y, size.z) || 1;
    const scale = TARGET_SIZE / maxSize;

    clone.scale.setScalar(scale);
    clone.position.copy(center).multiplyScalar(-scale);

    clone.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.material = material;
        child.frustumCulled = false;
      }
    });

    return clone;
  }, [scene, material]);

  // A slightly inflated wireframe shell adds surface detail on top of the
  // normal-shaded mesh, so the ASCII pass sees folds and mesh structure.
  const wireframe = useMemo(() => {
    const clone = model.clone(true);
    clone.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.material = wireMaterial;
      }
    });
    clone.scale.multiplyScalar(1.006);
    return clone;
  }, [model, wireMaterial]);

  const projected = useMemo(() => new THREE.Vector3(), []);

  useFrame(({ clock, camera, size }) => {
    const t = timelineTime(clock.elapsedTime);

    // Early tracking: boxes orbit the brain before the neuron cluster exists.
    if (t < 9.5) {
      const distance = Math.abs(camera.position.z) || 6;
      const radius = distance * 0.23;
      for (let k = 0; k < 8; k++) {
        const angle = t * 0.5 + (k / 8) * Math.PI * 2;
        projected.set(
          Math.cos(angle) * radius,
          Math.sin(angle) * radius * 0.72,
          Math.sin(t * 0.4 + k) * 0.3
        );
        projected.project(camera);
        const point = motionTracker.points[k];
        point.x = (projected.x * 0.5 + 0.5) * size.width;
        point.y = (-projected.y * 0.5 + 0.5) * size.height;
        point.active = projected.z < 1;
        point.label = TRACK_LABELS[k];
      }
      motionTracker.visible = true;
    }
    if (group.current) {
      group.current.rotation.y = -0.5 + t * 0.075;
      group.current.rotation.x = Math.sin(t * 0.35) * 0.1;
      const grow = 1 + smoothstep(2.5, 8.5, t) * 1.7;
      group.current.scale.setScalar(grow);
      group.current.visible = t < 9.4;
    }
    material.opacity = 1 - smoothstep(7.1, 9.2, t);
  });

  return (
    <group ref={group}>
      <primitive object={model} />
      <primitive object={wireframe} />
    </group>
  );
}

useGLTF.preload(MODEL_URL);
