import type { PatchConfig } from "../physics/contact";
import type { Reply } from "./worker";

type PressReply = Extract<Reply, { kind: "press" }>;
type ManyReply = Extract<Reply, { kind: "many" }>;

/** Talks to the physics worker. A newer request of the same kind makes the older one's answer stale. */
export class PhysicsClient {
  private readonly worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  private next = 1;
  private readonly pending = new Map<number, { resolve: (r: Reply) => void; reject: (e: Error) => void; progress?: (done: number, total: number) => void }>();
  private latest: Record<"press" | "many", number> = { press: 0, many: 0 };

  constructor() {
    this.worker.onmessage = (event: MessageEvent<Reply>) => {
      const reply = event.data;
      const entry = this.pending.get(reply.id);
      if (!entry) return;
      if (reply.kind === "progress") {
        entry.progress?.(reply.done, reply.total);
        return;
      }
      this.pending.delete(reply.id);
      if (reply.kind === "error") entry.reject(new Error(reply.message));
      else entry.resolve(reply);
    };
  }

  /** Solves the press at `steps` rising forces; resolves to null if a newer press was asked for meanwhile. */
  async press(cfg: PatchConfig, steps: number): Promise<PressReply | null> {
    const id = this.send("press", { kind: "press", cfg, steps });
    const reply = (await this.wait(id)) as PressReply;
    return id === this.latest.press ? reply : null;
  }

  async many(cfg: PatchConfig, seed: number, progress: (done: number, total: number) => void): Promise<ManyReply | null> {
    const id = this.send("many", { kind: "many", cfg, seed });
    const reply = (await this.wait(id, progress)) as ManyReply;
    return id === this.latest.many ? reply : null;
  }

  dispose(): void {
    this.worker.terminate();
    this.pending.clear();
  }

  private send(kind: "press" | "many", body: object): number {
    const id = this.next++;
    this.latest[kind] = id;
    this.worker.postMessage({ id, ...body });
    return id;
  }

  private wait(id: number, progress?: (done: number, total: number) => void): Promise<Reply> {
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject, progress }));
  }
}
