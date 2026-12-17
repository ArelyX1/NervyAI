import * as THREE from "three";

// Ordered from densest to lightest. The shader maps darkness to the first
// glyphs, so the brain's silhouette becomes a wall of chunky pop letters.
export const ASCII_GLYPHS = "@#&%MWN8$ERY*VAI+=~-:. ";

const FONT_STACKS = [
  '900 {size}px "DejaVu Sans", "Liberation Sans", Arial, sans-serif',
  'italic 900 {size}px "DejaVu Serif", "Liberation Serif", Georgia, serif',
  '700 {size}px "DejaVu Sans Mono", "Liberation Mono", monospace',
];

export function createAsciiAtlas(cellSize = 64): {
  texture: THREE.CanvasTexture;
  count: number;
} {
  const count = ASCII_GLYPHS.length;
  const canvas = document.createElement("canvas");
  canvas.width = cellSize * count;
  canvas.height = cellSize;

  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#ffffff";

  for (let i = 0; i < count; i++) {
    const glyph = ASCII_GLYPHS[i];
    if (glyph === " ") continue;
    // Ransom-note mix of sans, serif and mono for the pop-art texture.
    ctx.font = FONT_STACKS[i % FONT_STACKS.length].replace(
      "{size}",
      String(Math.round(cellSize * 0.78))
    );
    ctx.fillText(
      glyph,
      i * cellSize + cellSize / 2,
      cellSize / 2 + cellSize * 0.03
    );
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;

  return { texture, count };
}
