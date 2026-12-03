import { describe, expect, it } from "vitest";
import shotFile from "../../../shared/story_shots.json";
import { DEFAULT_LIGHTS, cameraPosition, lensFov, parseShots, sampleLights, sampleShot, type ShotKey } from "./shots";

const key = (frame: number, distance: number, extra: Partial<ShotKey> = {}): ShotKey => ({
  frame,
  target: [0, 0, 0],
  azimuth: 0,
  elevation: 10,
  distance,
  lens: 50,
  ...extra,
});

describe("sampleShot", () => {
  it("passes through every key and holds still outside them", () => {
    const keys = [key(0, 20), key(40, 8), key(100, 4)];
    for (const k of keys) expect(sampleShot(keys, k.frame).distance).toBeCloseTo(k.distance, 10);
    expect(sampleShot(keys, -10).distance).toBeCloseTo(20, 10);
    expect(sampleShot(keys, 150).distance).toBeCloseTo(4, 10);
  });

  it("never overshoots between keys, so a camera easing down cannot dip past its last key", () => {
    const keys = [key(0, 20, { elevation: 30 }), key(10, 5, { elevation: 3 }), key(100, 4.8, { elevation: 2.5 })];
    for (let f = 0; f <= 100; f += 0.5) {
      const pose = sampleShot(keys, f);
      expect(pose.distance).toBeGreaterThanOrEqual(4.8 - 1e-9);
      expect(pose.elevation).toBeGreaterThanOrEqual(2.5 - 1e-9);
    }
  });

  it("comes to rest on a held key", () => {
    const keys = [key(0, 20), key(50, 10, { hold: true }), key(100, 5)];
    const step = Math.abs(sampleShot(keys, 50.01).distance - sampleShot(keys, 50).distance);
    const travel = Math.abs(sampleShot(keys, 25.01).distance - sampleShot(keys, 25).distance);
    expect(step).toBeLessThan(travel / 100);
  });

  it("jumps at a cut instead of travelling to it", () => {
    const keys = [key(0, 20), key(50, 18), key(51, 5, { cut: true }), key(100, 4)];
    expect(sampleShot(keys, 50.5).distance).toBeCloseTo(18, 10);
    expect(sampleShot(keys, 51).distance).toBeCloseTo(5, 10);
  });

  it("moves distance evenly on a log scale", () => {
    expect(sampleShot([key(0, 16), key(100, 4)], 50).distance).toBeCloseTo(8, 10);
  });
});

describe("cameraPosition", () => {
  it("stands in front of the target at azimuth 0 and above it at elevation 90", () => {
    const front = cameraPosition({ target: [1, 2, 3], azimuth: 0, elevation: 0, distance: 5, lens: 50 });
    expect(front.map((v) => +v.toFixed(9))).toEqual([1, -3, 3]);
    const right = cameraPosition({ target: [0, 0, 0], azimuth: 90, elevation: 0, distance: 5, lens: 50 });
    expect(right[0]).toBeCloseTo(5, 9);
  });
});

describe("lensFov", () => {
  it("gives 2·atan(18/lens) on the 36 mm frame", () => {
    expect(lensFov(18, 36)).toBeCloseTo(90, 9);
  });
});

describe("parseShots", () => {
  const valid = { about: "", sensor: 36, clips: { s1: [key(0, 10), key(10, 5)] } };

  it("accepts the shipped shot file", () => {
    expect(() => parseShots(shotFile)).not.toThrow();
  });

  it.each([
    ["a missing sensor", { ...valid, sensor: undefined }],
    ["a clip with no keys", { ...valid, clips: { s1: [] } }],
    ["a target of two numbers", { ...valid, clips: { s1: [{ ...key(0, 10), target: [0, 0] }] } }],
    ["a non-finite value", { ...valid, clips: { s1: [key(0, Number.NaN)] } }],
    ["a negative distance", { ...valid, clips: { s1: [key(0, -1)] } }],
    ["elevation at the pole", { ...valid, clips: { s1: [key(0, 10, { elevation: 90 })] } }],
    ["frames that do not rise", { ...valid, clips: { s1: [key(10, 10), key(10, 5)] } }],
  ])("rejects %s", (_name, raw) => {
    expect(() => parseShots(raw)).toThrow(/story_shots\.json/);
  });
});

describe("sampleLights", () => {
  it("keeps the default lights for a clip without light keys", () => {
    expect(sampleLights(undefined, 40)).toEqual(DEFAULT_LIGHTS);
  });

  it("carries what a key leaves out from the key before it", () => {
    const keys = [
      { frame: 0, key: [-30, 12, 1.4] as [number, number, number] },
      { frame: 50, focus: 1 },
      { frame: 100, fill: 0.5 },
    ];
    expect(sampleLights(keys, 50)).toEqual({ key: [-30, 12, 1.4], rim: DEFAULT_LIGHTS.rim, fill: 1, focus: 1 });
    const end = sampleLights(keys, 120);
    expect(end.fill).toBeCloseTo(0.5, 12);
    expect(end.focus).toBeCloseTo(1, 12);
  });

  it("moves smoothly between keys without overshooting", () => {
    const keys = [
      { frame: 0, key: [-60, 10, 1] as [number, number, number] },
      { frame: 40, key: [-20, 40, 1] as [number, number, number] },
      { frame: 80, key: [-20, 40, 1] as [number, number, number] },
    ];
    for (let f = 0; f <= 80; f += 1) {
      const [azimuth, elevation] = sampleLights(keys, f).key;
      expect(azimuth).toBeLessThanOrEqual(-20 + 1e-9);
      expect(elevation).toBeLessThanOrEqual(40 + 1e-9);
    }
  });
});

describe("parseShots lights", () => {
  it("rejects a light key with a bad triple or focus", () => {
    const base = { about: "", sensor: 36, clips: {} };
    expect(() => parseShots({ ...base, lights: { s1: [{ frame: 0, key: [1, 2] }] } })).toThrow(/three numbers/);
    expect(() => parseShots({ ...base, lights: { s1: [{ frame: 0, focus: 2 }] } })).toThrow(/focus/);
  });
});
