import { describe, expect, it } from "vitest";
import { drapeWeights, gridOrder, sampleSheet, type Vec3 } from "./drape";

const FRAMES = [56, 60, 69, 78, 87, 96];

describe("drapeWeights", () => {
  it("shows the flat sheet up to the first frame", () => {
    expect(drapeWeights(0, FRAMES, 5)).toEqual([0, 0, 0, 0, 0]);
    expect(drapeWeights(56, FRAMES, 5)).toEqual([0, 0, 0, 0, 0]);
  });

  it("blends from the flat sheet into the first target", () => {
    expect(drapeWeights(58, FRAMES, 5)).toEqual([0.5, 0, 0, 0, 0]);
  });

  it("hits each target exactly on its frame and blends between neighbours", () => {
    expect(drapeWeights(69, FRAMES, 5)).toEqual([0, 1, 0, 0, 0]);
    const mid = drapeWeights(73.5, FRAMES, 5);
    expect(mid[1]).toBeCloseTo(0.5, 12);
    expect(mid[2]).toBeCloseTo(0.5, 12);
    expect(mid.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
  });

  it("holds the last target after the last frame", () => {
    expect(drapeWeights(100, FRAMES, 5)).toEqual([0, 0, 0, 0, 1]);
  });

  it("rejects a schedule that does not match the targets", () => {
    expect(() => drapeWeights(60, FRAMES, 4)).toThrow();
  });
});

function grid(n: number, height: (x: number, z: number) => number): Vec3[] {
  const points: Vec3[] = [];
  for (let j = 0; j <= n; j += 1) for (let i = 0; i <= n; i += 1) points.push([i, height(i, j), j]);
  return points;
}

describe("sampleSheet", () => {
  it("interpolates a tilted plane exactly and returns its normal on the up side", () => {
    const n = 4;
    const points = grid(n, (x) => 0.5 * x);
    const { position, normal } = sampleSheet(points, n, 1.25, 2.5, [0, 1, 0]);
    expect(position[0]).toBeCloseTo(1.25, 12);
    expect(position[1]).toBeCloseTo(0.625, 12);
    expect(position[2]).toBeCloseTo(2.5, 12);
    const expected = [-0.5, 1, 0].map((c) => c / Math.hypot(0.5, 1));
    normal.forEach((c, k) => expect(c).toBeCloseTo(expected[k]!, 12));
  });

  it("clamps to the sheet's edge", () => {
    const n = 2;
    const points = grid(n, () => 1);
    expect(sampleSheet(points, n, 2, 2, [0, 1, 0]).position).toEqual([2, 1, 2]);
  });
});

describe("gridOrder", () => {
  it("finds each grid point among shuffled and duplicated vertices", () => {
    const n = 2;
    const coords: [number, number][] = [];
    for (let j = 0; j <= n; j += 1) for (let i = 0; i <= n; i += 1) coords.push([i, j]);
    const shuffled = [...coords].reverse();
    shuffled.push(coords[4]!);
    const order = gridOrder(shuffled.length, n, (v) => shuffled[v]!);
    order.forEach((v, k) => expect(shuffled[v]).toEqual(coords[k]));
  });

  it("reports a missing grid point", () => {
    expect(() => gridOrder(1, 1, () => [0, 0])).toThrow(/grid point/);
  });
});
