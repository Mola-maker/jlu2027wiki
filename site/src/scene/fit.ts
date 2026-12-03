/** A horizontal band of the canvas, in CSS pixels, where the 3D subject should sit. */
export interface Region {
  left: number;
  right: number;
}

/** Camera settings that put a shot designed for one frame into a region of a wider canvas. */
export interface Fit {
  /** Vertical field of view in degrees. */
  fov: number;
  aspect: number;
  fullWidth: number;
  fullHeight: number;
  offsetX: number;
  width: number;
  height: number;
}

/**
 * Fits a shot designed with vertical field of view `designFov` (degrees) and aspect `designAspect`
 * into `region` of a `width` × `height` canvas. The shot's centre lands on the region's centre, and
 * the field of view widens when the region is narrower than the design, so nothing the shot was
 * framed to show is cut off at the sides. Pass the result to `camera.setViewOffset`.
 */
export function fitToRegion(designFov: number, designAspect: number, width: number, height: number, region: Region): Fit {
  const regionWidth = Math.max(1, region.right - region.left);
  const aspect = regionWidth / height;
  const half = (designFov * Math.PI) / 360;
  const fov = aspect < designAspect ? (Math.atan((Math.tan(half) * designAspect) / aspect) * 360) / Math.PI : designFov;
  const fullWidth = aspect * height;
  const centre = (region.left + region.right) / 2;
  return { fov, aspect, fullWidth, fullHeight: height, offsetX: fullWidth / 2 - centre, width, height };
}
