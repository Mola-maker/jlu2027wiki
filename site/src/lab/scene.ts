import {
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  PerspectiveCamera,
  Quaternion,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  type BufferGeometry,
  type Mesh,
  type Texture,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { NeedleResult, PatchConfig, PatchResult } from "../physics/contact";
import type { DeliveryState } from "../physics/delivery";
import { NEEDLE_TYPES, type NeedleType } from "../physics/needle";
import { mm, param, value } from "../physics/params";
import { surfaceHeight } from "../physics/surface";
import { wrinkleLift } from "../physics/wrinkle";
import type { Region } from "../scene/fit";
import type { Tier } from "../scene/governor";
import { PALETTE, Rig, createFloor, disposeTree, lookMaterial, type Role } from "../scene/look";
import { cameraPosition, lensFov, type CameraPose } from "../scene/shots";
import type { View } from "../scene/stage";
import { addFinish, fitNeedleAxis, type FinishKind, type NeedleFinishes } from "../scene/finish";
import { NO_PLAQUE, addTissue, type TissueControls, type TissueTextures } from "../scene/tissue";
import { Slab, blurGrid, gridField, type HeightFn } from "./slab";

const ACCENT = PALETTE.accent;
const HEAT_LOW = new Color(0xc6dbef);
const HEAT_HIGH = new Color(0x08306b);
const CHANNEL = 0x3a221d;
/** Frame size the bench's lenses are measured on, as in shared/story_shots.json. */
const SENSOR = 36;
/** The needle materials in needles.glb and the look each takes. */
const NEEDLE_ROLES: Record<string, Role & FinishKind> = { needle_steel: "steel", needle_polymer: "polymer", needle_coating: "coating" };
/** Room for the largest array the bench offers. */
const MAX_NEEDLES = 256;
/** Half the side of the skin block, mm. */
const BLOCK = 5;
/** Grid spacing of the skin mesh, mm. */
const SKIN_STEP = 0.1;
const SKIN_STEP_LITE = 0.14;
const BACKING_STEP = 0.08;
const BACKING_STEP_LITE = 0.12;
/** Gap, mm, between the tips and the highest skin under the patch before a press. */
const HOVER = 0.6;
/** Distance, mm, over which a dent fades out beyond the solver's grid. */
const DENT_FADE = 0.6;
/** Largest radius, mm, of the dimple a needle pushes into the skin before it punctures it. */
const DIMPLE_RADIUS = 0.3;
const SECONDS = { approach: 0.5, step: 0.2, lift: 0.6, camera: 0.9 };
/** Sideways bow of a buckled needle, as a share of its length. */
const BUCKLE_BOW = 0.18;
/** Height, mm, the patch is lifted off the skin once solid needles have made their channels. */
const REMOVED_HEIGHT = 2;
/** How far a drag may turn the view from its preset, degrees, and how far the buttons may zoom. */
const ORBIT = { yaw: 30, pitch: 18, zoomMin: 0.6, zoomMax: 1.8 };

export type Preset = "overview" | "section" | "edge" | "needle";

/** What the scene draws in one frame: everything comes from the solver, blended during an animation. */
interface Pose {
  /** Underside of the backing before wrinkles, mm. */
  underside: HeightFn;
  /** Height the wrinkles add to the backing, or null. */
  wrinkle: HeightFn | null;
  /** How far the skin is pressed down, mm. */
  dent: HeightFn;
  /** kPa where the backing presses on the skin, or null before a press. */
  pressure: HeightFn | null;
  /** Needle states to colour by, or null while nothing is decided. */
  result: PatchResult | null;
}

/** Fields worked out once per solver result, so the animation only blends them. */
interface Frame {
  result: PatchResult;
  underside: HeightFn;
  wrinkle: HeightFn | null;
  dent: HeightFn;
  pressure: HeightFn;
}

type Phase = { kind: "press"; frames: Frame[]; t: number } | { kind: "lift"; from: Pose; t: number } | null;

interface NeedleSet {
  mesh: InstancedMesh;
  base: Color;
  bend: InstancedBufferAttribute;
  dissolve: InstancedBufferAttribute;
}

const ease = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const fromModel = (x: number, y: number, z: number): Vector3 => new Vector3(x, z, -y);
const blend = (a: HeightFn, b: HeightFn, s: number): HeightFn => (x, y) => a(x, y) + (b(x, y) - a(x, y)) * s;
const scaled = (f: HeightFn, s: number): HeightFn => (x, y) => f(x, y) * s;
const zero: HeightFn = () => 0;

/** Share of the needle's length that is in the skin. */
function inSkin(n: NeedleResult): number {
  return n.state === "inserted" ? Math.min(1, Math.max(0, (n.overlap - n.baseSink) / n.length)) : 0;
}

/** Bends buckled needles and trims dissolved length from the tip, per instance. */
function addNeedleShader(material: MeshStandardMaterial, length: { value: number }): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uLength = length;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float aBend;\nattribute float aDissolve;\nuniform float uLength;\nvarying float vAlong;\nvarying float vDissolve;",
      )
      .replace(
        "#include <project_vertex>",
        `vAlong = transformed.y;
vDissolve = aDissolve;
transformed.x += aBend * uLength * sin(3.14159265 * clamp(transformed.y / uLength, 0.0, 1.0));
#include <project_vertex>`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uLength;\nvarying float vAlong;\nvarying float vDissolve;")
      .replace("void main() {", "void main() {\n  if (vDissolve > 0.0 && vAlong > uLength * (1.0 - vDissolve)) discard;");
  };
  material.customProgramCacheKey = () => "bench-needle";
}

export interface BenchSceneOptions {
  shadowMapSize?: number;
  shadowRadius?: number;
  lite?: boolean;
}

/** The bench's 3D view: a skin block, the backing and the needles, posed from the solver's results. */
export class BenchScene implements View {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(30, 1, 0.05, 300);
  readonly designAspect = 1;
  regionFor: (width: number, height: number) => Region = (width) => ({ left: 0, right: width });
  /** Called when a press animation has played to its end. */
  onSettled: (() => void) | null = null;
  /** Called whenever the view needs the stage to schedule a render frame. */
  onInvalidate: (() => void) | null = null;

  private readonly lite: boolean;
  private readonly skinStep: number;
  private readonly backingStep: number;
  private readonly patch = new Group();
  private readonly skinMaterials: MeshStandardMaterial[];
  private readonly tissue: TissueControls;
  private readonly rigidMaterial: MeshStandardMaterial;
  private readonly filmMaterial: MeshStandardMaterial;
  private readonly floorMesh: Mesh | null;
  private readonly needleLength = { value: 0.6 };
  private readonly sets = new Map<NeedleType, NeedleSet>();
  private readonly shell: NeedleSet;
  private readonly cloud: InstancedMesh;
  private readonly channels: InstancedMesh;
  private readonly tmpMatrix = new Matrix4();
  private readonly hiddenMatrix = new Matrix4().makeScale(0, 0, 0);
  private readonly downQuat = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI);
  private readonly stillQuat = new Quaternion();
  private readonly oneVec = new Vector3(1, 1, 1);
  private readonly tmpPos = new Vector3();
  private readonly tmpScale = new Vector3();
  private readonly tmpColor = new Color();
  private skin: Slab[] = [];
  private backing: Slab[] = [];
  private cfg: PatchConfig | null = null;
  private type: NeedleType = "dissolving";
  private skinKey = "";
  private cutY = 0;
  private floor = -1.3;
  private nodes: { x: number; y: number }[] = [];
  private pose: Pose = { underside: () => 1, wrinkle: null, dent: zero, pressure: null, result: null };
  private phase: Phase = null;
  private shares: number[] | null = null;
  private delivery: DeliveryState | null = null;
  private heatmap = false;
  private flatWrinkles = false;
  private sectionView = false;
  private dirty = true;
  private from: CameraPose = { target: [0, 0, 0], azimuth: -32, elevation: 30, distance: 22, lens: 50 };
  private to: CameraPose = this.from;
  private cameraT = 1;
  private fov = 40;
  private preset: Preset = "overview";
  private orbit = { yaw: 0, pitch: 0, zoom: 1 };

  static async create(
    environment: Texture,
    base: string,
    tissue: Promise<TissueTextures>,
    finishes: Promise<NeedleFinishes>,
    options: BenchSceneOptions | number = {},
  ): Promise<BenchScene> {
    const resolved: BenchSceneOptions = typeof options === "number" ? { shadowMapSize: options } : options;
    const [gltf, textures, needleFinishes] = await Promise.all([new GLTFLoader().loadAsync(`${base}models/needles.glb`), tissue, finishes]);
    const templates = new Map<string, Mesh>();
    gltf.scene.traverse((object) => {
      if ((object as Mesh).isMesh) templates.set(object.name, object as Mesh);
    });
    return new BenchScene(environment, templates, textures, needleFinishes, resolved);
  }

  private constructor(
    environment: Texture,
    private readonly templates: Map<string, Mesh>,
    textures: TissueTextures,
    private readonly finishes: NeedleFinishes,
    options: BenchSceneOptions = {},
  ) {
    this.lite = Boolean(options.lite);
    this.skinStep = this.lite ? SKIN_STEP_LITE : SKIN_STEP;
    this.backingStep = this.lite ? BACKING_STEP_LITE : BACKING_STEP;
    this.rigidMaterial = lookMaterial("backing", this.lite);
    this.filmMaterial = lookMaterial("film", this.lite);
    this.scene.environment = environment;
    this.scene.environmentIntensity = 0.85;
    this.scene.add(this.patch);
    new Rig(this.scene, options.shadowMapSize ?? 2048, options.shadowRadius ?? 5, !this.lite);
    this.floorMesh = this.lite ? null : createFloor([new Vector2(0, 0)]);
    if (this.floorMesh) this.scene.add(this.floorMesh);

    const sc = lookMaterial("skinSurface", this.lite);
    // The heat map covers the surface through vertex colours; see addTissue.
    sc.vertexColors = true;
    this.tissue = addTissue(sc, textures, "surface", NO_PLAQUE);
    const ve = lookMaterial("viableEpidermis", this.lite);
    const dermis = lookMaterial("dermis", this.lite);
    addTissue(ve, textures, "viableEpidermis");
    addTissue(dermis, textures, "dermis");
    for (const m of [sc, ve, dermis]) m.side = DoubleSide;
    this.skinMaterials = [sc, ve, dermis];
    for (const type of NEEDLE_TYPES) this.sets.set(type, this.needleSet(`needle_${type}`));
    this.shell = this.needleSet("needle_coated_coating");

    this.cloud = new InstancedMesh(
      new SphereGeometry(1, this.lite ? 14 : 20, this.lite ? 10 : 14),
      new MeshStandardMaterial({ color: PALETTE.drug, roughness: 0.3, transparent: true, opacity: 0.45, depthWrite: false }),
      MAX_NEEDLES,
    );
    // A tapered hole with its wide end at the top, centred on its own midpoint.
    this.channels = new InstancedMesh(
      new CylinderGeometry(1, 0.08, 1, this.lite ? 12 : 14, 1, true),
      new MeshStandardMaterial({ color: CHANNEL, roughness: 0.9, transparent: true, side: DoubleSide }),
      MAX_NEEDLES,
    );
    for (const mesh of [this.cloud, this.channels]) {
      mesh.count = 0;
      mesh.frustumCulled = false;
      this.scene.add(mesh);
    }
  }

  private markDirty(): void {
    this.dirty = true;
    this.onInvalidate?.();
  }

  // --- what the bench calls ------------------------------------------------------------------

  /** Shows the patch hovering over the skin with these settings; any earlier press is cleared. */
  configure(cfg: PatchConfig): void {
    this.cfg = cfg;
    this.type = cfg.needle.type;
    this.phase = null;
    this.shares = null;
    this.delivery = null;
    this.cutY = cfg.rows % 2 === 0 ? cfg.pitch / 2 : 0;
    this.nodes = [];
    for (let r = 0; r < cfg.rows; r++) {
      for (let c = 0; c < cfg.cols; c++) {
        this.nodes.push({ x: (c - (cfg.cols - 1) / 2) * cfg.pitch, y: (r - (cfg.rows - 1) / 2) * cfg.pitch });
      }
    }
    const key = JSON.stringify([cfg.site, this.cutY]);
    if (key !== this.skinKey) this.buildSkin(key);
    this.buildBacking();
    this.needleLength.value = cfg.needle.length;
    for (const [type, set] of this.sets) set.mesh.visible = type === this.type;
    this.shell.mesh.visible = this.type === "coated";
    this.setMorphs(this.sets.get(this.type)!, `needle_${this.type}`);
    if (this.type === "coated") this.setMorphs(this.shell, "needle_coated_coating");
    this.pose = { underside: this.hover(), wrinkle: null, dent: zero, pressure: null, result: null };
    this.setPreset(this.preset, true);
  }

  /** Plays a press through the solver's results at rising force. */
  press(results: PatchResult[]): void {
    if (!this.cfg || results.length === 0) return;
    this.shares = null;
    this.delivery = null;
    this.phase = { kind: "press", frames: results.map((r) => this.frame(r)), t: 0 };
    this.markDirty();
  }

  lift(): void {
    this.shares = null;
    this.delivery = null;
    this.phase = { kind: "lift", from: { ...this.pose }, t: 0 };
    this.markDirty();
  }

  get busy(): boolean {
    return this.phase !== null;
  }

  /** Colours each needle by the share of presses in which it went in; null goes back to its state. */
  setShares(shares: number[] | null): void {
    this.shares = shares;
    this.draw();
  }

  setHeatmap(on: boolean): void {
    this.heatmap = on;
    this.setFilmOpacity();
    this.paintSkin();
    this.markDirty();
  }

  /** A thicker flexible backing is less see-through; with the heat map on, it fades so the contact under it shows. */
  private setFilmOpacity(): void {
    const thickness = this.cfg?.backing.thickness ?? 0;
    this.filmMaterial.opacity = this.heatmap ? 0.25 : 0.42 + 0.45 * Math.min(1, thickness / 0.6);
  }

  /** Shows delivery at the given state, or the plain press with null. */
  setDelivery(state: DeliveryState | null): void {
    this.delivery = state;
    this.draw();
  }

  setPreset(preset: Preset, instant = false): void {
    this.preset = preset;
    this.orbit = { yaw: 0, pitch: 0, zoom: 1 };
    this.sectionView = preset !== "overview";
    const to = this.presetPose(preset);
    this.from = instant ? to : this.poseNow();
    this.to = to;
    this.cameraT = instant ? 1 : 0;
    this.draw();
  }

  /** The presets, in the storyboard's camera language: a 3/4 establishing view, then eye-level cut-aways on longer lenses. */
  private presetPose(preset: Preset): CameraPose {
    const cfg = this.cfg;
    const skinAt = (x: number, y: number) => (cfg ? surfaceHeight(cfg.site, x, y) : 0);
    if (!cfg || preset === "overview") return { target: [0, 0, skinAt(0, 0) * 0.5], azimuth: -32, elevation: 30, distance: 26, lens: 50 };
    const y = this.cutY;
    if (preset === "section") return { target: [0, y, skinAt(0, y) - 0.1], azimuth: -4, elevation: 5, distance: 11, lens: 70 };
    if (preset === "edge") {
      const x = ((cfg.cols - 1) / 2) * cfg.pitch;
      return { target: [x - 0.25, y, skinAt(x, y) + 0.05], azimuth: 10, elevation: 2, distance: 5.5, lens: 100 };
    }
    const x = cfg.cols % 2 === 0 ? cfg.pitch / 2 : 0;
    return { target: [x, y, skinAt(x, y) + 0.05], azimuth: -6, elevation: 3, distance: 3.4, lens: 100 };
  }

  get currentPreset(): Preset {
    return this.preset;
  }

  /** Turns the view by `dx`, `dy` degrees, within a small range around the preset. */
  turn(dx: number, dy: number): void {
    this.orbit.yaw = Math.max(-ORBIT.yaw, Math.min(ORBIT.yaw, this.orbit.yaw + dx));
    this.orbit.pitch = Math.max(-ORBIT.pitch, Math.min(ORBIT.pitch, this.orbit.pitch + dy));
    this.markDirty();
  }

  zoomBy(factor: number): void {
    this.orbit.zoom = Math.max(ORBIT.zoomMin, Math.min(ORBIT.zoomMax, this.orbit.zoom * factor));
    this.markDirty();
  }

  // --- View ----------------------------------------------------------------------------------

  region(width: number, height: number): Region {
    return this.regionFor(width, height);
  }

  /** The vertical field of view of the current lens on its square frame. */
  get designFov(): number {
    return this.fov;
  }

  setTier(tier: Tier): void {
    const flat = tier === "low";
    if (flat === this.flatWrinkles) return;
    this.flatWrinkles = flat;
    this.draw();
  }

  update(dt: number): boolean {
    let changed = this.dirty;
    this.dirty = false;
    if (this.cameraT < 1) {
      this.cameraT = Math.min(1, this.cameraT + dt / SECONDS.camera);
      changed = true;
    }
    if (this.phase) {
      this.advance(dt);
      changed = true;
    }
    if (changed) this.placeCamera();
    return changed;
  }

  dispose(): void {
    for (const slab of [...this.skin, ...this.backing]) slab.dispose();
    disposeTree(this.scene);
    this.rigidMaterial.dispose();
    this.filmMaterial.dispose();
  }

  // --- building ------------------------------------------------------------------------------

  private needleSet(name: string): NeedleSet {
    const template = this.templates.get(name);
    if (!template) throw new Error(`needles.glb has no ${name}`);
    const geometry = (template.geometry as BufferGeometry).clone();
    const role = NEEDLE_ROLES[(template.material as MeshStandardMaterial).name];
    if (!role) throw new Error(`needles.glb: ${name} has an unknown material`);
    // Instance colours carry the needle's colour (or the accent), so the material itself is white.
    const material = lookMaterial(role, this.lite);
    const base = material.color.clone();
    material.color.set(0xffffff);
    addNeedleShader(material, this.needleLength);
    addFinish(material, this.finishes, role);
    fitNeedleAxis(geometry, false);
    const bend = new InstancedBufferAttribute(new Float32Array(MAX_NEEDLES), 1);
    const dissolve = new InstancedBufferAttribute(new Float32Array(MAX_NEEDLES), 1);
    geometry.setAttribute("aBend", bend);
    geometry.setAttribute("aDissolve", dissolve);
    const mesh = new InstancedMesh(geometry, material, MAX_NEEDLES);
    mesh.count = 0;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.visible = false;
    this.patch.add(mesh);
    return { mesh, base, bend, dissolve };
  }

  /** Sets the length and tip shape keys of every instance from the current settings. */
  private setMorphs(set: NeedleSet, name: string): void {
    const cfg = this.cfg!;
    const template = this.templates.get(name)!;
    const influences = template.morphTargetInfluences;
    const dictionary = template.morphTargetDictionary;
    if (!influences || !dictionary) return;
    const weight = (path: string, mmValue: number) => {
      const p = param(path);
      return Math.min(1, Math.max(0, (mmValue * 1000 - p.min!) / (p.max! - p.min!)));
    };
    const saved = influences.slice();
    influences[dictionary.length!] = weight("needle.length_um", cfg.needle.length);
    influences[dictionary.tip!] = weight("needle.tip_radius_um", cfg.needle.tipRadius);
    // The morph texture is sized from `count` on first use, so every slot is filled.
    set.mesh.count = MAX_NEEDLES;
    for (let i = 0; i < MAX_NEEDLES; i++) set.mesh.setMorphAt(i, template);
    set.mesh.morphTexture!.needsUpdate = true;
    influences.splice(0, saved.length, ...saved);
    set.mesh.count = this.nodes.length;
  }

  private buildSkin(key: string): void {
    const cfg = this.cfg!;
    for (const slab of this.skin) {
      this.scene.remove(slab.mesh);
      slab.dispose();
    }
    this.skinKey = key;
    let lowest = Infinity;
    for (let x = -BLOCK; x <= BLOCK; x += 0.25) for (let y = -BLOCK; y <= BLOCK; y += 0.25) lowest = Math.min(lowest, surfaceHeight(cfg.site, x, y));
    this.floor = lowest - mm(value("skin.stratum_corneum_um") + value("skin.viable_epidermis_um") + value("skin.dermis_um"));
    if (this.floorMesh) this.floorMesh.position.y = this.floor - 0.002;
    const site = cfg.site;
    this.tissue.plaque.set(site.offsetX, site.offsetY, site.kind === "plaque" ? site.plaqueRadius : 0);
    const nx = Math.round((2 * BLOCK) / this.skinStep);
    const [sc, ve, dermis] = this.skinMaterials as [MeshStandardMaterial, MeshStandardMaterial, MeshStandardMaterial];
    this.skin = [];
    // Front half first: the cut-away views hide it.
    for (const [y0, y1] of [
      [-BLOCK, this.cutY],
      [this.cutY, BLOCK],
    ] as const) {
      const ny = Math.max(2, Math.round((y1 - y0) / this.skinStep));
      const layers = [
        new Slab(-BLOCK, BLOCK, y0, y1, nx, ny, sc, { top: true, bottom: false }, true),
        new Slab(-BLOCK, BLOCK, y0, y1, nx, ny, ve, { top: false, bottom: false }),
        new Slab(-BLOCK, BLOCK, y0, y1, nx, ny, dermis, { top: false, bottom: true }),
      ];
      for (const slab of layers) {
        slab.mesh.receiveShadow = true;
        this.scene.add(slab.mesh);
      }
      this.skin.push(...layers);
    }
  }

  private buildBacking(): void {
    const cfg = this.cfg!;
    for (const slab of this.backing) {
      this.patch.remove(slab.mesh);
      slab.dispose();
    }
    const w = (cfg.cols - 1) * cfg.pitch + 2 * cfg.margin;
    const d = (cfg.rows - 1) * cfg.pitch + 2 * cfg.margin;
    const rigid = cfg.backing.rigid;
    const material = rigid ? this.rigidMaterial : this.filmMaterial;
    this.setFilmOpacity();
    const nx = Math.max(8, Math.round(w / this.backingStep));
    const halves = [
      [-d / 2, this.cutY],
      [this.cutY, d / 2],
    ] as const;
    this.backing = halves.map(([y0, y1]) => {
      const ny = Math.max(2, Math.round((y1 - y0) / this.backingStep));
      const slab = new Slab(-w / 2, w / 2, y0, y1, nx, ny, material, { top: true, bottom: true });
      slab.mesh.castShadow = true;
      this.patch.add(slab.mesh);
      return slab;
    });
  }

  /** A flat underside that leaves every tip `HOVER` above the highest skin under the patch. */
  private hover(): HeightFn {
    const cfg = this.cfg!;
    let highest = -Infinity;
    for (const n of this.nodes) highest = Math.max(highest, surfaceHeight(cfg.site, n.x, n.y));
    const z = highest + cfg.needle.length + HOVER;
    return () => z;
  }

  /**
   * The fields one result poses: the backing's dent in the skin, softened past the solver's grid,
   * plus a dimple under each needle that presses on the skin without puncturing it.
   */
  private frame(result: PatchResult): Frame {
    const cfg = this.cfg!;
    const { nx, ny, x0, h } = result;
    const press = Float64Array.from(result.surface, (s, k) => Math.max(0, s - result.heights[k]!));
    const exact = gridField(press, nx, ny, x0, h);
    const soft = gridField(blurGrid(press, nx, ny, 2), nx, ny, x0, h);
    const x1 = x0 + (nx - 1) * h;
    const y1 = x0 + (ny - 1) * h;
    const radius = Math.min(DIMPLE_RADIUS, 0.5 * cfg.pitch);
    const dimples = new Map<number, { x: number; y: number; depth: number }>();
    for (const n of result.needles) {
      const depth = n.state === "inserted" ? 0 : Math.max(0, n.overlap - n.baseSink);
      if (depth > 0) dimples.set(n.row * cfg.cols + n.col, { x: n.x, y: n.y, depth });
    }
    const dent: HeightFn = (x, y) => {
      const outside = Math.hypot(Math.max(0, x0 - x, x - x1), Math.max(0, x0 - y, y - y1));
      let d = outside > 0 ? soft(x, y) * Math.max(0, 1 - outside / DENT_FADE) : Math.max(soft(x, y), exact(x, y));
      if (dimples.size === 0) return d;
      const col = Math.round(x / cfg.pitch + (cfg.cols - 1) / 2);
      const row = Math.round(y / cfg.pitch + (cfg.rows - 1) / 2);
      for (let r = row - 1; r <= row + 1; r++) {
        if (r < 0 || r >= cfg.rows) continue;
        for (let c = col - 1; c <= col + 1; c++) {
          if (c < 0 || c >= cfg.cols) continue;
          const dimple = dimples.get(r * cfg.cols + c);
          if (!dimple) continue;
          const q = Math.hypot(x - dimple.x, y - dimple.y) / radius;
          if (q < 1) d = Math.max(d, dimple.depth * (1 - q * q) ** 2);
        }
      }
      return d;
    };
    const foundation = cfg.skin.foundation;
    return {
      result,
      underside: gridField(result.heights, nx, ny, x0, h),
      wrinkle: result.wrinkle.active && !cfg.backing.rigid ? (x, y) => wrinkleLift(result.wrinkle, x, y) : null,
      dent,
      // Only the solver's grid is in contact; clamping the lookup past it would smear its edge outwards.
      pressure: (x, y) => (x < x0 || x > x1 || y < x0 || y > y1 ? 0 : exact(x, y) * foundation * 1000),
    };
  }

  // --- animation -----------------------------------------------------------------------------

  private advance(dt: number): void {
    const phase = this.phase!;
    phase.t += dt;
    if (phase.kind === "lift") {
      const s = ease(Math.min(1, phase.t / SECONDS.lift));
      const { from } = phase;
      this.pose = {
        underside: blend(from.underside, this.hover(), s),
        wrinkle: from.wrinkle ? scaled(from.wrinkle, 1 - s) : null,
        dent: scaled(from.dent, 1 - s),
        pressure: null,
        result: null,
      };
      if (s >= 1) this.phase = null;
      this.draw();
      return;
    }
    const { frames } = phase;
    const first = frames[0]!;
    if (phase.t < SECONDS.approach) {
      const s = ease(phase.t / SECONDS.approach);
      this.pose = { underside: blend(this.hover(), first.underside, s), wrinkle: null, dent: scaled(first.dent, s), pressure: null, result: null };
    } else {
      const along = (phase.t - SECONDS.approach) / SECONDS.step;
      const k = Math.min(frames.length - 1, Math.floor(along));
      const done = k >= frames.length - 1;
      const s = done ? 0 : ease(along - k);
      const a = frames[k]!;
      const b = frames[Math.min(frames.length - 1, k + 1)]!;
      this.pose = {
        underside: blend(a.underside, b.underside, s),
        wrinkle: a.wrinkle || b.wrinkle ? blend(a.wrinkle ?? zero, b.wrinkle ?? zero, s) : null,
        dent: blend(a.dent, b.dent, s),
        pressure: s < 0.5 ? a.pressure : b.pressure,
        result: s < 0.5 ? a.result : b.result,
      };
      if (done) this.phase = null;
    }
    this.draw();
    if (!this.phase) this.onSettled?.();
  }

  // --- drawing -------------------------------------------------------------------------------

  /** Moves skin, backing and needles to the current pose. */
  private draw(): void {
    const cfg = this.cfg;
    if (!cfg) return;
    const { underside, wrinkle, dent, result } = this.pose;
    const sc = mm(value("skin.stratum_corneum_um"));
    const ve = mm(value("skin.viable_epidermis_um"));
    const top: HeightFn = (x, y) => surfaceHeight(cfg.site, x, y) - dent(x, y);
    const startHalf = this.sectionView ? 1 : 0;
    for (let half = startHalf; half < 2; half++) {
      const [scSlab, veSlab, dermisSlab] = this.skin.slice(half * 3, half * 3 + 3);
      // Sample the deformed skin height once on the slab's shared (nx+1)*(ny+1) grid so all three
      // layers and their walls/depths read O(1) instead of re-evaluating surfaceHeight + dent ~8x.
      const { x0, x1, y0, y1, nx, ny } = scSlab!;
      const grid = new Float32Array((nx + 1) * (ny + 1));
      const dx = (x1 - x0) / nx;
      const dy = (y1 - y0) / ny;
      for (let j = 0; j <= ny; j++) {
        const y = y0 + dy * j;
        const row = j * (nx + 1);
        for (let i = 0; i <= nx; i++) {
          grid[row + i] = top(x0 + dx * i, y);
        }
      }
      const invDx = nx / (x1 - x0);
      const invDy = ny / (y1 - y0);
      const sampledTop: HeightFn = (x, y) => {
        const i = Math.round((x - x0) * invDx);
        const j = Math.round((y - y0) * invDy);
        return grid[j * (nx + 1) + i]!;
      };
      scSlab!.update(sampledTop, (x, y) => sampledTop(x, y) - sc, { depth: [0, sc] });
      veSlab!.update(
        (x, y) => sampledTop(x, y) - sc,
        (x, y) => sampledTop(x, y) - sc - ve,
        { depth: [sc, sc + ve] },
      );
      dermisSlab!.update(
        (x, y) => sampledTop(x, y) - sc - ve,
        () => this.floor,
        { surface: sampledTop },
      );
    }
    this.paintSkin();

    // On the flatWrinkles tier the wrinkles only shade the backing, and the needles sit on what is drawn.
    const wrinkled: HeightFn = wrinkle ? (x, y) => underside(x, y) + wrinkle(x, y) : underside;
    const bottom = this.flatWrinkles ? underside : wrinkled;
    const thickness = cfg.backing.thickness;
    for (let i = startHalf; i < this.backing.length; i++) {
      this.backing[i]!.update(
        (x, y) => bottom(x, y) + thickness,
        bottom,
        { shadeTop: this.flatWrinkles && wrinkle ? (x, y) => wrinkled(x, y) + thickness : undefined },
      );
    }
    this.patch.position.y = this.type === "solid" && this.delivery ? REMOVED_HEIGHT + cfg.needle.length : 0;
    this.backing[0]!.mesh.visible = !this.sectionView;
    this.skin.slice(0, 3).forEach((slab) => (slab.mesh.visible = !this.sectionView));

    this.placeNeedles(this.sets.get(this.type)!, result, bottom);
    if (this.type === "coated") this.placeNeedles(this.shell, result, bottom);
    this.placeDelivery(result, bottom);
    this.markDirty();
  }

  private paintSkin(): void {
    const pressure = this.heatmap ? this.pose.pressure : null;
    const peak = this.pose.result?.peakSkinPressure ?? 0;
    const heat = this.tmpColor;
    const out: [number, number, number] = [0, 0, 0];
    // White leaves the skin's texture; the tissue shader puts any other colour in its place.
    const targets = this.sectionView ? [this.skin[3]] : [this.skin[0], this.skin[3]];
    for (const slab of targets) {
      slab?.paint((x, y) => {
        const v = pressure && peak > 0 ? Math.min(1, pressure(x, y) / peak) : 0;
        if (v <= 0.002) return null;
        heat.copy(HEAT_LOW).lerp(HEAT_HIGH, v);
        out[0] = heat.r;
        out[1] = heat.g;
        out[2] = heat.b;
        return out;
      });
    }
  }

  private hiddenByCut(y: number): boolean {
    return this.sectionView && y < this.cutY - 1e-6;
  }

  private placeNeedles(set: NeedleSet, result: PatchResult | null, bottom: HeightFn): void {
    const matrix = this.tmpMatrix;
    const hidden = this.hiddenMatrix;
    const down = this.downQuat;
    const one = this.oneVec;
    const pos = this.tmpPos;
    const color = this.tmpColor;
    // A dissolving needle loses its own length; a coated one only its coating.
    const melts = this.type === "dissolving" ? set !== this.shell : this.type === "coated" && set === this.shell;
    const progress = this.delivery && melts ? this.delivery.progress : 0;
    this.nodes.forEach((node, i) => {
      const needle = result?.needles[i];
      if (this.hiddenByCut(node.y)) {
        set.mesh.setMatrixAt(i, hidden);
      } else {
        pos.set(node.x, bottom(node.x, node.y) + (needle?.baseSink ?? 0), -node.y);
        matrix.compose(pos, down, one);
        set.mesh.setMatrixAt(i, matrix);
      }
      const share = this.shares?.[i];
      if (share !== undefined) color.copy(ACCENT).lerp(set.base, share);
      else color.copy(needle && needle.state !== "inserted" ? ACCENT : set.base);
      set.mesh.setColorAt(i, color);
      set.bend.setX(i, needle?.state === "buckled" ? BUCKLE_BOW : 0);
      set.dissolve.setX(i, needle ? progress * inSkin(needle) : 0);
    });
    set.mesh.count = this.nodes.length;
    set.mesh.instanceMatrix.needsUpdate = true;
    set.mesh.instanceColor!.needsUpdate = true;
    set.bend.needsUpdate = true;
    set.dissolve.needsUpdate = true;
  }

  /** Drug leaving the needles, fluid from hollow ones, or the channels solid ones leave behind. */
  private placeDelivery(result: PatchResult | null, bottom: HeightFn): void {
    this.cloud.count = 0;
    this.channels.count = 0;
    const delivery = this.delivery;
    const cfg = this.cfg!;
    if (!delivery || !result) return;
    const inserted = result.needles.filter((n) => n.state === "inserted" && !this.hiddenByCut(n.y));
    const matrix = this.tmpMatrix;
    const still = this.stillQuat;
    const pos = this.tmpPos;
    const scale = this.tmpScale;
    if (this.type === "solid") {
      (this.channels.material as MeshStandardMaterial).opacity = 0.9 * delivery.progress;
      inserted.forEach((n, i) => {
        const depth = Math.max(0.02, n.overlap - n.baseSink);
        const surface = surfaceHeight(cfg.site, n.x, n.y);
        const radius = cfg.needle.baseRadius * (depth / n.length) * (0.4 + 0.6 * delivery.progress);
        pos.set(n.x, surface - depth / 2 + 0.003, -n.y);
        scale.set(radius, depth, radius);
        matrix.compose(pos, still, scale);
        this.channels.setMatrixAt(i, matrix);
      });
      this.channels.count = inserted.length;
      this.channels.instanceMatrix.needsUpdate = true;
      return;
    }
    const material = this.cloud.material as MeshStandardMaterial;
    const tipOf = (n: NeedleResult) => bottom(n.x, n.y) + n.baseSink - n.length;
    let radius: (n: NeedleResult) => number;
    if (this.type === "hollow") {
      material.color.copy(PALETTE.fluid);
      const perNeedle = (delivery.volume ?? 0) / Math.max(1, inserted.length);
      const r = Math.min(0.45, Math.cbrt((3 * perNeedle) / (4 * Math.PI)));
      radius = () => r;
    } else {
      material.color.copy(PALETTE.drug);
      const share = delivery.delivered ?? delivery.progress;
      radius = (n) => (0.04 + 0.5 * inSkin(n) * n.length) * Math.sqrt(share);
    }
    inserted.forEach((n, i) => {
      const r = radius(n);
      const centre = this.type === "hollow" ? tipOf(n) : tipOf(n) + 0.5 * inSkin(n) * n.length;
      pos.set(n.x, centre, -n.y);
      scale.set(r, r * 0.85, r);
      matrix.compose(pos, still, scale);
      this.cloud.setMatrixAt(i, matrix);
    });
    this.cloud.count = inserted.length;
    this.cloud.instanceMatrix.needsUpdate = true;
  }

  // --- camera --------------------------------------------------------------------------------

  private poseNow(): CameraPose {
    const t = ease(this.cameraT);
    const mix = (a: number, b: number) => a + (b - a) * t;
    const { from, to } = this;
    return {
      target: [mix(from.target[0], to.target[0]), mix(from.target[1], to.target[1]), mix(from.target[2], to.target[2])],
      azimuth: mix(from.azimuth, to.azimuth),
      elevation: mix(from.elevation, to.elevation),
      distance: Math.exp(mix(Math.log(from.distance), Math.log(to.distance))),
      lens: mix(from.lens, to.lens),
    };
  }

  private placeCamera(): void {
    const pose = this.poseNow();
    const turned: CameraPose = {
      ...pose,
      azimuth: pose.azimuth + this.orbit.yaw,
      elevation: Math.min(80, Math.max(1, pose.elevation + this.orbit.pitch)),
      distance: pose.distance / this.orbit.zoom,
    };
    this.camera.position.copy(fromModel(...cameraPosition(turned)));
    this.camera.lookAt(fromModel(...turned.target));
    this.fov = lensFov(turned.lens, SENSOR);
  }
}
