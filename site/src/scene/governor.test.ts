import { describe, expect, it } from "vitest";
import { Governor, TIERS } from "./governor";

function run(governor: Governor, frameMs: number, durationMs: number, start = 0): (string | null)[] {
  const changes: (string | null)[] = [];
  for (let t = start + frameMs; t <= start + durationMs; t += frameMs) {
    const change = governor.sample(frameMs, t);
    if (change) changes.push(change);
  }
  return changes;
}

describe("Governor", () => {
  it("stays at full quality at 60 fps", () => {
    const g = new Governor();
    expect(run(g, 1000 / 60, 10_000)).toEqual([]);
    expect(g.name).toBe("full");
    expect(g.fps).toBeCloseTo(60, 0);
  });

  it("steps down once after two seconds below 45 fps", () => {
    const g = new Governor();
    expect(run(g, 1000 / 30, 1900)).toEqual([]);
    expect(run(g, 1000 / 30, 1000, 1900)).toEqual(["pixelRatio1"]);
  });

  it("needs another two seconds of slow frames for each further step", () => {
    const g = new Governor();
    const changes = run(g, 1000 / 20, 30_000);
    expect(changes).toEqual(TIERS.slice(1));
    expect(g.name).toBe("l0");
  });

  it("restarts the count after a hitch or a background tab", () => {
    const g = new Governor();
    run(g, 1000 / 30, 1500);
    g.sample(1000, 2500);
    expect(run(g, 1000 / 30, 1500, 2500)).toEqual([]);
  });

  it("ignores a short dip", () => {
    const g = new Governor();
    run(g, 1000 / 60, 2000);
    run(g, 1000 / 20, 500, 2000);
    expect(run(g, 1000 / 60, 5000, 2500)).toEqual([]);
  });
});
