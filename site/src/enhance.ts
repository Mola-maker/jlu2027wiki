import type { Lang } from "./content/types";
import type { InlineBench } from "./lab/bench";
import { LAB } from "./lab/strings";
import { canRunBench, chooseLayer, chooseProfile, readCapabilities, type Layer } from "./scene/capability";
import type { L1 } from "./scene/l1";
import { STAGE } from "./scene/strings";

/**
 * Adds the 3D layers on top of the rendered L0 page. three.js loads only here, on demand,
 * so L0 stays small. Call after every render of the page, for example after a language switch.
 */
export class Enhancer {
  private l1: L1 | null = null;
  private inline: InlineBench | null = null;
  private starting = false;
  /** Set when L1 failed to load or lost its WebGL context without restoring; cleared on manual retry or restore. */
  private fallbackReason: string | null = null;
  private lang: Lang = "zh";
  private readonly reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  constructor(private readonly base: string) {
    this.reducedMotion.addEventListener("change", () => {
      this.l1?.setReducedMotion(this.reducedMotion.matches);
    });
  }

  /** Brings the page to the right layer for this device and the given language. */
  update(lang: Lang): void {
    this.lang = lang;
    this.apply();
  }

  private layer(): Layer {
    return this.fallbackReason !== null ? "l0" : chooseLayer(readCapabilities());
  }

  private apply(): void {
    const lang = this.lang;
    if (this.layer() === "l1") {
      this.clearRetry();
      this.inline?.dispose();
      this.inline = null;
      if (this.l1) this.l1.bind(lang);
      else if (!this.starting) void this.startL1();
      return;
    }
    this.stopL1();
    this.offerRetry(lang);
    this.offerBench(lang);
  }

  private async startL1(): Promise<void> {
    this.starting = true;
    try {
      const caps = readCapabilities();
      const { L1 } = await import("./scene/l1");
      const l1 = await L1.start(this.base, this.lang, (reason) => this.fallBack(reason), {
        profile: chooseProfile(caps),
        reducedMotion: this.reducedMotion.matches,
        onRestore: () => this.recoverL1(),
      });
      this.starting = false;
      if (this.layer() !== "l1") {
        l1.dispose();
        this.apply();
        return;
      }
      // The page turns into scenes only now: while the 3D layer loads, the static page stays readable.
      document.documentElement.classList.add("l1");
      this.l1 = l1;
      l1.bind(this.lang);
    } catch (error) {
      this.starting = false;
      console.error("3D storyboard failed to start", error);
      this.fallBack("load failed");
    }
  }

  private recoverL1(): void {
    this.stopL1();
    this.fallbackReason = null;
    this.apply();
  }

  private fallBack(reason: string): void {
    console.warn(`3D storyboard off: ${reason}`);
    this.fallbackReason = reason;
    this.apply();
  }

  private stopL1(): void {
    document.documentElement.classList.remove("l1");
    this.l1?.dispose();
    this.l1 = null;
  }

  private clearRetry(): void {
    document.querySelector(".stage-retry")?.remove();
  }

  private offerRetry(lang: Lang): void {
    this.clearRetry();
    if (this.fallbackReason === null || !canRunBench(readCapabilities())) return;
    const main = document.getElementById("content");
    if (!main) return;
    const bar = document.createElement("div");
    bar.className = "stage-retry";
    const note = document.createElement("p");
    note.textContent = STAGE.retryNote[lang];
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bench-load";
    button.textContent = STAGE.retry[lang];
    button.addEventListener("click", () => {
      this.fallbackReason = null;
      this.clearRetry();
      this.apply();
    });
    bar.append(note, button);
    main.prepend(bar);
  }

  /** On L0, section 5 keeps its still and gets a button that starts the bench in place. */
  private offerBench(lang: Lang): void {
    const section = document.getElementById("engineering");
    if (!section) return;
    if (this.inline) {
      // The page was rendered anew: the running bench moves into the new section.
      if (!section.querySelector(".bench-inline")) this.inline.attach(section, lang);
      return;
    }
    if (section.querySelector(".bench-load") || !canRunBench(readCapabilities())) return;
    const button = document.createElement("button");
    button.type = "button";
    button.className = "bench-load";
    button.textContent = LAB.load[lang];
    button.addEventListener("click", async () => {
      button.disabled = true;
      const { mountInline } = await import("./lab/bench");
      button.remove();
      this.inline = mountInline(section, this.lang, () => this.lang);
    });
    const figure = section.querySelector("figure");
    if (figure) figure.after(button);
    else section.append(button);
  }
}
