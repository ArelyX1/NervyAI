import { useFrame } from "@react-three/fiber";
import * as THREE from "three";

import {
  clamp01,
  easeInOutCubic,
  sampleKeyframes,
  smoothstep,
  timelineTime,
} from "./timeline";

// Dolly-zoom: pushes in, but stops before crowding the cluster so the final
// frame shows many small neurons with breathing room.
const CAMERA_FOV = [
  { time: 0, value: 45 },
  { time: 10, value: 45 },
  { time: 14, value: 42 },
  { time: 18.5, value: 39 },
  { time: 20, value: 39 },
];

const LOOK_Z = [
  { time: 0, value: 0 },
  { time: 8, value: 0 },
  { time: 11, value: -21.5 },
  { time: 20, value: -21.5 },
];

export default function CameraRig() {
  const target = new THREE.Vector3();

  useFrame((state) => {
    const { camera, pointer, clock } = state;
    const t = timelineTime(clock.elapsedTime);

    // Continuous dolly that arrives at a wider, less cramped view.
    const travel = easeInOutCubic(clamp01(t / 20));
    const z = 9 - travel * 22.5;
    const lookZ = sampleKeyframes(LOOK_Z, t);
    const settle = smoothstep(18, 20, t);
    const drift = settle * 0.05;

    camera.position.set(
      pointer.x * 0.16 * settle + Math.sin(t * 0.23) * drift,
      pointer.y * 0.11 * settle + Math.cos(t * 0.19) * drift * 0.6,
      z
    );
    target.set(0, 0, lookZ);
    camera.lookAt(target);

    const fov = sampleKeyframes(CAMERA_FOV, t);
    const perspective = camera as THREE.PerspectiveCamera;
    if (Math.abs(perspective.fov - fov) > 0.01) {
      perspective.fov = fov;
      perspective.updateProjectionMatrix();
    }
  });

  return null;
}
