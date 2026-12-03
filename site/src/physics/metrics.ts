import type { NeedleResult, PatchResult } from "./contact";

/** Ring 0 is the middle of the array, the highest ring is the outer edge. */
export function ring(row: number, col: number, rows: number, cols: number): number {
  return Math.floor(Math.max(Math.abs(row - (rows - 1) / 2), Math.abs(col - (cols - 1) / 2)));
}

export interface PatchMetrics {
  count: number;
  inserted: number;
  insertedFraction: number;
  /** Inserted share in the inner half of the rings and in the outermost ring: the Introduction's first measure. */
  centreInserted: number;
  edgeInserted: number;
  /** Share of needles neither buckled nor pushed into the backing: the second measure. */
  intactFraction: number;
  lifted: number;
  buckled: number;
  sunk: number;
  maxForce: number;
  /** Lowest buckling load over insertion force across the array: Davis et al. 2004's margin of safety. */
  marginOfSafety: number;
  /** Highest needle load as a share of that needle's buckling load. */
  peakLoadRatio: number;
  peakSkinPressure: number;
  wrinkleLifted: number;
}

export function patchMetrics(result: PatchResult): PatchMetrics {
  const needles = result.needles;
  const rows = Math.max(...needles.map((n) => n.row)) + 1;
  const cols = Math.max(...needles.map((n) => n.col)) + 1;
  const outer = ring(0, 0, rows, cols);
  const share = (list: NeedleResult[]) => (list.length === 0 ? 0 : list.filter((n) => n.state === "inserted").length / list.length);
  const centre = needles.filter((n) => ring(n.row, n.col, rows, cols) <= Math.floor(outer / 2));
  const edge = needles.filter((n) => ring(n.row, n.col, rows, cols) === outer);
  const by = (state: NeedleResult["state"]) => needles.filter((n) => n.state === state).length;
  const inserted = by("inserted");
  return {
    count: needles.length,
    inserted,
    insertedFraction: inserted / needles.length,
    centreInserted: share(centre),
    edgeInserted: share(edge),
    intactFraction: 1 - (by("buckled") + by("sunk")) / needles.length,
    lifted: by("lifted"),
    buckled: by("buckled"),
    sunk: by("sunk"),
    maxForce: Math.max(...needles.map((n) => n.force)),
    marginOfSafety: Math.min(...needles.map((n) => n.bucklingLoad / n.insertionForce)),
    peakLoadRatio: Math.max(...needles.map((n) => n.force / n.bucklingLoad)),
    peakSkinPressure: result.peakSkinPressure,
    wrinkleLifted: needles.filter((n) => n.wrinkleLift > 0 && n.state === "lifted").length,
  };
}
