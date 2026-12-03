import { describe, expect, it } from "vitest";
import { defaultSite, onPlaque, plaqueHeight, surfaceHeight } from "./surface";

describe("plaqueHeight", () => {
  it("peaks at the centre and meets flat skin at the rim with zero slope", () => {
    expect(plaqueHeight(0, 0.4, 3)).toBeCloseTo(0.4, 12);
    expect(plaqueHeight(3, 0.4, 3)).toBe(0);
    expect(plaqueHeight(5, 0.4, 3)).toBe(0);
    const slope = (e: number) => (plaqueHeight(3 - e, 0.4, 3) - plaqueHeight(3 - 2 * e, 0.4, 3)) / e;
    expect(Math.abs(slope(1e-8))).toBeLessThan(1e-4);
    expect(Math.abs(slope(1e-8))).toBeLessThan(Math.abs(slope(1e-4)));
  });
});

describe("surfaceHeight", () => {
  it("is zero on flat skin", () => {
    expect(surfaceHeight(defaultSite("flat"), 1.2, -0.7)).toBe(0);
  });

  it("follows the plaque offset", () => {
    const site = { ...defaultSite("plaque"), offsetX: 0.5 };
    expect(surfaceHeight(site, 0.5, 0)).toBeCloseTo(site.plaqueHeight, 12);
    expect(onPlaque(site, 0.5 + site.plaqueRadius + 0.1, 0)).toBe(false);
    expect(onPlaque(site, 0.5, 0)).toBe(true);
  });

  it("curves away along x over a joint and is the same along y", () => {
    const site = defaultSite("joint");
    expect(surfaceHeight(site, 0, 0)).toBeCloseTo(0, 12);
    expect(surfaceHeight(site, 2, 0)).toBeLessThan(0);
    expect(surfaceHeight(site, 2, 1.3)).toBeCloseTo(surfaceHeight(site, 2, -0.4), 12);
    expect(surfaceHeight(site, 1.1, 0)).toBeCloseTo(surfaceHeight(site, -1.1, 0), 12);
  });
});
