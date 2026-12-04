import { parseLabelSpec, type LabelSpec } from "../content/beats";
import type { Lang } from "../content/types";
import type { Bench } from "../lab/bench";
import { MIN_WIDTH, type QualityProfile } from "./capability";
import type { Region } from "./fit";
import { loadFinishes } from "./finish";
import { Stage } from "./stage";
import { StoryView } from "./story";
import { STAGE } from "./strings";
import { follow, locate, settledAt, type BeatFrames, type Spans } from "./timeline";
import { loadTissue } from "./tissue";

/** The section whose scene is the bench rather than a clip. */
export const BENCH_SECTION = "engineering";
/** Scenes more than this many sections from the current one are released. */
const KEEP_DISTANCE = 2;
/** The narrowest band, in CSS pixels, worth framing a shot in; below it the shot uses the full width. */
const MIN_REGION = 320;
/** Seconds the camera takes to cover about two thirds of the way to the frame the scroll asks for. */
const LAG = 0.22;
/** How long a beat's number takes to count up, in milliseconds. */
const COUNT_MS = 900;

interface BeatInfo {
  element: HTMLElement;
  frames: BeatFrames;
  labels: LabelSpec[];
  /** Labels the caption's marked words name. */
  cues: string[];
}

interface Scene {
  element: HTMLElement;
  /** The clip the section plays, or null for the bench and for sections without one. */
  clip: string | null;
  beats: BeatInfo[];
}

interface Pin {
  clip: string;
  /** A frame of the clip, or a share of the clip's beats when `share` is set. */
  frame: number;
  share: boolean;
}

export interface L1Options {
  profile: QualityProfile;
  reducedMotion: boolean;
  onRestore: () => void;
}

/**
 * The storyboard layer. Each section with a clip is a scene: a tall section whose frame sticks to
 * the window while scrolling plays its beats (timeline.ts). The controller reads the scroll
 * position every animation frame, eases the shown frame towards the one asked for, and shows the
 * caption, labels and lights of the beat on screen. Section 5 is the bench.
 */
export class L1 {
  private scenes: Scene[] = [];
  private spans: Spans = { title: 0.7, beat: 1, exit: 0.4 };
  /** A shot pinned by the URL for review, which scrolling then leaves alone. */
  private readonly pinned = readPin(window.location.search);
  private bench: Bench | null = null;
  private benchLoading: Promise<void> | null = null;
  private current: Scene | null = null;
  private activeBeat: BeatInfo | null = null;
  private clip = "";
  private frame = 0;
  private last = performance.now();
  private hot: string | null = null;
  private counting: { element: HTMLElement; value: number; start: number } | null = null;
  private readonly listeners = new AbortController();

  private constructor(
    private readonly stage: Stage,
    private readonly story: StoryView,
    private lang: Lang,
    private reducedMotion: boolean,
  ) {
    story.regionFor = storyRegion;
    stage.onTick = () => this.tick();
    const signal = this.listeners.signal;
    // Tabbing into a beat's links plays the story to that beat, so what has focus is on screen.
    document.addEventListener("focusin", (event) => this.reveal(event.target), { signal });
    document.addEventListener(
      "pointerover",
      (event) => {
        if (event.pointerType !== "touch") this.point(event.target);
      },
      { signal },
    );
    document.addEventListener("click", (event) => this.tapCue(event.target), { signal });
  }

  static async start(base: string, lang: Lang, onFallback: (reason: string) => void, options: L1Options): Promise<L1> {
    const stage = new Stage(onFallback, { profile: options.profile, onRestore: options.onRestore });
    stage.tag.textContent = STAGE.loading[lang];
    try {
      const lite = options.profile === "lite";
      const tissue = loadTissue(base, stage.renderer, lite ? { maxSize: 1024, maxAnisotropy: 4 } : {});
      const finishes = loadFinishes(base, stage.renderer, lite ? { maxSize: 512, maxAnisotropy: 4 } : {});
      const story = await StoryView.load(`${base}models/story.glb`, stage.environment, tissue, finishes, stage.overlay, lang, {
        shadowMapSize: lite ? 1024 : 2048,
      });
      // The caller binds the page once it has turned the page into scenes.
      const l1 = new L1(stage, story, lang, options.reducedMotion);
      stage.setView(story);
      stage.start();
      return l1;
    } catch (error) {
      stage.dispose();
      throw error;
    }
  }

  setReducedMotion(reduced: boolean): void {
    this.reducedMotion = reduced;
    this.stage.invalidate();
  }

  /** Attaches to the page's sections; call again after the page is rendered anew, as on a language switch. */
  bind(lang: Lang): void {
    this.lang = lang;
    this.story.setLang(lang);
    this.stage.tag.textContent = STAGE.notToScale[lang];
    const style = getComputedStyle(document.documentElement);
    const span = (name: string, fallback: number) => (Number.parseFloat(style.getPropertyValue(name)) || fallback) / 100;
    this.spans = { title: span("--title-span", 70), beat: span("--beat-span", 100), exit: span("--exit-span", 40) };

    this.scenes = [...document.querySelectorAll<HTMLElement>("section.chapter")].map((element) => {
      const clip = `s${element.dataset.order}`;
      const plays = element.id !== BENCH_SECTION && this.story.clipNames.includes(clip);
      element.classList.toggle("scene", plays);
      const beats = [...element.querySelectorAll<HTMLElement>(".beat")].map((beat) => {
        const [from = 0, to = from] = (beat.dataset.frames ?? "").split(" ").filter(Boolean).map(Number);
        const cues = [...beat.querySelectorAll<HTMLElement>(".beat-caption .cue")].map((cue) => {
          cue.classList.toggle("cue-accent", this.story.isAccent(cue.dataset.cue!));
          return cue.dataset.cue!;
        });
        const labels = (beat.dataset.labels ?? "")
          .split(" ")
          .map(parseLabelSpec)
          .filter((spec): spec is LabelSpec => spec !== null);
        return { element: beat, frames: { from, to }, labels, cues };
      });
      // The captions stay short on the stage; the details open on request.
      if (plays) element.querySelectorAll("details.beat-more").forEach((details) => details.removeAttribute("open"));
      return { element, clip: plays ? clip : null, beats };
    });

    const section = document.getElementById(BENCH_SECTION);
    if (this.bench && section) this.bench.attach(section, lang);
    this.current = null;
    this.activeBeat = null;
    this.clip = "";
    this.stage.invalidate();
  }

  dispose(): void {
    document.documentElement.classList.remove("l1-bench", "l1-clean");
    this.listeners.abort();
    for (const scene of this.scenes) {
      scene.element.classList.remove("scene", "is-title");
      scene.element.style.removeProperty("--played");
      scene.element.querySelectorAll("details.beat-more").forEach((details) => details.setAttribute("open", ""));
      for (const beat of scene.beats) beat.element.classList.remove("is-active");
    }
    this.scenes = [];
    this.benchLoading = null;
    this.bench?.dispose();
    this.bench = null;
    this.story.dispose();
    this.stage.dispose();
  }

  /** The scene under the middle of the window, and how many screens it has scrolled since its frame stuck. */
  private locateScene(): { scene: Scene; scrolled: number } | null {
    const height = window.innerHeight;
    let before: Scene | null = null;
    for (const scene of this.scenes) {
      const rect = scene.element.getBoundingClientRect();
      if (rect.top > height / 2) break;
      before = scene;
      if (rect.bottom > height / 2) return { scene, scrolled: -rect.top / height };
    }
    // Above the first section the opening shows the first scene; below the last, the last one holds.
    const scene = before ?? this.scenes[0];
    if (!scene) return null;
    return { scene, scrolled: before ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY };
  }

  private tick(): void {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.countUp(now);
    if (this.pinned) {
      this.showPinned(this.pinned);
      return;
    }
    const found = this.locateScene();
    if (!found) return;
    const { scene, scrolled } = found;
    if (scene !== this.current) {
      this.current?.element.classList.remove("is-title");
      this.current = scene;
      this.manageBench(this.scenes.indexOf(scene));
    }

    const onBench = scene.element.id === BENCH_SECTION && this.bench !== null;
    // The bench is drawn to scale, so the "not to scale" tag does not apply to it.
    this.stage.tag.hidden = onBench;
    document.documentElement.classList.toggle("l1-bench", onBench);
    if (onBench) {
      this.setBeat(null);
      this.stage.setView(this.bench!.view);
      return;
    }
    if (!scene.clip) {
      // Section 5 before the bench has loaded: hold the end of section 4, where it leaves off.
      const previous = this.scenes[this.scenes.indexOf(scene) - 1];
      const end = previous?.beats.at(-1)?.frames.to ?? 0;
      this.show(previous?.clip ?? "s1", end, dt, null);
      return;
    }

    const place = locate(scrolled, scene.beats.map((b) => b.frames), this.spans);
    scene.element.classList.toggle("is-title", place.title && scrolled > -0.25);
    scene.element.style.setProperty("--played", place.played.toFixed(4));
    const beat = place.beat >= 0 ? scene.beats[place.beat]! : null;
    this.setBeat(beat);
    // Before and between beats the labels of the nearest beat stay, so the scene does not go bare.
    const labelled = beat ?? (place.title ? null : scene.beats.at(-1)!);
    this.show(scene.clip, place.frame, dt, labelled);
  }

  /** Eases the shown frame towards `wanted`; a new clip is a cut. */
  private show(clip: string, wanted: number, dt: number, beat: BeatInfo | null): void {
    if (clip !== this.clip) {
      if (this.clip && !this.reducedMotion) this.stage.dip();
      this.clip = clip;
      this.frame = wanted;
    } else {
      this.frame = this.reducedMotion ? wanted : follow(this.frame, wanted, dt, LAG);
    }
    this.story.setShot(clip, this.frame);
    this.story.setLabels(beat?.labels ?? [], beat === this.activeBeat ? (beat?.cues ?? []) : [], this.hot);
    this.stage.setView(this.story);
  }

  private setBeat(beat: BeatInfo | null): void {
    if (beat === this.activeBeat) return;
    this.activeBeat?.element.classList.remove("is-active");
    beat?.element.classList.add("is-active");
    this.activeBeat = beat;
    this.hot = null;
    const stat = beat?.element.querySelector<HTMLElement>(".stat-value");
    this.counting = stat ? { element: stat, value: Number(stat.getAttribute("value")), start: performance.now() } : null;
    this.stage.invalidate();
  }

  private countUp(now: number): void {
    if (!this.counting) return;
    const { element, value, start } = this.counting;
    const t = this.reducedMotion ? 1 : Math.min(1, (now - start) / COUNT_MS);
    const decimals = (String(value).split(".")[1] ?? "").length;
    element.textContent = (value * (1 - (1 - t) ** 3)).toFixed(decimals);
    if (t >= 1) this.counting = null;
  }

  private showPinned(pin: Pin): void {
    const scene = this.scenes.find((s) => s.clip === pin.clip);
    const end = scene?.beats.at(-1)?.frames.to ?? this.story.animationFrames;
    const frame = pin.share ? pin.frame * end : pin.frame;
    const beat = scene?.beats.find((b) => frame >= b.frames.from && frame <= b.frames.to) ?? null;
    this.clip = pin.clip;
    this.frame = frame;
    this.story.setShot(pin.clip, frame);
    this.story.setLabels(beat?.labels ?? [], beat?.cues ?? []);
    this.stage.setView(this.story);
  }

  /** Scrolls to the beat holding `target`, when keyboard focus lands in one that is not on screen. */
  private reveal(target: EventTarget | null): void {
    if (!(target instanceof Element)) return;
    const beatElement = target.closest<HTMLElement>(".beat");
    const scene = this.scenes.find((s) => s.clip && s.element.contains(beatElement));
    if (!beatElement || !scene || beatElement.classList.contains("is-active")) return;
    const index = scene.beats.findIndex((b) => b.element === beatElement);
    const top = scene.element.getBoundingClientRect().top + window.scrollY + settledAt(index, this.spans) * window.innerHeight;
    window.scrollTo({ top, behavior: "instant" });
  }

  /** Pointing at a marked word in the caption lights up its label in the scene. */
  private point(target: EventTarget | null): void {
    const cue = target instanceof Element ? target.closest<HTMLElement>(".beat.is-active .cue") : null;
    const hot = cue?.dataset.cue ?? null;
    if (hot === this.hot) return;
    this.hot = hot;
    this.stage.invalidate();
  }

  /** Tapping a marked word on touch devices toggles its label highlight. */
  private tapCue(target: EventTarget | null): void {
    const cue = target instanceof Element ? target.closest<HTMLElement>(".beat.is-active .cue") : null;
    const next = cue?.dataset.cue ?? null;
    const hot = next && next === this.hot ? null : next;
    if (hot === this.hot) return;
    this.hot = hot;
    this.stage.invalidate();
  }

  private manageBench(index: number): void {
    const benchIndex = this.scenes.findIndex((s) => s.element.id === BENCH_SECTION);
    if (benchIndex < 0) return;
    const near = Math.abs(index - benchIndex) <= KEEP_DISTANCE;
    if (near && !this.bench && !this.benchLoading) {
      const loading = import("../lab/bench")
        .then(({ Bench }) => Bench.create(this.stage, benchRegion))
        .then((bench) => {
          if (this.benchLoading !== loading) {
            bench.dispose();
            return;
          }
          this.bench = bench;
          const section = document.getElementById(BENCH_SECTION);
          if (section) bench.attach(section, this.lang);
          this.stage.invalidate();
        })
        .catch((error: unknown) => {
          console.error("bench failed to load", error);
        });
      this.benchLoading = loading;
    } else if (!near && (this.bench || this.benchLoading)) {
      if (this.stage.currentView === this.bench?.view) this.stage.setView(this.story);
      this.bench?.dispose();
      this.bench = null;
      this.benchLoading = null;
    }
  }
}

/**
 * Reads `?shot=s2:0.4`, which holds the storyboard 40 % of the way through section 2's beats, or
 * `?shot=s3@64`, which holds frame 64 of clip s3, for reviewing camera and light; `&chrome=off`
 * hides the page over it.
 */
function readPin(search: string): Pin | null {
  const params = new URLSearchParams(search);
  const match = /^(s\d+)(?:([:@])(\d+(?:\.\d+)?))?$/.exec(params.get("shot") ?? "");
  if (!match) return null;
  if (params.get("chrome") === "off") document.documentElement.classList.add("l1-clean");
  return { clip: match[1]!, frame: Number(match[3] ?? 0), share: match[2] !== "@" };
}

function navBottom(height: number): number {
  const rect = document.querySelector(".progress")?.getBoundingClientRect();
  return rect ? Math.min(Math.round(height * 0.25), Math.max(0, Math.round(rect.bottom))) : 48;
}

/** Left of section 5's column on wide screens, or the pinned upper band on narrow screens. */
function benchRegion(width: number, height: number): Region {
  if (width < MIN_WIDTH) {
    return { left: 0, right: width, top: navBottom(height), bottom: Math.round(height * 0.46) };
  }
  const column = document.getElementById(BENCH_SECTION)?.getBoundingClientRect();
  const right = column ? column.left - 24 : width;
  return right >= MIN_REGION ? { left: 0, right } : { left: 0, right: width };
}

/**
 * On wide screens, the subject sits right of centre, clear of captions in the lower left and nav on the right.
 * On narrow screens, it sits in the upper band above the bottom captions and below the top nav bar.
 */
function storyRegion(width: number, height: number): Region {
  if (width < MIN_WIDTH) {
    return { left: 0, right: width, top: navBottom(height) + 8, bottom: Math.round(height * 0.54) };
  }
  const nav = document.querySelector(".progress")?.getBoundingClientRect();
  const left = Math.min(width * 0.3, 480);
  const right = nav && nav.left > left ? nav.left - 24 : width;
  return right - left >= MIN_REGION ? { left, right } : { left: 0, right: width };
}
