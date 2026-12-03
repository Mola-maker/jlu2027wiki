/// <reference lib="webworker" />
import { solvePatch, type PatchConfig, type PatchResult } from "../physics/contact";
import { patchMetrics, type PatchMetrics } from "../physics/metrics";
import { defaultTolerances, samplePress, spread, type Spread } from "../physics/montecarlo";
import { rng } from "../physics/random";

/** Requests the bench sends; the physics runs here so the page keeps scrolling while it solves. */
export type Request =
  | { id: number; kind: "press"; cfg: PatchConfig; steps: number }
  | { id: number; kind: "many"; cfg: PatchConfig; seed: number };

export type Reply =
  | { id: number; kind: "press"; results: PatchResult[]; metrics: PatchMetrics }
  | { id: number; kind: "progress"; done: number; total: number }
  | { id: number; kind: "many"; edge: Spread; intact: Spread; inserted: Spread; samples: number; insertedShare: number[] }
  | { id: number; kind: "error"; message: string };

const scope = self as unknown as DedicatedWorkerGlobalScope;

function press(cfg: PatchConfig, steps: number): PatchResult[] {
  // The same press at rising force, so the bench can show the patch settling step by step.
  return Array.from({ length: steps }, (_, k) => solvePatch({ ...cfg, force: (cfg.force * (k + 1)) / steps }));
}

function many(id: number, cfg: PatchConfig, seed: number): Reply {
  const tol = defaultTolerances();
  const next = rng(seed);
  const runs: PatchMetrics[] = [];
  const inserted = new Array<number>(cfg.rows * cfg.cols).fill(0);
  for (let i = 0; i < tol.samples; i++) {
    const result = solvePatch(samplePress(cfg, tol, next));
    result.needles.forEach((n) => {
      if (n.state === "inserted") inserted[n.row * cfg.cols + n.col]! += 1;
    });
    runs.push(patchMetrics(result));
    scope.postMessage({ id, kind: "progress", done: i + 1, total: tol.samples } satisfies Reply);
  }
  return {
    id,
    kind: "many",
    edge: spread(runs.map((r) => r.edgeInserted)),
    intact: spread(runs.map((r) => r.intactFraction)),
    inserted: spread(runs.map((r) => r.insertedFraction)),
    samples: tol.samples,
    insertedShare: inserted.map((c) => c / tol.samples),
  };
}

scope.onmessage = (event: MessageEvent<Request>) => {
  const request = event.data;
  try {
    if (request.kind === "press") {
      const results = press(request.cfg, request.steps);
      scope.postMessage({ id: request.id, kind: "press", results, metrics: patchMetrics(results.at(-1)!) } satisfies Reply);
    } else {
      scope.postMessage(many(request.id, request.cfg, request.seed));
    }
  } catch (error) {
    scope.postMessage({ id: request.id, kind: "error", message: String(error) } satisfies Reply);
  }
};
