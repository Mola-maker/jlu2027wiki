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
  Texture,
  TextureLoader,
  Vector2,
  Vector3,
  type Material,
} from "three";
import type { LightPose } from "./shots";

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

/** Base colours, linear workflow. The skin has none: its colour is in the baked textures (tissue.ts). */
export const PALETTE = {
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
  /** --cue in styles.css: what the marked words of a caption point at. */
  cue: new Color(0xa9c8ff),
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

  constructor(scene: Scene, shadowMapSize = 2048, shadowRadius = 5, castShadow = true) {
    this.key.castShadow = castShadow;
    if (castShadow) {
      this.key.shadow.mapSize.set(shadowMapSize, shadowMapSize);
      Object.assign(this.key.shadow.camera, { near: KEY_DISTANCE / 4, far: KEY_DISTANCE * 2 });
      // PCF with a radius gives the penumbra of a large softbox rather than a hard sun edge.
      this.key.shadow.radius = shadowRadius;
      this.key.shadow.bias = -0.0002;
      this.key.shadow.normalBias = 0.012;
    }
    scene.add(this.key, this.key.target, this.rim, this.rim.target, this.fill);
    this.aim(new Vector3());
  }

  private readonly dir = new Vector3();

  /**
   * Places the lights as `pose` says, round `target` in three's frame: the storyboard's light moves.
   * The key keeps its brightness on the target as its cone narrows, so focus darkens only the
   * surroundings, like a follow spot.
   */
  setLook(pose: LightPose, target: Vector3): void {
    const place = (light: SpotLight | DirectionalLight, [azimuth, elevation]: readonly number[], distance: number) => {
      const a = (azimuth! * Math.PI) / 180;
      const e = (elevation! * Math.PI) / 180;
      // The pose is measured like the camera, in model coordinates (z up, viewer at −y); three's y is up.
      this.dir.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
      light.target.position.copy(target);
      light.position.copy(target).addScaledVector(this.dir, distance);
      light.target.updateMatrixWorld();
    };
    place(this.key, pose.key, KEY_DISTANCE);
    place(this.rim, pose.rim, RIM_DISTANCE);
    this.key.intensity = LIGHT.key.intensity * KEY_DISTANCE ** 2 * pose.key[2];
    this.rim.intensity = LIGHT.rim.intensity * pose.rim[2];
    this.fill.intensity = LIGHT.fill.intensity * pose.fill;
    this.key.angle = 0.5 + (0.13 - 0.5) * pose.focus;
    this.key.penumbra = 0.7 - 0.15 * pose.focus;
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

/**
 * The material for each part of the scene. Both views build theirs here, so they match.
 * On `lite`, uses `MeshStandardMaterial` with tuned roughness and `envMapIntensity` to keep
 * specular highlights and surface look close to `MeshPhysicalMaterial` at half the fragment cost.
 */
export function lookMaterial(role: Role, lite = false): MeshStandardMaterial {
  const m = lite ? new MeshStandardMaterial({ name: `look_${role}` }) : new MeshPhysicalMaterial({ name: `look_${role}` });
  const phys = lite ? null : (m as MeshPhysicalMaterial);
  switch (role) {
    case "skinSurface":
      // Sheen gives skin its velvet edge light; a faint clearcoat is the sebum gloss.
      m.roughness = 0.55;
      if (phys) {
        Object.assign(phys, { sheen: 0.35, sheenRoughness: 0.5, clearcoat: 0.1, clearcoatRoughness: 0.45, specularIntensity: 0.35 });
        phys.sheenColor.set(0xffcbb4);
      }
      break;
    case "viableEpidermis":
      m.roughness = 0.6;
      if (phys) {
        Object.assign(phys, { sheen: 0.3, sheenRoughness: 0.6, specularIntensity: 0.3 });
        phys.sheenColor.set(0xffb3a0);
      }
      break;
    case "dermis":
      m.roughness = 0.68;
      if (phys) {
        Object.assign(phys, { sheen: 0.25, sheenRoughness: 0.7, specularIntensity: 0.25 });
        phys.sheenColor.set(0xe88d8d);
      }
      break;
    case "backing":
      m.roughness = lite ? 0.28 : 0.34;
      if (phys) Object.assign(phys, { clearcoat: 0.45, clearcoatRoughness: 0.25 });
      m.color.copy(PALETTE.backing);
      break;
    case "film":
      Object.assign(m, { roughness: 0.1, transparent: true, opacity: 0.5, depthWrite: false, side: DoubleSide, envMapIntensity: lite ? 1.25 : 1 });
      if (phys) Object.assign(phys, { roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.08 });
      m.color.copy(PALETTE.film);
      break;
    case "polymer":
      // Drawn as clear plastic: thin, glossy, mostly see-through, bright at grazing angles.
      Object.assign(m, { roughness: 0.06, transparent: true, opacity: 0.72, envMapIntensity: lite ? 1.45 : 1.2 });
      if (phys) Object.assign(phys, { roughness: 0.05, clearcoat: 1, clearcoatRoughness: 0.04, ior: 1.5, specularIntensity: 1 });
      m.color.copy(PALETTE.polymer);
      break;
    case "polymerSection":
      // A sawn face is frosted: it scatters the front light instead of mirroring the dark room.
      Object.assign(m, { roughness: 0.36, transparent: true, opacity: 0.9, envMapIntensity: 1.1 });
      if (phys) Object.assign(phys, { roughness: 0.38, clearcoat: 0.3, clearcoatRoughness: 0.3 });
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
      Object.assign(m, { roughness: 0.26, envMapIntensity: lite ? 1.15 : 1 });
      if (phys) Object.assign(phys, { roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.2 });
      m.color.copy(PALETTE.coating);
      break;
    case "fluid":
      Object.assign(m, { roughness: 0.06, transparent: true, opacity: 0.78, envMapIntensity: lite ? 1.35 : 1 });
      if (phys) Object.assign(phys, { roughness: 0.05, clearcoat: 1 });
      m.color.copy(PALETTE.fluid);
      break;
    case "ointment":
      Object.assign(m, { roughness: 0.06, transparent: true, opacity: 0.55, depthWrite: false, envMapIntensity: lite ? 1.35 : 1 });
      if (phys) Object.assign(phys, { clearcoat: 1, clearcoatRoughness: 0.03 });
      m.color.copy(PALETTE.ointment);
      break;
    case "drug":
      m.roughness = lite ? 0.28 : 0.35;
      if (phys) Object.assign(phys, { clearcoat: 0.5 });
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
export function studioScene(lite = false): Scene {
  const scene = new Scene();
  const room = new Mesh(new SphereGeometry(50, lite ? 12 : 32, lite ? 8 : 16), new MeshBasicMaterial({ color: 0x17191d, side: BackSide }));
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

export interface TextureLoadOptions {
  maxSize?: number;
  normalMaxSize?: number;
  maxAnisotropy?: number;
}

/**
 * Loads an image off the main thread via `createImageBitmap` when possible, resizing down to
 * `maxSize` without blocking scrolling on mobile devices; falls back to `TextureLoader`.
 */
export async function loadOptimizedTexture(url: string, loader: TextureLoader, maxSize: number): Promise<Texture> {
  if (Number.isFinite(maxSize) && maxSize > 0 && typeof createImageBitmap === "function" && typeof fetch === "function") {
    try {
      const response = await fetch(url);
      if (response.ok) {
        const blob = await response.blob();
        const bitmap = await createImageBitmap(blob, { imageOrientation: "flipY" });
        const largest = Math.max(bitmap.width, bitmap.height);
        let source: ImageBitmap = bitmap;
        if (largest > maxSize) {
          const scale = maxSize / largest;
          const w = Math.max(1, Math.round(bitmap.width * scale));
          const h = Math.max(1, Math.round(bitmap.height * scale));
          try {
            const resized = await createImageBitmap(bitmap, { resizeWidth: w, resizeHeight: h, resizeQuality: "medium" });
            bitmap.close();
            source = resized;
          } catch {
            // Safari versions without resizeWidth fall back to a 2D canvas below.
            const texture = new Texture(bitmap);
            texture.flipY = false;
            downsampleTexture(texture, maxSize);
            bitmap.close();
            texture.needsUpdate = true;
            return texture;
          }
        }
        const texture = new Texture(source);
        texture.flipY = false;
        texture.needsUpdate = true;
        return texture;
      }
    } catch {
      // Fall through to standard TextureLoader.
    }
  }
  const texture = await loader.loadAsync(url);
  downsampleTexture(texture, maxSize);
  return texture;
}

/** Shrinks a texture on a 2D canvas when either side exceeds `maxSize`, reducing VRAM on lite devices. */
export function downsampleTexture(texture: Texture, maxSize: number): void {
  if (!Number.isFinite(maxSize) || maxSize <= 0) return;
  const image = texture.image as { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number } | undefined;
  const width = image?.naturalWidth ?? image?.width ?? 0;
  const height = image?.naturalHeight ?? image?.height ?? 0;
  if (!image || Math.max(width, height) <= maxSize) return;
  const scale = maxSize / Math.max(width, height);
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "medium";
  ctx.drawImage(image as CanvasImageSource, 0, 0, w, h);
  texture.image = canvas;
  texture.needsUpdate = true;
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
