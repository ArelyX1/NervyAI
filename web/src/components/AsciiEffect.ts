import { Effect } from "postprocessing";
import * as THREE from "three";

const fragmentShader = /* glsl */ `
  uniform sampler2D uAtlas;
  uniform float uGlyphCount;
  uniform float uCellSize;
  uniform float uMix;
  uniform float uTime;
  uniform vec3 uInk;
  uniform vec3 uInkAlt;
  uniform vec3 uPaper;
  uniform vec2 uResolution;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  vec2 rotateCell(vec2 p, float turns) {
    float a = turns * 1.57079632679;
    float c = cos(a);
    float s = sin(a);
    p -= 0.5;
    p = mat2(c, -s, s, c) * p;
    return p + 0.5;
  }

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    if (uMix <= 0.001) {
      outputColor = inputColor;
      return;
    }

    vec2 frag = uv * uResolution;
    vec2 cell = floor(frag / uCellSize);
    vec2 cellCenter = (cell + 0.5) * uCellSize;
    vec2 cellUv = cellCenter / uResolution;

    vec3 scene = texture2D(inputBuffer, cellUv).rgb;
    float lum = dot(scene, vec3(0.299, 0.587, 0.114));
    // Contrast stretch: paper stays paper, the brain becomes dense glyphs.
    float v = pow(clamp((lum - 0.12) / 0.76, 0.0, 1.0), 0.85);

    float r = hash21(cell);
    float jitter = (r - 0.5) * 0.9;
    float idx = clamp(floor(v * (uGlyphCount - 1.0) + 0.5 + jitter), 0.0, uGlyphCount - 1.0);

    vec2 local = fract(frag / uCellSize);
    // Ransom-note rotation and tiny offsets so the grid never feels mechanical.
    local = rotateCell(local, floor(r * 4.0));
    local += (vec2(hash21(cell + 7.1), hash21(cell + 3.7)) - 0.5) * 0.08;
    local = clamp(local, 0.0, 1.0);

    vec4 glyph = texture2D(
      uAtlas,
      vec2((idx + local.x) / uGlyphCount, local.y)
    );

    vec3 glyphColor = mix(uInk, uInkAlt, pow(r, 2.0));
    vec3 ascii = mix(uPaper, glyphColor, glyph.a);

    // A whisper of animated grain keeps the paper alive.
    float grain = hash21(frag + uTime * 60.0) - 0.5;
    ascii += grain * 0.012;

    outputColor = vec4(mix(inputColor.rgb, ascii, uMix), 1.0);
  }
`;

export class AsciiEffect extends Effect {
  constructor(atlas: THREE.Texture, glyphCount: number) {
    super("AsciiEffect", fragmentShader, {
      uniforms: new Map<string, THREE.Uniform>([
        ["uAtlas", new THREE.Uniform(atlas)],
        ["uGlyphCount", new THREE.Uniform(glyphCount)],
        ["uCellSize", new THREE.Uniform(16)],
        ["uMix", new THREE.Uniform(1)],
        ["uTime", new THREE.Uniform(0)],
        ["uInk", new THREE.Uniform(new THREE.Color("#16251a"))],
        ["uInkAlt", new THREE.Uniform(new THREE.Color("#3a5341"))],
        ["uPaper", new THREE.Uniform(new THREE.Color("#f1f2e8"))],
        [
          "uResolution",
          new THREE.Uniform(new THREE.Vector2(1, 1)),
        ],
      ]),
    });
  }

  setMix(value: number) {
    this.uniforms.get("uMix")!.value = value;
  }

  update(
    renderer: THREE.WebGLRenderer,
    _inputBuffer: THREE.WebGLRenderTarget,
    deltaTime: number
  ) {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    this.uniforms.get("uResolution")!.value.copy(size);
    this.uniforms.get("uTime")!.value += deltaTime;
    const dpr = renderer.getPixelRatio();
    this.uniforms.get("uCellSize")!.value = Math.max(9, 11 * dpr);
  }
}
