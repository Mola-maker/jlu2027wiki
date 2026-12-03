import { describe, expect, it } from "vitest";
import { defaultConfig } from "./config";
import { NeedleLaw, baseSupportStiffness, bendingStiffness, solvePatch, type PatchConfig, type PatchResult } from "./contact";
import { patchMetrics } from "./metrics";

function carried(result: PatchResult, cfg: PatchConfig): number {
  const needles = result.needles.reduce((s, n) => s + n.force, 0);
  let skin = 0;
  for (let k = 0; k < result.heights.length; k++) {
    skin += cfg.skin.foundation * result.h * result.h * Math.max(0, result.surface[k]! - result.heights[k]!);
  }
  return needles + skin;
}

describe("NeedleLaw", () => {
  const law = new NeedleLaw(0.07, 0.5, 0.3, 0.3, 5, 0.6);

  it("is continuous and has the force as the slope of its energy", () => {
    for (const d of [0.05, 0.2, 0.26, 0.5, 0.9, 1.5]) {
      const e = 1e-7;
      expect((law.energy(d + e) - law.energy(d - e)) / (2 * e)).toBeCloseTo(law.force(d), 5);
      expect(law.force(d + 1e-9)).toBeCloseTo(law.force(d - 1e-9), 6);
    }
  });

  it("stops rising once the needle is fully in", () => {
    expect(law.force(5)).toBeCloseTo(law.force(10), 12);
    expect(law.force(10)).toBeCloseTo(0.07 + 0.3 * 0.6, 9);
  });

  it("never carries more than the buckling load", () => {
    const weak = new NeedleLaw(0.3, 0.1, 0.3, 0.3, Infinity, 0.6);
    expect(weak.force(10)).toBeCloseTo(0.1, 12);
  });
});

describe("backing stiffness", () => {
  it("is infinite under a rigid backing and grows with modulus", () => {
    const base = defaultConfig({ backing: "elastomer" }).backing;
    expect(baseSupportStiffness({ ...base, rigid: true }, 0.15)).toBe(Infinity);
    expect(baseSupportStiffness({ ...base, modulus: 20 }, 0.15)).toBeCloseTo(2 * baseSupportStiffness(base, 0.15), 9);
    expect(bendingStiffness({ ...base, thickness: 2 * base.thickness })).toBeCloseTo(8 * bendingStiffness(base), 9);
  });
});

describe("solvePatch", () => {
  it("balances the press force on flat skin, rigid and flexible", () => {
    for (const backing of ["rigid", "elastomer"] as const) {
      const cfg = { ...defaultConfig({ backing, site: "flat" }), force: 8 };
      const result = solvePatch(cfg);
      expect(result.converged).toBe(true);
      expect(carried(result, cfg)).toBeCloseTo(8, 3);
    }
  });

  it("loads nothing when nobody presses", () => {
    const result = solvePatch({ ...defaultConfig({ backing: "rigid" }), force: 0 });
    expect(result.needles.every((n) => n.force === 0)).toBe(true);
  });

  it("leaves the edge of a rigid patch above a plaque while the centre goes in", () => {
    const m = patchMetrics(solvePatch(defaultConfig({ backing: "rigid", site: "plaque" })));
    expect(m.centreInserted).toBe(1);
    expect(m.edgeInserted).toBe(0);
  });

  it("gets more of the edge in with a flexible backing at the same force", () => {
    const rigid = patchMetrics(solvePatch(defaultConfig({ backing: "rigid" })));
    const flexible = patchMetrics(solvePatch(defaultConfig({ backing: "elastomer" })));
    expect(flexible.edgeInserted).toBeGreaterThan(rigid.edgeInserted);
  });

  it("wrinkles a thin stiff film on a plaque and lifts needles on the crests", () => {
    const result = solvePatch({ ...defaultConfig({ backing: "film" }), force: 10 });
    expect(result.wrinkle.active).toBe(true);
    expect(result.needles.some((n) => n.wrinkleLift > 0)).toBe(true);
    expect(solvePatch({ ...defaultConfig({ backing: "film", site: "flat" }), force: 10 }).wrinkle.edgeStrain).toBeLessThan(result.wrinkle.edgeStrain);
  });

  it("does not get blunt tips through a plaque", () => {
    const cfg = defaultConfig({ backing: "elastomer" });
    const blunt = { ...cfg, force: 20, needle: { ...cfg.needle, tipRadius: 0.04 } };
    expect(patchMetrics(solvePatch(blunt)).inserted).toBe(0);
  });

  it("bends long slender dissolving needles as they are pushed in", () => {
    const cfg = defaultConfig({ backing: "elastomer" });
    const slender = { ...cfg, force: 10, needle: { ...cfg.needle, length: 0.9 } };
    expect(patchMetrics(solvePatch(slender)).buckled).toBeGreaterThan(0);
  });

  it("pushes needles into a backing that is too soft", () => {
    const cfg = defaultConfig({ backing: "elastomer", site: "flat" });
    const soft = { ...cfg, force: 10, backing: { ...cfg.backing, modulus: 0.5 } };
    expect(patchMetrics(solvePatch(soft)).sunk).toBeGreaterThan(0);
  });

  it("rejects an impossible patch", () => {
    expect(() => solvePatch({ ...defaultConfig(), pitch: 0 })).toThrow(RangeError);
    expect(() => solvePatch({ ...defaultConfig(), force: -1 })).toThrow(RangeError);
  });
});
