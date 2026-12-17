// Pure, seeded generation of the neural field. No React, no Three.js here.
// Keeping this separate makes the layout reproducible and easy to tune.

export type Vec3 = [number, number, number];

export interface Neuron {
  position: Vec3;
  phase: number;
}

export interface Synapse {
  a: number;
  b: number;
  // Control point of the quadratic curve used to draw / animate this synapse.
  control: Vec3;
}

export interface Pulse {
  synapse: number;
  t: number;
  speed: number;
}

export interface NeuralField {
  neurons: Neuron[];
  synapses: Synapse[];
  pulses: Pulse[];
}

interface FieldOptions {
  seed?: number;
  width?: number;
  height?: number;
  minDistance?: number;
  maxLinks?: number;
  maxLinkDistance?: number;
  longLinkChance?: number;
  pulseCount?: number;
  depth?: number;
}

// Small deterministic PRNG (mulberry32).
function createRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Bridson's Poisson-disk sampling: even spacing, no clumps, no bald spots.
function poissonDisk(
  random: () => number,
  width: number,
  height: number,
  minDistance: number
): Array<[number, number]> {
  const cell = minDistance / Math.SQRT2;
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const grid = new Int32Array(cols * rows).fill(-1);
  const points: Array<[number, number]> = [];
  const active: number[] = [];

  const addPoint = (x: number, y: number) => {
    const index = points.length;
    points.push([x, y]);
    active.push(index);
    const gx = Math.floor((x + width / 2) / cell);
    const gy = Math.floor((y + height / 2) / cell);
    grid[gy * cols + gx] = index;
  };

  addPoint((random() - 0.5) * width, (random() - 0.5) * height);

  const isValid = (x: number, y: number): boolean => {
    if (
      x < -width / 2 ||
      x >= width / 2 ||
      y < -height / 2 ||
      y >= height / 2
    ) {
      return false;
    }
    const gx = Math.floor((x + width / 2) / cell);
    const gy = Math.floor((y + height / 2) / cell);
    for (let yy = Math.max(gy - 2, 0); yy <= Math.min(gy + 2, rows - 1); yy++) {
      for (let xx = Math.max(gx - 2, 0); xx <= Math.min(gx + 2, cols - 1); xx++) {
        const other = grid[yy * cols + xx];
        if (other === -1) continue;
        const [ox, oy] = points[other];
        const dx = x - ox;
        const dy = y - oy;
        if (dx * dx + dy * dy < minDistance * minDistance) return false;
      }
    }
    return true;
  };

  while (active.length > 0) {
    const activeIndex = Math.floor(random() * active.length);
    const [px, py] = points[active[activeIndex]];
    let placed = false;

    for (let attempt = 0; attempt < 24; attempt++) {
      const angle = random() * Math.PI * 2;
      const radius = minDistance * (1 + random());
      const x = px + Math.cos(angle) * radius;
      const y = py + Math.sin(angle) * radius;
      if (isValid(x, y)) {
        addPoint(x, y);
        placed = true;
        break;
      }
    }

    if (!placed) {
      active.splice(activeIndex, 1);
    }
  }

  return points;
}

export function createNeuralField(options: FieldOptions = {}): NeuralField {
  const {
    seed = 0x51a7e,
    width = 48,
    height = 30,
    minDistance = 3.2,
    maxLinks = 3,
    maxLinkDistance = 8.5,
    longLinkChance = 0.14,
    pulseCount = 26,
    depth = 2.4,
  } = options;

  const random = createRandom(seed);
  const disk = poissonDisk(random, width, height, minDistance);

  const neurons: Neuron[] = disk.map(([x, y]) => ({
    position: [x, y, (random() - 0.5) * depth],
    phase: random() * Math.PI * 2,
  }));

  const synapseKeys = new Set<string>();
  const synapses: Synapse[] = [];

  const addSynapse = (a: number, b: number) => {
    if (a === b) return;
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (synapseKeys.has(key)) return;
    synapseKeys.add(key);

    const [ax, ay, az] = neurons[a].position;
    const [bx, by, bz] = neurons[b].position;
    // Slight perpendicular bow so the connections feel organic, not like a grid.
    const dx = bx - ax;
    const dy = by - ay;
    const length = Math.hypot(dx, dy) || 1;
    const bow = (random() - 0.5) * Math.min(1.1, length * 0.22);
    synapses.push({
      a,
      b,
      control: [
        (ax + bx) / 2 + (-dy / length) * bow,
        (ay + by) / 2 + (dx / length) * bow,
        (az + bz) / 2 + (random() - 0.5) * 0.6,
      ],
    });
  };

  neurons.forEach((neuron, i) => {
    const distances = neurons
      .map((other, j) => ({ j, d: distance(neuron.position, other.position) }))
      .filter(({ j }) => j !== i)
      .sort((a, b) => a.d - b.d);

    const links = 2 + (random() < 0.5 ? 1 : 0);
    for (let k = 0; k < Math.min(links, maxLinks); k++) {
      const candidate = distances[k];
      if (candidate && candidate.d <= maxLinkDistance) {
        addSynapse(i, candidate.j);
      }
    }

    // Occasional long dendrite gives the field its gothic, cathedral-like depth.
    if (random() < longLinkChance) {
      const far = distances.find(
        ({ d }) => d > maxLinkDistance && d < maxLinkDistance * 1.8
      );
      if (far) addSynapse(i, far.j);
    }
  });

  const pulses: Pulse[] =
    synapses.length === 0
      ? []
      : Array.from({ length: pulseCount }, () => ({
          synapse: Math.floor(random() * synapses.length),
          t: random(),
          speed: 0.035 + random() * 0.075,
        }));

  return { neurons, synapses, pulses };
}

function distance(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// Samples a synapse's quadratic curve into line-segment pairs.
export function buildSynapseGeometry(synapses: Synapse[], neurons: Neuron[]) {
  const segments = 12;
  const positions = new Float32Array(synapses.length * segments * 6);
  const colors = new Float32Array(synapses.length * segments * 6);

  let offset = 0;
  synapses.forEach(({ a, b, control }) => {
    const pa = neurons[a].position;
    const pb = neurons[b].position;
    let prev = pointOnCurve(pa, control, pb, 0);

    for (let s = 1; s <= segments; s++) {
      const next = pointOnCurve(pa, control, pb, s / segments);
      positions[offset] = prev[0];
      positions[offset + 1] = prev[1];
      positions[offset + 2] = prev[2];
      positions[offset + 3] = next[0];
      positions[offset + 4] = next[1];
      positions[offset + 5] = next[2];

      // Brighter in the middle of the synapse, fading towards each neuron.
      const mid = 1 - Math.abs(s / segments - 0.5) * 2;
      const glow = 0.45 + mid * 0.55;
      colors[offset] = colors[offset + 3] = 0.74 * glow;
      colors[offset + 1] = colors[offset + 4] = 0.84 * glow;
      colors[offset + 2] = colors[offset + 5] = 0.77 * glow;

      offset += 6;
      prev = next;
    }
  });

  return { positions, colors };
}

export function pointOnCurve(a: Vec3, c: Vec3, b: Vec3, t: number): Vec3 {
  const mt = 1 - t;
  return [
    mt * mt * a[0] + 2 * mt * t * c[0] + t * t * b[0],
    mt * mt * a[1] + 2 * mt * t * c[1] + t * t * b[1],
    mt * mt * a[2] + 2 * mt * t * c[2] + t * t * b[2],
  ];
}
