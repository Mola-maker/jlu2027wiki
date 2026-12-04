import {
  BufferAttribute,
  ClampToEdgeWrapping,
  NoColorSpace,
  RepeatWrapping,
  TextureLoader,
  Vector4,
  type BufferGeometry,
  type MeshStandardMaterial,
  type Texture,
  type WebGLRenderer,
} from "three";
import manifest from "../../../shared/needle_textures.json";
import { loadOptimizedTexture, type TextureLoadOptions } from "./look";
import { PERTURB_GLSL } from "./perturb";

/**
 * The needle finishes baked in Blender (blender/scripts/finish.py, bake_textures.py), projected
 * without UVs: the side wraps the tile once around the needle's axis and runs it along the axis
 * from the base; a cut face, flat on the plane through the axis, takes the cut tile by its offset
 * from the axis and its distance from the base. Every needle mesh carries its axis in a
 * `needleAxis` attribute.
 */
export type FinishKind = "steel" | "polymer" | "coating";

/** Detail (grey is half the tone, alpha is roughness) and normal map of one tile. */
type FinishPair = [detail: Texture, normal: Texture];

export type NeedleFinishes = Record<FinishKind, FinishPair> & { steelCut: FinishPair; polymerCut: FinishPair };

const cache = new WeakMap<WebGLRenderer, Map<string, Promise<NeedleFinishes>>>();

/** Loads the ten maps once per renderer; views on the same renderer share them. */
export function loadFinishes(base: string, renderer: WebGLRenderer, options: TextureLoadOptions = {}): Promise<NeedleFinishes> {
  let byKey = cache.get(renderer);
  if (!byKey) {
    byKey = new Map();
    cache.set(renderer, byKey);
  }
  const maxSize = options.maxSize ?? Infinity;
  const maxAnisotropy = options.maxAnisotropy ?? 8;
  const key = `${base}|${Number.isFinite(maxSize) ? maxSize : 0}|${maxAnisotropy}`;
  let loading = byKey.get(key);
  if (!loading) {
    const loader = new TextureLoader();
    const anisotropy = Math.min(maxAnisotropy, renderer.capabilities.getMaxAnisotropy());
    const load = async (name: string, kind: "detail" | "normal", wraps: boolean): Promise<Texture> => {
      const texture = await loadOptimizedTexture(`${base}textures/needle-${name}-${kind}.webp`, loader, maxSize);
      texture.colorSpace = NoColorSpace;
      texture.wrapS = wraps ? RepeatWrapping : ClampToEdgeWrapping;
      texture.wrapT = ClampToEdgeWrapping;
      texture.anisotropy = anisotropy;
      return texture;
    };
    const pair = (name: keyof typeof manifest.tiles) => {
      const wraps = !name.endsWith("-cut");
      return Promise.all([load(name, "detail", wraps), load(name, "normal", wraps)]) as Promise<FinishPair>;
    };
    loading = Promise.all([pair("steel"), pair("steel-cut"), pair("polymer"), pair("polymer-cut"), pair("coating")]).then(
      ([steel, steelCut, polymer, polymerCut, coating]) => ({ steel, steelCut, polymer, polymerCut, coating }),
    );
    byKey.set(key, loading);
    loading.catch(() => byKey.delete(key));
  }
  return loading;
}

/**
 * Records a needle's axis in its geometry, which must stand along y: the axis runs through the
 * middle of its bounds, or for a half needle along its cut face, the side of its bounds across z
 * that is nearer z = 0; the base is the end nearer y = 0.
 */
export function fitNeedleAxis(geometry: BufferGeometry, half: boolean): void {
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox!;
  const nearer = (a: number, b: number) => (Math.abs(a) <= Math.abs(b) ? a : b);
  const point = [(min.x + max.x) / 2, nearer(min.y, max.y), half ? nearer(min.z, max.z) : (min.z + max.z) / 2];
  const count = geometry.getAttribute("position").count;
  const axis = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) axis.set(point, i * 3);
  geometry.setAttribute("needleAxis", new BufferAttribute(axis, 3));
}

/**
 * Lays a finish over a needle material: its colour is multiplied by the tone, its roughness and
 * normal come from the maps. Steel's side is bare metal whatever the material's metalness, which
 * then applies to the cut face. Keeps any shader changes the material already has.
 */
export function addFinish(material: MeshStandardMaterial, finishes: NeedleFinishes, kind: FinishKind): void {
  const tiles = manifest.tiles;
  const side = finishes[kind];
  const cut = kind === "steel" ? finishes.steelCut : kind === "polymer" ? finishes.polymerCut : side;
  const previous = material.onBeforeCompile.bind(material);
  const previousKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    previous(shader, renderer);
    Object.assign(shader.uniforms, {
      finishSide: { value: side[0] },
      finishSideNormal: { value: side[1] },
      finishCut: { value: cut[0] },
      finishCutNormal: { value: cut[1] },
      finishTiles: { value: new Vector4(tiles[kind].width, tiles[kind].height, tiles["steel-cut"].width, tiles["steel-cut"].height) },
    });
    if (kind === "steel") shader.defines = { ...shader.defines, FINISH_METAL_SIDE: "" };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec3 needleAxis;\nvarying vec3 vFinishP;\nvarying vec3 vFinishN;\nvarying vec3 vFinishAxis;")
      .replace(
        "#include <morphtarget_vertex>",
        "#include <morphtarget_vertex>\nvFinishP = transformed;\nvFinishN = objectNormal;\nvFinishAxis = needleAxis;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${FINISH_PARS}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${FINISH_SAMPLE}`)
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = finishDetail.a;")
      .replace(
        "#include <metalnessmap_fragment>",
        "#include <metalnessmap_fragment>\n#ifdef FINISH_METAL_SIDE\nmetalnessFactor = mix(1.0, metalnessFactor, finishIsCut);\n#endif",
      )
      .replace(
        "#include <normal_fragment_maps>",
        "#include <normal_fragment_maps>\nnormal = perturbProjected(normal, finishMapN, finishSt0, finishSt1, faceDirection);",
      );
  };
  material.customProgramCacheKey = () => `${previousKey()}|finish-${kind}`;
  material.needsUpdate = true;
}

const FINISH_PARS = /* glsl */ `
uniform sampler2D finishSide;
uniform sampler2D finishSideNormal;
uniform sampler2D finishCut;
uniform sampler2D finishCutNormal;
uniform vec4 finishTiles;
varying vec3 vFinishP;
varying vec3 vFinishN;
varying vec3 vFinishAxis;

${PERTURB_GLSL}`;

const FINISH_SAMPLE = /* glsl */ `
vec3 finishRel = vFinishP - vFinishAxis;
float finishAlong = abs(finishRel.y);
float finishTurn = atan(-finishRel.z, finishRel.x) / 6.28318531;
// The turn jumps from 1/2 to -1/2 behind the axis; of two copies with the jump on opposite sides,
// each pixel takes the derivatives of the one that is smooth there, so no seam of blurred mip shows.
float finishTurnB = fract(finishTurn);
vec2 finishDu = vec2(dFdx(finishTurn), dFdy(finishTurn));
vec2 finishDuB = vec2(dFdx(finishTurnB), dFdy(finishTurnB));
finishDu = dot(finishDu, finishDu) <= dot(finishDuB, finishDuB) ? finishDu : finishDuB;
vec2 finishDv = vec2(dFdx(finishAlong), dFdy(finishAlong)) / finishTiles.y;
vec2 sideUv = vec2(finishTurn, finishAlong / finishTiles.y);
vec2 sideDx = vec2(finishDu.x, finishDv.x);
vec2 sideDy = vec2(finishDu.y, finishDv.y);
vec2 cutUv = vec2(finishRel.x / finishTiles.z + 0.5, finishAlong / finishTiles.w);
vec2 cutDx = dFdx(cutUv);
vec2 cutDy = dFdy(cutUv);
// A cut face lies on the plane through the axis and faces across it.
// Explicit gradients allow branching without mipmap seam artifacts, halving texture fetches per fragment.
float finishIsCut = abs(finishRel.z) < 0.0015 && abs(normalize(vFinishN).z) > 0.95 ? 1.0 : 0.0;
vec4 finishDetail;
vec3 finishMapN;
vec2 finishSt0;
vec2 finishSt1;
if (finishIsCut > 0.5) {
  finishDetail = textureGrad(finishCut, cutUv, cutDx, cutDy);
  finishMapN = textureGrad(finishCutNormal, cutUv, cutDx, cutDy).xyz * 2.0 - 1.0;
  finishSt0 = cutDx;
  finishSt1 = cutDy;
} else {
  finishDetail = textureGrad(finishSide, sideUv, sideDx, sideDy);
  finishMapN = textureGrad(finishSideNormal, sideUv, sideDx, sideDy).xyz * 2.0 - 1.0;
  finishSt0 = sideDx;
  finishSt1 = sideDy;
}
diffuseColor.rgb *= 2.0 * finishDetail.r;
`;
