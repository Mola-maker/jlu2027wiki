import { Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { resolveAt, roundedPath } from "./micro";

describe("resolveAt", () => {
  const band: [number, number] = [0.006, 0.0026];

  it("is 0 from the far distance out and 1 from the near one in", () => {
    expect(resolveAt(0.006, band)).toBe(0);
    expect(resolveAt(10, band)).toBe(0);
    expect(resolveAt(0.0026, band)).toBe(1);
    expect(resolveAt(0.0001, band)).toBe(1);
  });

  it("rises steadily as the camera comes in, halfway at the geometric mean", () => {
    let last = 0;
    for (let d = 0.006; d >= 0.0026; d *= 0.97) {
      const value = resolveAt(d, band);
      expect(value).toBeGreaterThanOrEqual(last);
      last = value;
    }
    expect(resolveAt(Math.sqrt(0.006 * 0.0026), band)).toBeCloseTo(0.5, 10);
  });

  it("keeps a level hidden when the distance is not a number", () => {
    expect(resolveAt(Number.NaN, band)).toBe(0);
  });
});

describe("roundedPath", () => {
  const corners = [new Vector3(0, 10, 0), new Vector3(0, 0, 0), new Vector3(10, 0, 0), new Vector3(10, -10, 0)];

  it("starts and ends on the first and last corners", () => {
    const path = roundedPath(corners, 1);
    expect(path.getPointAt(0).distanceTo(corners[0]!)).toBeLessThan(1e-9);
    expect(path.getPointAt(1).distanceTo(corners[3]!)).toBeLessThan(1e-9);
  });

  it("cuts each corner by its radius, no more", () => {
    const length = roundedPath(corners, 1).getLength();
    expect(length).toBeLessThan(30);
    // A quarter circle of radius 1 saves 2 − π/2 per corner; the quadratic curve saves a little less.
    expect(length).toBeGreaterThan(30 - 2 * (2 - Math.PI / 2) - 0.05);
  });

  it("keeps the rounding within half of each leg, so short legs stay straight between turns", () => {
    const short = [new Vector3(0, 4, 0), new Vector3(0, 0, 0), new Vector3(1, 0, 0), new Vector3(1, -4, 0)];
    const path = roundedPath(short, 5);
    for (let t = 0; t <= 1; t += 0.01) {
      const p = path.getPointAt(t);
      expect(p.x).toBeGreaterThanOrEqual(-1e-9);
      expect(p.x).toBeLessThanOrEqual(1 + 1e-9);
    }
    expect(path.getPointAt(0.5).x).toBeCloseTo(0.5, 6);
  });
});
