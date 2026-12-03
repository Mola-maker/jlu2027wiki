import { BandMatrix } from "./linalg";
import { bucklingLoad, insertionForce, tipArea, type InsertionConstants, type NeedleGeometry } from "./needle";
import { onPlaque, surfaceHeight, type Site } from "./surface";
import { wrinkleLift, wrinkleState, type WrinkleState } from "./wrinkle";

export interface Backing {
  /** Treated as infinitely stiff: the backing only moves and tilts. */
  rigid: boolean;
  /** MPa */
  modulus: number;
  /** mm */
  thickness: number;
  poisson: number;
}

export interface SkinMechanics {
  /** N/mm³, spring bed under the backing once it touches the skin. */
  foundation: number;
  /** MPa, substrate modulus for the wrinkle model. */
  modulus: number;
  /** N/mm, skin resistance on one needle before puncture. */
  tenting: number;
  /** N/mm, tissue resistance after puncture. */
  embedded: number;
  /** Multiplier on the insertion force over a plaque. */
  plaqueFactor: number;
}

export interface PatchConfig {
  rows: number;
  cols: number;
  /** mm */
  pitch: number;
  /** mm, backing beyond the outer needles. */
  margin: number;
  needle: NeedleGeometry;
  /** MPa */
  needleModulus: number;
  /** mm below the tip where the skin holds the needle sideways. */
  tipSupport: number;
  /** Per-needle multipliers on length and tip radius, row-major. Omit for identical needles. */
  lengthScale?: Float64Array;
  tipScale?: Float64Array;
  backing: Backing;
  site: Site;
  /** N, spread evenly over the backing. */
  force: number;
  skin: SkinMechanics;
  insertion: InsertionConstants;
}

export type NeedleState = "lifted" | "touching" | "inserted" | "buckled" | "sunk";

export interface NeedleResult {
  row: number;
  col: number;
  x: number;
  y: number;
  length: number;
  state: NeedleState;
  /** N */
  force: number;
  /** mm the tip would sit below the undeformed skin; negative when it hangs above. */
  overlap: number;
  /** mm the needle has gone past the puncture point. */
  depth: number;
  /** mm the base has pressed into the backing. */
  baseSink: number;
  insertionForce: number;
  bucklingLoad: number;
  /** mm the wrinkles lift this needle's base. */
  wrinkleLift: number;
}

export interface PatchResult {
  /** kPa, highest pressure where the backing itself presses on the skin. */
  peakSkinPressure: number;
  nx: number;
  ny: number;
  /** Grid spacing, mm. Node (i, j) sits at x = x0 + i h, y = x0 + j h. */
  h: number;
  x0: number;
  /** Underside of the backing at each node, mm, row-major in j. */
  heights: Float64Array;
  surface: Float64Array;
  needles: NeedleResult[];
  wrinkle: WrinkleState;
  converged: boolean;
}

/** Piecewise-linear force against overlap, with its integral, for one needle. */
export class NeedleLaw {
  private readonly x: number[] = [0];
  private readonly f: number[] = [0];
  private readonly slope: number[] = [];

  constructor(
    readonly insertion: number,
    readonly buckling: number,
    readonly kTent: number,
    readonly kEmbedded: number,
    readonly kBase: number,
    readonly length: number,
  ) {
    const c1 = 1 / kTent + 1 / kBase;
    const c2 = 1 / kEmbedded + 1 / kBase;
    const d1 = insertion * c1;
    const dHilt = d1 + kEmbedded * length * c2;
    // Skin tenting; after puncture the needle is pushed deeper until it is fully in, and from then on the
    // backing and the skin carry any extra load. A buckled needle carries no more than its buckling load.
    const pieces: [number, number][] = [
      [d1, 1 / c1],
      [dHilt, 1 / c2],
      [Infinity, 0],
    ];
    for (const [end, k] of pieces) {
      const x0 = this.x[this.x.length - 1]!;
      const f0 = this.f[this.f.length - 1]!;
      const fEnd = f0 + k * (end - x0);
      if (k > 0 && fEnd >= buckling) {
        this.slope.push(k);
        this.x.push(x0 + (buckling - f0) / k);
        this.f.push(buckling);
        this.slope.push(0);
        return;
      }
      this.slope.push(k);
      this.x.push(end);
      this.f.push(fEnd);
    }
  }

  private segment(d: number): number {
    let s = 0;
    while (s + 1 < this.x.length && d >= this.x[s + 1]!) s++;
    return s;
  }

  force(d: number): number {
    if (d <= 0) return 0;
    const s = this.segment(d);
    return this.f[s]! + this.slope[s]! * (d - this.x[s]!);
  }

  stiffness(d: number): number {
    return d <= 0 ? 0 : this.slope[this.segment(d)]!;
  }

  energy(d: number): number {
    if (d <= 0) return 0;
    let e = 0;
    for (let s = 0; s < this.slope.length; s++) {
      const a = this.x[s]!;
      const b = Math.min(d, this.x[s + 1] ?? Infinity);
      if (b <= a) break;
      const fa = this.f[s]!;
      e += fa * (b - a) + 0.5 * this.slope[s]! * (b - a) ** 2;
      if (d <= b) break;
    }
    return e;
  }
}

/** Stiffness of the backing under one needle base, N/mm: a flat punch on a layer of the given thickness. */
export function baseSupportStiffness(backing: Backing, baseRadius: number): number {
  if (backing.rigid) return Infinity;
  const eStar = backing.modulus / (1 - backing.poisson ** 2);
  return eStar * baseRadius * Math.max(2, (Math.PI * baseRadius) / backing.thickness);
}

export function bendingStiffness(backing: Backing): number {
  return (backing.modulus * backing.thickness ** 3) / (12 * (1 - backing.poisson ** 2));
}

interface Problem {
  nx: number;
  ny: number;
  h: number;
  x0: number;
  nodeX: Float64Array;
  nodeY: Float64Array;
  surface: Float64Array;
  nodeForce: number;
  nodeArea: number;
  needleNode: Int32Array;
  needleSurface: Float64Array;
  needleLength: Float64Array;
  laws: NeedleLaw[];
  lift: Float64Array;
}

function buildProblem(cfg: PatchConfig): Problem {
  if (cfg.rows < 1 || cfg.cols < 1 || cfg.pitch <= 0 || cfg.margin < 0 || cfg.force < 0) {
    throw new RangeError("rows and cols must be >= 1, pitch > 0, margin and force >= 0");
  }
  const h = cfg.pitch / 2;
  const m = Math.max(1, Math.round(cfg.margin / h));
  const nx = 2 * (cfg.cols - 1) + 1 + 2 * m;
  const ny = 2 * (cfg.rows - 1) + 1 + 2 * m;
  const x0 = -((nx - 1) * h) / 2;
  const y0 = -((ny - 1) * h) / 2;
  const n = nx * ny;
  const nodeX = new Float64Array(n);
  const nodeY = new Float64Array(n);
  const surface = new Float64Array(n);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i;
      nodeX[k] = x0 + i * h;
      nodeY[k] = y0 + j * h;
      surface[k] = surfaceHeight(cfg.site, nodeX[k]!, nodeY[k]!);
    }
  }
  const count = cfg.rows * cfg.cols;
  const needleNode = new Int32Array(count);
  const needleSurface = new Float64Array(count);
  const needleLength = new Float64Array(count);
  const laws: NeedleLaw[] = [];
  const kBase = baseSupportStiffness(cfg.backing, cfg.needle.baseRadius);
  const bucklingCache = new Map<string, number>();
  for (let r = 0; r < cfg.rows; r++) {
    for (let c = 0; c < cfg.cols; c++) {
      const idx = r * cfg.cols + c;
      const k = (m + 2 * r) * nx + (m + 2 * c);
      needleNode[idx] = k;
      needleSurface[idx] = surface[k]!;
      const g: NeedleGeometry = {
        ...cfg.needle,
        length: cfg.needle.length * (cfg.lengthScale?.[idx] ?? 1),
        tipRadius: cfg.needle.tipRadius * (cfg.tipScale?.[idx] ?? 1),
      };
      needleLength[idx] = g.length;
      const factor = onPlaque(cfg.site, nodeX[k]!, nodeY[k]!) ? cfg.skin.plaqueFactor : 1;
      const key = `${g.length.toFixed(6)}:${g.tipRadius.toFixed(6)}`;
      let pcr = bucklingCache.get(key);
      if (pcr === undefined) {
        pcr = bucklingLoad(g, cfg.needleModulus, cfg.tipSupport, 40);
        bucklingCache.set(key, pcr);
      }
      laws.push(new NeedleLaw(insertionForce(tipArea(g), cfg.insertion, factor), pcr, cfg.skin.tenting, cfg.skin.embedded, kBase, g.length));
    }
  }
  return {
    nx,
    ny,
    h,
    x0,
    nodeX,
    nodeY,
    surface,
    nodeForce: cfg.force / n,
    nodeArea: h * h,
    needleNode,
    needleSurface,
    needleLength,
    laws,
    lift: new Float64Array(count),
  };
}

/** Bending stencils of the discrete plate: x and y second differences and the twist, interior only (free edges). */
function forEachStencil(nx: number, ny: number, visit: (nodes: number[], weights: number[], scale: number) => void): void {
  for (let j = 0; j < ny; j++) {
    for (let i = 1; i < nx - 1; i++) visit([j * nx + i - 1, j * nx + i, j * nx + i + 1], [1, -2, 1], 1);
  }
  for (let j = 1; j < ny - 1; j++) {
    for (let i = 0; i < nx; i++) visit([(j - 1) * nx + i, j * nx + i, (j + 1) * nx + i], [1, -2, 1], 1);
  }
  for (let j = 0; j < ny - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      visit([j * nx + i, j * nx + i + 1, (j + 1) * nx + i, (j + 1) * nx + i + 1], [1, -1, -1, 1], 2);
    }
  }
}

function overlapOf(p: Problem, b: (node: number) => number, i: number): number {
  return p.needleSurface[i]! - (b(p.needleNode[i]!) + p.lift[i]! - p.needleLength[i]!);
}

/** Energy, gradient and Hessian of the contact terms plus the applied load, in node coordinates. */
function contactTerms(p: Problem, foundation: number, heights: Float64Array, wantHessian: boolean) {
  const n = heights.length;
  const grad = new Float64Array(n).fill(p.nodeForce);
  const diag = new Float64Array(n);
  let energy = 0;
  for (let k = 0; k < n; k++) {
    energy += p.nodeForce * heights[k]!;
    const gap = p.surface[k]! - heights[k]!;
    if (gap > 0) {
      const kf = foundation * p.nodeArea;
      energy += 0.5 * kf * gap * gap;
      grad[k]! -= kf * gap;
      if (wantHessian) diag[k]! += kf;
    }
  }
  for (let i = 0; i < p.laws.length; i++) {
    const law = p.laws[i]!;
    const d = overlapOf(p, (k) => heights[k]!, i);
    const k = p.needleNode[i]!;
    energy += law.energy(d);
    grad[k]! -= law.force(d);
    if (wantHessian) diag[k]! += law.stiffness(d);
  }
  return { energy, grad, diag };
}

function maxAbs(v: Float64Array): number {
  let m = 0;
  for (const x of v) m = Math.max(m, Math.abs(x));
  return m;
}

/** Damped Newton on a convex energy; `solveStep` returns the step for (H + mu I). */
function newton(
  start: Float64Array,
  evaluate: (x: Float64Array, hessian: boolean) => { energy: number; grad: Float64Array; diag?: Float64Array },
  solveStep: (x: Float64Array, grad: Float64Array, mu: number) => Float64Array | null,
  tolerance: number,
  muStart: number,
): { x: Float64Array; converged: boolean } {
  let x = Float64Array.from(start);
  let mu = muStart;
  for (let iter = 0; iter < 200; iter++) {
    const here = evaluate(x, false);
    if (maxAbs(here.grad) <= tolerance) return { x, converged: true };
    const step = solveStep(x, here.grad, mu);
    if (!step) {
      mu *= 10;
      continue;
    }
    const slope = step.reduce((s, v, i) => s + v * here.grad[i]!, 0);
    let t = 1;
    let accepted = false;
    for (let ls = 0; ls < 40; ls++) {
      const trial = x.map((v, i) => v + t * step[i]!);
      if (evaluate(trial, false).energy <= here.energy + 1e-4 * t * slope) {
        x = trial;
        accepted = true;
        break;
      }
      t /= 2;
    }
    if (!accepted) return { x, converged: maxAbs(here.grad) <= tolerance * 100 };
    mu = t === 1 ? Math.max(mu / 4, muStart * 1e-9) : mu * 4;
  }
  return { x, converged: false };
}

function solveRigid(p: Problem, cfg: PatchConfig, start?: { z: number; ax: number; ay: number }) {
  const n = p.nx * p.ny;
  const heightsOf = (q: Float64Array) => {
    const out = new Float64Array(n);
    for (let k = 0; k < n; k++) out[k] = q[0]! + q[1]! * p.nodeX[k]! + q[2]! * p.nodeY[k]!;
    return out;
  };
  let z0 = -Infinity;
  for (let i = 0; i < p.laws.length; i++) {
    z0 = Math.max(z0, p.needleSurface[i]! + p.needleLength[i]! - p.lift[i]!);
  }
  for (let k = 0; k < n; k++) z0 = Math.max(z0, p.surface[k]!);
  const q0 = Float64Array.from(start ? [start.z, start.ax, start.ay] : [z0, 0, 0]);
  const reduce = (nodeVec: Float64Array) => {
    const out = new Float64Array(3);
    for (let k = 0; k < n; k++) {
      out[0]! += nodeVec[k]!;
      out[1]! += nodeVec[k]! * p.nodeX[k]!;
      out[2]! += nodeVec[k]! * p.nodeY[k]!;
    }
    return out;
  };
  const evaluate = (q: Float64Array) => {
    const t = contactTerms(p, cfg.skin.foundation, heightsOf(q), false);
    return { energy: t.energy, grad: reduce(t.grad) };
  };
  const solveStep = (q: Float64Array, grad: Float64Array, mu: number) => {
    const t = contactTerms(p, cfg.skin.foundation, heightsOf(q), true);
    const hm = new Float64Array(9);
    for (let k = 0; k < n; k++) {
      const w = t.diag[k]!;
      if (w === 0) continue;
      const phi = [1, p.nodeX[k]!, p.nodeY[k]!];
      for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) hm[a * 3 + b]! += w * phi[a]! * phi[b]!;
    }
    const scale = [1, p.h * p.h * p.nx * p.nx, p.h * p.h * p.ny * p.ny];
    const band = new BandMatrix(3, 2);
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b <= a; b++) band.add(a, b, hm[a * 3 + b]!);
      band.add(a, a, mu * scale[a]!);
    }
    const x = band.solve(grad.map((g) => -g));
    return x;
  };
  const tol = 1e-9 + 1e-7 * Math.max(cfg.force, 1e-3);
  const out = newton(q0, evaluate, solveStep, tol, Math.max(cfg.skin.tenting, 1e-3) * 1e-2);
  return { heights: heightsOf(out.x), q: out.x, converged: out.converged };
}

function solveFlexible(p: Problem, cfg: PatchConfig, start: Float64Array) {
  const n = p.nx * p.ny;
  const d = bendingStiffness(cfg.backing);
  const coef = d / (p.h * p.h);
  const stencils: { nodes: number[]; weights: number[]; scale: number }[] = [];
  forEachStencil(p.nx, p.ny, (nodes, weights, scale) => stencils.push({ nodes, weights, scale }));
  const bendEnergyGrad = (x: Float64Array) => {
    const grad = new Float64Array(n);
    let e = 0;
    for (const s of stencils) {
      let v = 0;
      for (let a = 0; a < s.nodes.length; a++) v += s.weights[a]! * x[s.nodes[a]!]!;
      const c = coef * s.scale;
      e += 0.5 * c * v * v;
      for (let a = 0; a < s.nodes.length; a++) grad[s.nodes[a]!]! += c * s.weights[a]! * v;
    }
    return { e, grad };
  };
  const evaluate = (x: Float64Array) => {
    const t = contactTerms(p, cfg.skin.foundation, x, false);
    const b = bendEnergyGrad(x);
    return { energy: t.energy + b.e, grad: t.grad.map((g, i) => g + b.grad[i]!) };
  };
  // The y second difference couples nodes two rows apart.
  const bending = new BandMatrix(n, 2 * p.nx);
  for (const s of stencils) {
    const c = coef * s.scale;
    for (let a = 0; a < s.nodes.length; a++) {
      for (let b = 0; b <= a; b++) {
        bending.add(s.nodes[a]!, s.nodes[b]!, c * s.weights[a]! * s.weights[b]!);
      }
    }
  }
  const solveStep = (x: Float64Array, grad: Float64Array, mu: number) => {
    const t = contactTerms(p, cfg.skin.foundation, x, true);
    const hm = new BandMatrix(n, 2 * p.nx);
    hm.data.set(bending.data);
    for (let k = 0; k < n; k++) hm.add(k, k, t.diag[k]! + mu);
    return hm.solve(grad.map((g) => -g));
  };
  const tol = 1e-9 + 1e-7 * Math.max(cfg.force, 1e-3) / Math.sqrt(n);
  const out = newton(start, evaluate, solveStep, tol, Math.max(cfg.skin.tenting, 1e-3) * 1e-3);
  return { heights: out.x, converged: out.converged };
}

function needleResults(p: Problem, cfg: PatchConfig, heights: Float64Array): NeedleResult[] {
  return p.laws.map((law, i) => {
    const overlap = overlapOf(p, (k) => heights[k]!, i);
    const force = law.force(overlap);
    const baseSink = Number.isFinite(law.kBase) ? force / law.kBase : 0;
    const skinPart = overlap - baseSink;
    const punctureAt = law.insertion / law.kTent;
    const length = p.needleLength[i]!;
    let state: NeedleState;
    if (overlap <= 0) state = "lifted";
    else if (force >= law.buckling * (1 - 1e-9)) state = "buckled";
    // The base has squeezed the backing under it by more than 30 %: the joint no longer holds the needle upright.
    else if (baseSink >= 0.3 * cfg.backing.thickness) state = "sunk";
    else if (force >= law.insertion * (1 - 1e-9)) state = "inserted";
    else state = "touching";
    return {
      row: Math.floor(i / cfg.cols),
      col: i % cfg.cols,
      x: p.nodeX[p.needleNode[i]!]!,
      y: p.nodeY[p.needleNode[i]!]!,
      length,
      state,
      force,
      overlap,
      depth: state === "inserted" ? Math.min(length, Math.max(0, skinPart - punctureAt)) : 0,
      baseSink,
      insertionForce: law.insertion,
      bucklingLoad: law.buckling,
      wrinkleLift: p.lift[i]!,
    };
  });
}

/** Presses the patch onto the skin and reports where each needle ends up. */
export function solvePatch(cfg: PatchConfig): PatchResult {
  const p = buildProblem(cfg);
  const rigid = solveRigid(p, cfg);
  let heights: Float64Array = rigid.heights;
  let converged = rigid.converged;
  const bases = () => Array.from(p.needleNode, (k) => ({ x: p.nodeX[k]!, y: p.nodeY[k]!, z: heights[k]! }));
  let wrinkle = wrinkleState(cfg, bases(), false);
  if (!cfg.backing.rigid) {
    const flex = solveFlexible(p, cfg, heights);
    heights = flex.heights;
    converged = flex.converged;
    wrinkle = wrinkleState(cfg, bases(), true);
    if (wrinkle.active) {
      // Wrinkle shape is set by the excess length of the backing, not by the press, so it is laid over the
      // pressed shape and each needle is judged again with its base raised by the wrinkle there.
      for (let i = 0; i < p.laws.length; i++) {
        const k = p.needleNode[i]!;
        p.lift[i] = wrinkleLift(wrinkle, p.nodeX[k]!, p.nodeY[k]!);
      }
    }
  }
  let peak = 0;
  for (let k = 0; k < heights.length; k++) peak = Math.max(peak, cfg.skin.foundation * (p.surface[k]! - heights[k]!));
  return {
    peakSkinPressure: peak * 1000,
    nx: p.nx,
    ny: p.ny,
    h: p.h,
    x0: p.x0,
    heights,
    surface: p.surface,
    needles: needleResults(p, cfg, heights),
    wrinkle,
    converged,
  };
}
