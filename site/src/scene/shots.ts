/**
 * Camera moves written as orbit keys round a target, in model coordinates (mm, z up, the viewer
 * in front at −y). blender/scripts/build_story.py reads the same file and samples it with the
 * same interpolation, so the Blender previews show what the site shows.
 */
export interface ShotKey {
  frame: number;
  target: [number, number, number];
  /** Degrees round the target from straight in front; positive swings the camera to the right. */
  azimuth: number;
  /** Degrees above the target's horizontal plane. */
  elevation: number;
  /** mm from the target. */
  distance: number;
  /** Focal length in mm on a 36 mm square frame. */
  lens: number;
  /** The camera jumps to this key instead of travelling to it. */
  cut?: boolean;
  /** The camera comes to rest on this key. */
  hold?: boolean;
}

/**
 * Light moves, keyed like the camera. Directions are azimuth and elevation in degrees round the
 * camera's target, measured like the camera's; the third number scales the light's intensity. A
 * key leaves out what does not change, and keeps what the key before it set.
 */
export interface LightKey {
  frame: number;
  key?: [number, number, number];
  rim?: [number, number, number];
  /** Scales the sky fill. */
  fill?: number;
  /** 0 opens the key to its full cone; 1 narrows it to a spot on the target. */
  focus?: number;
}

export interface LightPose {
  key: [number, number, number];
  rim: [number, number, number];
  fill: number;
  focus: number;
}

/** The lights as look.ts places them, written as a pose: warm key front-left above, cool rim behind right. */
export const DEFAULT_LIGHTS: LightPose = { key: [-56, 50, 1], rim: [148, 19, 1], fill: 1, focus: 0 };

export interface ShotFile {
  about: string;
  /** Frame size the lens is measured on, mm; the frame is square. */
  sensor: number;
  clips: Record<string, ShotKey[]>;
  lights?: Record<string, LightKey[]>;
}

export interface CameraPose {
  target: [number, number, number];
  azimuth: number;
  elevation: number;
  distance: number;
  lens: number;
}

function channels(key: ShotKey): number[] {
  // Distance moves on a log scale, so a dolly from 20 mm to 5 mm feels even rather than rushing.
  return [...key.target, key.azimuth, key.elevation, Math.log(key.distance), key.lens];
}

function pose(values: number[]): CameraPose {
  const [x, y, z, azimuth, elevation, logDistance, lens] = values as [number, number, number, number, number, number, number];
  return { target: [x, y, z], azimuth, elevation, distance: Math.exp(logDistance), lens };
}

/**
 * Tangents of a monotone cubic through the keys (Fritsch and Butland): the curve passes through
 * every key, keeps its speed through interior keys, and never overshoots between two keys, so a
 * camera easing down to the skin cannot dip into it.
 */
function tangents(frames: number[], values: number[], holds: boolean[]): number[] {
  const n = values.length;
  const m = new Array<number>(n).fill(0);
  for (let i = 1; i < n - 1; i++) {
    if (holds[i]) continue;
    const h0 = frames[i]! - frames[i - 1]!;
    const h1 = frames[i + 1]! - frames[i]!;
    const d0 = (values[i]! - values[i - 1]!) / h0;
    const d1 = (values[i + 1]! - values[i]!) / h1;
    if (d0 * d1 <= 0) continue;
    m[i] = (3 * (h0 + h1)) / ((2 * h1 + h0) / d0 + (h1 + 2 * h0) / d1);
  }
  return m;
}

/** The runs of keys between cuts; the camera travels within a run and jumps between runs. */
function runs<T extends { cut?: boolean }>(keys: T[]): T[][] {
  const out: T[][] = [];
  for (const key of keys) {
    if (out.length === 0 || key.cut) out.push([]);
    out.at(-1)!.push(key);
  }
  return out;
}

interface CurveKey {
  frame: number;
  values: number[];
  hold?: boolean;
  cut?: boolean;
}

/** The value of keyed channels at `frame`. Before the first key and after the last they hold still. */
function sampleCurve(keys: CurveKey[], frame: number): number[] {
  if (keys.length === 0) throw new Error("sampleCurve: no keys");
  const sorted = [...keys].sort((a, b) => a.frame - b.frame);
  let run = runs(sorted)[0]!;
  for (const candidate of runs(sorted)) if (frame >= candidate[0]!.frame) run = candidate;
  if (run.length === 1 || frame <= run[0]!.frame) return run[0]!.values;
  if (frame >= run.at(-1)!.frame) return run.at(-1)!.values;
  let i = 0;
  while (frame > run[i + 1]!.frame) i++;
  const frames = run.map((k) => k.frame);
  const holds = run.map((k) => Boolean(k.hold));
  const h = frames[i + 1]! - frames[i]!;
  const u = (frame - frames[i]!) / h;
  const h00 = 2 * u ** 3 - 3 * u ** 2 + 1;
  const h10 = u ** 3 - 2 * u ** 2 + u;
  const h01 = -2 * u ** 3 + 3 * u ** 2;
  const h11 = u ** 3 - u ** 2;
  return run[0]!.values.map((_, c) => {
    const series = run.map((k) => k.values[c]!);
    const m = tangents(frames, series, holds);
    return h00 * series[i]! + h10 * h * m[i]! + h01 * series[i + 1]! + h11 * h * m[i + 1]!;
  });
}

/** The camera at `frame` of a clip. Before the first key and after the last it holds still. */
export function sampleShot(keys: ShotKey[], frame: number): CameraPose {
  return pose(sampleCurve(keys.map((key) => ({ frame: key.frame, values: channels(key), hold: key.hold, cut: key.cut })), frame));
}

/** The lights at `frame` of a clip; a clip without light keys keeps the default lights. */
export function sampleLights(keys: LightKey[] | undefined, frame: number): LightPose {
  if (!keys || keys.length === 0) return DEFAULT_LIGHTS;
  let pose = DEFAULT_LIGHTS;
  const filled = [...keys]
    .sort((a, b) => a.frame - b.frame)
    .map((key) => {
      pose = { key: key.key ?? pose.key, rim: key.rim ?? pose.rim, fill: key.fill ?? pose.fill, focus: key.focus ?? pose.focus };
      return { frame: key.frame, values: [...pose.key, ...pose.rim, pose.fill, pose.focus] };
    });
  const [ka, ke, kg, ra, re, rg, fill, focus] = sampleCurve(filled, frame) as [number, number, number, number, number, number, number, number];
  return { key: [ka, ke, kg], rim: [ra, re, rg], fill, focus };
}

/** Where the camera stands for `p`, in model coordinates. */
export function cameraPosition(p: CameraPose): [number, number, number] {
  const az = (p.azimuth * Math.PI) / 180;
  const el = (p.elevation * Math.PI) / 180;
  const [x, y, z] = p.target;
  return [x + p.distance * Math.sin(az) * Math.cos(el), y - p.distance * Math.cos(az) * Math.cos(el), z + p.distance * Math.sin(el)];
}

/** Vertical field of view, degrees, of `lens` on a square frame `sensor` mm wide. */
export function lensFov(lens: number, sensor: number): number {
  return (2 * Math.atan(sensor / 2 / lens) * 180) / Math.PI;
}

/** Checks the shot file's shape; throws with the clip and key at fault, so a typo fails the build's tests. */
export function parseShots(raw: unknown): ShotFile {
  const file = raw as ShotFile;
  for (const [clip, keys] of Object.entries(file?.lights ?? {})) {
    if (!Array.isArray(keys) || keys.length === 0) throw new Error(`story_shots.json: lights of ${clip} have no keys`);
    keys.forEach((key, i) => {
      const where = `story_shots.json: lights of ${clip} key ${i}`;
      const triples = [key.key, key.rim].filter((t) => t !== undefined);
      if (!triples.every((t) => Array.isArray(t) && t.length === 3 && t.every(Number.isFinite))) {
        throw new Error(`${where}: key and rim need three numbers`);
      }
      if (![key.frame, key.fill ?? 0, key.focus ?? 0].every(Number.isFinite)) throw new Error(`${where}: every value must be a finite number`);
      if (key.focus !== undefined && (key.focus < 0 || key.focus > 1)) throw new Error(`${where}: focus must lie between 0 and 1`);
      if (i > 0 && key.frame <= keys[i - 1]!.frame) throw new Error(`${where}: frames must rise`);
    });
  }
  if (typeof file?.sensor !== "number" || file.sensor <= 0) throw new Error("story_shots.json: sensor must be a positive number");
  for (const [clip, keys] of Object.entries(file.clips ?? {})) {
    if (!Array.isArray(keys) || keys.length === 0) throw new Error(`story_shots.json: ${clip} has no keys`);
    keys.forEach((key, i) => {
      const where = `story_shots.json: ${clip} key ${i}`;
      const numbers = [key.frame, key.azimuth, key.elevation, key.distance, key.lens, ...(key.target ?? [])];
      if (!Array.isArray(key.target) || key.target.length !== 3) throw new Error(`${where}: target needs three numbers`);
      if (!numbers.every(Number.isFinite)) throw new Error(`${where}: every value must be a finite number`);
      if (key.distance <= 0 || key.lens <= 0) throw new Error(`${where}: distance and lens must be positive`);
      if (Math.abs(key.elevation) >= 90) throw new Error(`${where}: elevation must lie between -90 and 90`);
      if (i > 0 && key.frame <= keys[i - 1]!.frame) throw new Error(`${where}: frames must rise`);
    });
  }
  return file;
}
