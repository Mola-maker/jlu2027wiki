import { describe, expect, it } from "vitest";
import { criticalStrain, fittedGaussianCurvature, hoopStrain, wrinkleAmplitude, wrinkleLift, wrinkleWavelength, type WrinkleState } from "./wrinkle";

describe("film on a soft substrate", () => {
  it("gives the classical wavelength and threshold", () => {
    const eBar = 2500 / (1 - 0.4 ** 2);
    expect(wrinkleWavelength(0.025, 2500, 0.4, 0.1)).toBeCloseTo(2 * Math.PI * 0.025 * Math.cbrt(eBar / 0.3), 10);
    expect(criticalStrain(2500, 0.4, 0.1)).toBeCloseTo(0.25 * Math.pow(0.3 / eBar, 2 / 3), 12);
  });

  it("wrinkles only past the threshold, with amplitude from conserved length", () => {
    expect(wrinkleAmplitude(3, 0.001, 0.002)).toBe(0);
    expect(wrinkleAmplitude(3, 0.011, 0.002)).toBeCloseTo((3 / Math.PI) * Math.sqrt(0.009), 12);
  });

  it("compresses a disc on a sphere by Kρ²/6 and not on a saddle", () => {
    expect(hoopStrain(1 / 100, 2)).toBeCloseTo(4 / 600, 12);
    expect(hoopStrain(-0.01, 2)).toBe(0);
  });
});

describe("fittedGaussianCurvature", () => {
  const grid = (f: (x: number, y: number) => number) => {
    const pts = [];
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) pts.push({ x: i * 0.6, y: j * 0.6, z: f(i * 0.6, j * 0.6) });
    return pts;
  };

  it("reads 1/R² off a cap and zero off a cylinder", () => {
    expect(fittedGaussianCurvature(grid((x, y) => -(x * x + y * y) / 20))).toBeCloseTo(1 / 100, 10);
    expect(fittedGaussianCurvature(grid((x) => -(x * x) / 20))).toBeCloseTo(0, 10);
  });
});

describe("wrinkleLift", () => {
  const state: WrinkleState = {
    active: true,
    wavelength: 3,
    criticalStrain: 0.001,
    gaussianCurvature: 0.02,
    edgeStrain: 0,
    count: 4,
    edgeAmplitude: 0,
  };

  it("is zero in the troughs and twice the amplitude on the crests", () => {
    const a = wrinkleAmplitude(3, hoopStrain(0.02, 2), 0.001);
    expect(wrinkleLift(state, 2, 0)).toBeCloseTo(2 * a, 12);
    const trough = (Math.PI / 4) * 1;
    expect(wrinkleLift(state, 2 * Math.cos(trough), 2 * Math.sin(trough))).toBeCloseTo(0, 12);
  });

  it("is zero when the backing does not wrinkle", () => {
    expect(wrinkleLift({ ...state, active: false }, 2, 0)).toBe(0);
  });
});
