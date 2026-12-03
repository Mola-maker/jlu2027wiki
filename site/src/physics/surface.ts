import { mm, value, type ParamFile } from "./params";

export const SITES = ["flat", "plaque", "joint"] as const;
export type SiteKind = (typeof SITES)[number];

/** Skin surface under the patch. Heights and offsets in millimetres; the patch centre is at x = y = 0. */
export interface Site {
  kind: SiteKind;
  plaqueHeight: number;
  plaqueRadius: number;
  jointRadius: number;
  creaseAmplitude: number;
  creaseWavelength: number;
  /** Where the plaque centre sits relative to the patch centre. */
  offsetX: number;
  offsetY: number;
}

export function defaultSite(kind: SiteKind, file?: ParamFile): Site {
  return {
    kind,
    plaqueHeight: mm(value("plaque.height_um", file)),
    plaqueRadius: mm(value("plaque.radius_um", file)),
    jointRadius: mm(value("site.joint_radius_um", file)),
    creaseAmplitude: mm(value("site.crease_amplitude_um", file)),
    creaseWavelength: mm(value("site.crease_wavelength_um", file)),
    offsetX: 0,
    offsetY: 0,
  };
}

/** Same dome as blender/scripts/build_skin.py: zero slope at the rim, so it blends into flat skin. */
export function plaqueHeight(rho: number, height: number, radius: number): number {
  if (rho >= radius) return 0;
  return height * (1 - (rho / radius) ** 2) ** 1.5;
}

export function surfaceHeight(site: Site, x: number, y: number): number {
  switch (site.kind) {
    case "flat":
      return 0;
    case "plaque":
      return plaqueHeight(Math.hypot(x - site.offsetX, y - site.offsetY), site.plaqueHeight, site.plaqueRadius);
    case "joint": {
      // A bent joint is a cylinder along y; the creases run along the bend axis.
      const u = x - site.offsetX;
      const r = site.jointRadius;
      const cylinder = Math.abs(u) < r ? Math.sqrt(r * r - u * u) - r : -r;
      const crease = -site.creaseAmplitude * 0.5 * (1 - Math.cos((2 * Math.PI * u) / site.creaseWavelength));
      return cylinder + crease;
    }
  }
}

/** True where the stratum corneum is thickened, which raises the force to puncture it. */
export function onPlaque(site: Site, x: number, y: number): boolean {
  return site.kind === "plaque" && Math.hypot(x - site.offsetX, y - site.offsetY) < site.plaqueRadius;
}
