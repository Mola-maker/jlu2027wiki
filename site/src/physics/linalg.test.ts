import { describe, expect, it } from "vitest";
import { BandMatrix, DenseLU } from "./linalg";

describe("DenseLU", () => {
  it("solves a system that needs pivoting", () => {
    const a = Float64Array.from([0, 2, 1, 1, 1, 1, 2, 1, 3]);
    const x = new DenseLU(a, 3).solve(Float64Array.from([7, 6, 13]));
    expect([...x].map((v) => +v.toFixed(10))).toEqual([1, 2, 3]);
  });

  it("rejects a singular matrix", () => {
    expect(() => new DenseLU(Float64Array.from([1, 2, 2, 4]), 2)).toThrow();
  });
});

describe("BandMatrix", () => {
  it("matches a dense solve on a banded SPD system", () => {
    const n = 6;
    const band = new BandMatrix(n, 2);
    const dense = new Float64Array(n * n);
    for (let i = 0; i < n; i++) {
      for (const [j, v] of [[i, 6], [i - 1, -2], [i - 2, 1]] as const) {
        if (j < 0) continue;
        band.add(i, j, v);
        dense[i * n + j] = v;
        dense[j * n + i] = v;
      }
    }
    const b = Float64Array.from([1, 2, 3, 4, 5, 6]);
    const xb = band.solve(b)!;
    const xd = new DenseLU(dense, n).solve(b);
    xb.forEach((v, i) => expect(v).toBeCloseTo(xd[i]!, 10));
    expect(band.get(0, 2)).toBe(1);
    expect(band.get(0, 5)).toBe(0);
  });

  it("returns null for a matrix that is not positive definite", () => {
    const band = new BandMatrix(2, 1);
    band.add(0, 0, 1);
    band.add(1, 1, 1);
    band.add(1, 0, 2);
    expect(band.solve(Float64Array.from([1, 1]))).toBeNull();
  });

  it("refuses an entry outside the band", () => {
    expect(() => new BandMatrix(4, 1).add(3, 0, 1)).toThrow();
  });
});
