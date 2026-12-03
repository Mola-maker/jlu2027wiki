import type { PatchConfig, PatchResult } from "../physics/contact";
import { BACKINGS, defaultConfig, type BackingKind } from "../physics/config";
import type { PatchMetrics } from "../physics/metrics";
import { NEEDLE_TYPES, defaultGeometry, modulus, type NeedleType } from "../physics/needle";
import { mm, param, value } from "../physics/params";
import { SITES, type SiteKind } from "../physics/surface";

/** What the reader sets on the bench. Lengths in µm as in params.json, modulus in MPa, force in N. */
export interface BenchState {
  type: NeedleType;
  length: number;
  tip: number;
  pitch: number;
  backing: BackingKind;
  thickness: number;
  modulus: number;
  site: SiteKind;
  force: number;
}

export { BACKINGS, NEEDLE_TYPES, SITES };

/** A slider on the bench, tied to its entry in params.json for range, default and status. */
export interface Slider {
  key: "length" | "tip" | "pitch" | "thickness" | "modulus" | "force";
  path: string;
  unit: string;
  step: number;
  log: boolean;
}

export const SLIDERS: Slider[] = [
  { key: "length", path: "needle.length_um", unit: "µm", step: 10, log: false },
  { key: "tip", path: "needle.tip_radius_um", unit: "µm", step: 1, log: false },
  { key: "pitch", path: "array.pitch_um", unit: "µm", step: 50, log: false },
  { key: "thickness", path: "backing.thickness_um", unit: "µm", step: 5, log: true },
  { key: "modulus", path: "backing.modulus_MPa", unit: "MPa", step: 0, log: true },
  { key: "force", path: "press.force_N", unit: "N", step: 0.5, log: false },
];

export function sliderRange(slider: Slider): { min: number; max: number } {
  const p = param(slider.path);
  if (p.min === undefined || p.max === undefined) throw new Error(`${slider.path} needs min and max for a slider`);
  return { min: p.min, max: p.max };
}

/** Thickness (µm) and modulus (MPa) a backing choice starts from. */
export function backingPreset(kind: BackingKind): { thickness: number; modulus: number } {
  if (kind === "rigid") return { thickness: value("backing.thickness_um"), modulus: value("backing.modulus_MPa") };
  return { thickness: value(`backing_presets.${kind}_thickness_um`), modulus: value(`backing_presets.${kind}_modulus_MPa`) };
}

/** The guided task's start, which is also where section 4 leaves off. */
export function defaultState(): BenchState {
  return {
    type: "dissolving",
    length: value("needle.length_um"),
    tip: value("needle.tip_radius_um"),
    pitch: value("array.pitch_um"),
    backing: "rigid",
    ...backingPreset("rigid"),
    site: "plaque",
    force: value("press.force_N"),
  };
}

export function toConfig(state: BenchState): PatchConfig {
  const base = defaultConfig({ type: state.type, backing: state.backing, site: state.site });
  return {
    ...base,
    pitch: mm(state.pitch),
    needle: { ...defaultGeometry(state.type), length: mm(state.length), tipRadius: mm(state.tip) },
    needleModulus: modulus(state.type),
    backing: { ...base.backing, thickness: mm(state.thickness), modulus: state.modulus },
    force: state.force,
  };
}

/** Maps a slider position in [0, 1] to a value, on a log scale where the slider asks for one. */
export function fromPosition(slider: Slider, position: number): number {
  const { min, max } = sliderRange(slider);
  const t = Math.min(1, Math.max(0, position));
  const raw = slider.log ? min * Math.pow(max / min, t) : min + (max - min) * t;
  return roundValue(slider, raw);
}

export function toPosition(slider: Slider, v: number): number {
  const { min, max } = sliderRange(slider);
  const t = slider.log ? Math.log(v / min) / Math.log(max / min) : (v - min) / (max - min);
  return Math.min(1, Math.max(0, t));
}

/** Rounds to the slider's step, or to two significant figures on a log slider without one. */
export function roundValue(slider: Slider, v: number): number {
  if (slider.step > 0 && !slider.log) return Math.round(v / slider.step) * slider.step;
  const digits = Math.pow(10, Math.floor(Math.log10(Math.abs(v))) - 1);
  return Math.round(v / digits) * digits;
}

/** A finished press, what the guided steps and the A/B slots look at. */
export interface Outcome {
  state: BenchState;
  result: PatchResult;
  metrics: PatchMetrics;
}

export const GUIDE_STEPS = 3;
/** The force ceiling of the guided task's last step, N. */
export const GUIDE_MAX_FORCE = 10;

/** Whether `outcome` completes guided step `step` (0-based). */
export function stepDone(step: number, outcome: Outcome | null): boolean {
  if (!outcome) return false;
  const { state, result, metrics } = outcome;
  switch (step) {
    case 0:
      return state.backing === "rigid" && state.site === "plaque" && metrics.edgeInserted >= 1;
    case 1:
      return state.backing !== "rigid" && state.site === "plaque" && result.wrinkle.active;
    case 2:
      return (
        state.backing !== "rigid" &&
        state.site === "plaque" &&
        state.force <= GUIDE_MAX_FORCE &&
        metrics.insertedFraction >= 1 &&
        metrics.intactFraction >= 1
      );
    default:
      return false;
  }
}
