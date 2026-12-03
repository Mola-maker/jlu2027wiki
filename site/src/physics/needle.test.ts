import { describe, expect, it } from "vitest";
import { bucklingLoad, coreRadiusAt, defaultGeometry, insertionForce, secondMomentAt, tipArea, rimRadius } from "./needle";

const E = 3000;

describe("tipArea", () => {
  it("is the tip disc for solid and dissolving needles", () => {
    const g = defaultGeometry("solid");
    expect(tipArea(g)).toBeCloseTo(Math.PI * g.tipRadius ** 2, 12);
    expect(tipArea({ ...g, type: "dissolving" })).toBeCloseTo(tipArea(g), 12);
  });

  it("adds the coating to the tip radius of a coated needle", () => {
    const g = defaultGeometry("coated");
    expect(tipArea(g)).toBeCloseTo(Math.PI * (g.tipRadius + g.coating) ** 2, 12);
  });

  it("is the rim annulus for a hollow needle", () => {
    const g = defaultGeometry("hollow");
    expect(tipArea(g)).toBeCloseTo(Math.PI * (rimRadius(g) ** 2 - g.lumenRadius ** 2), 12);
  });
});

describe("insertionForce", () => {
  const c = { baseForce: 0.03, areaPressure: 50 };

  it("is linear in tip area", () => {
    expect(insertionForce(0, c)).toBeCloseTo(0.03, 12);
    expect(insertionForce(0.002, c)).toBeCloseTo(0.13, 12);
  });

  it("scales with the site factor", () => {
    expect(insertionForce(0.002, c, 2)).toBeCloseTo(0.26, 12);
  });

  it("rejects a negative area or a non-positive factor", () => {
    expect(() => insertionForce(-1, c)).toThrow(RangeError);
    expect(() => insertionForce(1, c, 0)).toThrow(RangeError);
  });
});

describe("geometry along the needle", () => {
  it("tapers from the base radius to the tip radius", () => {
    const g = defaultGeometry("solid");
    expect(coreRadiusAt(g, 0)).toBeCloseTo(g.baseRadius, 12);
    expect(coreRadiusAt(g, g.length)).toBeCloseTo(g.tipRadius, 12);
    expect(secondMomentAt(g, 0)).toBeCloseTo((Math.PI / 4) * g.baseRadius ** 4, 15);
  });

  it("subtracts the bore for a hollow needle", () => {
    const g = defaultGeometry("hollow");
    expect(secondMomentAt(g, 0)).toBeCloseTo((Math.PI / 4) * (g.baseRadius ** 4 - g.lumenRadius ** 4), 15);
  });
});

describe("bucklingLoad", () => {
  const uniform = { ...defaultGeometry("dissolving"), tipRadius: 0.15, baseRadius: 0.15 };

  it("matches Euler's formula for a uniform clamped-pinned column, K = 0.699", () => {
    const span = uniform.length - 0.05;
    const ei = E * (Math.PI / 4) * 0.15 ** 4;
    const euler = (Math.PI ** 2 * ei) / (0.699 * span) ** 2;
    expect(bucklingLoad(uniform, E, 0.05, 120) / euler).toBeCloseTo(1, 2);
  });

  it("falls with the square of the span", () => {
    const short = bucklingLoad({ ...uniform, length: 0.4 }, E, 0);
    const long = bucklingLoad({ ...uniform, length: 0.8 }, E, 0);
    expect(short / long).toBeCloseTo(4, 2);
  });

  it("is lower for a sharper taper", () => {
    const solid = defaultGeometry("solid");
    expect(bucklingLoad(solid, E, 0.03)).toBeLessThan(bucklingLoad({ ...solid, tipRadius: 0.04 }, E, 0.03));
  });

  it("rises when the skin holds more of the tip", () => {
    const g = defaultGeometry("dissolving");
    expect(bucklingLoad(g, E, 0.05)).toBeGreaterThan(bucklingLoad(g, E, 0.02));
  });

  it("rejects a support longer than the needle or a non-positive modulus", () => {
    const g = defaultGeometry("dissolving");
    expect(() => bucklingLoad(g, E, g.length)).toThrow(RangeError);
    expect(() => bucklingLoad(g, 0, 0.03)).toThrow(RangeError);
  });
});
