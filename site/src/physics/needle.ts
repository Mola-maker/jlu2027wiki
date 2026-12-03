import { DenseLU } from "./linalg";
import { mm, value, type ParamFile } from "./params";

export const NEEDLE_TYPES = ["solid", "coated", "dissolving", "hollow"] as const;
export type NeedleType = (typeof NEEDLE_TYPES)[number];

/** Needle dimensions in millimetres. */
export interface NeedleGeometry {
  type: NeedleType;
  length: number;
  baseRadius: number;
  tipRadius: number;
  lumenRadius: number;
  coating: number;
}

export function defaultGeometry(type: NeedleType, file?: ParamFile): NeedleGeometry {
  return {
    type,
    length: mm(value("needle.length_um", file)),
    baseRadius: mm(value("needle.base_radius_um", file)),
    tipRadius: mm(value("needle.tip_radius_um", file)),
    lumenRadius: mm(value("needle.lumen_radius_um", file)),
    coating: mm(value("needle.coating_thickness_um", file)),
  };
}

// Matches blender/scripts/build_needles.py: the hollow rim is at least 8 um wide.
const MIN_RIM = 0.008;

/** Outer radius of the bore end of a hollow needle. */
export function rimRadius(g: NeedleGeometry): number {
  return g.lumenRadius + Math.max(g.tipRadius, MIN_RIM);
}

/** Area of the tip that first meets the skin, in mm². Davis et al. 2004 call this the interfacial area. */
export function tipArea(g: NeedleGeometry): number {
  if (g.type === "hollow") return Math.PI * (rimRadius(g) ** 2 - g.lumenRadius ** 2);
  const r = g.type === "coated" ? g.tipRadius + g.coating : g.tipRadius;
  return Math.PI * r * r;
}

export interface InsertionConstants {
  baseForce: number;
  areaPressure: number;
}

export function insertionConstants(file?: ParamFile): InsertionConstants {
  return { baseForce: value("insertion.base_force_N", file), areaPressure: value("insertion.area_pressure_MPa", file) };
}

/** Force to puncture the skin, in newtons: linear in tip area, scaled for a thicker stratum corneum. */
export function insertionForce(area: number, c: InsertionConstants, siteFactor = 1): number {
  if (area < 0 || siteFactor <= 0) throw new RangeError("tip area must be >= 0 and the site factor > 0");
  return (c.baseForce + c.areaPressure * area) * siteFactor;
}

export function modulus(type: NeedleType, file?: ParamFile): number {
  return type === "dissolving" ? value("materials.polymer_modulus_MPa", file) : value("materials.steel_modulus_MPa", file);
}

/** Outer radius at height x above the base, for the load-bearing core (a coating carries no load). */
export function coreRadiusAt(g: NeedleGeometry, x: number): number {
  const t = Math.min(Math.max(x / g.length, 0), 1);
  const top = g.type === "hollow" ? rimRadius(g) : g.tipRadius;
  return g.baseRadius + (top - g.baseRadius) * t;
}

/** Second moment of area at height x, in mm⁴. */
export function secondMomentAt(g: NeedleGeometry, x: number): number {
  const r = coreRadiusAt(g, x);
  const inner = g.type === "hollow" ? g.lumenRadius : 0;
  return (Math.PI / 4) * (r ** 4 - inner ** 4);
}

/**
 * Euler buckling load of a tapered column, in newtons. The base is clamped in the backing; the skin dimple
 * holds the tip sideways, modelled as a pin `support` mm below the tip. The column runs from the base to the pin.
 * Solved as the smallest eigenvalue of the energy form ½∫EI w''² = ½P∫w'² on a finite-difference grid.
 * For a uniform column it reduces to π²EI/(KL)² with K ≈ 0.699.
 */
export function bucklingLoad(g: NeedleGeometry, e: number, support: number, segments = 60): number {
  const span = g.length - support;
  if (span <= 0 || e <= 0 || support < 0) throw new RangeError("the column must be longer than the support and the modulus positive");
  const n = segments;
  const h = span / n;
  const m = n - 1; // unknowns w_1 .. w_{n-1}; w_0 = 0 at the base, w_n = 0 at the pin
  const k = new Float64Array(m * m);
  const gm = new Float64Array(m * m);
  const ei = (i: number) => e * secondMomentAt(g, i * h);
  const addOuter = (mat: Float64Array, cols: number[], weights: number[], coef: number) => {
    for (let a = 0; a < cols.length; a++) {
      const ra = cols[a]!;
      if (ra < 0 || ra >= m) continue;
      for (let b = 0; b < cols.length; b++) {
        const cb = cols[b]!;
        if (cb < 0 || cb >= m) continue;
        mat[ra * m + cb]! += coef * weights[a]! * weights[b]!;
      }
    }
  };

  // Clamped base: the ghost node mirrors w_1, so the curvature there is 2 w_1 / h². Half weight at the end.
  addOuter(k, [0], [2], (ei(0) * 0.5 * h) / h ** 4);
  // Interior curvatures. The pin carries no moment, so node n has no curvature term.
  for (let i = 1; i < n; i++) addOuter(k, [i - 2, i - 1, i], [1, -2, 1], (ei(i) * h) / h ** 4);
  for (let i = 0; i < n; i++) addOuter(gm, [i - 1, i], [-1, 1], 1 / h);

  const lu = new DenseLU(k, m);
  const mul = (mat: Float64Array, v: Float64Array) => {
    const out = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      let s = 0;
      for (let j = 0; j < m; j++) s += mat[i * m + j]! * v[j]!;
      out[i] = s;
    }
    return out;
  };
  const dot = (a: Float64Array, b: Float64Array) => a.reduce((s, v, i) => s + v * b[i]!, 0);
  let x = new Float64Array(m).map((_, i) => Math.sin((Math.PI * (i + 1)) / n));
  let lambda = 0;
  for (let iter = 0; iter < 300; iter++) {
    const y = lu.solve(mul(gm, x));
    const norm = Math.sqrt(dot(y, y));
    x = y.map((v) => v / norm);
    const next = dot(x, mul(k, x)) / dot(x, mul(gm, x));
    if (Math.abs(next - lambda) <= 1e-12 * next) return next;
    lambda = next;
  }
  return lambda;
}

export function tipSupport(file?: ParamFile): number {
  return mm(value("buckling.tip_support_um", file));
}
