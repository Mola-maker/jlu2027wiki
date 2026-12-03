import { describe, expect, it } from "vitest";
import type { NeedleResult, NeedleState, PatchResult } from "./contact";
import { patchMetrics, ring } from "./metrics";

function result(states: NeedleState[][]): PatchResult {
  const needles: NeedleResult[] = states.flatMap((row, r) =>
    row.map((state, c) => ({
      row: r,
      col: c,
      x: c,
      y: r,
      length: 0.6,
      state,
      force: state === "lifted" ? 0 : 0.1,
      overlap: 0,
      depth: 0,
      baseSink: 0,
      insertionForce: 0.05,
      bucklingLoad: 0.5,
      wrinkleLift: 0,
    })),
  );
  return {
    peakSkinPressure: 12,
    nx: 1,
    ny: 1,
    h: 1,
    x0: 0,
    heights: new Float64Array(1),
    surface: new Float64Array(1),
    needles,
    wrinkle: { active: false, wavelength: 0, criticalStrain: 0, gaussianCurvature: 0, edgeStrain: 0, count: 0, edgeAmplitude: 0 },
    converged: true,
  };
}

describe("ring", () => {
  it("numbers an 8 × 8 array from the middle out", () => {
    expect(ring(3, 4, 8, 8)).toBe(0);
    expect(ring(2, 5, 8, 8)).toBe(1);
    expect(ring(0, 3, 8, 8)).toBe(3);
  });
});

describe("patchMetrics", () => {
  it("splits contact into centre and edge and counts damaged needles", () => {
    const I: NeedleState = "inserted";
    const L: NeedleState = "lifted";
    const B: NeedleState = "buckled";
    const m = patchMetrics(
      result([
        [L, L, L, L],
        [L, I, I, L],
        [L, I, B, L],
        [L, L, L, I],
      ]),
    );
    expect(m.count).toBe(16);
    expect(m.inserted).toBe(4);
    expect(m.centreInserted).toBe(3 / 4);
    expect(m.edgeInserted).toBe(1 / 12);
    expect(m.intactFraction).toBe(15 / 16);
    expect(m.marginOfSafety).toBeCloseTo(10, 12);
    expect(m.peakLoadRatio).toBeCloseTo(0.2, 12);
    expect(m.peakSkinPressure).toBe(12);
  });
});
