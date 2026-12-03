import { describe, expect, it } from "vitest";
import { canRunBench, chooseLayer, type Capabilities } from "./capability";

const desktop: Capabilities = {
  reducedMotion: false,
  webgl2: true,
  coarsePointer: false,
  narrow: false,
  saveData: false,
  override: null,
};

describe("chooseLayer", () => {
  it("runs the storyboard on a desktop with WebGL 2", () => {
    expect(chooseLayer(desktop)).toBe("l1");
  });

  it.each([
    ["reduced motion", { reducedMotion: true }],
    ["no WebGL 2", { webgl2: false }],
    ["a touch screen", { coarsePointer: true }],
    ["a narrow window", { narrow: true }],
    ["data saver", { saveData: true }],
    ["?3d=off", { override: "off" }],
  ])("falls back to L0 with %s", (_name, change) => {
    expect(chooseLayer({ ...desktop, ...change })).toBe("l0");
  });

  it("lets ?3d=on override the device checks but not a missing WebGL 2", () => {
    expect(chooseLayer({ ...desktop, coarsePointer: true, reducedMotion: true, override: "on" })).toBe("l1");
    expect(chooseLayer({ ...desktop, webgl2: false, override: "on" })).toBe("l0");
  });
});

describe("canRunBench", () => {
  it("needs WebGL 2 only", () => {
    expect(canRunBench({ ...desktop, coarsePointer: true, reducedMotion: true })).toBe(true);
    expect(canRunBench({ ...desktop, webgl2: false })).toBe(false);
    expect(canRunBench({ ...desktop, override: "off" })).toBe(false);
  });
});
