import { useEffect, useRef, useState } from "react";

import { createAudioEngine, type AudioEngine } from "../audio/AudioEngine";

export type MusicOscilloscopeProps = {
  src: string;
  className?: string;
  /** line color */
  color?: string;
  /** background transparent */
};

/**
 * Modular music-reactive oscilloscope: waveform + Lissajous (XY) figure.
 * Fills its container and adapts to size. Uses Web Audio AnalyserNode.
 */
export default function MusicOscilloscope({
  src,
  className = "",
  color = "#7fd08a",
}: MusicOscilloscopeProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<AudioEngine | null>(null);
  const rafRef = useRef<number>(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ensureEngine = () => {
    if (engineRef.current) return engineRef.current;
    const engine = createAudioEngine({
      src,
      fftSize: 2048,
      smoothingTimeConstant: 0.6,
      loop: true,
      volume: 0.8,
    });
    engineRef.current = engine;
    engine.audio.addEventListener("play", () => setPlaying(true));
    engine.audio.addEventListener("pause", () => setPlaying(false));
    engine.audio.addEventListener("ended", () => setPlaying(false));
    return engine;
  };

  useEffect(() => {
    return () => {
      cancelAnimationFrame(rafRef.current);
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  const toggle = async () => {
    setError(null);
    try {
      const e = ensureEngine();
      await e.toggle();
    } catch (err) {
      console.warn(err);
      setError("audio blocked");
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(1, Math.floor(wrap.clientWidth * dpr));
      const h = Math.max(1, Math.floor(wrap.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };

    const ro = new ResizeObserver(resize);
    ro.observe(wrap);
    resize();

    let timeData: Uint8Array<ArrayBuffer> | null = null;
    let freqData: Uint8Array<ArrayBuffer> | null = null;

    const draw = () => {
      resize();
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const engine = engineRef.current;
      const analyser = engine?.analyser ?? null;
      if (analyser) {
        if (!timeData || timeData.length !== analyser.fftSize) {
          timeData = new Uint8Array(analyser.fftSize);
          freqData = new Uint8Array(analyser.frequencyBinCount);
        }
        analyser.getByteTimeDomainData(timeData);
        analyser.getByteFrequencyData(freqData!);
      }

      // Layout: waveform on top, Lissajous below (or side by side if wide)
      const pad = Math.max(8, Math.floor(w * 0.02));
      const gap = Math.max(8, Math.floor(h * 0.03));
      const wide = w > h * 1.35;
      let waveRect: [number, number, number, number];
      let lissRect: [number, number, number, number];
      if (wide) {
        const lw = Math.floor((w - pad * 3) * 0.58);
        const rw = w - pad * 3 - lw;
        waveRect = [pad, pad, lw, h - pad * 2];
        lissRect = [pad * 2 + lw, pad, rw, h - pad * 2];
      } else {
        const th = Math.floor((h - pad * 3 - gap) * 0.52);
        const bh = h - pad * 3 - gap - th;
        waveRect = [pad, pad, w - pad * 2, th];
        lissRect = [pad, pad * 2 + th + gap, w - pad * 2, bh];
      }

      // subtle frame
      ctx.strokeStyle = "rgba(120, 160, 120, 0.18)";
      ctx.lineWidth = 1;
      for (const [x, y, rw, rh] of [waveRect, lissRect]) {
        ctx.strokeRect(x + 0.5, y + 0.5, rw - 1, rh - 1);
      }

      // labels
      ctx.fillStyle = "rgba(160, 200, 160, 0.55)";
      ctx.font = `${Math.max(9, Math.floor(h * 0.035))}px VT323, monospace`;
      ctx.fillText("WAVEFORM", waveRect[0] + 6, waveRect[1] + 14);
      ctx.fillText("LISSAJOUS XY", lissRect[0] + 6, lissRect[1] + 14);

      const drawWave = () => {
        const [x, y, rw, rh] = waveRect;
        const mid = y + rh / 2;
        // center line
        ctx.strokeStyle = "rgba(120, 170, 120, 0.12)";
        ctx.beginPath();
        ctx.moveTo(x, mid);
        ctx.lineTo(x + rw, mid);
        ctx.stroke();

        if (!timeData) {
          // idle flat line
          ctx.strokeStyle = "rgba(127, 208, 138, 0.35)";
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(x + 2, mid);
          ctx.lineTo(x + rw - 2, mid);
          ctx.stroke();
          return;
        }

        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1.2, w * 0.0012);
        ctx.shadowColor = "rgba(127, 208, 138, 0.35)";
        ctx.shadowBlur = 6;
        ctx.beginPath();
        const slice = rw / timeData.length;
        for (let i = 0; i < timeData.length; i++) {
          const v = timeData[i] / 255;
          const yy = y + 8 + (v * (rh - 16));
          const xx = x + i * slice;
          if (i === 0) ctx.moveTo(xx, yy);
          else ctx.lineTo(xx, yy);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
      };

      const drawLissajous = () => {
        const [x, y, rw, rh] = lissRect;
        const cx = x + rw / 2;
        const cy = y + rh / 2;
        const r = Math.min(rw, rh) * 0.42;

        // axes
        ctx.strokeStyle = "rgba(120, 170, 120, 0.10)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(cx - r, cy);
        ctx.lineTo(cx + r, cy);
        ctx.moveTo(cx, cy - r);
        ctx.lineTo(cx, cy + r);
        ctx.stroke();

        if (!timeData) {
          ctx.strokeStyle = "rgba(127, 208, 138, 0.25)";
          ctx.beginPath();
          ctx.arc(cx, cy, r * 0.35, 0, Math.PI * 2);
          ctx.stroke();
          return;
        }

        // Build XY: use timeData as X and a phase-shifted copy as Y.
        // (True stereo would need channel splitter; this gives a stable musical figure.)
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1, w * 0.0009);
        ctx.shadowColor = "rgba(127, 208, 138, 0.28)";
        ctx.shadowBlur = 5;
        ctx.beginPath();
        const phase = Math.floor(timeData.length * 0.12); // phase offset for figure
        const n = Math.min(700, timeData.length - phase);
        for (let i = 0; i < n; i++) {
          const sx = (timeData[i] - 128) / 128;
          const sy = (timeData[i + phase] - 128) / 128;
          const px = cx + sx * r;
          const py = cy + sy * r;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
      };

      drawWave();
      drawLissajous();

      // tiny status
      ctx.fillStyle = "rgba(160, 200, 160, 0.35)";
      ctx.font = `${Math.max(9, Math.floor(h * 0.03))}px VT323, monospace`;
      const label = engineRef.current?.isPlaying() ? "LIVE" : "IDLE";
      ctx.fillText(label, w - pad - ctx.measureText(label).width, h - 8);

      rafRef.current = requestAnimationFrame(draw);
    };

    rafRef.current = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(rafRef.current);
      ro.disconnect();
    };
  }, [color]);

  return (
    <div
      ref={wrapRef}
      className={`music-oscilloscope ${className}`.trim()}
      style={{ width: "100%", height: "100%", position: "relative", background: "transparent" }}
    >
      <canvas
        ref={canvasRef}
        style={{ width: "100%", height: "100%", display: "block" }}
      />
      <button
        type="button"
        onPointerDown={(e) => { e.stopPropagation(); }}
        onClick={(e) => { e.stopPropagation(); void toggle(); }}
        aria-label={playing ? "Pause music" : "Play music"}
        style={{
          position: "absolute",
          left: 8,
          bottom: 8,
          zIndex: 20,
          pointerEvents: "auto",
          fontFamily: "var(--pixel, monospace)",
          fontSize: 13,
          lineHeight: 1,
          padding: "5px 8px",
          color: "#d8e6d2",
          background: "rgba(20, 30, 22, 0.72)",
          border: "1px solid rgba(140, 170, 140, 0.45)",
          cursor: "pointer",
          letterSpacing: "0.5px",
          backdropFilter: "blur(2px)",
        }}
      >
        {playing ? "■ STOP" : "▶ PLAY"}
      </button>
      {error && (
        <div
          style={{
            position: "absolute",
            right: 8,
            bottom: 10,
            fontFamily: "var(--pixel, monospace)",
            fontSize: 12,
            color: "#e8a0a0",
            pointerEvents: "none",
          }}
        >
          {error}
        </div>
      )}
    </div>
  );
}
