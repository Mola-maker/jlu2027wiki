import type { Lang } from "./content/types";
import type { InlineBench } from "./lab/bench";
import { LAB } from "./lab/strings";
import { canRunBench, chooseLayer, readCapabilities, type Layer } from "./scene/capability";
import type { L1 } from "./scene/l1";

/**
 * Adds the 3D layers on top of the rendered L0 page. three.js loads only here, on demand,
 * so L0 stays small. Call after every render of the page, for example after a language switch.
 */
export class Enhancer {
  private l1: L1 | null = null;
  private inline: InlineBench | null = null;
  private starting = false;
  /** Set when the storyboard gave up (slow frames, lost context, failed load); it does not come back. */
  private failed = false;
  private lang: Lang = "zh";

  constructor(private readonly base: string) {
    const recheck = (): void => this.apply();
    window.matchMedia("(prefers-reduced-motion: reduce)").addEventListener("change", recheck);
    let timer = 0;
    window.addEventListener("resize", () => {
      clearTimeout(timer);
      timer = window.setTimeout(recheck, 250);
    });
  }

  /** Brings the page to the right layer for this device and the given language. */
  update(lang: Lang): void {
    this.lang = lang;
    this.apply();
  }

  private layer(): Layer {
    return this.failed ? "l0" : chooseLayer(readCapabilities());
  }

  private apply(): void {
    const lang = this.lang;
    if (this.layer() === "l1") {
      this.inline?.dispose();
      this.inline = null;
      if (this.l1) this.l1.bind(lang);
      else if (!this.starting) void this.startL1();
      return;
    }
    this.stopL1();
    this.offerBench(lang);
  }

  private async startL1(): Promise<void> {
    this.starting = true;
    try {
      const { L1 } = await import("./scene/l1");
      const l1 = await L1.start(this.base, this.lang, (reason) => this.fallBack(reason));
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

  private fallBack(reason: string): void {
    console.warn(`3D storyboard off: ${reason}`);
    this.failed = true;
    this.apply();
  }

  private stopL1(): void {
    document.documentElement.classList.remove("l1");
    this.l1?.dispose();
    this.l1 = null;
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
