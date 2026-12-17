import { useEffect, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useProgress } from "@react-three/drei";

import { signalBootReady } from "./boot";
import { markBootReady } from "./timeline";

// Minimum time to show the boot log so it's readable.
const MIN_BOOT_MS = 4500;

// Bridges Drei's loading manager to the DOM boot window. It only reports
// progress; the DOM owns the handoff and emits `nervy:boot-complete` when the
// boot window is actually gone. Only then do we start the main timeline.
export default function BootLoader() {
  const { active, progress, loaded, total } = useProgress();
  const last = useRef(-1);
  const start = useRef<number | null>(null);
  const completeRequested = useRef(false);
  const started = useRef(false);

  const emit = (pct: number) => {
    const p = Math.max(0, Math.min(100, pct));
    const rounded = Math.floor(p);
    if (rounded === last.current) return;
    last.current = rounded;
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("nervy:boot-progress", {
          detail: { progress: p, loaded, total, active },
        })
      );
    }
  };

  useEffect(() => {
    const onComplete = () => {
      completeRequested.current = true;
    };
    window.addEventListener("nervy:boot-complete", onComplete);
    return () => window.removeEventListener("nervy:boot-complete", onComplete);
  }, []);

  useFrame((state) => {
    if (start.current === null) start.current = performance.now();
    const elapsedMs = performance.now() - start.current;

    // DOM finished closing the boot window -> start the experience now.
    if (completeRequested.current) {
      if (!started.current) {
        started.current = true;
        markBootReady(state.clock.elapsedTime);
        signalBootReady();
      }
      return;
    }

    const realDone =
      !active &&
      (total === 0 || (loaded > 0 && loaded === total) || progress >= 100);

    // Never show 100 until both real load is done and minimum time passed.
    if (realDone && elapsedMs >= MIN_BOOT_MS) {
      emit(100);
      return;
    }

    const timePct = Math.min(99, (elapsedMs / MIN_BOOT_MS) * 100);
    const realPct = total === 0 ? (active ? 30 : 100) : progress;
    const display = realDone
      ? Math.min(99, timePct)
      : Math.min(99, timePct * 0.72 + Math.min(realPct, 100) * 0.28);
    emit(Math.max(0, Math.min(99, display)));
  });

  // Fallback: if nothing ever loads through the manager, don't hang forever.
  // This only completes the loader; the DOM still sends the start signal.
  useEffect(() => {
    const id = window.setTimeout(() => emit(100), 9000);
    return () => window.clearTimeout(id);
  }, []);

  return null;
}
