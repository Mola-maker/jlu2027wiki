/** Dense LU with partial pivoting, for the small systems in the buckling model. */
export class DenseLU {
  private readonly lu: Float64Array;
  private readonly perm: Int32Array;

  constructor(
    a: Float64Array,
    private readonly n: number,
  ) {
    const lu = Float64Array.from(a);
    const perm = new Int32Array(n).map((_, i) => i);
    for (let k = 0; k < n; k++) {
      let p = k;
      for (let i = k + 1; i < n; i++) if (Math.abs(lu[i * n + k]!) > Math.abs(lu[p * n + k]!)) p = i;
      if (lu[p * n + k] === 0) throw new Error("singular matrix");
      if (p !== k) {
        for (let j = 0; j < n; j++) [lu[k * n + j], lu[p * n + j]] = [lu[p * n + j]!, lu[k * n + j]!];
        [perm[k], perm[p]] = [perm[p]!, perm[k]!];
      }
      const pivot = lu[k * n + k]!;
      for (let i = k + 1; i < n; i++) {
        const f = (lu[i * n + k]! /= pivot);
        if (f === 0) continue;
        for (let j = k + 1; j < n; j++) lu[i * n + j]! -= f * lu[k * n + j]!;
      }
    }
    this.lu = lu;
    this.perm = perm;
  }

  solve(b: Float64Array): Float64Array {
    const { n, lu, perm } = this;
    const x = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = b[perm[i]!]!;
      for (let j = 0; j < i; j++) s -= lu[i * n + j]! * x[j]!;
      x[i] = s;
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = x[i]!;
      for (let j = i + 1; j < n; j++) s -= lu[i * n + j]! * x[j]!;
      x[i] = s / lu[i * n + i]!;
    }
    return x;
  }
}

/**
 * Symmetric positive definite band matrix, stored as the lower band, solved by Cholesky.
 * The plate model couples each node to neighbours at most one row away, so the band is one row wide.
 */
export class BandMatrix {
  readonly data: Float64Array;

  constructor(
    readonly n: number,
    readonly bandwidth: number,
  ) {
    this.data = new Float64Array(n * (bandwidth + 1));
  }

  private index(i: number, j: number): number {
    // Row i, column j <= i, at offset i - j.
    return i * (this.bandwidth + 1) + (i - j);
  }

  add(i: number, j: number, v: number): void {
    if (j > i) [i, j] = [j, i];
    if (i - j > this.bandwidth) throw new Error("entry outside the band");
    this.data[this.index(i, j)]! += v;
  }

  get(i: number, j: number): number {
    if (j > i) [i, j] = [j, i];
    return i - j > this.bandwidth ? 0 : this.data[this.index(i, j)]!;
  }

  /** Solves A x = b in place of a copy; returns null if A is not positive definite. */
  solve(b: Float64Array): Float64Array | null {
    const { n, bandwidth: w } = this;
    const l = Float64Array.from(this.data);
    const at = (i: number, j: number) => i * (w + 1) + (i - j);
    for (let i = 0; i < n; i++) {
      const j0 = Math.max(0, i - w);
      for (let j = j0; j <= i; j++) {
        let s = l[at(i, j)]!;
        const k0 = Math.max(j0, j - w);
        for (let k = k0; k < j; k++) s -= l[at(i, k)]! * l[at(j, k)]!;
        if (i === j) {
          if (!(s > 0)) return null;
          l[at(i, i)] = Math.sqrt(s);
        } else {
          l[at(i, j)] = s / l[at(j, j)]!;
        }
      }
    }
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = b[i]!;
      for (let k = Math.max(0, i - w); k < i; k++) s -= l[at(i, k)]! * y[k]!;
      y[i] = s / l[at(i, i)]!;
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = y[i]!;
      for (let k = i + 1; k <= Math.min(n - 1, i + w); k++) s -= l[at(k, i)]! * y[k]!;
      y[i] = s / l[at(i, i)]!;
    }
    return y;
  }
}
