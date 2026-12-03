import { solvePatch, type PatchConfig } from "./contact";
import { patchMetrics, type PatchMetrics } from "./metrics";
import { mm, value, type ParamFile } from "./params";
import { normal, rng } from "./random";

export interface Tolerances {
  lengthCv: number;
  tipCv: number;
  forceCv: number;
  /** mm */
  offset: number;
  thicknessCv: number;
  samples: number;
}

export function defaultTolerances(file?: ParamFile): Tolerances {
  return {
    lengthCv: value("tolerance.length_cv", file),
    tipCv: value("tolerance.tip_cv", file),
    forceCv: value("tolerance.force_cv", file),
    offset: mm(value("tolerance.offset_um", file)),
    thicknessCv: value("tolerance.thickness_cv", file),
    samples: value("tolerance.samples", file),
  };
}

/** One press with every toleranced quantity drawn afresh. */
export function samplePress(base: PatchConfig, tol: Tolerances, next: () => number): PatchConfig {
  const count = base.rows * base.cols;
  const positive = (mean: number, cv: number, floor: number) => Math.max(floor * mean, mean * (1 + cv * normal(next)));
  return {
    ...base,
    lengthScale: Float64Array.from({ length: count }, () => positive(1, tol.lengthCv, 0.5)),
    tipScale: Float64Array.from({ length: count }, () => positive(1, tol.tipCv, 0.2)),
    force: Math.max(0, base.force * (1 + tol.forceCv * normal(next))),
    backing: { ...base.backing, thickness: positive(base.backing.thickness, tol.thicknessCv, 0.5) },
    site: { ...base.site, offsetX: base.site.offsetX + tol.offset * normal(next), offsetY: base.site.offsetY + tol.offset * normal(next) },
  };
}

export interface Spread {
  mean: number;
  sd: number;
  min: number;
  max: number;
}

export function spread(values: number[]): Spread {
  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const sd = Math.sqrt(values.reduce((s, v) => s + (v - mean) ** 2, 0) / Math.max(1, values.length - 1));
  return { mean, sd, min: Math.min(...values), max: Math.max(...values) };
}

export interface MonteCarloResult {
  runs: PatchMetrics[];
  inserted: Spread;
  edge: Spread;
  intact: Spread;
}

/** Presses many patches within the tolerances: the Introduction's third measure, the spread between patches. */
export function monteCarlo(base: PatchConfig, tol: Tolerances, seed = 2027, onProgress?: (done: number) => void): MonteCarloResult {
  const next = rng(seed);
  const runs: PatchMetrics[] = [];
  for (let i = 0; i < tol.samples; i++) {
    runs.push(patchMetrics(solvePatch(samplePress(base, tol, next))));
    onProgress?.(i + 1);
  }
  return {
    runs,
    inserted: spread(runs.map((r) => r.insertedFraction)),
    edge: spread(runs.map((r) => r.edgeInserted)),
    intact: spread(runs.map((r) => r.intactFraction)),
  };
}
