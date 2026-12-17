import { isBootReady } from "./boot";

export const EXPERIENCE_DURATION = 20;

// Debug / deep-link helper: ?t=12 jumps the intro to that second.
const TIME_OFFSET =
  typeof window === "undefined"
    ? 0
    : Number(new URLSearchParams(window.location.search).get("t")) || 0;

let bootReadyAt: number | null = null;

export function markBootReady(clockElapsed: number) {
  if (bootReadyAt === null) bootReadyAt = clockElapsed;
}

export function timelineTime(elapsed: number): number {
  // Freeze animation at t=0 until assets are ready (boot screen visible).
  if (!isBootReady()) return 0;
  if (bootReadyAt === null) bootReadyAt = elapsed;
  return Math.max(0, elapsed - bootReadyAt) + TIME_OFFSET;
}

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

interface Keyframe {
  time: number;
  value: number;
}

export function sampleKeyframes(keyframes: Keyframe[], time: number): number {
  if (time <= keyframes[0].time) return keyframes[0].value;
  const last = keyframes[keyframes.length - 1];
  if (time >= last.time) return last.value;

  for (let i = 0; i < keyframes.length - 1; i++) {
    const a = keyframes[i];
    const b = keyframes[i + 1];
    if (time >= a.time && time <= b.time) {
      const t = easeInOutCubic((time - a.time) / (b.time - a.time));
      return lerp(a.value, b.value, t);
    }
  }
  return last.value;
}
