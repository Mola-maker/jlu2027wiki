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
const KEEP_DISTANCE_LITE = 1;
/** The narrowest band, in CSS pixels, worth framing a shot in; below it the shot uses the full width. */
const MIN_REGION = 320;
/** Seconds the camera takes to cover about two thirds of the way to the frame the scroll asks for. */
const LAG = 0.22;
/** Snappier follow on mobile/lite so scrolling settles quickly without trailing dozens of GPU frames. */
const LAG_LITE = 0.06;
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
  beatFrames: BeatFrames[];
  lastPlayed: string;
  lastTitle: boolean;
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
  private readonly lite: boolean;
  private disposed = false;
  private scrollDirty = true;
  private layoutDirty = true;
  private lastScrollAt = 0;
  private lastLocated: { scene: Scene; scrolled: number } | null = null;
  private lastOnBench: boolean | null = null;
  private cachedNavBottom = 48;
  private cachedNavLeft: number | null = null;
  private cachedBenchLeft: number | null = null;

  private constructor(
    private readonly stage: Stage,
    private readonly story: StoryView,
    private lang: Lang,
    private reducedMotion: boolean,
  ) {
    this.lite = stage.profile === "lite";
    story.regionFor = (width, height) => this.storyRegion(width, height);
    stage.onTick = () => this.tick();
    const signal = this.listeners.signal;
    window.addEventListener(
      "scroll",
      () => {
        this.lastScrollAt = performance.now();
        this.scrollDirty = true;
        this.stage.invalidate();
      },
      { passive: true, signal },
    );
    window.addEventListener(
      "resize",
      () => {
        this.layoutDirty = true;
        this.scrollDirty = true;
        this.stage.invalidate();
      },
      { passive: true, signal },
    );
    document.addEventListener(
      "toggle",
      () => {
        this.layoutDirty = true;
        this.scrollDirty = true;
        this.stage.invalidate();
      },
      { capture: true, signal },
    );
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
      const tissue = loadTissue(base, stage.renderer, lite ? { maxSize: 512, maxAnisotropy: 1, lite: true } : {});
      const finishes = lite ? Promise.resolve(null) : loadFinishes(base, stage.renderer);
      const story = await StoryView.load(`${base}models/story.glb`, stage.environment, tissue, finishes, stage.overlay, lang, {
        shadowMapSize: lite ? 512 : 2048,
        lite,
      });
      // The caller binds the page once it has turned the page into scenes.
      const l1 = new L1(stage, story, lang, options.reducedMotion);
      stage.setView(story);
      stage.start();
      // Pre-compile hidden sections & micro layers after the first frame settles so scrolling never stalls.
      window.setTimeout(() => {
        if (!l1.disposed) void story.precompile(stage.renderer, () => l1.disposed, () => performance.now() - l1.lastScrollAt < 180);
      }, 250);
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
      return { element, clip: plays ? clip : null, beats, beatFrames: beats.map((b) => b.frames), lastPlayed: "", lastTitle: false };
    });

    const section = document.getElementById(BENCH_SECTION);
    if (this.bench && section) this.bench.attach(section, lang);
    this.current = null;
    this.activeBeat = null;
    this.clip = "";
    this.lastOnBench = null;
    this.layoutDirty = true;
    this.scrollDirty = true;
    this.stage.invalidate();
  }

  dispose(): void {
    this.disposed = true;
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

  private measureLayout(height: number): void {
    if (!this.layoutDirty) return;
    this.layoutDirty = false;
    const nav = document.querySelector(".progress")?.getBoundingClientRect();
    this.cachedNavBottom = nav ? Math.min(Math.round(height * 0.25), Math.max(0, Math.round(nav.bottom))) : 48;
    this.cachedNavLeft = nav ? nav.left : null;
    const column = document.getElementById(BENCH_SECTION)?.getBoundingClientRect();
    this.cachedBenchLeft = column ? column.left : null;
  }

  private storyRegion(width: number, height: number): Region {
    this.measureLayout(height);
    if (width < MIN_WIDTH) {
      return { left: 0, right: width, top: this.cachedNavBottom + 8, bottom: Math.round(height * 0.54) };
    }
    const left = Math.min(width * 0.3, 480);
    const right = this.cachedNavLeft !== null && this.cachedNavLeft > left ? this.cachedNavLeft - 24 : width;
    return right - left >= MIN_REGION ? { left, right } : { left: 0, right: width };
  }

  private benchRegion(width: number, height: number): Region {
    this.measureLayout(height);
    if (width < MIN_WIDTH) {
      return { left: 0, right: width, top: this.cachedNavBottom, bottom: Math.round(height * 0.46) };
    }
    const right = this.cachedBenchLeft !== null ? this.cachedBenchLeft - 24 : width;
    return right >= MIN_REGION ? { left: 0, right } : { left: 0, right: width };
  }

  /** The scene under the middle of the window, and how many screens it has scrolled since its frame stuck. */
  private locateScene(): { scene: Scene; scrolled: number } | null {
    if (!this.scrollDirty && this.lastLocated) return this.lastLocated;
    this.scrollDirty = false;
    const height = window.innerHeight;
    let before: Scene | null = null;
    for (const scene of this.scenes) {
      const rect = scene.element.getBoundingClientRect();
      if (rect.top > height / 2) break;
      before = scene;
      if (rect.bottom > height / 2) {
        this.lastLocated = { scene, scrolled: -rect.top / height };
        return this.lastLocated;
      }
    }
    // Above the first section the opening shows the first scene; below the last, the last one holds.
    const scene = before ?? this.scenes[0];
    if (!scene) return null;
    this.lastLocated = { scene, scrolled: before ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY };
    return this.lastLocated;
  }

  private tick(): boolean {
    const now = performance.now();
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.countUp(now);
    const counting = this.counting !== null;
    if (this.pinned) {
      this.showPinned(this.pinned);
      return counting;
    }
    const found = this.locateScene();
    if (!found) return counting;
    const { scene, scrolled } = found;
    if (scene !== this.current) {
      if (this.current?.lastTitle) {
        this.current.element.classList.remove("is-title");
        this.current.lastTitle = false;
      }
      this.current = scene;
      this.manageBench(this.scenes.indexOf(scene));
    }

    const onBench = scene.element.id === BENCH_SECTION && this.bench !== null;
    if (onBench !== this.lastOnBench) {
      this.lastOnBench = onBench;
      // The bench is drawn to scale, so the "not to scale" tag does not apply to it.
      this.stage.tag.hidden = onBench;
      document.documentElement.classList.toggle("l1-bench", onBench);
    }
    if (onBench) {
      this.setBeat(null);
      this.stage.setView(this.bench!.view);
      return counting;
    }
    if (!scene.clip) {
      // Section 5 before the bench has loaded: hold the end of section 4, where it leaves off.
      const previous = this.scenes[this.scenes.indexOf(scene) - 1];
      const end = previous?.beats.at(-1)?.frames.to ?? 0;
      return this.show(previous?.clip ?? "s1", end, dt, null) || counting;
    }

    const place = locate(scrolled, scene.beatFrames, this.spans);
    const isTitle = place.title && scrolled > -0.25;
    if (isTitle !== scene.lastTitle) {
      scene.lastTitle = isTitle;
      scene.element.classList.toggle("is-title", isTitle);
    }
    const played = (Math.round(place.played * 500) / 500).toFixed(3);
    if (played !== scene.lastPlayed) {
      scene.lastPlayed = played;
      scene.element.style.setProperty("--played", played);
    }
    const beat = place.beat >= 0 ? scene.beats[place.beat]! : null;
    this.setBeat(beat);
    // Before and between beats the labels of the nearest beat stay, so the scene does not go bare.
    const labelled = beat ?? (place.title ? null : scene.beats.at(-1)!);
    return this.show(scene.clip, place.frame, dt, labelled) || counting;
  }

  /** Eases the shown frame towards `wanted`; a new clip is a cut. Returns true while still easing. */
  private show(clip: string, wanted: number, dt: number, beat: BeatInfo | null): boolean {
    let moving = false;
    if (clip !== this.clip) {
      if (this.clip && !this.reducedMotion) this.stage.dip();
      this.clip = clip;
      this.frame = wanted;
    } else if (this.reducedMotion) {
      this.frame = wanted;
    } else {
      const lag = this.lite ? LAG_LITE : LAG;
      const next = follow(this.frame, wanted, dt, lag);
      this.frame = this.lite && Math.abs(next - wanted) < 0.015 ? wanted : next;
      moving = this.frame !== wanted;
    }
    this.story.setShot(clip, this.frame);
    this.story.setLabels(beat?.labels ?? [], beat === this.activeBeat ? (beat?.cues ?? []) : [], this.hot);
    this.stage.setView(this.story);
    return moving;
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
    const distance = this.lite ? KEEP_DISTANCE_LITE : KEEP_DISTANCE;
    const near = Math.abs(index - benchIndex) <= distance;
    if (near && !this.bench && !this.benchLoading) {
      const loading = import("../lab/bench")
        .then(({ Bench }) => Bench.create(this.stage, (width, height) => this.benchRegion(width, height)))
        .then((bench) => {
          if (this.benchLoading !== loading || this.disposed) {
            bench.dispose();
            return;
          }
          this.bench = bench;
          const section = document.getElementById(BENCH_SECTION);
          if (section) bench.attach(section, this.lang);
          this.scrollDirty = true;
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
