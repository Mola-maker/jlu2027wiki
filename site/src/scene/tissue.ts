import {
  BufferAttribute,
  ClampToEdgeWrapping,
  Color,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  TextureLoader,
  Vector3,
  Vector4,
  type BufferGeometry,
  type MeshStandardMaterial,
  type Texture,
  type WebGLRenderer,
} from "three";
import manifest from "../../../shared/tissue_textures.json";
import { loadOptimizedTexture, type TextureLoadOptions } from "./look";
import { PERTURB_GLSL } from "./perturb";

/**
 * The skin textures baked in Blender (blender/scripts/tissue.py, bake_textures.py), projected
 * without UVs: a face that points up shows the skin surface, sampled by its position on the
 * model plane, with the plaque's scale laid over it inside the plaque; any other face is a cut
 * and shows the layered section, sampled along the cut and by depth below the local skin
 * surface, which every skin mesh carries in a `skinDepth` attribute.
 */
export interface TissueTextures {
  surface: [color: Texture, normal: Texture];
  plaque: [color: Texture, normal: Texture];
  section: [color: Texture, normal: Texture];
}

export type TissueLayer = "surface" | "viableEpidermis" | "dermis";

/** Where a plaque sits on the model plane, mm; radius 0 means the block has none. */
export interface PlaqueSpot {
  x: number;
  y: number;
  radius: number;
}

export const NO_PLAQUE: PlaqueSpot = { x: 0, y: 0, radius: 0 };

/** How the textures are laid on the skin, shared with the Blender stills (tissue.LOOK in tissue.py). */
const LOOK = manifest.look;

const cache = new WeakMap<WebGLRenderer, Map<string, Promise<TissueTextures>>>();

/** Loads the six maps once per renderer; views on the same renderer share them. */
export function loadTissue(base: string, renderer: WebGLRenderer, options: TextureLoadOptions = {}): Promise<TissueTextures> {
  let byKey = cache.get(renderer);
  if (!byKey) {
    byKey = new Map();
    cache.set(renderer, byKey);
  }
  const maxSize = options.maxSize ?? Infinity;
  const normalMaxSize = options.normalMaxSize ?? maxSize;
  const maxAnisotropy = options.maxAnisotropy ?? 8;
  const key = `${base}|${Number.isFinite(maxSize) ? maxSize : 0}|${Number.isFinite(normalMaxSize) ? normalMaxSize : 0}|${maxAnisotropy}`;
  let loading = byKey.get(key);
  if (!loading) {
    const loader = new TextureLoader();
    const anisotropy = Math.min(maxAnisotropy, renderer.capabilities.getMaxAnisotropy());
    const load = async (name: string, kind: "color" | "normal", wrapDown: boolean): Promise<Texture> => {
      const cap = kind === "normal" ? normalMaxSize : maxSize;
      const texture = await loadOptimizedTexture(`${base}textures/${name}-${kind}.webp`, loader, cap);
      texture.colorSpace = kind === "color" ? SRGBColorSpace : NoColorSpace;
      texture.wrapS = RepeatWrapping;
      texture.wrapT = wrapDown ? RepeatWrapping : ClampToEdgeWrapping;
      texture.anisotropy = anisotropy;
      return texture;
    };
    const pair = (name: string, wrapDown: boolean) =>
      Promise.all([load(name, "color", wrapDown), load(name, "normal", wrapDown)]) as Promise<[Texture, Texture]>;
    loading = Promise.all([pair("surface", true), pair("plaque", true), pair("section", false)]).then(([surface, plaque, section]) => ({
      surface,
      plaque,
      section,
    }));
    byKey.set(key, loading);
    loading.catch(() => byKey.delete(key));
  }
  return loading;
}

/**
 * Writes each vertex's depth below the skin surface into `skinDepth`. Positions are in three's
 * frame, where model (x, y, z) is three (x, z, −y); `surface` takes model-plane coordinates.
 */
export function setSkinDepth(geometry: BufferGeometry, surface: (x: number, y: number) => number): void {
  const position = geometry.getAttribute("position");
  const depth = new Float32Array(position.count);
  for (let i = 0; i < position.count; i++) depth[i] = surface(position.getX(i), -position.getZ(i)) - position.getY(i);
  geometry.setAttribute("skinDepth", new BufferAttribute(depth, 1));
}

/** The uniforms a view may change after the material is built, such as the plaque when the bench's site changes. */
export interface TissueControls {
  plaque: Vector3;
}

/**
 * Dresses a skin layer's material with the baked textures, in place of its colour and roughness.
 * With vertex colours on, they are an overlay: white shows the skin, other colours cover it.
 */
export function addTissue(material: MeshStandardMaterial, textures: TissueTextures, layer: TissueLayer, plaque: PlaqueSpot = NO_PLAQUE): TissueControls {
  const tiles = manifest.tiles;
  const controls: TissueControls = { plaque: new Vector3(plaque.x, plaque.y, plaque.radius) };
  material.color.set(0xffffff);
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      tissueSurface: { value: textures.surface[0] },
      tissueSurfaceNormal: { value: textures.surface[1] },
      tissuePlaque: { value: textures.plaque[0] },
      tissuePlaqueNormal: { value: textures.plaque[1] },
      tissueSection: { value: textures.section[0] },
      tissueSectionNormal: { value: textures.section[1] },
      tissueTiles: { value: new Vector4(tiles.surface.width, tiles.plaque.width, tiles.section.width, tiles.section.height) },
      tissuePlaqueSpot: { value: controls.plaque },
      tissueErythema: { value: new Color(...LOOK.erythema) },
      tissueShade: { value: [LOOK.shade.falloff, LOOK.shade.strength] },
      tissueRim: { value: [...LOOK.rim] },
      tissueScaleFade: { value: [...LOOK.scaleFade] },
      tissueTopBlend: { value: [...LOOK.topBlend] },
      tissueFoldFrom: { value: LOOK.foldFrom },
    });
    if (layer === "surface") shader.defines = { ...shader.defines, TISSUE_TOP: "" };
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
attribute float skinDepth;
varying vec3 vTissueP;
varying vec3 vTissueN;
varying float vTissueDepth;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
vTissueP = transformed;
vTissueN = objectNormal;
vTissueDepth = skinDepth;`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${TISSUE_PARS}`)
      .replace("#include <color_fragment>", TISSUE_COLOR)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = tissueRoughness;")
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = perturbProjected(normal, tissueMapN, dFdx(tissueUv), dFdy(tissueUv), faceDirection);");
  };
  material.customProgramCacheKey = () => (layer === "surface" ? "tissue-top" : "tissue-cut");
  material.needsUpdate = true;
  return controls;
}

const TISSUE_PARS = /* glsl */ `
uniform sampler2D tissueSurface;
uniform sampler2D tissueSurfaceNormal;
uniform sampler2D tissuePlaque;
uniform sampler2D tissuePlaqueNormal;
uniform sampler2D tissueSection;
uniform sampler2D tissueSectionNormal;
uniform vec4 tissueTiles;
uniform vec3 tissuePlaqueSpot;
uniform vec3 tissueErythema;
uniform vec2 tissueShade;
uniform vec2 tissueRim;
uniform vec2 tissueScaleFade;
uniform vec2 tissueTopBlend;
uniform float tissueFoldFrom;
varying vec3 vTissueP;
varying vec3 vTissueN;
varying float vTissueDepth;

${PERTURB_GLSL}`;

const TISSUE_COLOR = /* glsl */ `
vec3 tissueAxis = normalize(vTissueN);
// Along the cut: model x on the front and back faces, model y on the side faces.
float tissueAlong = abs(tissueAxis.z) >= abs(tissueAxis.x) ? vTissueP.x : -vTissueP.z;
float tissueDepth = max(vTissueDepth, 0.0);
// Deeper than the tile, the band below tissueFoldFrom repeats mirrored.
float tissueSpan = tissueTiles.w - tissueFoldFrom;
float tissueFolded = mod(max(tissueDepth - tissueFoldFrom, 0.0), 2.0 * tissueSpan);
tissueFolded = min(tissueDepth, tissueFoldFrom) + tissueSpan - abs(tissueFolded - tissueSpan);
vec2 tissueUv = vec2(tissueAlong / tissueTiles.z, 1.0 - tissueFolded / tissueTiles.w);
vec4 tissueSample = texture2D(tissueSection, tissueUv);
vec3 tissueMapN = texture2D(tissueSectionNormal, tissueUv).xyz * 2.0 - 1.0;
vec3 tissueColor = tissueSample.rgb * mix(1.0 - tissueShade.y, 1.0, exp(-tissueDepth / tissueShade.x));
float tissueRoughness = tissueSample.a;
#ifdef TISSUE_TOP
  // Texture lookups stay outside any non-uniform branch, so their mip levels are defined.
  vec2 tissuePlane = vec2(vTissueP.x, -vTissueP.z);
  vec2 surfaceUv = tissuePlane / tissueTiles.x;
  vec4 skinSample = texture2D(tissueSurface, surfaceUv);
  vec3 skinN = texture2D(tissueSurfaceNormal, surfaceUv).xyz * 2.0 - 1.0;
  float radius = tissuePlaqueSpot.z;
  vec3 topColor = skinSample.rgb;
  float topRoughness = skinSample.a;
  vec3 topN = skinN;
  // Uniform branch: flat skin without a plaque skips two plaque texture fetches per pixel.
  if (radius > 0.0) {
    vec2 plaqueUv = tissuePlane / tissueTiles.y;
    vec4 scaleSample = texture2D(tissuePlaque, plaqueUv);
    vec4 scaleN = texture2D(tissuePlaqueNormal, plaqueUv);
    float rho = distance(tissuePlane, tissuePlaqueSpot.xy);
    // A plaque is sharply bordered; its scale thins out a little inside the border.
    float onPlaque = 1.0 - smoothstep(tissueRim.x * radius, tissueRim.y * radius, rho);
    float cover = scaleN.a * (1.0 - smoothstep(tissueScaleFade.x * radius, tissueScaleFade.y * radius, rho));
    topColor = mix(skinSample.rgb * mix(vec3(1.0), tissueErythema, onPlaque), scaleSample.rgb, cover);
    topRoughness = mix(skinSample.a, scaleSample.a, cover);
    topN = normalize(mix(skinN, scaleN.xyz * 2.0 - 1.0, cover));
  }
  // Blended rather than switched, so a steep dent wall does not show a seam.
  float isTop = smoothstep(tissueTopBlend.x, tissueTopBlend.y, tissueAxis.y);
  tissueUv = mix(tissueUv, surfaceUv, isTop);
  tissueColor = mix(tissueColor, topColor, isTop);
  tissueRoughness = mix(tissueRoughness, topRoughness, isTop);
  tissueMapN = mix(tissueMapN, topN, isTop);
#endif
#ifdef USE_COLOR
  // Vertex colours are an overlay, such as the bench's heat map: white shows the skin, any other
  // colour replaces it at the texture's light and dark, so the overlay matches its legend.
  float tissueOverlay = smoothstep(0.0, 0.08, 1.0 - min(vColor.r, min(vColor.g, vColor.b)));
  float tissueDetail = luminance(tissueColor) / max(luminance(textureLod(tissueSurface, vec2(0.5), 16.0).rgb), 1e-3);
  tissueColor = mix(tissueColor, vColor.rgb * tissueDetail, tissueOverlay);
#endif
diffuseColor.rgb *= tissueColor;
`;
