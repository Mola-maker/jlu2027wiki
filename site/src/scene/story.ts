import {
  AnimationMixer,
  Box3,
  InstancedMesh,
  LoopOnce,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  Object3D,
  PerspectiveCamera,
  Quaternion,
  Scene,
  Vector2,
  Vector3,
  type AnimationAction,
  type AnimationClip,
  type BufferAttribute,
  type Material,
  type Texture,
  type WebGLRenderer,
} from "three";
import shotFile from "../../../shared/story_shots.json";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { LabelSpec } from "../content/beats";
import type { Lang } from "../content/types";
import { mm, value } from "../physics/params";
import { plaqueHeight } from "../physics/surface";
import { drapeWeights, gridOrder, sampleSheet, type Vec3 } from "./drape";
import type { Region } from "./fit";
import type { Tier } from "./governor";
import { Rig, STORY_ROLES, createFloor, disposeTree, lookMaterial, type Role } from "./look";
import { spreadLabels } from "./labels";
import { cameraPosition, lensFov, parseShots, sampleLights, sampleShot } from "./shots";
import type { View } from "./stage";
import { STAGE } from "./strings";
import { StoryEffects, effectAnchors } from "./effects";
import { addFinish, fitNeedleAxis, type NeedleFinishes } from "./finish";
import { addTissue, setSkinDepth, type TissueLayer, type TissueTextures } from "./tissue";
import { MicroLevels } from "./micro";

const SHOTS = parseShots(shotFile);
const UP: Vec3 = [0, 1, 0];
/** Where section 3's lineup stands, in three's frame; it has a table of its own. */
const LINEUP_CENTRE = new Vector3(40, 0, 0);

interface StoryExtras {
  paramsHash: string;
  frames: number;
  fps: number;
  drapeFrames: number[];
}

type NeedleEntry = [template: string, x: number, y: number, accent: 0 | 1];

interface Label {
  node: Object3D;
  key: keyof typeof STAGE.labels;
  clip: string;
  accent: boolean;
  element: HTMLElement;
  /** Measured once per language, the first time the label shows. */
  size: { width: number; height: number } | null;
  shown: boolean;
  cued: boolean;
  hot: boolean;
  flip: boolean;
  led: boolean;
  transform: string;
  lead: string;
}

/** Converts Blender's z-up coordinates, as written in the extras, to three's y-up ones. */
function fromBlender(x: number, y: number, z: number): Vector3 {
  return new Vector3(x, z, -y);
}

/** Whether `object` is part of a micro level, which micro.ts dresses and draws. */
function inMicro(object: Object3D): boolean {
  for (let node: Object3D | null = object; node; node = node.parent) if (typeof node.userData.micro === "number") return true;
  return false;
}

/** The near plane's distance as a share of the camera's distance to its target, for close shots. */
const NEAR_SHARE = 0.02;

/** Needles on the draped backing of section 4, moved with the sheet each frame. */
/** How far below the flexible sheet, in mm, its needles' bases sit. */
const SHEET_UNDERSIDE = 0.015;

class FlexNeedles {
  private readonly basis: Float32Array;
  private readonly deltas: Float32Array[];
  private readonly order: number[];
  private readonly n: number;
  private readonly needleGrid: [number, number][];
  private readonly points: Vec3[];
  private readonly plain: InstancedMesh;
  private readonly accent: InstancedMesh;
  private readonly length = mm(value("needle.length_um"));
  private readonly plaque = { height: mm(value("plaque.height_um")), radius: mm(value("plaque.radius_um")) };
  private readonly matrix = new Matrix4();
  private readonly rotation = new Quaternion();
  private readonly axis = new Vector3();
  private readonly up = new Vector3(0, 1, 0);
  private readonly pos = new Vector3();
  private readonly scale = new Vector3(1, 1, 1);
  private lastFrame = Number.NaN;

  constructor(
    private readonly sheet: Mesh,
    template: Mesh,
    accentMaterial: Material,
    private readonly frames: number[],
    castShadow = true,
  ) {
    const [n, width, depth] = JSON.parse(String(sheet.userData.grid)) as [number, number, number];
    const needles = JSON.parse(String(sheet.userData.needles)) as NeedleEntry[];
    this.n = n;
    const position = sheet.geometry.getAttribute("position") as BufferAttribute;
    this.basis = position.array as Float32Array;
    this.deltas = (sheet.geometry.morphAttributes.position ?? []).map((a) => a.array as Float32Array);
    const toGrid = (x: number, y: number): [number, number] => [((x + width / 2) / width) * n, ((y + depth / 2) / depth) * n];
    // Three's z is Blender's −y.
    this.order = gridOrder(position.count, n, (v) => toGrid(this.basis[3 * v]!, -this.basis[3 * v + 2]!));
    this.needleGrid = needles.map(([, x, y]) => toGrid(x, y));
    this.points = this.order.map(() => [0, 0, 0] as Vec3);
    this.plain = new InstancedMesh(template.geometry, template.material, needles.length);
    this.accent = new InstancedMesh(template.geometry, accentMaterial, needles.length);
    for (const mesh of [this.plain, this.accent]) {
      mesh.castShadow = castShadow;
      mesh.frustumCulled = false;
      sheet.add(mesh);
    }
    // Film and needles are both see-through and share the sheet's origin, so depth sorting cannot
    // order them: without this the needles hanging under the film are drawn over it.
    sheet.renderOrder = 1;
  }

  /** Sets the drape for `frame` of the section 4 clip and moves the needles with it. */
  update(frame: number): void {
    if (Math.abs(frame - this.lastFrame) < 1e-4) return;
    this.lastFrame = frame;
    const weights = drapeWeights(frame, this.frames, this.deltas.length);
    this.sheet.morphTargetInfluences?.splice(0, weights.length, ...weights);
    for (let k = 0; k < this.order.length; k++) {
      const v = this.order[k]!;
      const p = this.points[k]!;
      for (let c = 0; c < 3; c += 1) {
        let x = this.basis[3 * v + c]!;
        for (let m = 0; m < weights.length; m++) {
          const w = weights[m]!;
          if (w !== 0) x += w * this.deltas[m]![3 * v + c]!;
        }
        p[c] = x;
      }
    }
    let plain = 0;
    let accent = 0;
    for (const [s, t] of this.needleGrid) {
      const { position, normal } = sampleSheet(this.points, this.n, s, t, UP);
      // The sheet has no thickness: a needle level with it would show its flat base through it as a disc.
      const bx = position[0] - normal[0] * SHEET_UNDERSIDE;
      const by = position[1] - normal[1] * SHEET_UNDERSIDE;
      const bz = position[2] - normal[2] * SHEET_UNDERSIDE;
      this.axis.set(normal[0], normal[1], normal[2]);
      this.rotation.setFromUnitVectors(this.up, this.axis);
      this.pos.set(bx, by, bz);
      this.matrix.compose(this.pos, this.rotation, this.scale);
      const tx = bx - normal[0] * this.length;
      const ty = by - normal[1] * this.length;
      const tz = bz - normal[2] * this.length;
      const skin = plaqueHeight(Math.hypot(tx, tz), this.plaque.height, this.plaque.radius);
      if (ty > skin) this.accent.setMatrixAt(accent++, this.matrix);
      else this.plain.setMatrixAt(plain++, this.matrix);
    }
    this.plain.count = plain;
    this.accent.count = accent;
    this.plain.instanceMatrix.needsUpdate = true;
    this.accent.instanceMatrix.needsUpdate = true;
  }
}

const S3_NEEDLES = new Set(["s3_solid", "s3_coated", "s3_coating", "s3_dissolving", "s3_hollow"]);

export interface StoryOptions {
  shadowMapSize?: number;
  shadowRadius?: number;
  lite?: boolean;
}

/**
 * The scroll storyboard: one clip per section, played to the frame the controller asks for. Frames
 * past the end of a clip's animation hold its last pose while the camera and lights keep moving,
 * so a section can have more beats than its animation.
 */
export class StoryView implements View {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(40, 1, 0.05, 300);
  /** Shots are framed for a square: the band beside the text column is about as tall as it is wide. */
  readonly designAspect = 1;
  /** The band the subject sits in; the controller measures the text column. */
  regionFor: (width: number, height: number) => Region = (width) => ({ left: 0, right: width });

  private readonly mixer: AnimationMixer;
  private readonly actions = new Map<string, AnimationAction>();
  private readonly animated: Object3D[] = [];
  private readonly labels: Label[] = [];
  private readonly rig: Rig;
  private readonly floors: Mesh[];
  private readonly fps: number;
  private readonly flex: FlexNeedles | null;
  private readonly effects: StoryEffects;
  private readonly micro: MicroLevels;
  private readonly xrayPairs: { mesh: Mesh; solid: Material; clear: Material }[];
  private readonly frames: number;
  private readonly lite: boolean;
  private action: AnimationAction | null = null;
  private fov = 40;
  private readonly target = new Vector3();
  private readonly labelPoint = new Vector3();
  private wanted = { clip: "s1", frame: 0 };
  private applied = { clip: "", frame: -1 };
  /** The last `--scene-detail` written, so the page restyles only when it changes. */
  private detail = "0";
  /** The labels the beat on screen shows, and the ones its caption names. */
  private shown: LabelSpec[] = [];
  private cued = new Set<string>();
  private hot: string | null = null;

  static async load(
    url: string,
    environment: Texture,
    tissue: Promise<TissueTextures>,
    finishes: Promise<NeedleFinishes>,
    overlay: HTMLElement,
    lang: Lang,
    options: StoryOptions = {},
  ): Promise<StoryView> {
    const [gltf, textures, needleFinishes] = await Promise.all([new GLTFLoader().loadAsync(url), tissue, finishes]);
    return new StoryView(gltf.scene, gltf.animations, gltf.asset.extras as StoryExtras, environment, textures, needleFinishes, overlay, lang, options);
  }

  private constructor(
    root: Object3D,
    clips: AnimationClip[],
    extras: StoryExtras,
    environment: Texture,
    tissue: TissueTextures,
    finishes: NeedleFinishes,
    overlay: HTMLElement,
    lang: Lang,
    options: StoryOptions = {},
  ) {
    this.fps = extras.fps;
    this.frames = extras.frames;
    this.lite = Boolean(options.lite);
    this.scene.environment = environment;
    this.scene.environmentIntensity = 0.85;
    this.scene.add(root);
    this.rig = new Rig(this.scene, options.shadowMapSize ?? 2048, options.shadowRadius ?? 5, !this.lite);
    // The micro levels are drawn on layers of their own, and three leaves out lights that are not on the camera's layers.
    for (const light of [this.rig.key, this.rig.rim, this.rig.fill]) light.layers.enableAll();

    // Every material is replaced by the shared look by its Blender name; one instance per role.
    const roles = new Map<Role, MeshStandardMaterial>();
    const dressed = (role: Role) => {
      if (!roles.has(role)) roles.set(role, lookMaterial(role, this.lite));
      return roles.get(role)!;
    };
    const accent = dressed("accent");
    const wire = new MeshBasicMaterial({ color: 0x9fc1f2, wireframe: true, transparent: true, opacity: 0.7 });
    // The ideas' small shapes are a few pixels across, too small to read as wireframe.
    const haze = new MeshBasicMaterial({ color: 0x9fc1f2, transparent: true, opacity: 0.8 });
    const plaque = { height: mm(value("plaque.height_um")), radius: mm(value("plaque.radius_um")) };
    const plaqueSkin = (x: number, y: number) => plaqueHeight(Math.hypot(x, y), plaque.height, plaque.radius);
    // Section 3's lineup stands on flat skin without a plaque.
    const flatSkin = lookMaterial("skinSurface", this.lite);
    addTissue(flatSkin, tissue, "surface");

    const skinBox = new Box3();
    const templates = new Map<string, Mesh>();
    root.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh || inMicro(mesh)) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (mesh.name.startsWith("tpl_")) templates.set(mesh.name, mesh);
      if (mesh.name.startsWith("skin_")) skinBox.expandByObject(mesh);
      if (mesh.name.startsWith("skin_")) setSkinDepth(mesh.geometry, plaqueSkin);
      if (mesh.name.startsWith("s3_skin_")) setSkinDepth(mesh.geometry, () => 0);
      // Templates stand tip down; section 3's needles are all cut in half.
      if (mesh.name.startsWith("tpl_")) fitNeedleAxis(mesh.geometry, mesh.name.endsWith("_half"));
      if (S3_NEEDLES.has(mesh.name)) fitNeedleAxis(mesh.geometry, true);
      if (mesh.name.startsWith("idea_")) {
        mesh.material = mesh.name === "idea_sensing" ? wire : haze;
        mesh.castShadow = false;
        return;
      }
      const role = STORY_ROLES[(mesh.material as Material).name];
      if (!role) return;
      mesh.material = mesh.name.startsWith("s3_") && role === "skinSurface" ? flatSkin : dressed(role);
    });
    const spot = { x: 0, y: 0, radius: plaque.radius };
    addTissue(dressed("skinSurface"), tissue, "surface", spot);
    addTissue(dressed("viableEpidermis"), tissue, "viableEpidermis");
    addTissue(dressed("dermis"), tissue, "dermis");
    // Section 6 looks through the front half of the skin, and through the backing, at what the ideas put inside them.
    const seeThrough = (role: Role, layer?: TissueLayer) => {
      const material = lookMaterial(role, this.lite);
      if (layer) addTissue(material, tissue, layer, layer === "surface" ? spot : undefined);
      Object.assign(material, { transparent: true, depthWrite: false });
      return material;
    };
    const xray = (
      [
        ["skin_front_stratum_corneum", "skinSurface", "surface"],
        ["skin_front_viable_epidermis", "viableEpidermis", "viableEpidermis"],
        ["skin_front_dermis", "dermis", "dermis"],
        ["patch_full", "backing", undefined],
      ] as const
    ).map(([name, role, layer]) => {
      const mesh = root.getObjectByName(name) as Mesh | undefined;
      if (!mesh) throw new Error(`story.glb has no ${name}`);
      return { mesh, solid: mesh.material as Material, clear: seeThrough(role, layer) };
    });
    this.xrayPairs = xray;
    addFinish(dressed("polymer"), finishes, "polymer");
    addFinish(dressed("polymerSection"), finishes, "polymer");
    addFinish(dressed("steelSection"), finishes, "steel");
    addFinish(dressed("coating"), finishes, "coating");
    // Seen from above against the skin, the flexible backing needs more body than the bench's clear
    // film: at half opacity its wrinkles hardly shade.
    dressed("film").opacity = 0.88;
    // One table per set on full devices; lite skips shadows so the CSS light pool stands in without overdraw.
    this.floors = this.lite
      ? []
      : [new Vector2(0, 0), new Vector2(LINEUP_CENTRE.x, LINEUP_CENTRE.z)].map((centre) => {
          const floor = createFloor([centre]);
          floor.position.y = skinBox.min.y - 0.002;
          this.scene.add(floor);
          return floor;
        });
    for (const template of templates.values()) template.visible = false;

    const addLabel = (node: Object3D, key: string, clip: string, accent: boolean) => {
      const element = document.createElement("span");
      element.className = accent ? "stage-label stage-label-accent" : "stage-label";
      element.hidden = true;
      overlay.append(element);
      this.labels.push({
        node,
        key: key as keyof typeof STAGE.labels,
        clip,
        accent,
        element,
        size: null,
        shown: false,
        cued: false,
        hot: false,
        flip: false,
        led: false,
        transform: "",
        lead: "",
      });
    };
    for (const object of root.children) {
      const data = object.userData as Record<string, unknown>;
      if (typeof data.label === "string") {
        addLabel(object, data.label, String(data.clip), Boolean(data.accent));
        continue;
      }
      if (object.name.startsWith("tpl_") || (object as PerspectiveCamera).isCamera || inMicro(object)) continue;
      this.animated.push(object);
      if (typeof data.needles === "string" && object.name !== "patch_flex") {
        this.instanceNeedles(object, JSON.parse(data.needles) as NeedleEntry[], templates, accent);
      }
    }
    for (const anchor of effectAnchors()) {
      const node = new Object3D();
      node.position.set(...anchor.position);
      root.add(node);
      addLabel(node, anchor.key, anchor.clip, Boolean(anchor.accent));
    }
    this.micro = new MicroLevels(root, this.lite);
    for (const anchor of this.micro.anchors) addLabel(anchor.node, anchor.key, anchor.clip, anchor.accent);
    this.setLang(lang);
    this.effects = new StoryEffects({ root, finishes, drug: dressed("drug"), idea: wire, xray, lite: this.lite });

    const sheet = root.getObjectByName("patch_flex") as Mesh | undefined;
    const template = templates.get("tpl_full");
    this.flex = sheet && template ? new FlexNeedles(sheet, template, accent, extras.drapeFrames, true) : null;

    this.mixer = new AnimationMixer(root);
    for (const clip of clips) {
      const action = this.mixer.clipAction(clip);
      action.setLoop(LoopOnce, 1);
      action.clampWhenFinished = true;
      this.actions.set(clip.name, action);
    }
  }

  /** Names of the clips in the file, one per section that has a shot. */
  get clipNames(): string[] {
    return [...this.actions.keys()];
  }

  /** Asks for `frame` of `clip`; the next update draws it. */
  setShot(clip: string, frame: number): void {
    this.wanted = { clip, frame: Math.max(0, frame) };
  }

  /** The last frame of a clip's animation; later frames hold its last pose. */
  get animationFrames(): number {
    return this.frames;
  }

  /**
   * Shows the labels a beat lists and marks the ones its caption names; `hot` is a label the reader
   * is pointing at in the caption.
   */
  setLabels(shown: LabelSpec[], cued: string[], hot: string | null = null): void {
    this.shown = shown;
    this.cued = new Set(cued);
    this.hot = hot;
  }

  /** Whether the label `key` marks a problem, so the caption can underline its word in the same colour. */
  isAccent(key: string): boolean {
    return this.labels.some((label) => label.key === key && label.accent);
  }

  setLang(lang: Lang): void {
    for (const label of this.labels) {
      label.element.textContent = STAGE.labels[label.key]?.[lang] ?? label.key;
      label.size = null;
    }
  }

  region(width: number, height: number): Region {
    return this.regionFor(width, height);
  }

  setTier(tier: Tier): void {
    this.micro.setLowDetail(tier === "low");
    this.applied.frame = -1;
  }

  update(): boolean {
    const { clip, frame } = this.wanted;
    if (clip === this.applied.clip && Math.abs(frame - this.applied.frame) < 1e-4) return false;
    const action = this.actions.get(clip);
    if (!action) return false;
    // Before a switch too: stopping a clip writes back the values from before it first played, and
    // the effects' undo must not overwrite them with the old clip's pose.
    this.effects.restore();
    if (action !== this.action) {
      this.action?.stop();
      action.reset().play();
      action.paused = true;
      this.action = action;
      const lineup = clip === "s3";
      this.floors.forEach((floor, i) => (floor.visible = (i === 1) === lineup));
    }
    const duration = action.getClip().duration;
    action.time = Math.min(duration - 1e-4, frame / this.fps);
    this.mixer.update(0);
    for (const object of this.animated) {
      object.visible = object.scale.x >= 0.5;
      if (object.visible) object.scale.setScalar(1);
    }
    if (clip === "s4") this.flex?.update(action.time * this.fps);
    this.effects.update(clip, frame);
    this.placeCamera(clip, frame);
    this.micro.update(clip, frame, this.camera);
    this.rig.setLook(sampleLights(SHOTS.lights?.[clip], frame), this.target);
    this.applied = { clip, frame };
    return true;
  }

  /** The vertical field of view the current shot's lens gives on its square frame. */
  get designFov(): number {
    return this.fov;
  }

  onHide(): void {
    for (const label of this.labels) {
      if (label.shown) {
        label.element.hidden = true;
        label.shown = false;
      }
    }
    this.setDetail("0");
    this.applied = { clip: "", frame: -1 };
  }

  /**
   * Pre-compiles shaders for hidden sections, micro layers and x-ray materials during idle slices
   * so scrolling into later beats never stalls the main thread with synchronous shader compilation.
   */
  async precompile(renderer: WebGLRenderer, isAborted: () => boolean, isBusy: () => boolean = () => false): Promise<void> {
    const waitQuiet = async (): Promise<void> => {
      while (!isAborted() && isBusy()) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, 120));
      }
    };
    const yieldSlice = async (): Promise<void> => {
      await waitQuiet();
      if (isAborted()) return;
      await new Promise<void>((resolve) => {
        const ric = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
        if (typeof ric === "function") ric(() => resolve(), { timeout: 120 });
        else window.setTimeout(resolve, 24);
      });
      await waitQuiet();
    };

    // Collect every hidden object on layer 0 (including effects meshes and second floor) so no
    // later section or beat triggers synchronous shader compilation during scrolling.
    const hiddenLayer0: Object3D[] = [];
    this.scene.traverse((object) => {
      if (object === this.scene || object.name.startsWith("tpl_") || inMicro(object)) return;
      if (!object.visible && ((object as Mesh).isMesh || object.children.length > 0)) {
        hiddenLayer0.push(object);
      }
    });

    const compileChunk = async (objects: Object3D[], layer: number): Promise<void> => {
      if (isAborted() || objects.length === 0) return;
      const saved: { obj: Object3D; visible: boolean }[] = [];
      for (const obj of objects) {
        for (let cur: Object3D | null = obj; cur && cur !== this.scene; cur = cur.parent) {
          if (!cur.visible) {
            saved.push({ obj: cur, visible: false });
            cur.visible = true;
          }
        }
      }
      const prevMask = this.camera.layers.mask;
      this.camera.layers.set(layer);
      // compileAsync synchronously traverses and kicks off GL program compilation before returning its promise.
      const pending = Promise.all(objects.map((obj) => renderer.compileAsync(obj, this.camera, this.scene)));
      for (const item of saved) item.obj.visible = item.visible;
      this.camera.layers.mask = prevMask;
      await pending;
    };

    for (let i = 0; i < hiddenLayer0.length; i += 2) {
      await yieldSlice();
      if (isAborted()) return;
      await compileChunk(hiddenLayer0.slice(i, i + 2), 0);
    }

    for (const layer of this.micro.layerNumbers) {
      await yieldSlice();
      if (isAborted()) return;
      const prevMask = this.camera.layers.mask;
      this.camera.layers.set(layer);
      const pending = renderer.compileAsync(this.scene, this.camera);
      this.camera.layers.mask = prevMask;
      await pending;
    }

    // Section 6 x-ray transparent materials.
    await yieldSlice();
    if (isAborted()) return;
    const savedXray = this.xrayPairs.map(({ mesh }) => ({ mesh, visible: mesh.visible, material: mesh.material }));
    const prevMask = this.camera.layers.mask;
    this.camera.layers.set(0);
    for (const { mesh, clear } of this.xrayPairs) {
      mesh.visible = true;
      mesh.material = clear;
    }
    const pending = Promise.all(this.xrayPairs.map(({ mesh }) => renderer.compileAsync(mesh, this.camera, this.scene)));
    for (const s of savedXray) {
      s.mesh.visible = s.visible;
      s.mesh.material = s.material;
    }
    this.camera.layers.mask = prevMask;
    await pending;
  }

  private placeCamera(clip: string, frame: number): void {
    const keys = SHOTS.clips[clip];
    if (!keys) return;
    const pose = sampleShot(keys, frame);
    // A dive to the molecules brings the camera within a micrometre of the cut face.
    this.camera.near = Math.min(0.05, pose.distance * NEAR_SHARE);
    this.camera.position.copy(fromBlender(...cameraPosition(pose)));
    this.target.copy(fromBlender(...pose.target));
    this.camera.lookAt(this.target);
    this.fov = lensFov(pose.lens, SHOTS.sensor);
  }

  render(renderer: WebGLRenderer): void {
    this.micro.render(renderer, this.scene, this.camera);
  }

  afterRender(width: number, height: number, region = this.regionFor(width, height)): void {
    this.setDetail(this.micro.detail.toFixed(2));
    const frame = this.applied.frame;
    const wanted = new Map(this.shown.map((spec) => [spec.key, spec.from ?? -Infinity]));
    const point = this.labelPoint;
    const shown: { label: Label; x: number; y: number }[] = [];
    for (const label of this.labels) {
      let inside = false;
      const isCued = this.cued.has(label.key);
      if (isCued !== label.cued) {
        label.cued = isCued;
        label.element.classList.toggle("stage-label-cued", isCued);
      }
      const isHot = this.hot === label.key;
      if (isHot !== label.hot) {
        label.hot = isHot;
        label.element.classList.toggle("stage-label-hot", isHot);
      }
      if (label.clip === this.applied.clip && wanted.has(label.key) && frame >= wanted.get(label.key)!) {
        label.node.getWorldPosition(point).project(this.camera);
        const x = ((point.x + 1) / 2) * width;
        const y = ((1 - point.y) / 2) * height;
        inside = point.z < 1 && x > 0 && x < width && y > 0 && y < height;
        if (inside) shown.push({ label, x, y });
      }
      if (inside !== label.shown) {
        label.shown = inside;
        label.element.hidden = !inside;
      }
    }
    if (shown.length === 0) return;
    // Anchors close on screen would stack their labels on top of each other; slide them apart
    // and draw a leader back up to the anchor.
    const boxes = shown.map(({ label, x, y }) => {
      label.size ??= { width: label.element.offsetWidth, height: label.element.offsetHeight };
      return { x, y, ...label.size };
    });
    const centres = spreadLabels(boxes);
    const right = Math.min(width - 12, region.right);
    const minLeft = Math.max(8, region.left + 8);
    shown.forEach(({ label, x, y }, i) => {
      const lead = centres[i]! - y;
      const transform = `translate(${x.toFixed(1)}px, ${centres[i]!.toFixed(1)}px)`;
      if (transform !== label.transform) {
        label.transform = transform;
        label.element.style.transform = transform;
      }
      // A label that would run past the region's right edge opens to the left of its anchor, unless that would clip off-screen.
      const flip = x + boxes[i]!.width > right && x - boxes[i]!.width >= minLeft;
      if (flip !== label.flip) {
        label.flip = flip;
        label.element.classList.toggle("stage-label-flip", flip);
      }
      const led = lead > 0.5;
      if (led !== label.led) {
        label.led = led;
        label.element.classList.toggle("stage-label-led", led);
      }
      const leadCss = `${lead.toFixed(1)}px`;
      if (leadCss !== label.lead) {
        label.lead = leadCss;
        label.element.style.setProperty("--lead", leadCss);
      }
    });
  }

  /** Tells the page's CSS how much of the shot is fine molecular detail, which the captions' scrim deepens for. */
  private setDetail(detail: string): void {
    if (detail === this.detail) return;
    this.detail = detail;
    document.documentElement.style.setProperty("--scene-detail", detail);
  }

  dispose(): void {
    this.setDetail("0");
    this.mixer.stopAllAction();
    this.micro.dispose();
    for (const label of this.labels) label.element.remove();
    disposeTree(this.scene);
  }

  private instanceNeedles(patch: Object3D, needles: NeedleEntry[], templates: Map<string, Mesh>, accent: Material): void {
    const groups = new Map<string, Vector3[]>();
    for (const [template, x, y, isAccent] of needles) {
      const key = `${template}|${isAccent}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(fromBlender(x, y, 0));
    }
    for (const [key, positions] of groups) {
      const [name = "", isAccent] = key.split("|");
      const template = templates.get(name);
      if (!template) throw new Error(`story.glb: ${patch.name} uses missing template ${name}`);
      const mesh = new InstancedMesh(template.geometry, isAccent === "1" ? accent : template.material, positions.length);
      positions.forEach((p, i) => mesh.setMatrixAt(i, new Matrix4().makeTranslation(p)));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      patch.add(mesh);
    }
  }
}
