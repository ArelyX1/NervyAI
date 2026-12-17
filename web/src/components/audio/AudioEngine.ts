export type AudioEngine = {
  context: AudioContext;
  analyser: AnalyserNode;
  audio: HTMLAudioElement;
  /** Call on user gesture. */
  ensureRunning: () => Promise<void>;
  toggle: () => Promise<void>;
  play: () => Promise<void>;
  pause: () => void;
  isPlaying: () => boolean;
  dispose: () => void;
};

export function createAudioEngine(opts: {
  src: string;
  fftSize?: number;
  smoothingTimeConstant?: number;
  loop?: boolean;
  volume?: number;
}): AudioEngine {
  const audio = new Audio(opts.src);
  audio.preload = "auto";
  audio.loop = opts.loop ?? true;
  audio.crossOrigin = "anonymous";
  audio.volume = opts.volume ?? 0.85;

  const context = new (window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext)();
  const analyser = context.createAnalyser();
  analyser.fftSize = opts.fftSize ?? 2048;
  analyser.smoothingTimeConstant = opts.smoothingTimeConstant ?? 0.65;

  const source = context.createMediaElementSource(audio);
  source.connect(analyser);
  analyser.connect(context.destination);

  const ensureRunning = async () => {
    if (context.state !== "running") await context.resume();
  };

  const play = async () => {
    await ensureRunning();
    await audio.play();
  };

  const pause = () => {
    audio.pause();
  };

  const toggle = async () => {
    if (audio.paused) await play();
    else pause();
  };

  return {
    context,
    analyser,
    audio,
    ensureRunning,
    toggle,
    play,
    pause,
    isPlaying: () => !audio.paused,
    dispose: () => {
      audio.pause();
      audio.src = "";
      source.disconnect();
      analyser.disconnect();
      void context.close();
    },
  };
}
