// Small image operations on flat arrays, one value per pixel, row by row.

/** Average over a (2r + 1)² square, in place of each pixel; edges use what is there. */
export function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const across = new Float32Array(src.length), out = new Float32Array(src.length);
  for (let y = 0; y < h; y++) blurLine(src, across, y * w, 1, w, r);
  for (let x = 0; x < w; x++) blurLine(across, out, x, w, h, r);
  return out;
}
function blurLine(src: Float32Array, out: Float32Array, start: number, step: number, n: number, r: number) {
  let sum = 0, count = 0;
  for (let i = 0; i < Math.min(r, n); i++) { sum += src[start + i * step]; count++; }
  for (let i = 0; i < n; i++) {
    if (i + r < n) { sum += src[start + (i + r) * step]; count++; }
    if (i - r > 0) { sum -= src[start + (i - r - 1) * step]; count--; }
    out[start + i * step] = sum / count;
  }
}

/** Distance in pixels to the edge of the mask: negative inside, positive outside. */
export function signedDistance(mask: Uint8Array, w: number, h: number): Float32Array {
  const outside = squaredDistance(mask, 1, w, h), inside = squaredDistance(mask, 0, w, h);
  return outside.map((d, i) => d > 0 ? Math.sqrt(d) - 0.5 : 0.5 - Math.sqrt(inside[i]));
}

/** Squared distance from each pixel to the nearest one where mask = value (Felzenszwalb & Huttenlocher). */
function squaredDistance(mask: Uint8Array, value: 0 | 1, w: number, h: number): Float32Array {
  const FAR = 1e9, n = Math.max(w, h), d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = mask[i] === value ? 0 : FAR;
  const f = new Float64Array(n), at = new Int32Array(n), from = new Float64Array(n + 1);
  const line = (start: number, step: number, len: number) => {
    for (let i = 0; i < len; i++) f[i] = d[start + i * step];
    let k = 0;
    at[0] = 0; from[0] = -Infinity; from[1] = Infinity;
    for (let q = 1; q < len; q++) {
      let s;
      do { const p = at[k]; s = (f[q] + q * q - f[p] - p * p) / (2 * (q - p)); } while (s <= from[k] && --k >= 0);
      at[++k] = q; from[k] = s; from[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (from[k + 1] < q) k++;
      d[start + q * step] = (q - at[k]) ** 2 + f[at[k]];
    }
  };
  for (let x = 0; x < w; x++) line(x, w, h);
  for (let y = 0; y < h; y++) line(y * w, 1, w);
  return d;
}

/** Keeps only the largest connected part of the mask, with its holes filled. */
export function largestSolid(mask: Uint8Array, w: number, h: number): Uint8Array {
  const parts = components(mask, w, h);
  let best = -1;
  parts.size.forEach((size, i) => { if (parts.value[i] === 1 && (best < 0 || size > parts.size[best])) best = i; });
  const solid = new Uint8Array(mask.length);
  if (best < 0) return solid;
  for (let i = 0; i < solid.length; i++) solid[i] = parts.label[i] === best ? 1 : 0;
  // a hole is an empty part that doesn't reach the edge of the image
  const empty = components(solid, w, h), open = new Set<number>();
  for (let x = 0; x < w; x++) { open.add(empty.label[x]); open.add(empty.label[(h - 1) * w + x]); }
  for (let y = 0; y < h; y++) { open.add(empty.label[y * w]); open.add(empty.label[y * w + w - 1]); }
  for (let i = 0; i < solid.length; i++) if (!open.has(empty.label[i])) solid[i] = 1;
  return solid;
}

/** Numbers the connected areas that share a value. */
export function components(values: ArrayLike<number>, w: number, h: number) {
  const label = new Int32Array(w * h).fill(-1), stack: number[] = [], size: number[] = [], value: number[] = [];
  for (let seed = 0; seed < label.length; seed++) {
    if (label[seed] >= 0) continue;
    const id = size.length, v = values[seed];
    let count = 0;
    label[seed] = id; stack.push(seed);
    while (stack.length) {
      const i = stack.pop()!, x = i % w;
      count++;
      const visit = (j: number) => { if (label[j] < 0 && values[j] === v) { label[j] = id; stack.push(j); } };
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < label.length - w) visit(i + w);
    }
    size.push(count); value.push(v);
  }
  return { label, size, value };
}
