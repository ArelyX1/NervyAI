import { useMemo } from "react";
import { useFrame } from "@react-three/fiber";
import { EffectComposer } from "@react-three/postprocessing";

import { AsciiEffect } from "./AsciiEffect";
import { createAsciiAtlas } from "./asciiAtlas";
import { smoothstep, timelineTime } from "./timeline";

export default function AsciiPost() {
  const effect = useMemo(() => {
    const { texture, count } = createAsciiAtlas();
    return new AsciiEffect(texture, count);
  }, []);

  useFrame(({ clock }) => {
    const t = timelineTime(clock.elapsedTime);
    effect.setMix(1 - smoothstep(6.8, 9.4, t));
  });

  return (
    <EffectComposer multisampling={0}>
      <primitive object={effect} />
    </EffectComposer>
  );
}
