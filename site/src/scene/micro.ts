import {
  AdditiveBlending,
  CanvasTexture,
  ClampToEdgeWrapping,
  Color,
  CurvePath,
  CustomBlending,
  DataTexture,
  InstancedMesh,
  LinearFilter,
  LinearMipmapLinearFilter,
  LineCurve3,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  DoubleSide,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  QuadraticBezierCurve3,
  Quaternion,
  RepeatWrapping,
  Scene,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TubeGeometry,
  Vector3,
  Vector4,
  ZeroFactor,
  type Camera,
  type Material,
  type Texture,
  type WebGLRenderer,
} from "three";
import { PALETTE } from "./look";
import { smootherstep } from "./timeline";

/**
 * Section 1's dive below the cut face (blender/scripts/build_micro.py): the stratum corneum's wall
 * of bricks and mortar, and inside its mortar the lipid bilayers. Each level fades in by how close
 * the camera is, so the camera keys alone decide the dive, and each is drawn in a pass of its own
 * over the picture before it: the wall lies on the cut face without fighting it for depth, and the
 * bilayers, modelled in nanometres and magnified to fill the mortar, need a near plane of their own.
 * The bilayers bring their own dark ground, so round them the wall stays in view as they resolve.
 *
 * What moves in a level is a function of the clip and frame, like the effects: the drug's route
 * through the mortar, the lipids' thermal jostle, and the molecules travelling between them.
 */

/** A label anchor inside a level; story.ts shows it like the clip's own. */
export interface MicroAnchor {
  node: Object3D;
  key: string;
  clip: string;
  accent: boolean;
}

/** Converts Blender's z-up coordinates, as written in the extras, to three's y-up ones. */
function fromBlender(x: number, y: number, z: number): Vector3 {
  return new Vector3(x, z, -y);
}

/**
 * How far a level has faded in with the camera `distance` mm from it: 0 from `far` out, 1 from
 * `near` in, eased between on a log scale, which is how the camera's distance moves.
 */
export function resolveAt(distance: number, [far, near]: readonly [number, number]): number {
  if (!(distance < far)) return 0;
  if (distance <= near) return 1;
  return smootherstep(Math.log(far / distance) / Math.log(far / near));
}

/** 0 before `from`, 1 after `to`, eased between. */
function stage(frame: number, from: number, to: number): number {
  return smootherstep((frame - from) / (to - from));
}

/** A path through `corners` whose corners are rounded with radius up to `radius`. */
export function roundedPath(corners: Vector3[], radius: number): CurvePath<Vector3> {
  const path = new CurvePath<Vector3>();
  let from = corners[0]!.clone();
  for (let i = 1; i < corners.length - 1; i++) {
    const corner = corners[i]!;
    const before = corners[i - 1]!;
    const after = corners[i + 1]!;
    const r = Math.min(radius, corner.distanceTo(before) / 2, corner.distanceTo(after) / 2);
    const enter = corner.clone().addScaledVector(before.clone().sub(corner).normalize(), r);
    const leave = corner.clone().addScaledVector(after.clone().sub(corner).normalize(), r);
    if (from.distanceToSquared(enter) > 0) path.add(new LineCurve3(from, enter));
    path.add(new QuadraticBezierCurve3(enter, corner.clone(), leave));
    from = leave;
  }
  path.add(new LineCurve3(from, corners.at(-1)!.clone()));
  return path;
}

/**
 * Makes a material's alpha fall off towards both ends of its level along the level's x, between
 * the distances `ends` from the middle, and with `sides`, towards its top and bottom along y too.
 */
function fadeEnds(material: Material, ends: [number, number], sides: [number, number] | null): void {
  material.onBeforeCompile = (shader) => {
    // Without sides, a band so far out that the fade never starts (smoothstep's edges must differ).
    shader.uniforms.microEnds = { value: new Vector4(...ends, ...(sides ?? [1e9, 2e9])) };
    shader.vertexShader = shader.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vMicro;").replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
#ifdef USE_INSTANCING
vMicro = (instanceMatrix * vec4(transformed, 1.0)).xy;
#else
vMicro = transformed.xy;
#endif`,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vMicro;\nuniform vec4 microEnds;")
      .replace(
        "#include <dithering_fragment>",
        `#include <dithering_fragment>
gl_FragColor.a *= (1.0 - smoothstep(microEnds.x, microEnds.y, abs(vMicro.x))) * (1.0 - smoothstep(microEnds.z, microEnds.w, abs(vMicro.y)));`,
      );
  };
  material.customProgramCacheKey = () => "micro-ends";
}

interface Lane {
  mesh: Mesh;
  /** A soft glow round the molecule, so it stands out among the lipids. */
  halo: Sprite;
  /** The way the molecule has come, drawn over the lipids. */
  trail: Mesh;
  /** Where the lane runs, in the level's frame: height and depth. */
  y: number;
  z: number;
  radius: number;
  large: boolean;
  /** The frames it crosses the shot in, and where it starts and ends along x. */
  frames: [number, number];
  span: [number, number];
  label: Object3D | null;
  seed: number;
}

interface Lipid {
  position: Vector3;
  quaternion: Quaternion;
  phase: number;
}

interface Level {
  root: Object3D;
  layer: number;
  clip: string;
  resolve: [number, number];
  /** Within this many mm the level fills the shot, so nothing behind it needs drawing; 0 if it never does. */
  cover: number;
  covering: boolean;
  materials: { material: Material; base: number }[];
  opacity: number;
}

/** The frames of section 1 the levels act on, matching its beats in content/sections/01-problem.yaml. */
const ROUTE_FRAMES: [number, number] = [128, 146];
/**
 * The route goes once its beat is over: drawn at the wall's scale, it would be a band as wide as the
 * shot by the time the camera reaches the bilayers.
 */
const ROUTE_GONE: [number, number] = [150, 156];
const LANE_FRAMES: [number, number] = [177, 200];
/** Frames a small molecule takes along its lane. */
const CROSSING = 18;

/**
 * Where a travelling molecule runs along the level's x. They come out from behind the caption on
 * the left. A reader who stops scrolling sees the end of the beat, so the labelled ones stop in
 * view at the end of their trails; the others cross the shot, and the large one barely moves.
 */
function laneSpan(lane: LaneData): [number, number] {
  if (lane.accent) return [2, 6];
  if (!lane.label) return [-16, 26];
  return lane.template === "micro_mol_lipophilic" ? [-16, 8] : [-16, 12];
}
/** How far the lipids darken while the molecules travel, so the eye finds the molecules. */
const CROWD_DIM = 0.5;

export class MicroLevels {
  readonly anchors: MicroAnchor[] = [];
  private readonly levels: Level[] = [];
  private readonly lipids: { mesh: InstancedMesh; items: Lipid[] }[] = [];
  private readonly lanes: Lane[] = [];
  /** The lipids' materials, which darken while the molecules travel. */
  private readonly crowd = new Set<MicroMaterial>();
  private readonly textures: Texture[] = [];
  private route: {
    path: CurvePath<Vector3>;
    geometry: TubeGeometry;
    runner: Mesh;
    segments: number;
    materials: { material: Material; base: number }[];
  } | null = null;
  private halo: CanvasTexture | null = null;
  private streak: CanvasTexture | null = null;
  private readonly matrix = new Matrix4();
  private readonly point = new Vector3();
  private readonly scale = new Vector3(1, 1, 1);
  private lastFrame = Number.NaN;
  private lowDetail = false;
  private lipidsStatic = false;

  constructor(
    root: Object3D,
    private readonly lite = false,
  ) {
    const found: Object3D[] = [];
    root.traverse((object) => {
      if (typeof object.userData.micro === "number") found.push(object);
    });
    for (const level of found.sort((a, b) => a.userData.micro - b.userData.micro)) this.addLevel(level);
  }

  /** Layer numbers owned by the micro levels, for idle shader pre-warming. */
  get layerNumbers(): number[] {
    return this.levels.map((level) => level.layer);
  }

  /** How far the deepest level has faded in, 0 to 1: how much of the shot is fine molecular detail. */
  get detail(): number {
    return this.levels.at(-1)?.opacity ?? 0;
  }

  /** Reduces lipid instance count and skips ambient thermal jostle only on the lowest governor tier. */
  setLowDetail(low: boolean): void {
    if (low === this.lowDetail) return;
    this.lowDetail = low;
    this.resetStaticLipids();
    this.lastFrame = Number.NaN;
  }

  private keepLipid(index: number): boolean {
    if (this.lowDetail) return index % 2 === 0;
    // On lite keep 2/3 of lipids (~1260 instances): visually dense with full thermal motion, -1/3 triangles.
    return !this.lite || index % 3 !== 2;
  }

  private resetStaticLipids(): void {
    for (const { mesh, items } of this.lipids) {
      let count = 0;
      for (let i = 0; i < items.length; i++) {
        if (!this.keepLipid(i)) continue;
        const item = items[i]!;
        mesh.setMatrixAt(count++, this.matrix.compose(item.position, item.quaternion, this.scale));
      }
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
    }
    this.lipidsStatic = true;
  }

  /** Fades the levels for the camera's distance and moves what moves in them to `frame` of `clip`. */
  update(clip: string, frame: number, camera: Camera): void {
    for (const level of this.levels) {
      level.root.getWorldPosition(this.point);
      const distance = camera.position.distanceTo(this.point);
      level.opacity = clip === level.clip ? resolveAt(distance, level.resolve) : 0;
      level.covering = level.opacity >= 1 && distance < level.cover;
      for (const { material, base } of level.materials) material.opacity = base * level.opacity;
    }
    if (this.route) {
      const shown = (this.levels[0]?.opacity ?? 0) * (1 - stage(frame, ...ROUTE_GONE));
      for (const { material, base } of this.route.materials) material.opacity = base * shown;
    }
    if (clip !== "s1") return;
    this.moveRoute(frame);
    if (frame !== this.lastFrame && (this.levels[1]?.opacity ?? 0) > 0) this.moveMolecules(frame);
    this.lastFrame = frame;
  }

  /**
   * Draws the scene, then each level that shows over it, on a cleared depth buffer. A level that
   * fills the shot hides the scene and the levels before it, so drawing starts from that level.
   */
  render(renderer: WebGLRenderer, scene: Scene, camera: Camera): void {
    let shown = this.levels.filter((level) => level.opacity > 0);
    let covering = -1;
    shown.forEach((level, i) => {
      if (level.covering) covering = i;
    });
    if (covering < 0) {
      camera.layers.set(0);
      renderer.render(scene, camera);
      if (shown.length === 0) return;
    } else {
      renderer.clear();
      shown = shown.slice(covering);
    }
    const autoClear = renderer.autoClear;
    const shadows = renderer.shadowMap.autoUpdate;
    renderer.autoClear = false;
    // The levels neither cast nor receive shadows; the map from the scene's pass stands.
    renderer.shadowMap.autoUpdate = false;
    for (const level of shown) {
      renderer.clearDepth();
      camera.layers.set(level.layer);
      renderer.render(scene, camera);
    }
    camera.layers.set(0);
    renderer.autoClear = autoClear;
    renderer.shadowMap.autoUpdate = shadows;
  }

  dispose(): void {
    this.route?.geometry.dispose();
    this.halo?.dispose();
    this.streak?.dispose();
    for (const texture of this.textures) texture.dispose();
  }

  private addLevel(root: Object3D): void {
    const data = root.userData as { micro: number; clip: string; resolve: [number, number]; cover?: number; route?: string; instances?: string; lanes?: string };
    const level: Level = { root, layer: data.micro, clip: data.clip, resolve: data.resolve, cover: data.cover ?? 0, covering: false, materials: [], opacity: 0 };
    const meshes: Mesh[] = [];
    const templates = new Map<string, Mesh>();
    for (const child of root.children) {
      const mesh = child as Mesh;
      if (typeof child.userData.label === "string") {
        this.anchors.push({ node: child, key: child.userData.label, clip: String(child.userData.clip), accent: Boolean(child.userData.accent) });
      } else if (mesh.isMesh && child.userData.template) {
        templates.set(mesh.name, mesh);
        mesh.visible = false;
      } else if (mesh.isMesh) {
        meshes.push(mesh);
      }
    }
    // The level's content runs out along its x; it fades over the outer part of that length. A level
    // inside another fades at its top and bottom as well, into the level round it.
    let half = 0;
    let height = 0;
    for (const mesh of meshes) {
      mesh.geometry.computeBoundingBox();
      const box = mesh.geometry.boundingBox!;
      half = Math.max(half, -box.min.x, box.max.x);
      height = Math.max(height, -box.min.y, box.max.y);
    }
    const ends: [number, number] = [half * 0.62, half * 0.97];
    const sides: [number, number] | null = data.micro > 1 ? [height * 0.62, height * 0.97] : null;
    const look = new Map<string, MicroMaterial>();
    // `role` keeps a material of its own for what changes separately from the rest of its kind.
    const dress = (name: string, role = ""): MicroMaterial => {
      const key = `${name}/${role}`;
      if (!look.has(key)) {
        const material = microMaterial(name);
        fadeEnds(material, ends, sides);
        level.materials.push({ material, base: material.opacity });
        look.set(key, material);
      }
      return look.get(key)!;
    };
    for (const mesh of meshes) {
      const material = dress((mesh.material as Material).name);
      mesh.material = material;
      mesh.castShadow = mesh.receiveShadow = false;
      // The ground shades what is behind the level, so it goes first in the level's pass.
      if (material.blending === CustomBlending) mesh.renderOrder = -1;
      if (typeof mesh.userData.lamellae === "string") {
        material.map = lamellaeTexture(JSON.parse(mesh.userData.lamellae) as Lamellae, this.lite ? 512 : 1024);
        this.textures.push(material.map);
      }
    }
    if (data.route) this.buildRoute(level, meshes, JSON.parse(data.route) as [number, number][]);
    if (data.instances) this.buildLipids(root, templates, JSON.parse(data.instances) as Record<string, number[][]>, dress);
    if (data.lanes) this.buildLanes(level, templates, JSON.parse(data.lanes) as LaneData[], dress);
    root.traverse((object) => object.layers.set(level.layer));
    this.levels.push(level);
  }

  private buildRoute(level: Level, meshes: Mesh[], corners: [number, number][]): void {
    // Just in front of the bricks' faces, so the whole route shows.
    const front = Math.max(...meshes.map((mesh) => mesh.geometry.boundingBox!.max.z));
    const z = front + 0.00004;
    const path = roundedPath(
      corners.map(([x, y]) => new Vector3(x, y, z)),
      0.00022,
    );
    const segments = this.lite ? 320 : 480;
    const geometry = new TubeGeometry(path, segments, 0.00008, 6, false);
    const line = new MeshBasicMaterial({ color: PALETTE.cue, transparent: true, toneMapped: false });
    const tube = new Mesh(geometry, line);
    const glow = new MeshStandardMaterial({ color: PALETTE.drug, emissive: PALETTE.drug, emissiveIntensity: 0.5, roughness: 0.35, transparent: true });
    const runner = new Mesh(new SphereGeometry(0.00021, this.lite ? 16 : 20, this.lite ? 12 : 14), glow);
    for (const mesh of [tube, runner]) {
      mesh.castShadow = mesh.receiveShadow = false;
      mesh.frustumCulled = false;
      level.root.add(mesh);
    }
    this.route = { path, geometry, runner, segments, materials: [{ material: line, base: 0.95 }, { material: glow, base: 1 }] };
    this.moveRoute(0);
  }

  /** Grows the route behind the drug molecule as it winds down through the mortar. */
  private moveRoute(frame: number): void {
    if (!this.route) return;
    const { path, geometry, runner, segments } = this.route;
    const t = stage(frame, ...ROUTE_FRAMES);
    geometry.setDrawRange(0, 6 * 6 * Math.round(t * segments));
    runner.visible = t > 0;
    if (t > 0) runner.position.copy(path.getPointAt(t));
  }

  /** Clear at the start of a trail and full where the molecule is now; the trails tint it. */
  private streakTexture(): CanvasTexture {
    if (this.streak) return this.streak;
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 16;
    const context = canvas.getContext("2d")!;
    const along = context.createLinearGradient(0, 0, 128, 0);
    along.addColorStop(0, "rgba(255,255,255,0)");
    along.addColorStop(0.75, "rgba(255,255,255,0.7)");
    along.addColorStop(1, "rgba(255,255,255,1)");
    context.fillStyle = along;
    context.fillRect(0, 0, 128, 16);
    // Soft along its long edges too.
    context.globalCompositeOperation = "destination-in";
    const across = context.createLinearGradient(0, 0, 0, 16);
    across.addColorStop(0, "rgba(0,0,0,0)");
    across.addColorStop(0.5, "rgba(0,0,0,1)");
    across.addColorStop(1, "rgba(0,0,0,0)");
    context.fillStyle = across;
    context.fillRect(0, 0, 128, 16);
    this.streak = new CanvasTexture(canvas);
    this.streak.colorSpace = SRGBColorSpace;
    return this.streak;
  }

  /** A radial falloff, white in the middle; the halos tint it. */
  private haloTexture(): CanvasTexture {
    if (this.halo) return this.halo;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d")!;
    const gradient = context.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, "rgba(255,255,255,1)");
    gradient.addColorStop(0.35, "rgba(255,255,255,0.45)");
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 64, 64);
    this.halo = new CanvasTexture(canvas);
    this.halo.colorSpace = SRGBColorSpace;
    return this.halo;
  }

  private buildLipids(root: Object3D, templates: Map<string, Mesh>, layout: Record<string, number[][]>, dress: (name: string, role?: string) => MicroMaterial): void {
    const flip = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI);
    const up = new Vector3(0, 1, 0);
    let seed = 1;
    for (const [name, entries] of Object.entries(layout)) {
      const template = templates.get(name);
      if (!template) throw new Error(`story.glb: micro level lists missing template ${name}`);
      const material = dress((template.material as Material).name);
      this.crowd.add(material);
      const mesh = new InstancedMesh(template.geometry, material, entries.length);
      mesh.frustumCulled = false;
      mesh.castShadow = mesh.receiveShadow = false;
      const items = entries.map(([x, y, z, side, spin, lean, towards]) => {
        const direction = (towards! * Math.PI) / 180;
        const quaternion = new Quaternion()
          .setFromAxisAngle(new Vector3(Math.cos(direction), 0, Math.sin(direction)), (lean! * Math.PI) / 180)
          .multiply(side! < 0 ? flip : new Quaternion())
          .multiply(new Quaternion().setFromAxisAngle(up, (spin! * Math.PI) / 180));
        return { position: fromBlender(x!, y!, z!), quaternion, phase: (seed++ * 2.399) % (2 * Math.PI) };
      });
      root.add(mesh);
      this.lipids.push({ mesh, items });
    }
    this.resetStaticLipids();
  }

  private buildLanes(level: Level, templates: Map<string, Mesh>, lanes: LaneData[], dress: (name: string, role?: string) => MicroMaterial): void {
    const root = level.root;
    const glows = new Map<string, SpriteMaterial>();
    // A unit strip from x = 0 to 1, stretched to the molecule each frame.
    const strip = new PlaneGeometry(1, 1).translate(0.5, 0, 0);
    lanes.forEach((lane, i) => {
      const template = templates.get(lane.template);
      if (!template) throw new Error(`story.glb: micro lane uses missing template ${lane.template}`);
      const mesh = new Mesh(template.geometry, dress((template.material as Material).name, "mover"));
      mesh.castShadow = mesh.receiveShadow = false;
      root.add(mesh);
      const large = Boolean(lane.accent);
      template.geometry.computeBoundingSphere();
      if (!glows.has(lane.template)) {
        const glow = new SpriteMaterial({
          map: this.haloTexture(),
          color: HALO[lane.template] ?? PALETTE.cue,
          blending: AdditiveBlending,
          transparent: true,
          depthWrite: false,
          toneMapped: false,
        });
        level.materials.push({ material: glow, base: large ? 0.5 : 0.65 });
        glows.set(lane.template, glow);
      }
      const halo = new Sprite(glows.get(lane.template)!);
      halo.scale.setScalar(template.geometry.boundingSphere!.radius * (large ? 3.4 : 4.2));
      root.add(halo);
      const streak = new MeshBasicMaterial({
        map: this.streakTexture(),
        color: HALO[lane.template] ?? PALETTE.cue,
        blending: AdditiveBlending,
        transparent: true,
        // Over the lipids, like the route over the bricks: it is a diagram of the lane, not a thing in it.
        depthTest: false,
        depthWrite: false,
        side: DoubleSide,
        toneMapped: false,
      });
      level.materials.push({ material: streak, base: lane.label ? 0.9 : 0.55 });
      const trail = new Mesh(strip, streak);
      trail.scale.y = large ? 0.7 : 0.45;
      trail.renderOrder = 1;
      root.add(trail);
      let label: Object3D | null = null;
      if (lane.label) {
        label = new Object3D();
        root.add(label);
        this.anchors.push({ node: label, key: lane.label, clip: "s1", accent: large });
      }
      // The labelled molecules go first, the hydrophilic one ahead of the lipophilic one; the large
      // molecule only creeps.
      const start = LANE_FRAMES[0] + (large ? 1 : (lane.label ? 0 : 5) + (lane.template === "micro_mol_lipophilic" ? 2 : 0));
      this.lanes.push({
        mesh,
        halo,
        trail,
        y: lane.z,
        z: -lane.y,
        radius: template.geometry.boundingSphere!.radius,
        large,
        frames: large ? [start, LANE_FRAMES[1]] : [start, start + CROSSING],
        span: laneSpan(lane),
        label,
        seed: i + 1,
      });
    });
  }

  /** Moves the travelling molecules to `frame`, and the lipids round them: each jostles in place and gives way to a molecule pushing past. */
  private moveMolecules(frame: number): void {
    const focus = stage(frame, LANE_FRAMES[0] - 1, LANE_FRAMES[0] + 4) * (1 - stage(frame, LANE_FRAMES[1] - 1, LANE_FRAMES[1] + 4));
    for (const material of this.crowd) material.color.setScalar(1 - CROWD_DIM * focus);
    const movers: { position: Vector3; reach: number; reachSq: number }[] = [];
    for (const lane of this.lanes) {
      const t = stage(frame, ...lane.frames);
      const x = lane.span[0] + (lane.span[1] - lane.span[0]) * (lane.large ? 1 - (1 - t) ** 2 : t);
      const wobble = lane.large ? 0.12 : 0.22;
      const s = lane.seed;
      lane.mesh.position.set(x, lane.y + wobble * Math.sin(frame * 0.9 + s), lane.z + 0.15 * Math.sin(frame * 0.7 + 2 * s));
      lane.mesh.rotation.set(frame * 0.05 * s, frame * 0.08 + s, frame * 0.03 * s);
      lane.mesh.visible = lane.halo.visible = frame >= lane.frames[0] - 2;
      // Behind the molecule, as the camera sees it.
      lane.halo.position.copy(lane.mesh.position).z -= lane.radius * 0.6;
      lane.trail.visible = x > lane.span[0];
      lane.trail.position.set(lane.span[0], lane.y, lane.z);
      lane.trail.scale.x = Math.max(1e-3, x - lane.span[0]);
      if (lane.label) lane.label.position.set(lane.mesh.position.x, lane.mesh.position.y + lane.radius * 0.6, lane.mesh.position.z + 0.8);
      if (lane.mesh.visible) {
        const reach = lane.radius + (lane.large ? 1.1 : 0.55);
        movers.push({ position: lane.mesh.position, reach, reachSq: reach * reach });
      }
    }
    if (this.lowDetail && movers.length === 0) {
      if (!this.lipidsStatic) this.resetStaticLipids();
      return;
    }
    this.lipidsStatic = false;
    const f08 = frame * 0.8;
    const f11 = frame * 1.1;
    const f06 = frame * 0.6;
    const moverCount = movers.length;
    // Rotation & unit scale never change per lipid, so we update only the translation column
    // directly in the Float32Array (skipping ~1900 quaternion-to-matrix Matrix4.compose calls/frame).
    for (const { mesh, items } of this.lipids) {
      const arr = mesh.instanceMatrix.array as Float32Array;
      let count = 0;
      for (let i = 0; i < items.length; i++) {
        if (!this.keepLipid(i)) continue;
        const item = items[i]!;
        const px = item.position.x;
        const py = item.position.y;
        const pz = item.position.z;
        let ox = 0;
        let oy = 0;
        let oz = 0;
        if (!this.lowDetail) {
          const p = item.phase;
          ox = 0.05 * Math.sin(f08 + p);
          oy = 0.04 * Math.sin(f11 + 2 * p);
          oz = 0.03 * Math.sin(f06 + 3 * p);
        }
        for (let m = 0; m < moverCount; m++) {
          const mover = movers[m]!;
          const dx = px - mover.position.x;
          const dy = py - mover.position.y;
          const dz = pz - mover.position.z;
          const dSq = dx * dx + dy * dy + dz * dz;
          if (dSq < mover.reachSq && dSq > 1e-12) {
            const d = Math.sqrt(dSq);
            const push = ((mover.reach - d) / d) * 0.85;
            ox += dx * push;
            oy += dy * push;
            oz += dz * push;
          }
        }
        const base = count * 16;
        arr[base + 12] = px + ox;
        arr[base + 13] = py + oy;
        arr[base + 14] = pz + oz;
        count++;
      }
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }
}

interface Lamellae {
  /** Head-group planes as [v, half width], v counting rows of bricks, 0.5 mid-gap. */
  lines: [number, number][];
  /** sRGB colour that multiplies the mortar's into the head groups'. */
  tint: [number, number, number];
}

/**
 * The bilayers' head-group planes as a band that repeats every row of bricks, so every gap of the
 * wall shows the lamellae that level 2 resolves into molecules. Mipmapped: from afar the lines
 * average into the mortar's colour instead of shimmering.
 */
function lamellaeTexture({ lines, tint }: Lamellae, size = 1024): DataTexture {
  const data = new Uint8Array(4 * size);
  const tone = new Color().setRGB(...tint, SRGBColorSpace);
  const texel = new Color();
  const rgb = { r: 0, g: 0, b: 0 };
  for (let j = 0; j < size; j++) {
    const v = (j + 0.5) / size;
    let cover = 0;
    for (const [centre, half] of lines) cover = Math.max(cover, 1 - smootherstep((Math.abs(v - centre) - half * 0.45) / (half * 0.55)));
    // Mixed in linear light, where the texture multiplies the mortar's colour.
    texel.setRGB(1 + (tone.r - 1) * cover, 1 + (tone.g - 1) * cover, 1 + (tone.b - 1) * cover).getRGB(rgb, SRGBColorSpace);
    data.set([rgb.r, rgb.g, rgb.b].map((c) => Math.round(255 * c)), 4 * j);
    data[4 * j + 3] = 255;
  }
  const texture = new DataTexture(data, 1, size);
  texture.colorSpace = SRGBColorSpace;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** The glow of each travelling molecule, by template: the colour of the molecule itself. */
const HALO: Record<string, Color> = {
  micro_mol_hydrophilic: new Color(0x5eb3f0),
  micro_mol_lipophilic: new Color(0x9a7ae0),
  micro_mol_large: PALETTE.accent,
};

interface LaneData {
  template: string;
  label?: string;
  z: number;
  y: number;
  accent?: number;
}

type MicroMaterial = MeshStandardMaterial | MeshBasicMaterial;

/** The look of each micro material, by its Blender name; colours come from the vertex colours. */
function microMaterial(name: string): MicroMaterial {
  if (name === "micro_ground") {
    return new MeshBasicMaterial({
      name,
      color: 0x000000,
      transparent: true,
      opacity: 0.92,
      // Scales what is drawn behind, colour and alpha alike, towards transparent: the wall behind
      // the molecules fades into the page rather than to black.
      blending: CustomBlending,
      blendSrc: ZeroFactor,
      blendDst: OneMinusSrcAlphaFactor,
      blendSrcAlpha: ZeroFactor,
      blendDstAlpha: OneMinusSrcAlphaFactor,
      depthWrite: false,
      side: DoubleSide,
      toneMapped: false,
    });
  }
  const material = new MeshStandardMaterial({ name: `micro_${name}`, vertexColors: true, transparent: true, roughness: 0.5, metalness: 0 });
  switch (name) {
    case "micro_keratin":
      Object.assign(material, { roughness: 0.62, envMapIntensity: 0.6 });
      break;
    case "micro_lipid":
      // The mortar glows a little, so the wall reads as bricks laid in it rather than gaps in the dark.
      Object.assign(material, { roughness: 0.45, emissiveIntensity: 0.22 });
      material.emissive.set(0xe8d79c);
      break;
    case "micro_drug":
      Object.assign(material, { roughness: 0.3, emissiveIntensity: 0.35 });
      material.emissive.copy(PALETTE.drug);
      break;
    case "micro_molecule":
      Object.assign(material, { roughness: 0.42, envMapIntensity: 0.9 });
      break;
  }
  return material;
}

