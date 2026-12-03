import { describe, expect, it } from "vitest";
import { solvePatch } from "../physics/contact";
import { patchMetrics } from "../physics/metrics";
import { param } from "../physics/params";
import {
  SLIDERS,
  backingPreset,
  defaultState,
  fromPosition,
  roundValue,
  sliderRange,
  stepDone,
  toConfig,
  toPosition,
  type BenchState,
  type Outcome,
} from "./state";

function press(state: BenchState): Outcome {
  const result = solvePatch(toConfig(state));
  return { state, result, metrics: patchMetrics(result) };
}

describe("bench state", () => {
  it("starts from the params file defaults with a rigid backing on the plaque", () => {
    const s = defaultState();
    expect(s.length).toBe(param("needle.length_um").value);
    expect(s.backing).toBe("rigid");
    expect(s.site).toBe("plaque");
  });

  it("converts µm to mm for the model", () => {
    const cfg = toConfig({ ...defaultState(), length: 750, pitch: 800, thickness: 400 });
    expect(cfg.needle.length).toBeCloseTo(0.75, 12);
    expect(cfg.pitch).toBeCloseTo(0.8, 12);
    expect(cfg.backing.thickness).toBeCloseTo(0.4, 12);
  });

  it("gives flexible presets their own thickness and modulus", () => {
    expect(backingPreset("film").thickness).toBeLessThan(backingPreset("elastomer").thickness);
    expect(backingPreset("film").modulus).toBeGreaterThan(backingPreset("elastomer").modulus);
  });

  it("round-trips slider positions within each range", () => {
    for (const slider of SLIDERS) {
      const { min, max } = sliderRange(slider);
      expect(fromPosition(slider, 0)).toBeCloseTo(roundValue(slider, min), 9);
      expect(fromPosition(slider, 1)).toBeCloseTo(roundValue(slider, max), 9);
      const mid = fromPosition(slider, 0.5);
      expect(toPosition(slider, mid)).toBeCloseTo(0.5, 1);
    }
  });

  it("puts the modulus slider on a log scale", () => {
    const modulus = SLIDERS.find((s) => s.key === "modulus")!;
    const { min, max } = sliderRange(modulus);
    expect(fromPosition(modulus, 0.5)).toBeCloseTo(roundValue(modulus, Math.sqrt(min * max)), 6);
  });
});

describe("guided steps follow the model", () => {
  it("step 1: the default press leaves the edge out, a harder press brings it in", () => {
    const start = defaultState();
    expect(stepDone(0, press(start))).toBe(false);
    expect(stepDone(0, press({ ...start, force: 15 }))).toBe(true);
  });

  it("step 2: a film backing on the plaque wrinkles", () => {
    const film = { ...defaultState(), backing: "film" as const, ...backingPreset("film") };
    expect(stepDone(1, press(film))).toBe(true);
    expect(stepDone(1, press(defaultState()))).toBe(false);
  });

  it("step 3: the hint's backing puts every needle in at 5 N", () => {
    const state = { ...defaultState(), backing: "elastomer" as const, thickness: 500, modulus: 100, force: 5 };
    expect(stepDone(2, press(state))).toBe(true);
    expect(stepDone(2, press({ ...state, force: 15 }))).toBe(false);
  });

  it("has nothing to judge before a press", () => {
    expect(stepDone(0, null)).toBe(false);
  });
});
