import type { Lang } from "../content/types";
import { deliveryAt, deliveryConstants, deliveryDuration } from "../physics/delivery";
import { chooseProfile, readCapabilities } from "../scene/capability";
import type { Region } from "../scene/fit";
import { Stage } from "../scene/stage";
import { STAGE } from "../scene/strings";
import { loadFinishes } from "../scene/finish";
import { loadTissue } from "../scene/tissue";
import { PhysicsClient } from "./client";
import { Panel, type Mode, type PanelModel, type Slot } from "./panel";
import { BenchScene, type Preset } from "./scene";
import { GUIDE_STEPS, defaultState, backingPreset, stepDone, toConfig, type BenchState, type Outcome } from "./state";
import { LAB } from "./strings";

/** Force steps solved for one press; the scene plays them in turn. */
const PRESS_STEPS = 8;
/** Seconds the delivery animation takes from start to end, whatever the process's real duration. */
const PLAY_SECONDS = 6;
/** Degrees the view turns per pixel dragged. */
const DRAG_RATE = 0.25;

const same = (a: BenchState, b: BenchState) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The section 5 bench: settings, the physics worker, the 3D scene and the panel. The settings and
 * results outlive the panel, so a language switch, which re-renders the page, keeps them.
 */
export class Bench {
  private state = defaultState();
  private mode: Mode = "guided";
  private step = 0;
  private stepComplete = false;
  private showHint = false;
  private outcome: Outcome | null = null;
  private pending: Outcome | null = null;
  private lifted = false;
  private busy = false;
  private many: PanelModel["many"] = null;
  private manyProgress: PanelModel["manyProgress"] = null;
  private seed = 2027;
  private slots: Record<Slot, Outcome | null> = { a: null, b: null };
  private heatmap = false;
  private deliveryMinutes: number | null = null;
  private playing = false;
  private playFrame = 0;
  private panel: Panel | null = null;
  private readonly client = new PhysicsClient();
  private readonly constants = deliveryConstants();
  private drag: { id: number; x: number; y: number } | null = null;

  private constructor(
    readonly view: BenchScene,
    private readonly stage: Stage,
  ) {
    view.onSettled = () => this.settled();
    view.onInvalidate = () => stage.invalidate();
    view.configure(toConfig(this.state));
    stage.canvas.addEventListener("pointerdown", this.onPointerDown);
    stage.canvas.addEventListener("pointermove", this.onPointerMove);
    stage.canvas.addEventListener("pointerup", this.onPointerUp);
    stage.canvas.addEventListener("pointercancel", this.onPointerUp);
  }

  /** Loads the needle models and builds the bench on `stage`; the view is not shown until the caller sets it. */
  static async create(stage: Stage, regionFor?: (width: number, height: number) => Region): Promise<Bench> {
    const base = import.meta.env.BASE_URL;
    const lite = stage.profile === "lite";
    const view = await BenchScene.create(
      stage.environment,
      base,
      loadTissue(base, stage.renderer, lite ? { maxSize: 1024, normalMaxSize: 512, maxAnisotropy: 4 } : {}),
      loadFinishes(base, stage.renderer, lite ? { maxSize: 512, maxAnisotropy: 4 } : {}),
      { shadowMapSize: lite ? 512 : 2048, shadowRadius: lite ? 2 : 5, lite },
    );
    if (regionFor) view.regionFor = regionFor;
    return new Bench(view, stage);
  }

  /** Puts the panel into `container`, replacing any earlier one; call again after the page re-renders. */
  attach(container: HTMLElement, lang: Lang): void {
    this.panel?.dispose();
    this.panel = new Panel(lang, {
      set: (change) => this.set(change),
      press: () => void this.press(),
      lift: () => this.lift(),
      pressMany: () => void this.pressMany(),
      mode: (mode) => this.setMode(mode),
      nextStep: () => this.nextStep(),
      restart: () => this.restart(),
      heatmap: (on) => {
        this.heatmap = on;
        this.view.setHeatmap(on);
        this.sync();
      },
      preset: (preset) => this.setPreset(preset),
      zoom: (factor) => this.view.zoomBy(factor),
      save: (slot) => {
        if (this.outcome && !this.stale) this.slots[slot] = this.outcome;
        this.sync();
      },
      deliveryAt: (minutes) => {
        this.stopPlaying();
        this.showDelivery(minutes);
      },
      play: () => (this.playing ? this.stopPlaying() : this.play()),
    });
    const figure = container.querySelector(":scope > figure");
    if (figure) figure.after(this.panel.element);
    else container.append(this.panel.element);
    this.sync();
  }

  dispose(): void {
    this.stopPlaying();
    this.panel?.dispose();
    this.panel = null;
    this.client.dispose();
    this.stage.canvas.removeEventListener("pointerdown", this.onPointerDown);
    this.stage.canvas.removeEventListener("pointermove", this.onPointerMove);
    this.stage.canvas.removeEventListener("pointerup", this.onPointerUp);
    this.stage.canvas.removeEventListener("pointercancel", this.onPointerUp);
    if (this.stage.currentView === this.view) this.stage.setView(null);
    this.view.dispose();
  }

  // --- actions ---------------------------------------------------------------------------------

  private set(change: Partial<BenchState>): void {
    const next = { ...this.state, ...change };
    // A new backing kind starts from its own typical thickness and modulus.
    if (change.backing && change.backing !== this.state.backing) Object.assign(next, backingPreset(change.backing));
    if (same(next, this.state)) return;
    this.state = next;
    this.cancel();
    this.view.configure(toConfig(next));
    this.view.setHeatmap(this.heatmap);
    this.sync();
  }

  private async press(): Promise<void> {
    if (this.busy) return;
    const state = { ...this.state };
    this.cancel();
    this.busy = true;
    this.sync();
    try {
      const reply = await this.client.press(toConfig(state), PRESS_STEPS);
      if (!reply || !this.busy || !same(state, this.state)) return;
      this.pending = { state, result: reply.results.at(-1)!, metrics: reply.metrics };
      this.view.press(reply.results);
    } catch (error) {
      console.error("press failed", error);
      this.busy = false;
      this.sync();
    }
  }

  /** The press animation reached its end: the result is now what the scene shows. */
  private settled(): void {
    if (!this.pending) return;
    this.outcome = this.pending;
    this.pending = null;
    this.busy = false;
    this.lifted = false;
    if (this.mode === "guided" && !this.stepComplete) {
      this.stepComplete = stepDone(this.step, this.outcome);
      this.showHint = !this.stepComplete;
    }
    this.sync();
  }

  private lift(): void {
    this.cancel();
    this.lifted = true;
    this.view.lift();
    this.sync();
  }

  private async pressMany(): Promise<void> {
    if (this.manyProgress) return;
    const state = { ...this.state };
    if (!this.outcome || this.stale || this.lifted) await this.press();
    this.manyProgress = { done: 0, total: 0 };
    this.sync();
    try {
      const reply = await this.client.many(toConfig(state), this.seed++, (done, total) => {
        this.manyProgress = { done, total };
        this.sync();
      });
      this.manyProgress = null;
      if (reply && same(state, this.state)) {
        this.many = { edge: reply.edge, samples: reply.samples };
        this.view.setShares(reply.insertedShare);
      }
    } catch (error) {
      console.error("press many failed", error);
      this.manyProgress = null;
    }
    this.sync();
  }

  private setMode(mode: Mode): void {
    this.mode = mode;
    this.sync();
  }

  private nextStep(): void {
    if (!this.stepComplete || this.step >= GUIDE_STEPS - 1) return;
    this.step += 1;
    this.stepComplete = false;
    this.showHint = false;
    this.sync();
  }

  private restart(): void {
    this.step = 0;
    this.stepComplete = false;
    this.showHint = false;
    this.outcome = null;
    this.many = null;
    this.set(defaultState());
    this.sync();
  }

  private setPreset(preset: Preset): void {
    this.view.setPreset(preset);
    this.sync();
  }

  // --- delivery --------------------------------------------------------------------------------

  private get duration(): number {
    return deliveryDuration(this.state.type, this.constants);
  }

  private get deliveryAvailable(): boolean {
    return Boolean(this.outcome && !this.stale && !this.lifted && !this.busy && this.outcome.metrics.inserted > 0);
  }

  private showDelivery(minutes: number): void {
    if (!this.deliveryAvailable) return;
    this.deliveryMinutes = Math.min(this.duration, Math.max(0, minutes));
    // Drug and channels sit under the skin surface, so the overview gives way to the cut.
    if (this.view.currentPreset === "overview") this.view.setPreset("section");
    this.view.setDelivery(deliveryAt(this.state.type, this.deliveryMinutes, this.constants));
    this.sync();
  }

  private play(): void {
    if (!this.deliveryAvailable) return;
    const start = this.deliveryMinutes !== null && this.deliveryMinutes < this.duration ? this.deliveryMinutes : 0;
    this.playing = true;
    let last = performance.now();
    let minutes = start;
    const tick = (now: number) => {
      minutes += ((now - last) / 1000 / PLAY_SECONDS) * this.duration;
      last = now;
      this.showDelivery(minutes);
      if (minutes >= this.duration || !this.playing) {
        this.playing = false;
        this.sync();
        return;
      }
      this.playFrame = requestAnimationFrame(tick);
    };
    this.playFrame = requestAnimationFrame(tick);
    this.sync();
  }

  private stopPlaying(): void {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.playFrame);
    this.sync();
  }

  // --- state -----------------------------------------------------------------------------------

  /** True when the settings no longer match the last press. */
  private get stale(): boolean {
    return this.outcome !== null && !same(this.outcome.state, this.state);
  }

  /** Drops a press in flight and any delivery or spread shown for the old settings. */
  private cancel(): void {
    this.busy = false;
    this.pending = null;
    this.many = null;
    this.stopPlaying();
    this.deliveryMinutes = null;
  }

  private sync(): void {
    this.panel?.sync({
      state: this.state,
      mode: this.mode,
      step: this.step,
      stepComplete: this.stepComplete,
      showHint: this.showHint,
      outcome: this.outcome,
      stale: this.stale,
      busy: this.busy,
      many: this.many,
      manyProgress: this.manyProgress,
      sharesShown: this.many !== null,
      slots: this.slots,
      heatmap: this.heatmap,
      preset: this.view.currentPreset,
      delivery: {
        available: this.deliveryAvailable,
        minutes: this.deliveryMinutes ?? 0,
        duration: this.duration,
        playing: this.playing,
        state: this.deliveryMinutes === null ? null : deliveryAt(this.state.type, this.deliveryMinutes, this.constants),
      },
    });
  }

  // --- drag to turn ----------------------------------------------------------------------------

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.stage.currentView !== this.view || event.button !== 0) return;
    this.drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    this.stage.canvas.setPointerCapture(event.pointerId);
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.drag || event.pointerId !== this.drag.id) return;
    this.view.turn(-(event.clientX - this.drag.x) * DRAG_RATE, (event.clientY - this.drag.y) * DRAG_RATE);
    this.drag.x = event.clientX;
    this.drag.y = event.clientY;
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.drag || event.pointerId !== this.drag.id) return;
    this.drag = null;
    if (this.stage.canvas.hasPointerCapture(event.pointerId)) this.stage.canvas.releasePointerCapture(event.pointerId);
  };
}

/** The bench on L0: its own canvas inside section 5, started from a button. */
export interface InlineBench {
  attach(section: HTMLElement, lang: Lang): void;
  dispose(): void;
}

/** Starts the bench inside `section`, under the still. `getLang` gives the page's language at load time. */
export function mountInline(section: HTMLElement, lang: Lang, getLang: () => Lang): InlineBench {
  const host = document.createElement("div");
  host.className = "bench-inline";
  const frame = document.createElement("div");
  frame.className = "bench-frame";
  const loading = document.createElement("p");
  loading.className = "bench-loading";
  loading.textContent = LAB.loading[lang];
  frame.append(loading);
  host.append(frame);
  let bench: Bench | null = null;
  let disposed = false;
  let stage: Stage | null = null;
  const place = (target: HTMLElement) => {
    const figure = target.querySelector("figure");
    if (figure) figure.after(host);
    else target.append(host);
  };
  const clearStage = () => {
    bench?.dispose();
    bench = null;
    stage?.dispose();
    stage = null;
  };
  const fail = (reason: string) => {
    console.warn(`bench off: ${reason}`);
    clearStage();
    const currentLang = getLang();
    const note = Object.assign(document.createElement("p"), { className: "bench-note", textContent: LAB.failed[currentLang] });
    const retry = Object.assign(document.createElement("button"), {
      type: "button",
      className: "bench-button",
      textContent: STAGE.retry[currentLang],
    });
    retry.addEventListener("click", () => start());
    host.replaceChildren(note, retry);
  };
  const start = () => {
    if (disposed) return;
    clearStage();
    loading.textContent = LAB.loading[getLang()];
    frame.replaceChildren(loading);
    host.replaceChildren(frame);
    try {
      stage = new Stage(fail, {
        container: frame,
        profile: chooseProfile(readCapabilities()),
        onRestore: () => start(),
      });
    } catch (error) {
      fail(String(error));
      return;
    }
    const s = stage;
    s.tag.hidden = true;
    Bench.create(s)
      .then((created) => {
        if (disposed || stage !== s) {
          created.dispose();
          return;
        }
        bench = created;
        loading.remove();
        s.setView(created.view);
        s.start();
        created.attach(host, getLang());
      })
      .catch((error: unknown) => {
        if (stage === s) fail(String(error));
      });
  };
  place(section);
  start();
  return {
    attach(target, nextLang) {
      place(target);
      bench?.attach(host, nextLang);
    },
    dispose() {
      disposed = true;
      clearStage();
      host.remove();
    },
  };
}
