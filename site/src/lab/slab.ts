import { BufferAttribute, BufferGeometry, Mesh, type Material } from "three";

/** Height in mm at a point of the model plane (x, y in mm, z up). */
export type HeightFn = (x: number, y: number) => number;

export interface SlabFaces {
  top: boolean;
  bottom: boolean;
}

/**
 * A solid between two height fields over a rectangle of the model plane, drawn in three's y-up
 * frame, where model (x, y, z) is three (x, z, −y). The topology is fixed at construction;
 * `update` only moves vertices, so it can run every frame of an animation.
 */
export class Slab {
  readonly mesh: Mesh;
  private readonly geometry = new BufferGeometry();
  private readonly positions: Float32Array;
  private readonly colors: Float32Array | null;
  /** Model-plane (x, y) of every vertex, and whether it lies on the top (1) or bottom (0) field. */
  private readonly plane: Float32Array;
  private readonly onTop: Uint8Array;

  constructor(
    readonly x0: number,
    readonly x1: number,
    readonly y0: number,
    readonly y1: number,
    readonly nx: number,
    readonly ny: number,
    material: Material,
    faces: SlabFaces,
    vertexColors = false,
  ) {
    const xs = Array.from({ length: nx + 1 }, (_, i) => x0 + ((x1 - x0) * i) / nx);
    const ys = Array.from({ length: ny + 1 }, (_, j) => y0 + ((y1 - y0) * j) / ny);
    const plane: number[] = [];
    const top: number[] = [];
    const indices: number[] = [];
    const vertex = (x: number, y: number, isTop: boolean): number => {
      plane.push(x, y);
      top.push(isTop ? 1 : 0);
      return top.length - 1;
    };
    const grid = (isTop: boolean): void => {
      const start = top.length;
      for (const y of ys) for (const x of xs) vertex(x, y, isTop);
      const at = (i: number, j: number) => start + j * (nx + 1) + i;
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)];
          // Counter-clockwise seen from above for the top, from below for the bottom.
          if (isTop) indices.push(a, b, d, b, c, d);
          else indices.push(a, d, b, b, d, c);
        }
      }
    };
    if (faces.top) grid(true);
    if (faces.bottom) grid(false);
    const wall = (points: [number, number][]): void => {
      const start = top.length;
      for (const [x, y] of points) {
        vertex(x, y, true);
        vertex(x, y, false);
      }
      for (let k = 0; k < points.length - 1; k++) {
        const a = start + 2 * k;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    };
    wall(xs.map((x) => [x, y0]));
    wall(xs.map((x) => [x, y1]));
    wall(ys.map((y) => [x0, y]));
    wall(ys.map((y) => [x1, y]));

    this.plane = Float32Array.from(plane);
    this.onTop = Uint8Array.from(top);
    this.positions = new Float32Array(top.length * 3);
    for (let v = 0; v < top.length; v++) {
      this.positions[3 * v] = this.plane[2 * v]!;
      this.positions[3 * v + 2] = -this.plane[2 * v + 1]!;
    }
    this.geometry.setAttribute("position", new BufferAttribute(this.positions, 3));
    this.geometry.setIndex(indices);
    this.colors = vertexColors ? new Float32Array(top.length * 3).fill(1) : null;
    if (this.colors) this.geometry.setAttribute("color", new BufferAttribute(this.colors, 3));
    this.mesh = new Mesh(this.geometry, material);
  }

  private constantDepthKey = "";

  /**
   * Moves the vertices onto the `top` and `bottom` fields. With `shadeTop`, normals come from that
   * field instead, so a relief can show in the lighting without moving the surface. With `surface`
   * or constant `depth: [topDepth, bottomDepth]`, each vertex's depth below the skin surface goes
   * into the `skinDepth` attribute the tissue textures read.
   */
  update(
    topFn: HeightFn,
    bottomFn: HeightFn,
    options: { shadeTop?: HeightFn; surface?: HeightFn; depth?: readonly [number, number] } = {},
  ): void {
    const { shadeTop, surface, depth: constDepth } = options;
    const n = this.onTop.length;
    const fill = (topField: HeightFn) => {
      for (let v = 0; v < n; v++) {
        const x = this.plane[2 * v]!;
        const y = this.plane[2 * v + 1]!;
        this.positions[3 * v + 1] = this.onTop[v] ? topField(x, y) : bottomFn(x, y);
      }
    };
    fill(shadeTop ?? topFn);
    this.geometry.computeVertexNormals();
    if (shadeTop) fill(topFn);
    this.geometry.getAttribute("position").needsUpdate = true;
    if (constDepth) {
      const key = `${constDepth[0]},${constDepth[1]}`;
      if (key !== this.constantDepthKey) {
        this.constantDepthKey = key;
        let depth = this.geometry.getAttribute("skinDepth") as BufferAttribute | undefined;
        if (!depth) {
          depth = new BufferAttribute(new Float32Array(n), 1);
          this.geometry.setAttribute("skinDepth", depth);
        }
        const [dTop, dBot] = constDepth;
        for (let v = 0; v < n; v++) depth.array[v] = this.onTop[v] ? dTop : dBot;
        depth.needsUpdate = true;
      }
    } else if (surface) {
      this.constantDepthKey = "";
      let depth = this.geometry.getAttribute("skinDepth") as BufferAttribute | undefined;
      if (!depth) {
        depth = new BufferAttribute(new Float32Array(n), 1);
        this.geometry.setAttribute("skinDepth", depth);
      }
      for (let v = 0; v < n; v++) {
        depth.array[v] = surface(this.plane[2 * v]!, this.plane[2 * v + 1]!) - this.positions[3 * v + 1]!;
      }
      depth.needsUpdate = true;
    }
    this.geometry.computeBoundingSphere();
  }

  /** Colours every vertex by its place on the model plane; `color` returns null to leave it white. */
  paint(color: (x: number, y: number) => readonly [number, number, number] | null): void {
    if (!this.colors) return;
    for (let v = 0; v < this.onTop.length; v++) {
      const c = color(this.plane[2 * v]!, this.plane[2 * v + 1]!);
      this.colors[3 * v] = c ? c[0] : 1;
      this.colors[3 * v + 1] = c ? c[1] : 1;
      this.colors[3 * v + 2] = c ? c[2] : 1;
    }
    this.geometry.getAttribute("color").needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
  }
}

/** Bilinear lookup in a field sampled on the solver's square grid: node (i, j) at (x0 + i h, x0 + j h). */
export function gridField(values: ArrayLike<number>, nx: number, ny: number, x0: number, h: number): HeightFn {
  return (x, y) => {
    const s = Math.min(nx - 1, Math.max(0, (x - x0) / h));
    const t = Math.min(ny - 1, Math.max(0, (y - x0) / h));
    const i = Math.min(nx - 2, Math.floor(s));
    const j = Math.min(ny - 2, Math.floor(t));
    const u = s - i;
    const v = t - j;
    const at = (a: number, b: number) => values[b * nx + a]!;
    return (1 - u) * (1 - v) * at(i, j) + u * (1 - v) * at(i + 1, j) + (1 - u) * v * at(i, j + 1) + u * v * at(i + 1, j + 1);
  };
}

/** A box blur over the grid, `passes` times; spreads a dent a little past the patch's edge. */
export function blurGrid(values: ArrayLike<number>, nx: number, ny: number, passes: number): Float64Array {
  let current = Float64Array.from(values);
  for (let p = 0; p < passes; p++) {
    const next = new Float64Array(current.length);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        let sum = 0;
        let count = 0;
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            const a = i + di;
            const b = j + dj;
            if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
            sum += current[b * nx + a]!;
            count++;
          }
        }
        next[j * nx + i] = sum / count;
      }
    }
    current = next;
  }
  return current;
}
