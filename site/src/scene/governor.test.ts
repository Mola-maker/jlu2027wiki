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
  it("stays at full quality at 60 fps and 30 fps", () => {
    const g60 = new Governor();
    expect(run(g60, 1000 / 60, 10_000)).toEqual([]);
    expect(g60.name).toBe("full");
    expect(g60.fps).toBeCloseTo(60, 0);

    const g30 = new Governor();
    expect(run(g30, 1000 / 30, 10_000)).toEqual([]);
    expect(g30.name).toBe("full");
  });

  it("steps down once after three seconds below 24 fps", () => {
    const g = new Governor();
    expect(run(g, 1000 / 18, 2900)).toEqual([]);
    expect(run(g, 1000 / 18, 200, 2900)).toEqual(["pixelRatio1"]);
  });

  it("steps down to low quality and never exits 3D", () => {
    const g = new Governor();
    const changes = run(g, 1000 / 10, 60_000);
    expect(changes).toEqual(TIERS.slice(1));
    expect(g.name).toBe("low");
  });

  it("restarts the count after a hitch or a background tab", () => {
    const g = new Governor();
    run(g, 1000 / 18, 2000);
    g.sample(1000, 3000);
    expect(run(g, 1000 / 18, 2000, 3000)).toEqual([]);
  });

  it("ignores a short dip", () => {
    const g = new Governor();
    run(g, 1000 / 60, 2000);
    run(g, 1000 / 15, 500, 2000);
    expect(run(g, 1000 / 60, 5000, 2500)).toEqual([]);
  });
});
