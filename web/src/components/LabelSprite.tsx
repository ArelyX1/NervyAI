import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { Line } from "@react-three/drei";
import * as THREE from "three";

import { smoothstep, timelineTime } from "./timeline";

interface Props {
  title: string;
  formula?: string;
  position: [number, number, number];
  target: [number, number, number];
  appearAt: number;
  width?: number;
  tint?: string;
}

const DIGITS = "0123456789";

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 1000) / 1000;
}

function hash01(value: number): number {
  const x = Math.sin(value * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

// Per-character scramble that resolves from the centre of the string
// outwards, with each character on its own stagger. Digits only, so the
// effect reads as numeric noise rather than a whole-formula swap.
function scramble(
  target: string,
  progress: number,
  tick: number,
  phase: number
): string {
  const characters = [...target];
  const length = characters.length;
  const center = (length - 1) / 2;
  const maxDistance = Math.max(center, 1);

  return characters
    .map((character, index) => {
      if (character === " ") return " ";
      const distance = Math.abs(index - center) / maxDistance;
      const local = clamp01((progress - distance * 0.55) / 0.45);
      if (local >= 1) return character;
      const random = hash01(tick * 17.13 + index * 31.7 + phase * 91.3);
      return DIGITS[Math.floor(random * DIGITS.length)];
    })
    .join("");
}

function createSurface(target: string, tint: string) {
  const scale = 2;
  const width = 512;
  const height = 96;
  const canvas = document.createElement("canvas");
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(scale, scale);

  let fontSize = 46;
  do {
    ctx.font = `italic ${fontSize}px "DejaVu Serif", "Liberation Serif", Georgia, serif`;
    fontSize -= 2;
  } while (ctx.measureText(target).width > 470 && fontSize > 16);
  const font = `italic ${fontSize + 2}px "DejaVu Serif", "Liberation Serif", Georgia, serif`;

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;

  return { canvas, ctx, texture, font, width, height };
}

function paint(
  surface: ReturnType<typeof createSurface>,
  text: string,
  tint: string
) {
  const { ctx, texture, font, width, height } = surface;
  ctx.clearRect(0, 0, width, height);

  ctx.beginPath();
  ctx.arc(8, 62, 3, 0, Math.PI * 2);
  ctx.fillStyle = tint;
  ctx.fill();

  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = font;
  ctx.lineWidth = 7;
  ctx.strokeStyle = "rgba(242, 243, 232, 0.92)";
  ctx.strokeText(text, 19, 62);
  ctx.fillStyle = "#14271b";
  ctx.fillText(text, 19, 62);

  texture.needsUpdate = true;
}

export default function LabelSprite({
  title,
  formula,
  position,
  target,
  appearAt,
  width = 4.2,
  tint = "#3d5844",
}: Props) {
  const sprite = useRef<THREE.Sprite>(null);
  const line = useRef<any>(null);
  const signal = useRef<THREE.Mesh>(null);
  const lastTick = useRef(-1);

  const phase = useMemo(() => hashString(title), [title]);
  const text = formula ?? title;

  const surface = useMemo(
    () => createSurface(text, tint),
    [text, tint]
  );

  const aspect = surface.width / surface.height;
  const height = width / aspect;
  const baseScale = useMemo(
    () => new THREE.Vector3(width, height, 1),
    [width, height]
  );

  const from = useMemo(() => new THREE.Vector3(...position), [position]);
  const to = useMemo(() => new THREE.Vector3(...target), [target]);

  useFrame(({ clock }) => {
    const t = timelineTime(clock.elapsedTime);
    const p = smoothstep(appearAt, appearAt + 1.2, t);

    // Oscillating resolve: centre characters settle first, edges last.
    const progress = smoothstep(
      0,
      1,
      0.5 + 0.5 * Math.sin(t * 0.55 + phase * 6.28)
    );
    const tick = Math.floor(t * 8);
    if (tick !== lastTick.current && p > 0.001) {
      lastTick.current = tick;
      paint(surface, scramble(text, progress, tick, phase), tint);
    }

    if (sprite.current) {
      const material = sprite.current.material as THREE.SpriteMaterial;
      material.opacity = p;
      const pop = 0.96 + 0.04 * Math.sin(t * 1.4 + phase * 6.28);
      sprite.current.scale.set(
        baseScale.x * pop,
        baseScale.y * pop,
        1
      );
      sprite.current.position.set(
        position[0],
        position[1] + Math.sin(t * 0.75 + phase * 6.28) * 0.06,
        position[2]
      );
      sprite.current.visible = p > 0.001;
    }

    if (line.current?.material) {
      line.current.material.opacity = p * 0.35;
      if ("dashOffset" in line.current.material) {
        line.current.material.dashOffset = -t * 0.4;
      }
      line.current.visible = p > 0.001;
    }

    if (signal.current) {
      const signalProgress = (t * 0.3 + phase) % 1;
      signal.current.position.lerpVectors(to, from, signalProgress);
      const material = signal.current.material as THREE.MeshBasicMaterial;
      material.opacity = p * Math.sin(signalProgress * Math.PI) * 0.95;
      signal.current.visible = p > 0.001;
    }
  });

  return (
    <group>
      <sprite
        ref={sprite}
        position={position}
        scale={baseScale}
        renderOrder={20}
      >
        <spriteMaterial
          map={surface.texture}
          transparent
          opacity={0}
          depthTest={false}
          depthWrite={false}
          fog={false}
        />
      </sprite>
      <Line
        ref={line}
        points={[position, target]}
        color={tint}
        lineWidth={0.6}
        dashed
        dashSize={0.05}
        gapSize={0.04}
        transparent
        opacity={0}
        depthWrite={false}
      />
      <mesh ref={signal}>
        <sphereGeometry args={[0.035, 8, 8]} />
        <meshBasicMaterial
          color={tint}
          transparent
          opacity={0}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}
