import {
  AdditiveBlending,
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Plane,
  Quaternion,
  Vector3,
  type Material,
  type Object3D,
} from "three";
import { mm, value } from "../physics/params";
import { rng } from "../physics/random";
import { plaqueHeight } from "../physics/surface";
import { addFinish, type NeedleFinishes } from "./finish";
import { PALETTE, lookMaterial } from "./look";
import { smootherstep } from "./timeline";

/**
 * What the clips cannot carry: the ointment arriving and the stratum corneum lighting up in section
 * 1, the ingredient flowing along the needles in section 2, the four needles at work in section 3,
 * and the ideas of section 6 acted out. Everything is a function of the clip and frame, so
 * scrolling back undoes it.
 *
 * Positions are in three's frame (y up, the viewer at +z), in mm. Section 3's lineup and the patch
 * layout repeat blender/scripts/build_story.py; the cut faces of the halved models lie on z = 0,
 * so particles float a few micrometres in front of them, where a section view shows them.
 */

type V3 = [number, number, number];
/** A frame of the effect's own clip, or null while another clip plays and the effect must be at rest. */
type Frame = number | null;

/** Section 3's lineup, as build_story.py lays it out. */
const LINEUP_X = 40;
const LINEUP_PITCH = 1.1;
/** How high the lineup's needles stand: their bases a little above the skin. */
const LINEUP_BASE_SHARE = 0.03;
/** How far a needle rises when it is pulled out: out of its close shot. */
const WITHDRAW = 2.2;

/** How high a needle pulled out over frames `from` to `to` is lifted; in section 3's closing wide shot it leaves the frame. */
function withdrawn(frame: Frame, from: number, to: number): number {
  return stage(frame, from, to) * WITHDRAW + stage(frame, 126, 140) * 4;
}

/** Particles sit this far in front of a cut face. */
const FRONT: [number, number] = [0.004, 0.016];

const length = mm(value("needle.length_um"));
const baseRadius = mm(value("needle.base_radius_um"));
const tipRadius = mm(value("needle.tip_radius_um"));
const lumenRadius = mm(value("needle.lumen_radius_um"));
const corneum = mm(value("skin.stratum_corneum_um"));
const plaque = { height: mm(value("plaque.height_um")), radius: mm(value("plaque.radius_um")) };
const surfaceAt = (rho: number) => plaqueHeight(rho, plaque.height, plaque.radius);

const lineupBase = length * LINEUP_BASE_SHARE;
const lineupTip = lineupBase - length;
const lineupX = (i: number) => LINEUP_X + (i - 1.5) * LINEUP_PITCH;
/** A lineup needle's radius at height y, treating it as a cone. */
const coneRadius = (y: number) => tipRadius + ((baseRadius - tipRadius) * (y - lineupTip)) / length;

/** 0 before `from`, 1 after `to`, eased between; 0 while another clip plays. */
function stage(frame: Frame, from: number, to: number): number {
  return frame === null ? 0 : smootherstep((frame - from) / (to - from));
}

interface Path {
  a: V3;
  c: V3;
  b: V3;
  /** Share of the effect gone by when this particle sets off. */
  delay: number;
  size: number;
}

/**
 * Particles that each travel a quadratic Bézier from `a` through `c` to `b`, one after another:
 * each sets off at its delay and arrives `travel` later, both as shares of the effect.
 */
class Swarm {
  readonly mesh: InstancedMesh;
  private readonly matrix = new Matrix4();
  private readonly position = new Vector3();
  private readonly scale = new Vector3();
  private readonly turn = new Quaternion();
  private lastT = Number.NaN;

  constructor(
    material: Material,
    private readonly paths: Path[],
    private readonly travel = 0.45,
    lite = false,
  ) {
    this.mesh = new InstancedMesh(new IcosahedronGeometry(1, lite ? 0 : 1), material, paths.length);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
  }

  set(t: number): void {
    if (t === this.lastT) return;
    this.lastT = t;
    let n = 0;
    for (const p of this.paths) {
      if (t <= p.delay) continue;
      const s = 1 - (1 - Math.min(1, (t - p.delay) / this.travel)) ** 2;
      const u = 1 - s;
      for (let k = 0; k < 3; k++) {
        this.position.setComponent(k, u * u * p.a[k]! + 2 * u * s * p.c[k]! + s * s * p.b[k]!);
      }
      this.scale.setScalar(p.size * Math.min(1, (t - p.delay) / 0.06));
      this.mesh.setMatrixAt(n++, this.matrix.compose(this.position, this.turn, this.scale));
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** A flat triangle strip in the plane z = `z`, from a list of (x, y) pairs down each side. */
function strip(left: [number, number][], right: [number, number][], z: number): BufferGeometry {
  const positions: number[] = [];
  for (let i = 0; i < left.length - 1; i++) {
    const [a, b, c, d] = [left[i]!, right[i]!, left[i + 1]!, right[i + 1]!];
    positions.push(a[0], a[1], z, b[0], b[1], z, c[0], c[1], z, b[0], b[1], z, d[0], d[1], z, c[0], c[1], z);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

interface Parts {
  root: Object3D;
  finishes: NeedleFinishes | null;
  /** The material of the ingredient's particles, shared with section 1's drug. */
  drug: Material;
  /** The wireframe the ideas of section 6 are drawn in. */
  idea: Material;
  /** Meshes section 6 looks through, with their own material and a see-through one. */
  xray: { mesh: Mesh; solid: Material; clear: Material }[];
  lite?: boolean;
}

export class StoryEffects {
  private readonly updates = new Map<string, (frame: Frame) => void>();
  /**
   * How the clip had left the objects the effects moved or showed. three's mixer writes a value only
   * when the clip changes it, so these go back before the clip is applied again (`restore`).
   */
  private readonly touched = new Map<Object3D, { position: Vector3; scale: Vector3; visible: boolean }>();

  constructor(private readonly parts: Parts) {
    this.problem();
    this.inflow();
    this.lineup();
    this.ideas();
  }

  /** Undoes the last update's changes to animated objects; call before switching or applying the clip. */
  restore(): void {
    for (const [object, saved] of this.touched) {
      object.position.copy(saved.position);
      object.scale.copy(saved.scale);
      object.visible = saved.visible;
    }
    this.touched.clear();
  }

  /** Runs the effects of `clip` at `frame`, and puts every other clip's at rest; the clip must already be applied. */
  update(clip: string, frame: number): void {
    for (const [name, run] of this.updates) run(name === clip ? frame : null);
  }

  private add(clip: string, update: (frame: Frame) => void): void {
    const before = this.updates.get(clip);
    this.updates.set(clip, before ? (f) => (before(f), update(f)) : update);
  }

  private find(name: string): Mesh {
    const object = this.parts.root.getObjectByName(name);
    if (!object) throw new Error(`story.glb has no ${name}`);
    return object as Mesh;
  }

  private touch(object: Object3D): void {
    if (!this.touched.has(object)) {
      this.touched.set(object, { position: object.position.clone(), scale: object.scale.clone(), visible: object.visible });
    }
  }

  /** Moves `object` up by `dy` from where the clip put it. */
  private lift(object: Object3D, dy: number): void {
    this.touch(object);
    object.position.y += dy;
  }

  /** Puts `object` at height `y` and shows it, whatever the clip says. */
  private place(object: Object3D, y: number): void {
    this.touch(object);
    object.position.y = y;
    object.scale.setScalar(1);
    object.visible = true;
  }

  private hide(object: Object3D): void {
    this.touch(object);
    object.visible = false;
  }

  /**
   * Section 1: the ointment drops onto the plaque from above the shot; once the block is cut open,
   * the stratum corneum lights up from the middle outwards in the colour of the caption's marked
   * words; after the dive into it (micro.ts), the study's patch lands on top of the ointment.
   */
  private problem(): void {
    const ointment = ["ointment_back", "ointment_front", "drug"].map((name) => this.find(name));
    const drug = ointment[2]!;
    const patch = this.find("patch_cut");
    const rest = plaque.height + length - 0.3;

    const half = 4.9;
    const steps = 240;
    const top: [number, number][] = [];
    const bottom: [number, number][] = [];
    for (let i = 0; i <= steps; i++) {
      const x = -half + (2 * half * i) / steps;
      const y = surfaceAt(Math.abs(x));
      top.push([x, y + 0.002]);
      bottom.push([x, y - corneum]);
    }
    const reach = new Plane(new Vector3(1, 0, 0), 0);
    const back = new Plane(new Vector3(-1, 0, 0), 0);
    const material = new MeshBasicMaterial({
      color: PALETTE.cue,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: DoubleSide,
      clippingPlanes: [reach, back],
    });
    const band = new Mesh(strip(top, bottom, 0.003), material);
    band.renderOrder = 2;
    band.visible = false;
    this.parts.root.add(band);
    this.add("s1", (frame) => {
      const grow = stage(frame, 84, 96);
      band.visible = grow > 0;
      reach.constant = back.constant = grow * half;
      // It gives way to the patch in the last beat.
      material.opacity = 0.9 * grow * (1 - stage(frame, 100, 108));
      if (frame === null) return;
      for (const object of ointment) {
        if (frame < 10) this.hide(object);
        else this.lift(object, 6 * (1 - stage(frame, 10, 30)));
      }
      // The particles stand for the drug at the scale of the plaque; inside the stratum corneum the
      // micro levels draw it as molecules, and particles tens of micrometres across would crowd the shot.
      if (frame > 103 && frame < 219) this.hide(drug);
      // The patch lands as the camera pulls back out of the stratum corneum.
      if (frame > 214) this.place(patch, rest + 3 * (1 - stage(frame, 214, 226)));
    });
  }

  /** Section 2: in the cut view, the ingredient on the skin runs down beside the needles of the cut row. */
  private inflow(): void {
    const random = rng(21);
    const pitch = mm(value("array.pitch_um"));
    const cols = value("array.cols");
    const rest = plaque.height + length - 0.3;
    const tips = rest - length;
    const paths: Path[] = [];
    for (let c = 0; c < cols; c++) {
      const x = (c - (cols - 1) / 2) * pitch;
      const skin = surfaceAt(Math.abs(x));
      if (skin - tips < corneum * 3) continue;
      for (let k = 0; k < 7; k++) {
        const side = random() < 0.5 ? -1 : 1;
        const depth = skin - tips;
        const y = skin - depth * (0.25 + 0.7 * random());
        const r = baseRadius * (1 - (rest - y) / length) + 0.012;
        const z = FRONT[0] + (FRONT[1] - FRONT[0]) * random();
        paths.push({
          a: [x + side * (r + 0.05 + 0.12 * random()), skin + 0.03 + 0.03 * random(), z],
          c: [x + side * (r + 0.01), skin - 0.01, z],
          b: [x + side * (r + 0.03 * random()), y, z],
          delay: random() * 0.55,
          size: 0.009 + 0.004 * random(),
        });
      }
    }
    const swarm = new Swarm(this.parts.drug, this.parts.lite ? paths.filter((_, i) => i % 2 === 0) : paths, 0.45, Boolean(this.parts.lite));
    this.parts.root.add(swarm.mesh);
    this.add("s2", (frame) => swarm.set(stage(frame, 70, 98)));
  }

  private lineup(): void {
    this.solid();
    this.coated();
    this.dissolving();
    this.hollow();
  }

  /** Section 3, solid: the needle comes out, a channel stays, and the ingredient runs into it. */
  private solid(): void {
    const x = lineupX(0);
    const needle = this.find("s3_solid");
    const chip = this.find("s3_chip_0");
    const left: [number, number][] = [];
    const right: [number, number][] = [];
    for (let i = 0; i <= 12; i++) {
      const y = 0.002 - ((0.002 - lineupTip * 0.94) * i) / 12;
      const r = Math.max(0.004, coneRadius(y) * 0.62);
      left.push([x - r, y]);
      right.push([x + r, y]);
    }
    const channelMaterial = new MeshBasicMaterial({ color: 0x24181a, transparent: true, opacity: 0, depthWrite: false });
    const channel = new Mesh(strip(left, right, 0.0006), channelMaterial);
    channel.visible = false;
    this.parts.root.add(channel);

    const random = rng(31);
    const paths: Path[] = [];
    for (let k = 0; k < 44; k++) {
      const depth = -0.02 + lineupTip * 0.9 * random() ** 0.8;
      const spread = coneRadius(depth) * 0.55 * (random() * 2 - 1);
      const z = FRONT[0] + (FRONT[1] - FRONT[0]) * random();
      paths.push({
        a: [x + (random() * 2 - 1) * 0.3, 0.025 + 0.05 * random(), z],
        c: [x + spread * 0.3, -0.01, z],
        b: [x + spread, depth, z],
        delay: random() * 0.6,
        size: 0.009 + 0.004 * random(),
      });
    }
    const swarm = new Swarm(this.parts.drug, this.parts.lite ? paths.filter((_, i) => i % 2 === 0) : paths, 0.4, Boolean(this.parts.lite));
    this.parts.root.add(swarm.mesh);
    this.add("s3", (frame) => {
      const out = withdrawn(frame, 19, 27);
      this.lift(needle, out);
      this.lift(chip, out);
      const open = stage(frame, 24, 29);
      channel.visible = open > 0;
      channelMaterial.opacity = 0.62 * open;
      swarm.set(stage(frame, 27, 39));
    });
  }

  /** Section 3, coated: the coating gives up the ingredient into the tissue, then the bare needle comes out. */
  private coated(): void {
    const x = lineupX(1);
    const needle = this.find("s3_coated");
    const shell = this.find("s3_coating");
    const chip = this.find("s3_chip_1");
    const coating = lookMaterial("coating", Boolean(this.parts.lite));
    if (this.parts.finishes) addFinish(coating, this.parts.finishes, "coating");
    coating.transparent = true;
    shell.material = coating;

    const random = rng(41);
    const paths: Path[] = [];
    for (let k = 0; k < 70; k++) {
      const y = lineupTip * (0.04 + 0.92 * random());
      const side = random() < 0.5 ? -1 : 1;
      const r = coneRadius(y) + 0.008;
      const out = 0.04 + 0.16 * random() ** 1.5;
      const z = FRONT[0] + (FRONT[1] - FRONT[0]) * random();
      paths.push({
        a: [x + side * r, y, z],
        c: [x + side * (r + out * 0.6), y - 0.01, z],
        b: [x + side * (r + out), y - 0.03 * random(), z],
        // The deep end meets fluid first.
        delay: 0.55 * (1 - y / lineupTip) * 0.6 + 0.25 * random(),
        size: 0.008 + 0.004 * random(),
      });
    }
    const swarm = new Swarm(this.parts.drug, this.parts.lite ? paths.filter((_, i) => i % 2 === 0) : paths, 0.5, Boolean(this.parts.lite));
    this.parts.root.add(swarm.mesh);
    this.add("s3", (frame) => {
      const release = stage(frame, 44, 58);
      coating.opacity = 1 - 0.92 * release;
      coating.depthWrite = release < 0.5;
      swarm.set(release);
      const out = withdrawn(frame, 58, 64);
      for (const object of [needle, shell, chip]) this.lift(object, out);
    });
  }

  /** Section 3, dissolving: the needle dissolves from the tip up and leaves its ingredient behind. */
  private dissolving(): void {
    const x = lineupX(2);
    const needle = this.find("s3_dissolving");
    const front = new Plane(new Vector3(0, 1, 0), -lineupTip);
    // Its own material: the clipping plane must not dissolve the patches' needles, which share the look's.
    const material = lookMaterial("polymer", Boolean(this.parts.lite));
    if (this.parts.finishes) addFinish(material, this.parts.finishes, "polymer");
    material.clippingPlanes = [front];
    material.clipShadows = !this.parts.lite;
    needle.material = material;

    const random = rng(51);
    const paths: Path[] = [];
    const top = -0.01;
    for (let k = 0; k < 80; k++) {
      const y = lineupTip + (top - lineupTip) * random() ** 0.9;
      const r = coneRadius(y) * (random() * 2 - 1) * 0.85;
      const drift = 0.03 + 0.09 * random();
      const z = FRONT[0] + (FRONT[1] - FRONT[0]) * random();
      paths.push({
        a: [x + r, y, z],
        c: [x + r + Math.sign(r) * drift * 0.5, y - 0.01, z],
        b: [x + r + Math.sign(r) * drift, y - 0.02 * random(), z],
        // Released as the dissolving front passes its height.
        delay: ((y - lineupTip) / (top - lineupTip)) * 0.62,
        size: 0.008 + 0.004 * random(),
      });
    }
    const swarm = new Swarm(this.parts.drug, this.parts.lite ? paths.filter((_, i) => i % 2 === 0) : paths, 0.38, Boolean(this.parts.lite));
    this.parts.root.add(swarm.mesh);
    this.add("s3", (frame) => {
      const t = stage(frame, 70, 92);
      // Starts just below the tip, so nothing is cut away before the beat.
      front.constant = -(lineupTip - 0.002 + (top - lineupTip + 0.002) * t);
      swarm.set(t);
    });
  }

  /** Section 3, hollow: liquid runs down the bore and spreads out from the tip. */
  private hollow(): void {
    const x = lineupX(3);
    const fluid = this.find("s3_fluid");
    const head = new Plane(new Vector3(0, 1, 0), -lineupBase);
    const material = lookMaterial("fluid", Boolean(this.parts.lite));
    material.clippingPlanes = [head];
    fluid.material = material;

    const random = rng(61);
    const paths: Path[] = [];
    for (let k = 0; k < 64; k++) {
      const angle = Math.PI * (0.12 + 0.76 * random());
      const reach = 0.06 + 0.24 * random() ** 0.7;
      const z = FRONT[0] + (FRONT[1] - FRONT[0]) * random();
      paths.push({
        a: [x + (random() * 2 - 1) * lumenRadius * 0.6, lineupTip + 0.01, z],
        c: [x + Math.cos(angle) * reach * 0.3, lineupTip - reach * 0.4, z],
        b: [x + Math.cos(angle) * reach * 1.1, lineupTip - Math.sin(angle) * reach * 0.7 + 0.04, z],
        delay: random() * 0.6,
        size: 0.009 + 0.004 * random(),
      });
    }
    const swarm = new Swarm(this.parts.drug, this.parts.lite ? paths.filter((_, i) => i % 2 === 0) : paths, 0.4, Boolean(this.parts.lite));
    this.parts.root.add(swarm.mesh);
    this.add("s3", (frame) => {
      const fill = stage(frame, 104, 113);
      head.constant = -(lineupBase - (lineupBase - lineupTip + 0.01) * fill);
      if (fill === 0) this.hide(fluid);
      swarm.set(stage(frame, 111, 125));
    });
  }

  /** Section 6: the ideas acted out on the patch, each in its own beat. */
  private ideas(): void {
    const patch = this.find("patch_full");
    const thickness = mm(value("backing.thickness_um"));
    const margin = mm(value("backing.margin_um"));
    const pitch = mm(value("array.pitch_um"));
    const rows = value("array.rows");
    const cols = value("array.cols");
    const rest = plaque.height + length - 0.3;
    const w = (cols - 1) * pitch + 2 * margin;
    const d = (rows - 1) * pitch + 2 * margin;

    // Materials: the outer ring of the backing, the part that would have to bend.
    const ring = 0.7;
    const outer: [number, number][] = [
      [-w / 2, -d / 2],
      [w / 2, -d / 2],
      [w / 2, d / 2],
      [-w / 2, d / 2],
    ];
    const inner = outer.map(([u, v]) => [u - Math.sign(u) * ring, v - Math.sign(v) * ring] as [number, number]);
    const positions: number[] = [];
    for (let i = 0; i < 4; i++) {
      const [a, b, c, e] = [outer[i]!, outer[(i + 1) % 4]!, inner[i]!, inner[(i + 1) % 4]!];
      positions.push(a[0], 0, -a[1], b[0], 0, -b[1], c[0], 0, -c[1], b[0], 0, -b[1], e[0], 0, -e[1], c[0], 0, -c[1]);
    }
    const ringGeometry = new BufferGeometry();
    ringGeometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
    const ringFill = new MeshBasicMaterial({ color: 0x9fc1f2, transparent: true, opacity: 0, depthWrite: false, side: DoubleSide });
    const band = new Mesh(ringGeometry, ringFill);
    const edge = new Mesh(ringGeometry, this.parts.idea);
    for (const mesh of [band, edge]) {
      mesh.position.y = rest + thickness + 0.004;
      mesh.visible = false;
      this.parts.root.add(mesh);
    }

    // Delivery: the contents leave the needles and spread below the tips.
    const random = rng(71);
    const grid: [number, number][] = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) grid.push([(c - (cols - 1) / 2) * pitch, (r - (rows - 1) / 2) * pitch]);
    const released: Path[] = [];
    for (let k = 0; k < 90; k++) {
      const [gx, gy] = grid[Math.floor(random() * grid.length)]!;
      const tip = rest - length;
      const angle = random() * Math.PI * 2;
      const reach = 0.05 + 0.2 * random();
      released.push({
        a: [gx, rest - length * (0.25 + 0.4 * random()), -gy],
        c: [gx, tip - 0.02, -gy],
        b: [gx + Math.cos(angle) * reach, tip - 0.04 - 0.12 * random(), -gy + Math.sin(angle) * reach],
        delay: random() * 0.55,
        size: 0.02 + 0.01 * random(),
      });
    }
    const glow = new MeshBasicMaterial({ color: 0x9fc1f2, transparent: true, opacity: 0.85 });
    const swarm = new Swarm(glow, this.parts.lite ? released.filter((_, i) => i % 2 === 0) : released, 0.45, Boolean(this.parts.lite));
    this.parts.root.add(swarm.mesh);

    // Sensing: the needles deep enough to reach interstitial fluid change colour; the rest do not.
    const template = this.find("tpl_full");
    const reached: [number, number][] = [];
    const missed: [number, number][] = [];
    for (const [gx, gy] of grid) {
      const depth = surfaceAt(Math.hypot(gx, gy)) - (rest - length);
      (depth > corneum * 2 ? reached : missed).push([gx, gy]);
    }
    const signal = new MeshBasicMaterial({ color: 0x5fd6c2, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false });
    const silent = new MeshBasicMaterial({ color: PALETTE.accent, wireframe: true, transparent: true, opacity: 0 });
    const overlays = [
      [reached, signal],
      [missed, silent],
    ] as const;
    const meshes = overlays.map(([list, material]) => {
      const mesh = new InstancedMesh(template.geometry, material, Math.max(1, list.length));
      mesh.count = list.length;
      list.forEach(([gx, gy], i) => mesh.setMatrixAt(i, new Matrix4().compose(new Vector3(gx, 0, -gy), new Quaternion(), new Vector3(1.03, 1.0, 1.03))));
      mesh.frustumCulled = false;
      mesh.visible = false;
      patch.add(mesh);
      return mesh;
    });

    // Each idea's shape stays on only during its own beat, so the scene never shows two ideas at once.
    const shapes = (["idea_materials", "idea_delivery", "idea_sensing", "idea_organisms"] as const).map((name, i) => ({
      shape: this.find(name),
      from: 30 + 15 * i,
      to: i === 3 ? 100 : 45 + 15 * i,
    }));

    this.add("s6", (frame) => {
      for (const { shape, from, to } of shapes) if (frame !== null && (frame < from || frame >= to)) this.hide(shape);
      // The ideas are not experiments: from the routes beat on, the scene turns see-through and schematic.
      const xray = stage(frame, 22, 30) * (1 - stage(frame, 100, 110));
      for (const { mesh, solid, clear } of this.parts.xray) {
        mesh.material = xray > 0 ? clear : solid;
        clear.opacity = 1 - (mesh === patch ? 0.6 : 0.84) * xray;
      }
      const ringOn = stage(frame, 31, 36) * (1 - stage(frame, 44, 46));
      band.visible = edge.visible = ringOn > 0;
      ringFill.opacity = 0.22 * ringOn;
      swarm.set(stage(frame, 47, 59));
      swarm.mesh.visible = frame !== null && frame < 60;
      const lit = stage(frame, 62, 68) * (1 - stage(frame, 74, 76));
      signal.opacity = 0.75 * lit;
      silent.opacity = 0.9 * lit;
      for (const mesh of meshes) mesh.visible = lit > 0;
    });
  }
}

/** Where the extra labels of the effects sit, in three's frame, keyed by clip and label. */
export function effectAnchors(): { clip: string; key: string; position: V3; accent?: boolean }[] {
  const pitch = mm(value("array.pitch_um"));
  const rows = value("array.rows");
  const cols = value("array.cols");
  const rest = plaque.height + length - 0.3;
  const front = ((rows - 1) / 2) * pitch;
  const edge = ((cols - 1) / 2) * pitch;
  // A reached needle on the front row, nearest the middle; the front-left corner misses.
  return [
    { clip: "s1", key: "plaque", position: [0.2, surfaceAt(0.6) + 0.02, 0.6] },
    { clip: "s1", key: "drug", position: [0.45, surfaceAt(0.47) + 0.05, -0.15] },
    { clip: "s3", key: "channel", position: [lineupX(0), -0.3, 0.01] },
    { clip: "s6", key: "signalOn", position: [-pitch / 2, rest - length * 0.55, front] },
    { clip: "s6", key: "signalOff", position: [-edge, rest - length * 0.55, front], accent: true },
  ];
}
