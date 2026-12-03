/**
 * Morph weights for the draped backing at `frame`. `frames[0]` shows the flat sheet; at
 * `frames[k]` (k ≥ 1) the sheet is exactly morph target k − 1. In between, the weights blend
 * linearly from one target to the next, so the sheet moves through the cloth solver's frames.
 */
export function drapeWeights(frame: number, frames: readonly number[], count: number): number[] {
  const weights = new Array<number>(count).fill(0);
  if (frames.length !== count + 1) throw new Error(`drapeWeights: ${frames.length} frames for ${count} targets`);
  const at = (k: number) => frames[k]!;
  if (frame <= at(0)) return weights;
  if (frame >= at(count)) {
    weights[count - 1] = 1;
    return weights;
  }
  let k = 0;
  while (frame > at(k + 1)) k += 1;
  const t = (frame - at(k)) / (at(k + 1) - at(k));
  if (k > 0) weights[k - 1] = 1 - t;
  weights[k] = t;
  return weights;
}

export type Vec3 = [number, number, number];

/**
 * A sheet sampled on an (n + 1) × (n + 1) grid of points, `points[j * (n + 1) + i]`, with i along
 * one edge and j along the other. Returns the bilinear position at grid coordinates (s, t), each
 * in [0, n], and the unit normal there, turned to the side `up` points to.
 */
export function sampleSheet(points: readonly Vec3[], n: number, s: number, t: number, up: Vec3): { position: Vec3; normal: Vec3 } {
  const i = Math.min(n - 1, Math.max(0, Math.floor(s)));
  const j = Math.min(n - 1, Math.max(0, Math.floor(t)));
  const u = s - i;
  const v = t - j;
  const p00 = points[j * (n + 1) + i]!;
  const p10 = points[j * (n + 1) + i + 1]!;
  const p01 = points[(j + 1) * (n + 1) + i]!;
  const p11 = points[(j + 1) * (n + 1) + i + 1]!;
  const position: Vec3 = [0, 0, 0];
  const ds: Vec3 = [0, 0, 0];
  const dt: Vec3 = [0, 0, 0];
  for (let c = 0; c < 3; c += 1) {
    const [a, b, d, e] = [p00[c]!, p10[c]!, p01[c]!, p11[c]!];
    position[c] = (1 - u) * (1 - v) * a + u * (1 - v) * b + (1 - u) * v * d + u * v * e;
    ds[c] = (1 - v) * (b - a) + v * (e - d);
    dt[c] = (1 - u) * (d - a) + u * (e - b);
  }
  let normal: Vec3 = [ds[1] * dt[2] - ds[2] * dt[1], ds[2] * dt[0] - ds[0] * dt[2], ds[0] * dt[1] - ds[1] * dt[0]];
  const length = Math.hypot(...normal) || 1;
  normal = normal.map((c) => c / length) as Vec3;
  if (normal[0] * up[0] + normal[1] * up[1] + normal[2] * up[2] < 0) normal = normal.map((c) => -c) as Vec3;
  return { position, normal };
}

/**
 * Maps a mesh's vertices to grid order. `coords(v)` gives vertex v's two grid coordinates in the
 * flat (unmorphed) sheet, each in [0, n]. Exporters may reorder or duplicate vertices; any copy of
 * a grid point will do. Throws if a grid point has no vertex.
 */
export function gridOrder(vertexCount: number, n: number, coords: (v: number) => [number, number]): number[] {
  const order = new Array<number>((n + 1) * (n + 1)).fill(-1);
  for (let v = 0; v < vertexCount; v += 1) {
    const [s, t] = coords(v);
    const i = Math.round(s);
    const j = Math.round(t);
    if (i < 0 || j < 0 || i > n || j > n || Math.abs(s - i) > 1e-3 || Math.abs(t - j) > 1e-3) continue;
    if (order[j * (n + 1) + i]! < 0) order[j * (n + 1) + i] = v;
  }
  const missing = order.indexOf(-1);
  if (missing >= 0) throw new Error(`gridOrder: no vertex at grid point ${missing}`);
  return order;
}
