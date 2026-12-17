// Shared bridge between the WebGL scene and the DOM tracking overlay.
// The scene writes projected screen positions here every frame; the overlay
// reads them in its own requestAnimationFrame loop.

export interface TrackedPoint {
  x: number;
  y: number;
  active: boolean;
  label: string;
}

export const TRACK_LABELS = [
  "σ(z) 0.97",
  "Vₘ 0.82",
  "Σwᵢxᵢ 0.91",
  "y 0.88",
  "∂L/∂w 0.93",
  "z 0.76",
  "Δ 0.41",
  "λ 1.02",
  "b −0.18",
  "w₁ 0.55",
  "w₂ −0.31",
  "∇ 0.67",
  "ε 0.004",
  "η 0.01",
  "μ 0.23",
];

export const motionTracker: {
  visible: boolean;
  points: TrackedPoint[];
} = {
  visible: true,
  points: TRACK_LABELS.map((label) => ({
    x: 0,
    y: 0,
    active: false,
    label,
  })),
};
