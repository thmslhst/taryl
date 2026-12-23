import { clamp } from '../../core/math.ts';
import { boxBlur, components, largestSolid, signedDistance, traceOutline } from './raster.ts';

// Finds the things that stand out in a close-up: a stone, a patch of moss, a hole.
//  1. The photo is cut into about 1,900 small patches of even color (SLIC superpixels).
//  2. The two most similar neighbors are merged, again and again, until one is left. Every
//     patch made on the way is a possible shape, from a leaf to half the photo.
//  3. Each one gets a score: how sharply its edge separates it from what's around, how even it
//     is inside, how compact. The best ones that don't repeat each other are kept.
//  4. Their edges are redrawn at a finer scale, from the colors inside and just outside.

/** Points in a shape's outline. */
export const OUTLINE_POINTS = 256;
/** At most this many shapes are found. */
export const MAX_SHAPES = 24;

export interface Shape {
  /** 1 inside, 0 outside, for every pixel of the recognized image */
  mask: Uint8Array;
  /** x, y, x, y… from 0 to 1 across the photo */
  outline: Float32Array;
  /** bounding box, from 0 to 1 across the photo */
  box: { x0: number; y0: number; x1: number; y1: number };
  /** part of the photo it covers, from 0 to 1 */
  area: number;
}
export interface Recognized {
  width: number; height: number;
  /** best first */
  shapes: Shape[];
}

const PATCH = 8;                          // px between patches, at half size
const SMALLEST = 0.006, LARGEST = 0.42;   // part of the photo a shape can cover
const LOWEST_SCORE = 0.05;                // plain, noisy or blurred pictures stay near 0; real shapes start around 0.1

export function recognize(rgba: Uint8ClampedArray, width: number, height: number): Recognized {
  const lab = toLab(rgba, width, height);
  const w = width >> 1, h = height >> 1;
  const half = lab.map(c => boxBlur(halve(c, width, w, h), w, h, 1));
  const patches = cutPatches(half, w, h);
  const tree = mergePatches(patches, w, h);

  const candidates = scoreAll(tree, patches, w, h).filter(c => c.score > LOWEST_SCORE).sort((a, b) => b.score - a.score).slice(0, 4 * MAX_SHAPES);
  const kept: Set<number>[] = [], shapes: Shape[] = [];
  for (const { leaves } of candidates) {
    if (shapes.length === MAX_SHAPES) break;
    const own = new Set(leaves);
    if (kept.some(other => overlap(own, other, patches.size) > 0.55)) continue;
    const shape = refine(own, patches.label, lab, width, height, w, h);
    if (!shape) continue;
    kept.push(own); shapes.push(shape);
  }
  return { width, height, shapes };
}

// ---------- color ----------
/** CIE Lab: distances between colors match how different they look. */
function toLab(rgba: Uint8ClampedArray, w: number, h: number): Float32Array[] {
  const linear = Float32Array.from({ length: 256 }, (_, i) => (i /= 255) <= 0.04045 ? i / 12.92 : ((i + 0.055) / 1.055) ** 2.4);
  const f = (v: number) => v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116;
  const L = new Float32Array(w * h), A = new Float32Array(w * h), B = new Float32Array(w * h);
  for (let i = 0; i < L.length; i++) {
    const r = linear[rgba[4 * i]], g = linear[rgba[4 * i + 1]], b = linear[rgba[4 * i + 2]];
    const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
    const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
    L[i] = 116 * y - 16; A[i] = 500 * (x - y); B[i] = 200 * (y - z);
  }
  return [L, A, B];
}

function halve(src: Float32Array, srcW: number, w: number, h: number): Float32Array {
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = 2 * y * srcW + 2 * x;
    out[y * w + x] = (src[i] + src[i + 1] + src[i + srcW] + src[i + srcW + 1]) / 4;
  }
  return out;
}

// ---------- 1. patches ----------
interface Patches {
  /** which patch each pixel is in */
  label: Int32Array;
  count: number;
  size: Float64Array;
  /** L, a, b and roughness of each patch, weighted so that distances between them are comparable */
  features: Float64Array[];
}
const FEATURES = 4;

function cutPatches(lab: Float32Array[], w: number, h: number): Patches {
  const [L, A, B] = lab, S = PATCH, cols = Math.round(w / S), rows = Math.round(h / S), k = cols * rows;
  const cx = new Float64Array(k), cy = new Float64Array(k), cl = new Float64Array(k), ca = new Float64Array(k), cb = new Float64Array(k);
  for (let i = 0; i < k; i++) {
    cx[i] = (i % cols + 0.5) * w / cols; cy[i] = (Math.floor(i / cols) + 0.5) * h / rows;
    const p = Math.floor(cy[i]) * w + Math.floor(cx[i]);
    cl[i] = L[p]; ca[i] = A[p]; cb[i] = B[p];
  }
  const near = new Float32Array(w * h), rough = new Int32Array(w * h), spatial = (11 / S) ** 2;
  for (let pass = 0; pass < 6; pass++) {
    near.fill(Infinity);
    for (let i = 0; i < k; i++) {
      const x0 = Math.max(0, Math.floor(cx[i] - S * 1.6)), x1 = Math.min(w, Math.ceil(cx[i] + S * 1.6));
      const y0 = Math.max(0, Math.floor(cy[i] - S * 1.6)), y1 = Math.min(h, Math.ceil(cy[i] + S * 1.6));
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const p = y * w + x;
        const d = (L[p] - cl[i]) ** 2 + (A[p] - ca[i]) ** 2 + (B[p] - cb[i]) ** 2 + spatial * ((x - cx[i]) ** 2 + (y - cy[i]) ** 2);
        if (d < near[p]) { near[p] = d; rough[p] = i; }
      }
    }
    const n = new Float64Array(k);
    for (const c of [cx, cy, cl, ca, cb]) c.fill(0);
    for (let p = 0; p < rough.length; p++) {
      const i = rough[p];
      n[i]++; cx[i] += p % w; cy[i] += Math.floor(p / w); cl[i] += L[p]; ca[i] += A[p]; cb[i] += B[p];
    }
    for (let i = 0; i < k; i++) if (n[i]) { cx[i] /= n[i]; cy[i] /= n[i]; cl[i] /= n[i]; ca[i] /= n[i]; cb[i] /= n[i]; }
  }

  // a patch can come out in several pieces: each becomes its own, and crumbs join the piece before them
  const parts = components(rough, w, h), renamed = new Int32Array(parts.size.length).fill(-1);
  const label = new Int32Array(w * h);
  let count = 0;
  for (let p = 0; p < label.length; p++) {
    const part = parts.label[p];
    if (renamed[part] < 0) {
      const beside = p % w ? label[p - 1] : p >= w ? label[p - w] : -1;
      renamed[part] = parts.size[part] < S * S / 4 && beside >= 0 ? beside : count++;
    }
    label[p] = renamed[part];
  }

  const average = boxBlur(L, w, h, 4), deviation = boxBlur(L.map((v, i) => Math.abs(v - average[i])), w, h, 4);
  const size = new Float64Array(count), features = Array.from({ length: FEATURES }, () => new Float64Array(count));
  for (let p = 0; p < label.length; p++) {
    const i = label[p];
    size[i]++;
    features[0][i] += 0.75 * L[p]; features[1][i] += 1.3 * A[p]; features[2][i] += 1.3 * B[p]; features[3][i] += 1.5 * deviation[p];
  }
  for (const f of features) for (let i = 0; i < count; i++) f[i] /= size[i];
  return { label, count, size, features };
}

// ---------- 2. merging ----------
interface Region {
  /** patches it is made of */
  leaves: number[];
  size: number;
  /** length of its edge, the sides of the photo included */
  edge: number;
  /** the part of the edge that lies on the sides of the photo */
  onSide: number;
}
interface Tree { regions: Region[]; borders: { a: number; b: number; length: number }[] }

function mergePatches({ label, count, size, features }: Patches, w: number, h: number): Tree {
  const regions: Region[] = Array.from({ length: count }, (_, i) => ({ leaves: [i], size: size[i], edge: 0, onSide: 0 }));
  const mean = Array.from({ length: count }, (_, i) => features.map(f => f[i]));
  const beside: Map<number, number>[] = regions.map(() => new Map()); // neighbor → length of the border with it
  const touch = (a: number, b: number) => {
    if (a === b) return;
    beside[a].set(b, (beside[a].get(b) ?? 0) + 1); beside[b].set(a, (beside[b].get(a) ?? 0) + 1);
    regions[a].edge++; regions[b].edge++;
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = y * w + x, a = label[p];
    if (x + 1 < w) touch(a, label[p + 1]);
    if (y + 1 < h) touch(a, label[p + w]);
    const sides = +(x === 0) + +(x === w - 1) + +(y === 0) + +(y === h - 1);
    regions[a].edge += sides; regions[a].onSide += sides;
  }
  const borders = beside.flatMap((m, a) => [...m].filter(([b]) => b > a).map(([b, length]) => ({ a, b, length })));

  const queue = new Heap(), gone = new Uint8Array(2 * count);
  const consider = (a: number, b: number) => {
    const A = regions[a], B = regions[b], shared = beside[a].get(b)!;
    let d = 0;
    for (let f = 0; f < FEATURES; f++) d += (mean[a][f] - mean[b][f]) ** 2;
    // how much detail is lost by merging (Ward), less so for regions that fit snugly together
    const snug = shared / Math.min(A.edge, B.edge);
    queue.push((A.size * B.size / (A.size + B.size)) ** 0.75 * (d + 4) / (0.25 + snug), a, b);
  };
  for (const { a, b } of borders) consider(a, b);

  for (let top = queue.pop(); top; top = queue.pop()) {
    const [, a, b] = top;
    if (gone[a] || gone[b]) continue;
    const A = regions[a], B = regions[b], c = regions.length, shared = beside[a].get(b)!;
    regions.push({
      leaves: A.leaves.concat(B.leaves), size: A.size + B.size,
      edge: A.edge + B.edge - 2 * shared, onSide: A.onSide + B.onSide,
    });
    mean.push(mean[a].map((v, f) => (v * A.size + mean[b][f] * B.size) / (A.size + B.size)));
    gone[a] = gone[b] = 1;
    const around = new Map<number, number>();
    for (const old of [a, b]) for (const [n, length] of beside[old]) {
      if (n !== a && n !== b) around.set(n, (around.get(n) ?? 0) + length);
    }
    beside.push(around);
    for (const [n, length] of around) {
      beside[n].delete(a); beside[n].delete(b); beside[n].set(c, length);
      consider(c, n);
    }
  }
  return { regions, borders };
}

/** Gives back the entry with the lowest cost first. */
class Heap {
  #items: [cost: number, a: number, b: number][] = [];
  push(cost: number, a: number, b: number) {
    const items = this.#items, item: [number, number, number] = [cost, a, b];
    let i = items.length;
    items.push(item);
    while (i > 0) {
      const up = (i - 1) >> 1;
      if (items[up][0] <= cost) break;
      items[i] = items[up]; i = up;
    }
    items[i] = item;
  }
  pop() {
    const items = this.#items, top = items[0], last = items.pop();
    if (!last || !items.length) return top;
    let i = 0;
    for (;;) {
      let down = 2 * i + 1;
      if (down >= items.length) break;
      if (down + 1 < items.length && items[down + 1][0] < items[down][0]) down++;
      if (items[down][0] >= last[0]) break;
      items[i] = items[down]; i = down;
    }
    items[i] = last;
    return top;
  }
}

// ---------- 3. scores ----------
function scoreAll({ regions, borders }: Tree, { count, features, size }: Patches, w: number, h: number) {
  const total = w * h, photoMean = features.map(f => f.reduce((s, v, i) => s + v * size[i], 0) / total);
  const difference = borders.map(({ a, b }) => Math.sqrt(features.reduce((s, f) => s + (f[a] - f[b]) ** 2, 0)));
  const bordersOf: number[][] = Array.from({ length: count }, () => []);
  borders.forEach(({ a, b }, i) => { bordersOf[a].push(i); bordersOf[b].push(i); });
  const mine = new Int32Array(count).fill(-1);

  const scored: { leaves: number[]; score: number }[] = [];
  regions.forEach((region, id) => {
    const area = region.size / total;
    if (id < count || area < SMALLEST || area > LARGEST) return;
    for (const leaf of region.leaves) mine[leaf] = id;
    let edge = 0, edgeLength = 0, clear = 0, inner = 0, innerLength = 0;
    for (const leaf of region.leaves) for (const i of bordersOf[leaf]) {
      const { a, b, length } = borders[i];
      if (mine[a] === mine[b]) { inner += difference[i] * length; innerLength += length; } // counted twice, both times
      else {
        edge += Math.min(difference[i], 45) * length; edgeLength += length;
        clear += clamp((difference[i] - 6) / 12, 0, 1) * length;
      }
    }
    if (!edgeLength) return;
    const contrast = edge / edgeLength, evenness = contrast / (inner / Math.max(1, innerLength) + 5);
    const unusual = Math.sqrt(features.reduce((s, f, k) => {
      const mean = region.leaves.reduce((m, leaf) => m + f[leaf] * size[leaf], 0) / region.size;
      return s + (mean - photoMean[k]) ** 2;
    }, 0));
    const compact = Math.min(1, 4 * Math.PI * region.size / (region.edge * 0.79) ** 2); // 1 for a disc
    const inFrame = 1 - region.onSide / region.edge;
    const presence = clamp(area / 0.05, 0.25, 1) ** 0.6 * clamp((LARGEST + 0.05 - area) / 0.2, 0.2, 1);
    scored.push({
      leaves: region.leaves,
      score: evenness * (clear / edgeLength) ** 1.5 * (0.35 + unusual / 30) * compact ** 0.5 * inFrame ** 3 * presence,
    });
  });
  return scored;
}

/** Area two sets of patches share, over the area they cover together. */
function overlap(a: Set<number>, b: Set<number>, size: Float64Array): number {
  let shared = 0, all = 0;
  for (const i of a) { all += size[i]; if (b.has(i)) shared += size[i]; }
  for (const i of b) if (!a.has(i)) all += size[i];
  return shared / all;
}

// ---------- 4. fine edges ----------
function refine(own: Set<number>, label: Int32Array, lab: Float32Array[], W: number, H: number, w: number, h: number): Shape | null {
  let size = 0, left = w, top = h, right = 0, bottom = 0;
  for (let p = 0; p < label.length; p++) {
    if (!own.has(label[p])) continue;
    const x = p % w, y = (p - x) / w;
    size++; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const band = clamp(0.14 * Math.sqrt(4 * size / Math.PI), 5, 22), pad = Math.ceil(3 * band) + 12;
  // everything below happens in this part of the photo, at full size: cw × ch pixels from (cx, cy)
  const cx = Math.max(0, 2 * left - pad), cy = Math.max(0, 2 * top - pad);
  const cw = Math.min(W, 2 * right + 2 + pad) - cx, ch = Math.min(H, 2 * bottom + 2 + pad) - cy, n = cw * ch;

  const coarse = new Uint8Array(n), light = new Float32Array(n), bin = new Uint16Array(n);
  for (let y = 0, i = 0; y < ch; y++) for (let x = 0; x < cw; x++, i++) {
    const p = (cy + y) * W + cx + x;
    coarse[i] = own.has(label[Math.min(h - 1, (cy + y) >> 1) * w + Math.min(w - 1, (cx + x) >> 1)]) ? 1 : 0;
    light[i] = lab[0][p];
    bin[i] = clamp(Math.floor(lab[0][p] / 6.7), 0, 14) * 400
      + clamp(Math.floor((lab[1][p] + 60) / 6), 0, 19) * 20 + clamp(Math.floor((lab[2][p] + 60) / 6), 0, 19);
  }
  const distance = signedDistance(largestSolid(coarse, cw, ch), cw, ch);

  // which colors belong to the shape: compare those well inside with those around it
  const within = new Float32Array(6000), around = new Float32Array(6000);
  let nWithin = 0, nAround = 0;
  for (let i = 0; i < n; i++) {
    if (distance[i] < -band / 3) { within[bin[i]]++; nWithin++; }
    else if (distance[i] > band / 3 && distance[i] < 3 * band) { around[bin[i]]++; nAround++; }
  }
  if (!nWithin || !nAround) return null;
  const likely = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (Math.abs(distance[i]) > 2 * band) { likely[i] = distance[i] < 0 ? 1 : 0; continue; }
    const color = Math.log((within[bin[i]] / nWithin + 2e-4) / (around[bin[i]] / nAround + 2e-4));
    likely[i] = 1 / (1 + Math.exp(-clamp(color, -3, 3) + 2.5 * distance[i] / band));
  }
  const smooth = followImage(likely, light, cw, ch, 5);

  const inside = new Uint8Array(n);
  for (let i = 0; i < n; i++) inside[i] = smooth[i] > 0.5 ? 1 : 0;
  const solid = largestSolid(inside, cw, ch), mask = new Uint8Array(W * H);
  let count = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (let y = 0, i = 0; y < ch; y++) for (let x = 0; x < cw; x++, i++) {
    if (!solid[i]) continue;
    count++; mask[(cy + y) * W + cx + x] = 1;
    x0 = Math.min(x0, cx + x); x1 = Math.max(x1, cx + x + 1); y0 = Math.min(y0, cy + y); y1 = Math.max(y1, cy + y + 1);
  }
  const area = count / (W * H);
  if (area < SMALLEST / 2) return null;
  const outline = traceOutline(solid, cw, ch, OUTLINE_POINTS, 3).map((v, i) => i % 2 ? (v + cy) / H : (v + cx) / W);
  return { mask, outline, area, box: { x0: x0 / W, y0: y0 / H, x1: x1 / W, y1: y1 / H } };
}

/** Smooths a map while keeping its edges on those of the image (guided filter). */
function followImage(map: Float32Array, image: Float32Array, w: number, h: number, r: number): Float32Array {
  const n = map.length, squares = new Float32Array(n), products = new Float32Array(n);
  for (let i = 0; i < n; i++) { squares[i] = image[i] * image[i]; products[i] = image[i] * map[i]; }
  const I = boxBlur(image, w, h, r), M = boxBlur(map, w, h, r), II = boxBlur(squares, w, h, r), IM = boxBlur(products, w, h, r);
  const a = new Float32Array(n), b = new Float32Array(n);
  for (let i = 0; i < n; i++) { a[i] = (IM[i] - I[i] * M[i]) / (II[i] - I[i] * I[i] + 40); b[i] = M[i] - a[i] * I[i]; }
  const A = boxBlur(a, w, h, r), B = boxBlur(b, w, h, r);
  for (let i = 0; i < n; i++) A[i] = A[i] * image[i] + B[i];
  return A;
}
