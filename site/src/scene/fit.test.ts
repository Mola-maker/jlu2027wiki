import { describe, expect, it } from "vitest";
import { fitToRegion } from "./fit";

const FOV = 28.4;

/** Where a point at horizontal angle `x` (as tan of the angle off the camera axis) lands on the canvas. */
function screenX(fit: ReturnType<typeof fitToRegion>, tanX: number): number {
  const halfWidth = Math.tan((fit.fov * Math.PI) / 360) * fit.aspect;
  const fullX = ((tanX / halfWidth + 1) / 2) * fit.fullWidth;
  return fullX - fit.offsetX;
}

/** Where a point at vertical angle `y` (as tan of the angle off the camera axis, +y up) lands on the canvas from the top. */
function screenY(fit: ReturnType<typeof fitToRegion>, tanY: number): number {
  const halfHeight = Math.tan((fit.fov * Math.PI) / 360);
  const fullY = ((1 - tanY / halfHeight) / 2) * fit.fullHeight;
  return fullY - fit.offsetY;
}

describe("fitToRegion", () => {
  it("leaves a shot alone when the region is the whole canvas at the design aspect", () => {
    const fit = fitToRegion(FOV, 16 / 9, 1600, 900, { left: 0, right: 1600 });
    expect(fit.fov).toBeCloseTo(FOV, 6);
    expect(fit.offsetX).toBeCloseTo(0, 6);
    expect(fit.offsetY).toBeCloseTo(0, 6);
    expect(fit.fullWidth).toBeCloseTo(1600, 6);
  });

  it("centres the shot on the region", () => {
    const fit = fitToRegion(FOV, 16 / 9, 1920, 1080, { left: 760, right: 1720 });
    expect(screenX(fit, 0)).toBeCloseTo(1240, 6);
    expect(screenY(fit, 0)).toBeCloseTo(540, 6);
  });

  it("widens the view so the designed width fits a narrow region", () => {
    const region = { left: 760, right: 1720 };
    const fit = fitToRegion(FOV, 16 / 9, 1920, 1080, region);
    expect(fit.fov).toBeGreaterThan(FOV);
    const designHalf = Math.tan((FOV * Math.PI) / 360) * (16 / 9);
    expect(screenX(fit, designHalf)).toBeCloseTo(region.right, 6);
    expect(screenX(fit, -designHalf)).toBeCloseTo(region.left, 6);
  });

  it("keeps the field of view in a region wider than the design", () => {
    const fit = fitToRegion(FOV, 16 / 9, 2560, 900, { left: 0, right: 2560 });
    expect(fit.fov).toBeCloseTo(FOV, 6);
  });

  it("frames the shot vertically inside an upper band on narrow screens", () => {
    const region = { left: 0, right: 390, top: 48, bottom: 456 };
    const fit = fitToRegion(FOV, 1, 390, 844, region);
    expect(screenX(fit, 0)).toBeCloseTo(195, 6);
    expect(screenY(fit, 0)).toBeCloseTo((48 + 456) / 2, 6);
    const designHalfX = Math.tan((FOV * Math.PI) / 360) * 1;
    expect(screenX(fit, designHalfX)).toBeCloseTo(region.right, 6);
    expect(screenX(fit, -designHalfX)).toBeCloseTo(region.left, 6);

    const wideBand = { left: 0, right: 700, top: 48, bottom: 398 };
    const wideFit = fitToRegion(FOV, 1, 700, 760, wideBand);
    expect(wideFit.fov).toBeCloseTo(FOV, 6);
    const designHalfY = Math.tan((FOV * Math.PI) / 360);
    expect(screenY(wideFit, designHalfY)).toBeCloseTo(wideBand.top, 6);
    expect(screenY(wideFit, -designHalfY)).toBeCloseTo(wideBand.bottom, 6);
  });
});
