import {
  BackSide,
  Color,
  DirectionalLight,
  DoubleSide,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Scene,
  SphereGeometry,
  SpotLight,
  Vector2,
  Vector3,
  type Material,
} from "three";

/**
 * The look shared by the storyboard and the bench: a specimen on a dark table, lit like a macro
 * product photograph. A warm soft key from front-left above models the surfaces, a cool rim from
 * behind separates edges and needles from the dark, and the fill stays low so the cut faces keep
 * their depth. Directions are in three's frame: +z points from the subject towards the viewer.
 */
export const LIGHT = {
  key: { color: 0xffe9d6, intensity: 3.0, direction: new Vector3(-0.62, 0.9, 0.42) },
  rim: { color: 0xb3ccff, intensity: 3.4, direction: new Vector3(0.5, 0.32, -0.8) },
  fill: { sky: 0xdde4f5, ground: 0x2b2220, intensity: 0.32 },
  environment: 0.85,
};

/** Base colours, linear workflow; the cut faces get darker with depth (see `addDepthShade`). */
export const PALETTE = {
  skinSurface: new Color(0xcaa38e),
  viableEpidermis: new Color(0xe2b6a4),
  dermis: new Color(0xbf8582),
  backing: new Color(0xe6e8ec),
  film: new Color(0xd3e6f5),
  polymer: new Color(0xe8f4ff),
  steel: new Color(0xc9ccd2),
  coating: new Color(0x3f7fd0),
  fluid: new Color(0x4f8fd8),
  ointment: new Color(0xf2d58e),
  drug: new Color(0x8f6fd6),
  /** --accent in styles.css: only for what goes wrong. */
  accent: new Color(0xe8743b),
};

/** mm from the subject to the key; close enough that the light visibly falls off across a 10 mm block. */
const KEY_DISTANCE = 32;
const RIM_DISTANCE = 30;

/** The lights of one view; `aim` moves them, with the shadow frustum, onto a new subject. */
export class Rig {
  /**
   * A spot rather than a sun: the near corner of the specimen gets more light than the far one,
   * and the soft edge of the cone leaves a pool of light on the table that dies into the page.
   * Its intensity is set so the subject's centre gets `LIGHT.key.intensity` lux-equivalents.
   */
  readonly key = new SpotLight(LIGHT.key.color, LIGHT.key.intensity * KEY_DISTANCE ** 2, 0, 0.5, 0.7, 2);
  readonly rim = new DirectionalLight(LIGHT.rim.color, LIGHT.rim.intensity);
  readonly fill = new HemisphereLight(LIGHT.fill.sky, LIGHT.fill.ground, LIGHT.fill.intensity);

  constructor(scene: Scene) {
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    Object.assign(this.key.shadow.camera, { near: KEY_DISTANCE / 4, far: KEY_DISTANCE * 2 });
    // PCF with a radius gives the penumbra of a large softbox rather than a hard sun edge.
    this.key.shadow.radius = 5;
    this.key.shadow.bias = -0.0002;
    this.key.shadow.normalBias = 0.012;
    scene.add(this.key, this.key.target, this.rim, this.rim.target, this.fill);
    this.aim(new Vector3());
  }

  aim(centre: Vector3): void {
    for (const [light, direction, distance] of [
      [this.key, LIGHT.key.direction, KEY_DISTANCE],
      [this.rim, LIGHT.rim.direction, RIM_DISTANCE],
    ] as const) {
      light.target.position.copy(centre);
      light.position.copy(centre).addScaledVector(direction.clone().normalize(), distance);
      light.target.updateMatrixWorld();
    }
  }
}

/**
 * A dark table under the subject. It catches the key's shadow and fades to nothing within a few
 * centimetres of each centre, so it melts into the page background behind the canvas.
 */
export function createFloor(centres: Vector2[], inner = 3.5, outer = 13): Mesh {
  const material = new MeshStandardMaterial({ color: 0x2a2b2f, roughness: 1, metalness: 0, envMapIntensity: 0.15, transparent: true, depthWrite: false });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.floorCentres = { value: [...centres, ...Array.from({ length: 4 - centres.length }, () => centres[0]!)] };
    shader.uniforms.floorFade = { value: new Vector2(inner, outer) };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vFloor;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvFloor = (modelMatrix * vec4(transformed, 1.0)).xz;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vFloor;\nuniform vec2 floorCentres[4];\nuniform vec2 floorFade;")
      .replace(
        "#include <dithering_fragment>",
        `#include <dithering_fragment>
float floorDistance = 1e9;
for (int i = 0; i < 4; i++) floorDistance = min(floorDistance, distance(vFloor, floorCentres[i]));
gl_FragColor.a *= 1.0 - smoothstep(floorFade.x, floorFade.y, floorDistance);`,
      );
  };
  material.customProgramCacheKey = () => "look-floor";
  const floor = new Mesh(new PlaneGeometry(200, 200), material);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  floor.renderOrder = -1;
  floor.name = "look_floor";
  return floor;
}

export interface DepthShade {
  /** Height of the skin surface, mm. */
  top: number;
  /** Depth, mm, over which the light falls to about a third of the way to `strength`. */
  falloff: number;
  /** How dark the deepest tissue gets, 0 (no change) to 1 (black). */
  strength: number;
  /** Amplitude of the fibrous mottling, 0 for none. */
  grain?: number;
}

/** How the light dies away in each cut tissue layer; `top` is the skin surface of the scene. */
export const TISSUE_SHADE = {
  viableEpidermis: { falloff: 0.55, strength: 0.3, grain: 0.05 },
  dermis: { falloff: 0.55, strength: 0.74, grain: 0.14 },
} satisfies Record<string, Omit<DepthShade, "top">>;

/**
 * Lets the light die away below the skin surface, as it does in a lit specimen, and adds a faint
 * layered grain so a cut face reads as tissue rather than painted plastic. Returns the (top,
 * falloff) pair the shader reads; set it again when the block changes.
 */
export function addDepthShade(material: MeshStandardMaterial, shade: DepthShade): Vector2 {
  const range = new Vector2(shade.top, shade.falloff);
  const grain = shade.grain ?? 0;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.shadeRange = { value: range };
    shader.uniforms.shadeStrength = { value: shade.strength };
    shader.uniforms.shadeGrain = { value: grain };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vShadeP;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvShadeP = (modelMatrix * vec4(transformed, 1.0)).xyz;");
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vShadeP;
uniform vec2 shadeRange;
uniform float shadeStrength;
uniform float shadeGrain;
float shadeHash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float shadeNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(shadeHash(i), shadeHash(i + vec3(1, 0, 0)), f.x), mix(shadeHash(i + vec3(0, 1, 0)), shadeHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(shadeHash(i + vec3(0, 0, 1)), shadeHash(i + vec3(1, 0, 1)), f.x), mix(shadeHash(i + vec3(0, 1, 1)), shadeHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
float shadeDepth = max(shadeRange.x - vShadeP.y, 0.0);
diffuseColor.rgb *= mix(1.0 - shadeStrength, 1.0, exp(-shadeDepth / shadeRange.y));
// Stretched across the section so the grain lies in sheets, like collagen bundles.
vec3 shadeFibre = vShadeP * vec3(4.0, 26.0, 4.0);
float shadeMottle = 0.65 * shadeNoise(shadeFibre) + 0.35 * shadeNoise(shadeFibre * 2.7 + 11.0);
diffuseColor.rgb *= 1.0 + shadeGrain * (shadeMottle - 0.5);`,
      );
  };
  material.customProgramCacheKey = () => `look-depth-${shade.strength}-${grain}`;
  return range;
}

export type Role =
  | "skinSurface"
  | "viableEpidermis"
  | "dermis"
  | "backing"
  | "film"
  | "polymer"
  | "polymerSection"
  | "steel"
  | "steelSection"
  | "coating"
  | "fluid"
  | "ointment"
  | "drug"
  | "accent";

/** The material for each part of the scene. Both views build theirs here, so they match. */
export function lookMaterial(role: Role): MeshPhysicalMaterial {
  const m = new MeshPhysicalMaterial({ name: `look_${role}` });
  switch (role) {
    case "skinSurface":
      // Sheen gives skin its velvet edge light; a faint clearcoat is the sebum gloss.
      Object.assign(m, { roughness: 0.55, sheen: 0.35, sheenRoughness: 0.5, clearcoat: 0.1, clearcoatRoughness: 0.45, specularIntensity: 0.35 });
      m.color.copy(PALETTE.skinSurface);
      m.sheenColor.set(0xffcbb4);
      break;
    case "viableEpidermis":
      Object.assign(m, { roughness: 0.6, sheen: 0.3, sheenRoughness: 0.6, specularIntensity: 0.3 });
      m.color.copy(PALETTE.viableEpidermis);
      m.sheenColor.set(0xffb3a0);
      break;
    case "dermis":
      Object.assign(m, { roughness: 0.68, sheen: 0.25, sheenRoughness: 0.7, specularIntensity: 0.25 });
      m.color.copy(PALETTE.dermis);
      m.sheenColor.set(0xe88d8d);
      break;
    case "backing":
      Object.assign(m, { roughness: 0.34, clearcoat: 0.45, clearcoatRoughness: 0.25 });
      m.color.copy(PALETTE.backing);
      break;
    case "film":
      Object.assign(m, { roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.08, transparent: true, opacity: 0.5, depthWrite: false, side: DoubleSide });
      m.color.copy(PALETTE.film);
      break;
    case "polymer":
      // Drawn as clear plastic: thin, glossy, mostly see-through, bright at grazing angles.
      Object.assign(m, {
        roughness: 0.05,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
        ior: 1.5,
        specularIntensity: 1,
        transparent: true,
        opacity: 0.72,
        envMapIntensity: 1.2,
      });
      m.color.copy(PALETTE.polymer);
      break;
    case "polymerSection":
      // A sawn face is frosted: it scatters the front light instead of mirroring the dark room.
      Object.assign(m, { roughness: 0.38, clearcoat: 0.3, clearcoatRoughness: 0.3, transparent: true, opacity: 0.9, envMapIntensity: 1.1 });
      m.color.copy(PALETTE.polymer);
      break;
    case "steel":
      Object.assign(m, { metalness: 1, roughness: 0.2, envMapIntensity: 1.3 });
      m.color.copy(PALETTE.steel);
      break;
    case "steelSection":
      // A satin cut face: polished steel would mirror the dark room and read as a hole.
      Object.assign(m, { metalness: 0.55, roughness: 0.36 });
      m.color.copy(PALETTE.steel);
      break;
    case "coating":
      Object.assign(m, { roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.2 });
      m.color.copy(PALETTE.coating);
      break;
    case "fluid":
      Object.assign(m, { roughness: 0.05, clearcoat: 1, transparent: true, opacity: 0.78 });
      m.color.copy(PALETTE.fluid);
      break;
    case "ointment":
      Object.assign(m, { roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.03, transparent: true, opacity: 0.55, depthWrite: false });
      m.color.copy(PALETTE.ointment);
      break;
    case "drug":
      Object.assign(m, { roughness: 0.35, clearcoat: 0.5 });
      m.color.copy(PALETTE.drug);
      break;
    case "accent":
      // A little self-light keeps the warning colour readable inside the backing's shadow.
      Object.assign(m, { roughness: 0.4 });
      m.color.copy(PALETTE.accent);
      m.emissive.copy(PALETTE.accent).multiplyScalar(0.25);
      break;
  }
  return m;
}

/** The role of each material story.glb uses, by its Blender name. */
export const STORY_ROLES: Record<string, Role> = {
  skin_stratum_corneum: "skinSurface",
  skin_viable_epidermis: "viableEpidermis",
  skin_dermis: "dermis",
  backing: "backing",
  backing_film: "film",
  needle_polymer: "polymer",
  polymer_section: "polymerSection",
  steel_section: "steelSection",
  coating_section: "coating",
  hollow_fluid: "fluid",
  ointment: "ointment",
  drug: "drug",
};

/**
 * A dark studio for image-based lighting: softboxes where the key and rim lights are, two tall
 * strips at the sides, a dim card behind the camera, a ceiling and a warm floor bounce. Metal and
 * clear plastic then reflect shapes that agree with the lights instead of an unrelated room, and
 * the strips draw the long highlights that model a needle's cone.
 */
export function studioScene(): Scene {
  const scene = new Scene();
  const room = new Mesh(new SphereGeometry(50, 32, 16), new MeshBasicMaterial({ color: 0x17191d, side: BackSide }));
  scene.add(room);
  const panel = (direction: Vector3, width: number, height: number, color: Color) => {
    const mesh = new Mesh(new PlaneGeometry(width, height), new MeshBasicMaterial({ color, side: DoubleSide }));
    mesh.position.copy(direction.clone().normalize().multiplyScalar(30));
    mesh.lookAt(0, 0, 0);
    scene.add(mesh);
  };
  panel(LIGHT.key.direction, 22, 14, new Color(LIGHT.key.color).multiplyScalar(7));
  panel(LIGHT.rim.direction, 6, 24, new Color(LIGHT.rim.color).multiplyScalar(6));
  panel(new Vector3(-1, 0.25, 0.35), 4, 34, new Color(0xfff1e4).multiplyScalar(4));
  panel(new Vector3(1, 0.3, 0.15), 3, 34, new Color(0xe4ecff).multiplyScalar(2.5));
  panel(new Vector3(0, 0.3, 1), 34, 14, new Color(0xffffff).multiplyScalar(0.7));
  panel(new Vector3(0, 1, 0), 40, 40, new Color(0xffffff).multiplyScalar(0.6));
  panel(new Vector3(0, -1, 0.2), 60, 60, new Color(0x3a2a24).multiplyScalar(0.5));
  return scene;
}

/** Disposes geometry and materials under `root`. */
export function disposeTree(root: Object3D): void {
  root.traverse((object) => {
    const mesh = object as Mesh;
    if (!mesh.isMesh) return;
    mesh.geometry.dispose();
    (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((m: Material) => m.dispose());
  });
}
