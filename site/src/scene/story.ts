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
} from "three";
import shotFile from "../../../shared/story_shots.json";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type { Lang } from "../content/types";
import { mm, value } from "../physics/params";
import { plaqueHeight } from "../physics/surface";
import { drapeWeights, gridOrder, sampleSheet, type Vec3 } from "./drape";
import type { Region } from "./fit";
import type { Tier } from "./governor";
import { Rig, STORY_ROLES, createFloor, disposeTree, lookMaterial, type Role } from "./look";
import { spreadLabels } from "./labels";
import { cameraPosition, lensFov, parseShots, sampleShot } from "./shots";
import type { View } from "./stage";
import { STAGE } from "./strings";
import { addFinish, fitNeedleAxis, type NeedleFinishes } from "./finish";
import { addTissue, setSkinDepth, type TissueTextures } from "./tissue";

const SHOTS = parseShots(shotFile);
const UP: Vec3 = [0, 1, 0];
/** Where section 3's lineup stands, in three's frame; the lights move there for that clip. */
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
  from: number;
  to: number;
  element: HTMLElement;
  /** Measured once per language, the first time the label shows. */
  size: { width: number; height: number } | null;
}

/** Converts Blender's z-up coordinates, as written in the extras, to three's y-up ones. */
function fromBlender(x: number, y: number, z: number): Vector3 {
  return new Vector3(x, z, -y);
}

/** Needles on the draped backing of section 4, moved with the sheet each frame. */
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

  constructor(
    private readonly sheet: Mesh,
    template: Mesh,
    accentMaterial: Material,
    private readonly frames: number[],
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
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      sheet.add(mesh);
    }
  }

  /** Sets the drape for `frame` of the section 4 clip and moves the needles with it. */
  update(frame: number): void {
    const weights = drapeWeights(frame, this.frames, this.deltas.length);
    this.sheet.morphTargetInfluences?.splice(0, weights.length, ...weights);
    this.order.forEach((v, k) => {
      const p = this.points[k]!;
      for (let c = 0; c < 3; c += 1) {
        let x = this.basis[3 * v + c]!;
        weights.forEach((w, m) => {
          if (w !== 0) x += w * this.deltas[m]![3 * v + c]!;
        });
        p[c] = x;
      }
    });
    const matrix = new Matrix4();
    const rotation = new Quaternion();
    const axis = new Vector3();
    const scale = new Vector3(1, 1, 1);
    let plain = 0;
    let accent = 0;
    for (const [s, t] of this.needleGrid) {
      const { position, normal } = sampleSheet(this.points, this.n, s, t, UP);
      axis.set(...normal);
      rotation.setFromUnitVectors(new Vector3(0, 1, 0), axis);
      matrix.compose(new Vector3(...position), rotation, scale);
      const tip = position.map((p, c) => p - normal[c]! * this.length) as Vec3;
      const skin = plaqueHeight(Math.hypot(tip[0], tip[2]), this.plaque.height, this.plaque.radius);
      if (tip[1] > skin) this.accent.setMatrixAt(accent++, matrix);
      else this.plain.setMatrixAt(plain++, matrix);
    }
    this.plain.count = plain;
    this.accent.count = accent;
    this.plain.instanceMatrix.needsUpdate = true;
    this.accent.instanceMatrix.needsUpdate = true;
  }
}

const S3_NEEDLES = new Set(["s3_solid", "s3_coated", "s3_coating", "s3_dissolving", "s3_hollow"]);

/** The scroll storyboard: one clip per section, scrubbed by the controller. */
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
  private action: AnimationAction | null = null;
  private fov = 40;
  private readonly frames: number;
  private wanted = { clip: "s1", progress: 0 };
  private applied = { clip: "", progress: -1 };

  static async load(
    url: string,
    environment: Texture,
    tissue: Promise<TissueTextures>,
    finishes: Promise<NeedleFinishes>,
    overlay: HTMLElement,
    lang: Lang,
  ): Promise<StoryView> {
    const [gltf, textures, needleFinishes] = await Promise.all([new GLTFLoader().loadAsync(url), tissue, finishes]);
    return new StoryView(gltf.scene, gltf.animations, gltf.asset.extras as StoryExtras, environment, textures, needleFinishes, overlay, lang);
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
  ) {
    this.fps = extras.fps;
    this.frames = extras.frames;
    this.scene.environment = environment;
    this.scene.environmentIntensity = 0.85;
    this.scene.add(root);
    this.rig = new Rig(this.scene);

    // Every material is replaced by the shared look by its Blender name; one instance per role.
    const roles = new Map<Role, MeshStandardMaterial>();
    const dressed = (role: Role) => {
      if (!roles.has(role)) roles.set(role, lookMaterial(role));
      return roles.get(role)!;
    };
    const accent = dressed("accent");
    const wire = new MeshBasicMaterial({ color: 0x9fc1f2, wireframe: true, transparent: true, opacity: 0.7 });
    const plaque = { height: mm(value("plaque.height_um")), radius: mm(value("plaque.radius_um")) };
    const plaqueSkin = (x: number, y: number) => plaqueHeight(Math.hypot(x, y), plaque.height, plaque.radius);
    // Section 3's lineup stands on flat skin without a plaque.
    const flatSkin = lookMaterial("skinSurface");
    addTissue(flatSkin, tissue, "surface");

    const skinBox = new Box3();
    const templates = new Map<string, Mesh>();
    root.traverse((object) => {
      const mesh = object as Mesh;
      if (!mesh.isMesh) return;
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
        mesh.material = wire;
        mesh.castShadow = false;
        return;
      }
      const role = STORY_ROLES[(mesh.material as Material).name];
      if (!role) return;
      mesh.material = mesh.name.startsWith("s3_") && role === "skinSurface" ? flatSkin : dressed(role);
    });
    addTissue(dressed("skinSurface"), tissue, "surface", { x: 0, y: 0, radius: plaque.radius });
    addTissue(dressed("viableEpidermis"), tissue, "viableEpidermis");
    addTissue(dressed("dermis"), tissue, "dermis");
    addFinish(dressed("polymer"), finishes, "polymer");
    addFinish(dressed("polymerSection"), finishes, "polymer");
    addFinish(dressed("steelSection"), finishes, "steel");
    addFinish(dressed("coating"), finishes, "coating");
    // One table per set, shown with its own shots, so the far one never glows in a wide shot.
    this.floors = [new Vector2(0, 0), new Vector2(LINEUP_CENTRE.x, LINEUP_CENTRE.z)].map((centre) => {
      const floor = createFloor([centre]);
      floor.position.y = skinBox.min.y - 0.002;
      this.scene.add(floor);
      return floor;
    });
    for (const template of templates.values()) template.visible = false;

    for (const object of root.children) {
      const data = object.userData as Record<string, unknown>;
      if (typeof data.label === "string") {
        const key = data.label as keyof typeof STAGE.labels;
        const element = document.createElement("span");
        element.className = data.accent ? "stage-label stage-label-accent" : "stage-label";
        element.hidden = true;
        overlay.append(element);
        this.labels.push({ node: object, key, clip: String(data.clip), from: Number(data.from), to: Number(data.to), element, size: null });
        continue;
      }
      if (object.name.startsWith("tpl_") || (object as PerspectiveCamera).isCamera) continue;
      this.animated.push(object);
      if (typeof data.needles === "string" && object.name !== "patch_flex") {
        this.instanceNeedles(object, JSON.parse(data.needles) as NeedleEntry[], templates, accent);
      }
    }
    this.setLang(lang);

    const sheet = root.getObjectByName("patch_flex") as Mesh | undefined;
    const template = templates.get("tpl_full");
    this.flex = sheet && template ? new FlexNeedles(sheet, template, accent, extras.drapeFrames) : null;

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

  /** Asks for `clip` at `progress` (0 to 1); the next update draws it. */
  setShot(clip: string, progress: number): void {
    this.wanted = { clip, progress: Math.min(1, Math.max(0, progress)) };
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

  setTier(_tier: Tier): void {
    // Shadows and pixel ratio are the renderer's; the storyboard has no tier-specific work.
  }

  update(): boolean {
    const { clip, progress } = this.wanted;
    if (clip === this.applied.clip && Math.abs(progress - this.applied.progress) < 1e-5) return false;
    const action = this.actions.get(clip);
    if (!action) return false;
    if (action !== this.action) {
      this.action?.stop();
      action.reset().play();
      action.paused = true;
      this.action = action;
      const lineup = clip === "s3";
      this.rig.aim(lineup ? LINEUP_CENTRE : new Vector3());
      this.floors.forEach((floor, i) => (floor.visible = (i === 1) === lineup));
    }
    const duration = action.getClip().duration;
    action.time = Math.min(duration - 1e-4, progress * duration);
    this.mixer.update(0);
    for (const object of this.animated) {
      object.visible = object.scale.x >= 0.5;
      if (object.visible) object.scale.setScalar(1);
    }
    if (clip === "s4") this.flex?.update(action.time * this.fps);
    this.placeCamera(clip, progress * this.frames);
    this.applied = { clip, progress };
    return true;
  }

  /** The vertical field of view the current shot's lens gives on its square frame. */
  get designFov(): number {
    return this.fov;
  }

  onHide(): void {
    for (const label of this.labels) label.element.hidden = true;
    this.applied = { clip: "", progress: -1 };
  }

  private placeCamera(clip: string, frame: number): void {
    const keys = SHOTS.clips[clip];
    if (!keys) return;
    const pose = sampleShot(keys, frame);
    this.camera.position.copy(fromBlender(...cameraPosition(pose)));
    this.camera.lookAt(fromBlender(...pose.target));
    this.fov = lensFov(pose.lens, SHOTS.sensor);
  }

  afterRender(width: number, height: number): void {
    const frame = (this.action?.time ?? 0) * this.fps;
    const point = new Vector3();
    const shown: { label: Label; x: number; y: number }[] = [];
    for (const label of this.labels) {
      let inside = false;
      if (label.clip === this.applied.clip && frame >= label.from && frame <= label.to) {
        label.node.getWorldPosition(point).project(this.camera);
        const x = ((point.x + 1) / 2) * width;
        const y = ((1 - point.y) / 2) * height;
        inside = point.z < 1 && x > 0 && x < width && y > 0 && y < height;
        if (inside) shown.push({ label, x, y });
      }
      label.element.hidden = !inside;
    }
    // Anchors close on screen would stack their labels on top of each other; slide them apart
    // and draw a leader back up to the anchor.
    const boxes = shown.map(({ label, x, y }) => {
      label.size ??= { width: label.element.offsetWidth, height: label.element.offsetHeight };
      return { x, y, ...label.size };
    });
    const centres = spreadLabels(boxes);
    shown.forEach(({ label, x, y }, i) => {
      const lead = centres[i]! - y;
      label.element.style.transform = `translate(${x.toFixed(1)}px, ${centres[i]!.toFixed(1)}px)`;
      label.element.classList.toggle("stage-label-led", lead > 0.5);
      label.element.style.setProperty("--lead", `${lead.toFixed(1)}px`);
    });
  }

  dispose(): void {
    this.mixer.stopAllAction();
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
