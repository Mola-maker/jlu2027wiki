import { BufferAttribute, BufferGeometry } from "three";
import { describe, expect, it } from "vitest";
import { fitNeedleAxis } from "./finish";

function cloud(points: number[][]): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(points.flat()), 3));
  return geometry;
}

const axisOf = (geometry: BufferGeometry) => Array.from(geometry.getAttribute("needleAxis").array.slice(0, 3));

describe("fitNeedleAxis", () => {
  it("puts a whole needle's axis through the middle of its bounds, from the base at y = 0", () => {
    const geometry = cloud([
      [-0.15, 0, -0.15],
      [0.15, 0, 0.15],
      [0, 0.6, 0],
    ]);
    fitNeedleAxis(geometry, false);
    expect(axisOf(geometry)).toEqual([0, 0, 0]);
  });

  it("puts a half needle's axis on its cut face, for a needle standing tip down away from the origin", () => {
    // Section 3's lineup: base at y = 0.018, tip below, cut face at z = 0.001, axis at x = 1.65.
    const geometry = cloud([
      [1.5, 0.018, -0.15],
      [1.8, 0.018, 0.001],
      [1.65, -0.582, 0.001],
    ]);
    fitNeedleAxis(geometry, true);
    const [x, base, z] = axisOf(geometry);
    expect(x).toBeCloseTo(1.65, 6);
    expect(base).toBeCloseTo(0.018, 6);
    expect(z).toBeCloseTo(0.001, 6);
  });

  it("writes the axis to every vertex", () => {
    const geometry = cloud([
      [-1, 0, -1],
      [1, 1, 1],
      [0, 0.5, 0],
    ]);
    fitNeedleAxis(geometry, false);
    expect(geometry.getAttribute("needleAxis").count).toBe(3);
    expect(geometry.getAttribute("needleAxis").itemSize).toBe(3);
  });
});
