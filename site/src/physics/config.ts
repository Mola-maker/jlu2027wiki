import type { Backing, PatchConfig, SkinMechanics } from "./contact";
import { defaultGeometry, insertionConstants, modulus, tipSupport, type NeedleType } from "./needle";
import { mm, value, type ParamFile } from "./params";
import { defaultSite, type SiteKind } from "./surface";

export const BACKINGS = ["rigid", "film", "elastomer"] as const;
export type BackingKind = (typeof BACKINGS)[number];

export function defaultBacking(kind: BackingKind, file?: ParamFile): Backing {
  const poisson = value("backing.poisson", file);
  if (kind === "rigid") {
    return { rigid: true, modulus: value("backing.modulus_MPa", file), thickness: mm(value("backing.thickness_um", file)), poisson };
  }
  return {
    rigid: false,
    modulus: value(`backing_presets.${kind}_modulus_MPa`, file),
    thickness: mm(value(`backing_presets.${kind}_thickness_um`, file)),
    poisson,
  };
}

export function defaultSkin(file?: ParamFile): SkinMechanics {
  return {
    foundation: value("skin_mechanics.foundation_N_per_mm3", file),
    modulus: value("skin_mechanics.modulus_MPa", file),
    tenting: value("insertion.tenting_stiffness_N_per_mm", file),
    embedded: value("insertion.embedded_stiffness_N_per_mm", file),
    plaqueFactor: value("insertion.plaque_factor", file),
  };
}

/** The patch from params.json, with the choices a reader makes on the bench. */
export function defaultConfig(
  choice: { type?: NeedleType; backing?: BackingKind; site?: SiteKind } = {},
  file?: ParamFile,
): PatchConfig {
  const type = choice.type ?? "dissolving";
  return {
    rows: value("array.rows", file),
    cols: value("array.cols", file),
    pitch: mm(value("array.pitch_um", file)),
    margin: mm(value("backing.margin_um", file)),
    needle: defaultGeometry(type, file),
    needleModulus: modulus(type, file),
    tipSupport: tipSupport(file),
    backing: defaultBacking(choice.backing ?? "rigid", file),
    site: defaultSite(choice.site ?? "plaque", file),
    force: value("press.force_N", file),
    skin: defaultSkin(file),
    insertion: insertionConstants(file),
  };
}
