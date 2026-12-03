import { describe, expect, it } from "vitest";
import { normal, rng } from "./random";

describe("rng", () => {
  it("repeats for the same seed and stays in [0, 1)", () => {
    const a = rng(7);
    const b = rng(7);
    for (let i = 0; i < 100; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("draws standard normals", () => {
    const next = rng(1);
    const draws = Array.from({ length: 20000 }, () => normal(next));
    const mean = draws.reduce((s, v) => s + v, 0) / draws.length;
    const sd = Math.sqrt(draws.reduce((s, v) => s + (v - mean) ** 2, 0) / draws.length);
    expect(Math.abs(mean)).toBeLessThan(0.03);
    expect(sd).toBeCloseTo(1, 1);
  });
});
