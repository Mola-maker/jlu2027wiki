import { describe, expect, it } from "vitest";
import { defaultConfig } from "./config";
import { defaultTolerances, monteCarlo, samplePress, spread } from "./montecarlo";
import { rng } from "./random";

describe("spread", () => {
  it("gives the mean, sample standard deviation and range", () => {
    const s = spread([1, 2, 3, 4]);
    expect(s.mean).toBe(2.5);
    expect(s.sd).toBeCloseTo(Math.sqrt(5 / 3), 12);
    expect([s.min, s.max]).toEqual([1, 4]);
  });
});

describe("samplePress", () => {
  it("draws per-needle scales and keeps every quantity positive", () => {
    const cfg = samplePress(defaultConfig(), { ...defaultTolerances(), forceCv: 5, lengthCv: 5 }, rng(3));
    expect(cfg.lengthScale).toHaveLength(64);
    expect(Math.min(...cfg.lengthScale!)).toBeGreaterThan(0);
    expect(cfg.force).toBeGreaterThanOrEqual(0);
    expect(cfg.backing.thickness).toBeGreaterThan(0);
  });
});

describe("monteCarlo", () => {
  it("repeats for a seed and reports a spread between presses", () => {
    const tol = { ...defaultTolerances(), samples: 6 };
    const a = monteCarlo(defaultConfig({ backing: "elastomer" }), tol, 11);
    const b = monteCarlo(defaultConfig({ backing: "elastomer" }), tol, 11);
    expect(a.runs).toHaveLength(6);
    expect(a.inserted).toEqual(b.inserted);
    expect(a.inserted.sd).toBeGreaterThan(0);
  });

  it("shows no spread when nothing varies", () => {
    const none = { lengthCv: 0, tipCv: 0, forceCv: 0, offset: 0, thicknessCv: 0, samples: 3 };
    expect(monteCarlo(defaultConfig(), none).inserted.sd).toBe(0);
  });
});
