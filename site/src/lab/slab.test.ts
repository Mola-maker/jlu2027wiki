import { MeshBasicMaterial } from "three";
import { describe, expect, it } from "vitest";
import { Slab, blurGrid, gridField } from "./slab";

describe("Slab", () => {
  it("places model (x, y, z) at three (x, z, −y) and fills the gap with walls", () => {
    const slab = new Slab(-1, 1, 0, 2, 4, 4, new MeshBasicMaterial(), { top: true, bottom: true });
    slab.update(
      (x) => 1 + x,
      () => -1,
    );
    const pos = slab.mesh.geometry.getAttribute("position");
    let maxY = -Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    for (let v = 0; v < pos.count; v++) {
      maxY = Math.max(maxY, pos.getY(v));
      minY = Math.min(minY, pos.getY(v));
      minZ = Math.min(minZ, pos.getZ(v));
    }
    expect(maxY).toBeCloseTo(2, 6);
    expect(minY).toBeCloseTo(-1, 6);
    expect(minZ).toBeCloseTo(-2, 6);
  });

  it("points the top surface's normals up", () => {
    const slab = new Slab(0, 1, 0, 1, 2, 2, new MeshBasicMaterial(), { top: true, bottom: false });
    slab.update(
      () => 0,
      () => -1,
    );
    expect(slab.mesh.geometry.getAttribute("normal").getY(4)).toBeCloseTo(1, 6);
  });

  it("can shade from one field while standing on another", () => {
    const slab = new Slab(0, 1, 0, 1, 2, 2, new MeshBasicMaterial(), { top: true, bottom: false });
    slab.update(
      () => 0,
      () => -1,
      { shadeTop: (x) => x },
    );
    const geometry = slab.mesh.geometry;
    expect(geometry.getAttribute("position").getY(4)).toBeCloseTo(0, 6);
    expect(geometry.getAttribute("normal").getX(4)).toBeLessThan(-0.5);
  });

  it("writes each vertex's depth below the skin surface", () => {
    const slab = new Slab(0, 1, 0, 1, 2, 2, new MeshBasicMaterial(), { top: false, bottom: true });
    slab.update(
      (x) => 0.2 + x,
      () => -1,
      { surface: (x) => 0.3 + x },
    );
    const geometry = slab.mesh.geometry;
    const depth = geometry.getAttribute("skinDepth");
    const pos = geometry.getAttribute("position");
    for (let v = 0; v < pos.count; v++) {
      const expected = pos.getY(v) < -0.5 ? 1.3 + pos.getX(v) : 0.1;
      expect(depth.getX(v)).toBeCloseTo(expected, 5);
    }
  });
});

describe("gridField", () => {
  it("reproduces a plane exactly and clamps outside the grid", () => {
    const nx = 3;
    const values = [0, 1, 2, 0, 1, 2, 0, 1, 2];
    const field = gridField(values, nx, 3, -1, 1);
    expect(field(-0.5, 0.3)).toBeCloseTo(0.5, 12);
    expect(field(5, 0)).toBeCloseTo(2, 12);
  });
});

describe("blurGrid", () => {
  it("keeps the total of a flat field and spreads a spike to its neighbours", () => {
    const flat = blurGrid([2, 2, 2, 2], 2, 2, 3);
    flat.forEach((v) => expect(v).toBeCloseTo(2, 12));
    const spike = blurGrid([0, 0, 0, 0, 9, 0, 0, 0, 0], 3, 3, 1);
    expect(spike[4]).toBeCloseTo(1, 12);
    expect(spike[0]).toBeCloseTo(9 / 4, 12);
  });
});
