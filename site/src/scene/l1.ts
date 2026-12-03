import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import type { Lang } from "../content/types";
import type { Bench } from "../lab/bench";
import type { Region } from "./fit";
import { Stage } from "./stage";
import { StoryView } from "./story";
import { STAGE } from "./strings";
import { loadFinishes } from "./finish";
import { loadTissue } from "./tissue";

gsap.registerPlugin(ScrollTrigger);

/** A clip plays over at most this many screen heights of scrolling, then holds its last frame. */
const SPAN_SCREENS = 1.5;
/** A section's clip starts when the section's top passes this line of the viewport. */
const START = "top 60%";
/** Seconds the scene takes to catch up with the scroll position. */
const SCRUB = 0.6;
/** The section whose scene is the bench rather than a clip. */
export const BENCH_SECTION = "engineering";
/** Scenes more than this many sections from the current one are released. */
const KEEP_DISTANCE = 2;
/** The narrowest band, in CSS pixels, worth framing a shot in; below it the shot uses the full width. */
const MIN_REGION = 320;

interface Chapter {
  element: HTMLElement;
  clip: string | null;
  proxy: { t: number };
  tween: gsap.core.Tween;
}

/** The storyboard layer: the fixed stage, the story clips, and the bench in section 5. */
export class L1 {
  private chapters: Chapter[] = [];
  /** A shot pinned by the URL for review, which scrolling then leaves alone. */
  private readonly pinned = readPin(window.location.search);
  private bench: Bench | null = null;
  private benchLoading: Promise<void> | null = null;
  private active = Number.NaN;
  /**
   * The chapters' scroll ranges are measured once; the bench panel, inserted later and growing as
   * results come in, would leave every chapter after it starting too early.
   */
  private readonly resized = new ResizeObserver(() => ScrollTrigger.refresh());

  private constructor(
    private readonly stage: Stage,
    private readonly story: StoryView,
    private lang: Lang,
  ) {
    story.regionFor = storyRegion;
    stage.onTick = () => this.tick();
  }

  static async start(base: string, lang: Lang, onFallback: (reason: string) => void): Promise<L1> {
    const stage = new Stage(onFallback);
    stage.tag.textContent = STAGE.loading[lang];
    try {
      const tissue = loadTissue(base, stage.renderer);
      const finishes = loadFinishes(base, stage.renderer);
      const story = await StoryView.load(`${base}models/story.glb`, stage.environment, tissue, finishes, stage.overlay, lang);
      const l1 = new L1(stage, story, lang);
      l1.bind(lang);
      stage.setView(story);
      stage.start();
      return l1;
    } catch (error) {
      stage.dispose();
      throw error;
    }
  }

  /** Attaches to the page's sections; call again after the page is rendered anew, as on a language switch. */
  bind(lang: Lang): void {
    this.lang = lang;
    for (const chapter of this.chapters) chapter.tween.kill();
    this.story.setLang(lang);
    this.stage.tag.textContent = STAGE.notToScale[lang];
    this.chapters = [...document.querySelectorAll<HTMLElement>("section.chapter")].map((element) => {
      const clip = `s${element.dataset.order}`;
      const proxy = { t: 0 };
      const tween = gsap.to(proxy, {
        t: 1,
        ease: "none",
        onUpdate: () => this.stage.invalidate(),
        scrollTrigger: {
          trigger: element,
          start: START,
          end: () => `+=${Math.min(element.offsetHeight, SPAN_SCREENS * window.innerHeight)}`,
          scrub: SCRUB,
          invalidateOnRefresh: true,
        },
      });
      return { element, clip: this.story.clipNames.includes(clip) ? clip : null, proxy, tween };
    });
    ScrollTrigger.refresh();
    const section = document.getElementById(BENCH_SECTION);
    this.resized.disconnect();
    if (section) this.resized.observe(section);
    if (this.bench && section) this.bench.attach(section, lang);
    this.active = Number.NaN;
    this.stage.invalidate();
  }

  dispose(): void {
    document.documentElement.classList.remove("l1-bench", "l1-clean");
    this.resized.disconnect();
    for (const chapter of this.chapters) chapter.tween.kill();
    this.chapters = [];
    this.benchLoading = null;
    this.bench?.dispose();
    this.bench = null;
    this.story.dispose();
    this.stage.dispose();
  }

  private currentIndex(): number {
    const y = window.scrollY;
    let index = -1;
    this.chapters.forEach((chapter, i) => {
      const trigger = chapter.tween.scrollTrigger;
      if (trigger && y >= trigger.start) index = i;
    });
    return index;
  }

  private tick(): void {
    if (this.pinned) {
      this.story.setShot(this.pinned.clip, this.pinned.progress);
      this.stage.setView(this.story);
      return;
    }
    const index = this.currentIndex();
    if (index !== this.active) {
      if (!Number.isNaN(this.active)) this.stage.dip();
      this.active = index;
      this.manageBench(index);
    }
    const chapter = this.chapters[index];
    const onBench = chapter?.element.id === BENCH_SECTION && this.bench !== null;
    // The bench is drawn to scale, so the "not to scale" tag does not apply to it.
    this.stage.tag.hidden = onBench;
    document.documentElement.classList.toggle("l1-bench", onBench);
    if (onBench) {
      this.stage.setView(this.bench!.view);
      return;
    }
    if (chapter?.element.id === BENCH_SECTION) {
      this.story.setShot("s4", 1);
    } else if (!chapter) {
      this.story.setShot("s1", 0);
    } else if (chapter.clip) {
      this.story.setShot(chapter.clip, chapter.proxy.t);
    }
    this.stage.setView(this.story);
  }

  private manageBench(index: number): void {
    const benchIndex = this.chapters.findIndex((c) => c.element.id === BENCH_SECTION);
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
 * Reads `?shot=s2:0.4`, which holds the storyboard on clip s2 at 40 %, for reviewing camera and
 * light; `&chrome=off` hides the page over it.
 */
function readPin(search: string): { clip: string; progress: number } | null {
  const params = new URLSearchParams(search);
  const [clip, progress] = (params.get("shot") ?? "").split(":");
  if (!clip) return null;
  if (params.get("chrome") === "off") document.documentElement.classList.add("l1-clean");
  return { clip, progress: Number(progress ?? 0) || 0 };
}

/** Left of section 5's column, which sits on the right while the bench is on screen. */
function benchRegion(width: number): Region {
  const column = document.getElementById(BENCH_SECTION)?.getBoundingClientRect();
  const right = column ? column.left - 24 : width;
  return right >= MIN_REGION ? { left: 0, right } : { left: 0, right: width };
}

/** The band right of the text column and left of the section nav. */
function storyRegion(width: number): Region {
  const column = document.querySelector("main .chapter")?.getBoundingClientRect();
  const nav = document.querySelector(".progress")?.getBoundingClientRect();
  const left = column ? column.right + 24 : 0;
  const right = nav && nav.left > left ? nav.left - 16 : width;
  return right - left >= MIN_REGION ? { left, right } : { left: 0, right: width };
}
