import { Suspense } from "react";
import { Canvas } from "@react-three/fiber";

import AsciiPost from "./AsciiPost";
import BootLoader from "./BootLoader";
import BrainIntro from "./BrainIntro";
import CameraRig from "./CameraRig";
import NeuronCluster from "./NeuronCluster";
import NeuronLayers from "./NeuronLayers";
import ProjectNodes from "./ProjectNodes";
import TrackingOverlay from "./TrackingOverlay";

export default function NeuronBackground() {
  const params =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams();
  const asciiDisabled = params.has("noascii");

  return (
    <>
    <Canvas
      dpr={[1, 1.5]}
      gl={{ antialias: true, powerPreference: "high-performance" }}
      camera={{ position: [0, 0, 8.5], fov: 45, near: 0.1, far: 120 }}
    >
      <color attach="background" args={["#f1f2e8"]} />
      <fog attach="fog" args={["#f1f2e8", 10, 44]} />

      <ambientLight intensity={0.55} color="#f6f8ee" />
      <directionalLight
        position={[4, 6, 8]}
        intensity={1.2}
        color="#fff8e6"
      />
      <directionalLight
        position={[-6, -2, 4]}
        intensity={0.35}
        color="#dce8d8"
      />
      <directionalLight
        position={[0, 2, -6]}
        intensity={0.6}
        color="#b9cfb4"
      />

      {/* Keep first in the useFrame order so the boot-complete signal starts
          the timeline before any other scene animation reads it. */}
      <BootLoader />

      <Suspense fallback={null}>
        <BrainIntro />
      </Suspense>
      <NeuronLayers />
      <NeuronCluster />
      <Suspense fallback={null}>
        <ProjectNodes />
      </Suspense>
      <CameraRig />
      {!asciiDisabled && <AsciiPost />}
    </Canvas>
    <TrackingOverlay />
    </>
  );
}
