import type { PatchConfig } from "./contact";
import { DenseLU } from "./linalg";

/** Wrinkles in a thin backing forced onto a dome, after Cerda and Mahadevan 2003. Plain data, so it can cross a worker. */
export interface WrinkleState {
  active: boolean;
  /** mm */
  wavelength: number;
  criticalStrain: number;
  /** 1/mm², mean Gaussian curvature of the pressed backing. */
  gaussianCurvature: number;
  /** Compression at the outermost needle. */
  edgeStrain: number;
  /** Number of wrinkles around the patch. */
  count: number;
  /** mm, largest amplitude at the outermost needle. */
  edgeAmplitude: number;
}

/** Wavelength of a stiff film on a soft substrate, mm: λ = 2πt (Ē_f / 3E_s)^(1/3). */
export function wrinkleWavelength(thickness: number, filmModulus: number, poisson: number, substrateModulus: number): number {
  const eBar = filmModulus / (1 - poisson ** 2);
  return 2 * Math.PI * thickness * Math.cbrt(eBar / (3 * substrateModulus));
}

/** Compressive strain at which the film starts to wrinkle: ε_c = ¼ (3E_s / Ē_f)^(2/3). */
export function criticalStrain(filmModulus: number, poisson: number, substrateModulus: number): number {
  const eBar = filmModulus / (1 - poisson ** 2);
  return 0.25 * Math.cbrt(((3 * substrateModulus) / eBar) ** 2);
}

/** Amplitude from conserved length: A = (λ/π) √(ε − ε_c), zero below the threshold. */
export function wrinkleAmplitude(wavelength: number, strain: number, critical: number): number {
  return strain > critical ? (wavelength / Math.PI) * Math.sqrt(strain - critical) : 0;
}

/** Hoop compression of a flat disc laid on a surface of Gaussian curvature K, at radius ρ: ε ≈ Kρ²/6. */
export function hoopStrain(gaussianCurvature: number, rho: number): number {
  return Math.max(0, gaussianCurvature) * rho * rho / 6;
}

const INACTIVE: WrinkleState = {
  active: false,
  wavelength: 0,
  criticalStrain: 0,
  gaussianCurvature: 0,
  edgeStrain: 0,
  count: 0,
  edgeAmplitude: 0,
};

/** Fits z = c0 + c1 x + c2 y + c3 x² + c4 xy + c5 y² and returns its Gaussian curvature 4 c3 c5 − c4². */
export function fittedGaussianCurvature(points: { x: number; y: number; z: number }[]): number {
  const ata = new Float64Array(36);
  const atb = new Float64Array(6);
  for (const { x, y, z } of points) {
    const row = [1, x, y, x * x, x * y, y * y];
    for (let a = 0; a < 6; a++) {
      atb[a]! += row[a]! * z;
      for (let b = 0; b < 6; b++) ata[a * 6 + b]! += row[a]! * row[b]!;
    }
  }
  const c = new DenseLU(ata, 6).solve(atb);
  return 4 * c[3]! * c[5]! - c[4]! ** 2;
}

/**
 * Wrinkle state of a flexible backing whose needle bases sit at `bases` after pressing. The fit uses the
 * needle bases only: the backing sags between needles and at its margin, and that sag is not the shape
 * the patch has been forced into.
 */
export function wrinkleState(cfg: PatchConfig, bases: { x: number; y: number; z: number }[], flexible: boolean): WrinkleState {
  if (!flexible || cfg.backing.rigid || bases.length < 6) return INACTIVE;
  const k = fittedGaussianCurvature(bases);
  const { modulus, poisson, thickness } = cfg.backing;
  const wavelength = wrinkleWavelength(thickness, modulus, poisson, cfg.skin.modulus);
  const critical = criticalStrain(modulus, poisson, cfg.skin.modulus);
  const edge = (Math.max(cfg.rows, cfg.cols) - 1) * cfg.pitch / 2;
  const edgeStrain = hoopStrain(k, edge);
  const waves = Math.round((2 * Math.PI * edge) / wavelength);
  const edgeAmplitude = wrinkleAmplitude(wavelength, edgeStrain, critical);
  // With fewer than three waves round the edge the sheet bends as a whole instead of wrinkling.
  const active = waves >= 3 && edgeAmplitude > 0;
  return { active, wavelength, criticalStrain: critical, gaussianCurvature: k, edgeStrain, count: active ? waves : 0, edgeAmplitude: active ? edgeAmplitude : 0 };
}

/** Height the wrinkles add to the backing at (x, y), mm: zero in the troughs, twice the amplitude on the crests. */
export function wrinkleLift(state: WrinkleState, x: number, y: number): number {
  if (!state.active) return 0;
  const rho = Math.hypot(x, y);
  const a = wrinkleAmplitude(state.wavelength, hoopStrain(state.gaussianCurvature, rho), state.criticalStrain);
  return a * (1 + Math.cos(state.count * Math.atan2(y, x)));
}
