import { describe, expect, it } from "vitest";
import { canRunBench, chooseLayer, chooseProfile, type Capabilities } from "./capability";

const desktop: Capabilities = {
  reducedMotion: false,
  webgl2: true,
  coarsePointer: false,
  narrow: false,
  saveData: false,
  lowMemory: false,
  override: null,
};

describe("chooseLayer", () => {
  it("runs the storyboard on a desktop with WebGL 2", () => {
    expect(chooseLayer(desktop)).toBe("l1");
  });

  it.each([
    ["reduced motion", { reducedMotion: true }],
    ["a touch screen", { coarsePointer: true }],
    ["a narrow window", { narrow: true }],
    ["data saver", { saveData: true }],
    ["low memory", { lowMemory: true }],
  ])("stays on L1 with %s", (_name, change) => {
    expect(chooseLayer({ ...desktop, ...change })).toBe("l1");
  });

  it.each([
    ["no WebGL 2", { webgl2: false }],
    ["?3d=off", { override: "off" }],
    ["?3d=on without WebGL 2", { webgl2: false, override: "on" }],
  ])("falls back to L0 only with %s", (_name, change) => {
    expect(chooseLayer({ ...desktop, ...change })).toBe("l0");
  });
});

describe("chooseProfile", () => {
  it("uses full profile on desktop", () => {
    expect(chooseProfile(desktop)).toBe("full");
    expect(chooseProfile({ ...desktop, narrow: true })).toBe("full");
  });

  it.each([
    ["touch device", { coarsePointer: true }],
    ["data saver", { saveData: true }],
    ["low memory", { lowMemory: true }],
  ])("uses lite profile on %s", (_name, change) => {
    expect(chooseProfile({ ...desktop, ...change })).toBe("lite");
  });
});

describe("canRunBench", () => {
  it("needs WebGL 2 only", () => {
    expect(canRunBench({ ...desktop, coarsePointer: true, reducedMotion: true })).toBe(true);
    expect(canRunBench({ ...desktop, webgl2: false })).toBe(false);
    expect(canRunBench({ ...desktop, override: "off" })).toBe(false);
  });
});
