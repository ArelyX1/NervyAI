import { useEffect, useRef, useState } from "react";

type Phase = "short" | "transition" | "full";

export interface NervyLogoProps {
  /** Path to short/initial logo image (white bg, black mark). */
  shortSrc?: string;
  /** Path to full logo image (white bg, black mark). */
  fullSrc?: string;
  /** Path to transition video (white/gray/black bg). */
  transitionSrc?: string;
  /** Delay before transition starts (ms). */
  delayMs?: number;
  className?: string;
  /** Accessible label. */
  alt?: string;
}

/**
 * Reusable NervyAI logo (no frame). 
 * - Renders white-bg black logos with transparent background.
 * - Plays a transition video between short and full logo.
 * - Transparency is computed from luminance (white => transparent, dark => opaque),
 *   so it works on top of any background without editing the source assets.
 */
export default function NervyLogo({
  shortSrc = "/logo/nervyai-logo-corto.jpeg",
  fullSrc = "/logo/nervyai-logo.jpeg",
  transitionSrc = "/logo/logo-animation.mp4",
  delayMs = 800,
  className = "",
  alt = "NervyAI",
}: NervyLogoProps) {
  const [phase, setPhase] = useState<Phase>("short");
  const [ready, setReady] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const shortImgRef = useRef<HTMLImageElement | null>(null);
  const fullImgRef = useRef<HTMLImageElement | null>(null);
  const rafRef = useRef<number>(0);
  const startedRef = useRef(false);

  // Preload images
  useEffect(() => {
    let cancelled = false;
    const load = (src: string) =>
      new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = src;
      });

    Promise.all([load(shortSrc), load(fullSrc)])
      .then(([s, f]) => {
        if (cancelled) return;
        shortImgRef.current = s;
        fullImgRef.current = f;
        setReady(true);
      })
      .catch(() => {
        // still show something; images may load later
        if (!cancelled) setReady(true);
      });

    return () => {
      cancelled = true;
    };
  }, [shortSrc, fullSrc]);

  // Draw helper: render source into canvas making bg transparent.
  // Handles both polarities (white bg / dark bg) for the transition video.
  const drawLumaKey = (source: CanvasImageSource, sw: number, sh: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const size = 512; // internal resolution; CSS scales it
    if (canvas.width !== size || canvas.height !== size) {
      canvas.width = size;
      canvas.height = size;
    }
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return;

    ctx.clearRect(0, 0, size, size);
    // cover-fit into square
    const scale = Math.max(size / sw, size / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    const dx = (size - dw) / 2;
    const dy = (size - dh) / 2;
    ctx.drawImage(source, dx, dy, dw, dh);

    const img = ctx.getImageData(0, 0, size, size);
    const d = img.data;

    // Sample corners to estimate background luminance (handles inverted frames).
    const corners = [0, (size - 1) * 4, (size * (size - 1)) * 4, (size * size - 1) * 4];
    let bg = 0;
    for (const c of corners) bg += 0.299 * d[c] + 0.587 * d[c + 1] + 0.114 * d[c + 2];
    bg /= corners.length;
    const bgIsLight = bg >= 128;

    for (let i = 0; i < d.length; i += 4) {
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;

      let alpha: number;
      if (bgIsLight) {
        // white/light bg -> transparent, dark mark -> opaque
        if (luma >= 245) alpha = 0;
        else if (luma <= 35) alpha = 255;
        else alpha = Math.round(255 * (1 - (luma - 35) / (245 - 35)));
        // render mark as dark ink (consistent on light paper background)
        d[i] = Math.min(r, 40);
        d[i + 1] = Math.min(g, 40);
        d[i + 2] = Math.min(b, 40);
      } else {
        // dark/black bg -> transparent, light mark -> opaque.
        // Keep the mark dark too so it stays readable on the light page bg.
        if (luma <= 20) alpha = 0;
        else if (luma >= 220) alpha = 255;
        else alpha = Math.round(255 * ((luma - 20) / (220 - 20)));
        d[i] = 24;
        d[i + 1] = 36;
        d[i + 2] = 28;
      }
      d[i + 3] = alpha;
    }
    ctx.putImageData(img, 0, 0);
  };

  const drawImagePhase = (which: "short" | "full") => {
    const img = which === "short" ? shortImgRef.current : fullImgRef.current;
    if (!img) return;
    drawLumaKey(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
  };

  // Draw current static phase
  useEffect(() => {
    if (!ready) return;
    if (phase === "short") drawImagePhase("short");
    if (phase === "full") drawImagePhase("full");
  }, [ready, phase]);

  // Start transition after boot completes (so it doesn't play while hidden).
  useEffect(() => {
    if (!ready || startedRef.current) return;

    const start = () => {
      if (startedRef.current) return;
      startedRef.current = true;
      window.setTimeout(() => {
        const video = videoRef.current;
        if (!video) {
          setPhase("full");
          return;
        }
        const play = async () => {
          try {
            // make sure browser has a frame to render
            if (video.readyState < 2) {
              await new Promise<void>((resolve, reject) => {
                const onReady = () => { cleanup(); resolve(); };
                const onErr = () => { cleanup(); reject(new Error("video load error")); };
                const cleanup = () => {
                  video.removeEventListener("loadeddata", onReady);
                  video.removeEventListener("error", onErr);
                };
                video.addEventListener("loadeddata", onReady, { once: true });
                video.addEventListener("error", onErr, { once: true });
                video.load();
              });
            }
            setPhase("transition");
            video.currentTime = 0;
            await video.play();
          } catch {
            // autoplay/codec issue: fall back to final logo
            setPhase("full");
          }
        };
        void play();
      }, delayMs);
    };

    const stage = document.querySelector(".stage");
    if (stage?.classList.contains("booted")) {
      start();
      return;
    }

    // Start only after boot window is actually removed (window becomes visible).
    window.addEventListener("nervy:boot-window-removed", start, { once: true });
    return () => {
      window.removeEventListener("nervy:boot-window-removed", start);
    };
  }, [ready, delayMs]);

  // Render video frames to canvas while transitioning
  useEffect(() => {
    if (phase !== "transition") return;
    const video = videoRef.current;
    if (!video) return;
    let stopped = false;

    const drawFrame = () => {
      if (stopped) return;
      if (video.readyState >= 2) {
        const vw = video.videoWidth || 1080;
        const vh = video.videoHeight || 1080;
        drawLumaKey(video, vw, vh);
      }
      if (!video.ended && !video.paused) {
        rafRef.current = requestAnimationFrame(drawFrame);
      }
    };

    const onPlay = () => {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(drawFrame);
    };
    const onEnded = () => {
      // draw last frame then switch to final static logo
      if (video.readyState >= 2) {
        drawLumaKey(video, video.videoWidth || 1080, video.videoHeight || 1080);
      }
      cancelAnimationFrame(rafRef.current);
      setPhase("full");
    };
    const onError = () => {
      cancelAnimationFrame(rafRef.current);
      setPhase("full");
    };

    video.addEventListener("play", onPlay);
    video.addEventListener("ended", onEnded);
    video.addEventListener("error", onError);

    // if already playing
    if (!video.paused && !video.ended) onPlay();
    // if it ended before listeners attached
    if (video.ended) onEnded();

    const safety = window.setTimeout(() => {
      if (!stopped) setPhase("full");
    }, 8000);

    return () => {
      stopped = true;
      window.clearTimeout(safety);
      cancelAnimationFrame(rafRef.current);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("error", onError);
    };
  }, [phase]);

  return (
    <div
      className={`nervy-logo ${className}`.trim()}
      role="img"
      aria-label={alt}
      style={{ width: "100%", height: "100%", display: "grid", placeItems: "center" }}
    >
      <canvas
        ref={canvasRef}
        style={{
          width: "100%",
          height: "100%",
          objectFit: "contain",
          display: "block",
        }}
      />
      {/* Hidden video source used as frame source for the canvas */}
      <video
        ref={videoRef}
        src={transitionSrc}
        muted
        playsInline
        preload="auto"
        onError={() => setPhase("full")}
        style={{ position: "absolute", width: 1, height: 1, opacity: 0, pointerEvents: "none" }}
      />
    </div>
  );
}
