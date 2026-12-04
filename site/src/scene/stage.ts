import {
  NeutralToneMapping,
  PCFShadowMap,
  PMREMGenerator,
  SRGBColorSpace,
  WebGLRenderer,
  type PerspectiveCamera,
  type Scene,
  type Texture,
} from "three";
import type { QualityProfile } from "./capability";
import { fitToRegion, type Region } from "./fit";
import { Governor, type Tier } from "./governor";
import { disposeTree, studioScene } from "./look";

/** Something the stage can draw: the storyboard or the bench. */
export interface View {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  /** The vertical field of view (degrees) and aspect the shots were framed for. */
  readonly designFov: number;
  readonly designAspect: number;
  /** Advances by `dt` seconds; returns true when the picture changed. */
  update(dt: number): boolean;
  /** The band of the canvas the subject should fill. */
  region(width: number, height: number): Region;
  /** Draws the view, when it takes more than one pass; the stage has set up the camera. */
  render?(renderer: WebGLRenderer): void;
  /** Places HTML overlays after a render. */
  afterRender?(width: number, height: number, region: Region): void;
  setTier(tier: Tier): void;
  /** Called when another view takes the stage; overlays the view placed should go. */
  onHide?(): void;
  dispose(): void;
}

export interface StageOptions {
  container?: HTMLElement | null;
  profile?: QualityProfile;
  onRestore?: () => void;
}

/**
 * A canvas and its renderer, shared by every view. By default the canvas is fixed behind the text
 * and fills the window; given a `container`, it fills that element instead, for the bench on L0.
 */
export class Stage {
  readonly canvas: HTMLCanvasElement;
  readonly overlay: HTMLDivElement;
  /** The "illustrative, not to scale" tag; it sits in the bottom-left corner of the view's region. */
  readonly tag: HTMLParagraphElement;
  readonly renderer: WebGLRenderer;
  readonly environment: Texture;
  readonly governor = new Governor();
  readonly profile: QualityProfile;
  private readonly container: HTMLElement | null;
  private readonly onRestore?: () => void;
  private readonly maxPixelRatio: number;
  private view: View | null = null;
  private dirty = true;
  private frame = 0;
  private scheduled = false;
  private last = 0;
  private lastRendered = false;
  private running = false;
  private contextLost = false;
  private disposed = false;
  private restoreTimer = 0;
  private debug: HTMLElement | null = null;
  private lastTagLeft = Number.NaN;
  private lastStageX = Number.NaN;
  private lastStageY = Number.NaN;
  private lastTagBottom = Number.NaN;
  /** In development, `?tier=hold` keeps full quality however slow the frames, for reviewing shots in a software renderer. */
  private readonly holdTier = import.meta.env.DEV && new URLSearchParams(window.location.search).get("tier") === "hold";
  private readonly resizeObserver: ResizeObserver;
  /** Called before each animation frame; return true while the controller has ongoing motion/easing. */
  onTick: (() => boolean | void) | null = null;

  constructor(
    private readonly onFallback: (reason: string) => void,
    options: StageOptions = {},
  ) {
    this.container = options.container ?? null;
    this.profile = options.profile ?? "full";
    this.onRestore = options.onRestore;
    const lite = this.profile === "lite";
    // Keep 1.25x DPR + MSAA on mobile so edges and textures stay crisp (~31% fewer pixels than 1.5x),
    // while skipping the second full-scene shadow pass + multi-tap PCF lookup.
    this.maxPixelRatio = lite ? 1.25 : 2;
    const container = this.container;

    this.canvas = document.createElement("canvas");
    this.canvas.className = container ? "stage stage-inline" : "stage";
    this.canvas.setAttribute("aria-hidden", "true");
    this.overlay = document.createElement("div");
    this.overlay.className = container ? "stage-overlay stage-inline" : "stage-overlay";
    this.overlay.setAttribute("aria-hidden", "true");
    this.tag = document.createElement("p");
    this.tag.className = "stage-tag";
    this.overlay.append(this.tag);
    if (container) container.append(this.canvas, this.overlay);
    else document.body.prepend(this.canvas, this.overlay);

    // The canvas is transparent: the pool of light behind the subject is a CSS gradient under it,
    // centred on the view's region (see --stage-x / --stage-y in styles.css), which costs no fill rate.
    this.renderer = new WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.outputColorSpace = SRGBColorSpace;
    // Neutral keeps the skin's hue and saturation and only rolls off the highlights.
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.toneMappingExposure = 1;
    this.renderer.shadowMap.enabled = !lite;
    if (!lite) this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.setClearColor(0x000000, 0);
    // The storyboard dissolves and fills needles with clipping planes on their own materials.
    this.renderer.localClippingEnabled = true;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.maxPixelRatio));
    // A view can draw a frame in several passes; the debug panel counts them all (see tick).
    this.renderer.info.autoReset = false;

    const pmrem = new PMREMGenerator(this.renderer);
    const studio = studioScene(lite);
    this.environment = pmrem.fromScene(studio, 0.03).texture;
    disposeTree(studio);
    pmrem.dispose();

    this.canvas.addEventListener("webglcontextlost", this.onContextLost);
    this.canvas.addEventListener("webglcontextrestored", this.onContextRestored);
    document.addEventListener("visibilitychange", this.onVisibility);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container ?? document.documentElement);
    this.resize();

    if (import.meta.env.DEV) window.addEventListener("keydown", this.toggleDebug);
  }

  setView(view: View | null): void {
    if (view === this.view) return;
    this.view?.onHide?.();
    this.view = view;
    view?.setTier(this.governor.name);
    this.dirty = true;
    this.canvas.classList.toggle("stage-empty", view === null);
    this.requestFrame();
  }

  get currentView(): View | null {
    return this.view;
  }

  invalidate(): void {
    this.dirty = true;
    this.requestFrame();
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    this.requestFrame();
  }

  stop(): void {
    this.running = false;
    this.scheduled = false;
    cancelAnimationFrame(this.frame);
  }

  private requestFrame(): void {
    if (!this.running || this.contextLost || this.scheduled || this.disposed) return;
    this.scheduled = true;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  /** Briefly dims the canvas, to soften a cut between shots. */
  dip(): void {
    this.canvas.animate([{ opacity: 0.25 }, { opacity: 1 }], { duration: 380, easing: "ease-out" });
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.restoreTimer);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.canvas.removeEventListener("webglcontextlost", this.onContextLost);
    this.canvas.removeEventListener("webglcontextrestored", this.onContextRestored);
    this.stop();
    this.resizeObserver.disconnect();
    window.removeEventListener("keydown", this.toggleDebug);
    this.view?.dispose();
    this.environment.dispose();
    this.renderer.dispose();
    this.canvas.remove();
    this.overlay.remove();
    this.debug?.remove();
    if (!this.container) {
      document.body.style.removeProperty("--stage-x");
      document.body.style.removeProperty("--stage-y");
      document.body.style.removeProperty("--stage-tag-bottom");
    }
  }

  /** The drawing size in CSS pixels. */
  get size(): { width: number; height: number } {
    if (this.container) return { width: this.container.clientWidth, height: this.container.clientHeight };
    return { width: window.innerWidth, height: window.innerHeight };
  }

  private resize(): void {
    const { width, height } = this.size;
    this.renderer.setSize(width, height, false);
    this.dirty = true;
    this.requestFrame();
  }

  private applyTier(tier: Tier): void {
    // Lite already starts without shadows; skip the no-op "noShadows" step straight to "low".
    if (tier === "noShadows" && this.profile === "lite" && this.governor.tier === 2) {
      this.governor.tier = 3;
      tier = this.governor.name;
    }
    if (tier === "pixelRatio1") this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1));
    if (tier === "noShadows") this.renderer.shadowMap.enabled = false;
    this.view?.setTier(tier);
    this.resize();
  }

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    if (this.disposed) return;
    this.contextLost = true;
    this.stop();
    this.governor.reset();
    this.lastRendered = false;
    if (!document.hidden) this.armRestoreTimeout();
  };

  private readonly onContextRestored = (): void => {
    if (this.disposed) return;
    this.contextLost = false;
    clearTimeout(this.restoreTimer);
    if (this.onRestore) {
      this.onRestore();
    } else {
      this.dirty = true;
      this.start();
    }
  };

  private readonly onVisibility = (): void => {
    if (this.disposed) return;
    if (this.contextLost) {
      if (document.hidden) clearTimeout(this.restoreTimer);
      else this.armRestoreTimeout();
      return;
    }
    if (!document.hidden && this.dirty) this.requestFrame();
  };

  private armRestoreTimeout(): void {
    clearTimeout(this.restoreTimer);
    this.restoreTimer = window.setTimeout(() => {
      if (this.contextLost && !document.hidden && !this.disposed) {
        this.onFallback("context lost");
      }
    }, 8000);
  }

  private readonly tick = (now: number): void => {
    this.scheduled = false;
    if (!this.running || this.contextLost) return;
    const dt = Math.min(0.1, Math.max(0, (now - this.last) / 1000));
    const frameMs = now - this.last;
    this.last = now;
    if (document.hidden) {
      this.lastRendered = false;
      return;
    }
    const keepGoing = this.onTick?.() === true;
    const view = this.view;
    if (!view) {
      this.lastRendered = false;
      if (keepGoing) this.scheduleNext();
      return;
    }
    const changed = view.update(dt);
    if (!changed && !this.dirty) {
      this.lastRendered = false;
      this.governor.reset();
      this.updateDebug();
      if (keepGoing) this.scheduleNext();
      return;
    }
    this.dirty = false;
    const { width, height } = this.size;
    if (width === 0 || height === 0) {
      if (keepGoing) this.scheduleNext();
      return;
    }
    const region = view.region(width, height);
    const fit = fitToRegion(view.designFov, view.designAspect, width, height, region);
    const camera = view.camera;
    camera.fov = fit.fov;
    camera.aspect = fit.aspect;
    camera.setViewOffset(fit.fullWidth, fit.fullHeight, fit.offsetX, fit.offsetY, fit.width, fit.height);
    this.renderer.info.reset();
    if (view.render) view.render(this.renderer);
    else this.renderer.render(view.scene, camera);
    view.afterRender?.(width, height, region);

    // Only write CSS layout properties when the region actually changes; writing to document.body
    // every frame forces a full-document style recalculation on iOS WebKit during scroll.
    const top = region.top ?? 0;
    const bottom = region.bottom ?? height;
    const tagLeft = Math.round(region.left);
    const stageX = Math.round((region.left + region.right) / 2);
    const stageY = Math.round((top + bottom) / 2);
    const tagBottom = Math.max(0, Math.round(height - bottom));
    if (tagLeft !== this.lastTagLeft) {
      this.lastTagLeft = tagLeft;
      this.tag.style.transform = `translateX(${tagLeft}px)`;
    }
    const target = this.container ?? document.body;
    if (stageX !== this.lastStageX) {
      this.lastStageX = stageX;
      target.style.setProperty("--stage-x", `${stageX}px`);
    }
    if (stageY !== this.lastStageY) {
      this.lastStageY = stageY;
      target.style.setProperty("--stage-y", `${stageY}px`);
    }
    if (tagBottom !== this.lastTagBottom) {
      this.lastTagBottom = tagBottom;
      target.style.setProperty("--stage-tag-bottom", `${tagBottom}px`);
    }

    // Only consecutive rendered frames say anything about the frame rate.
    if (this.lastRendered) {
      const step = this.governor.sample(frameMs, now);
      if (step && !this.holdTier) this.applyTier(step);
    }
    this.lastRendered = true;
    this.updateDebug();
    if (changed || this.dirty || keepGoing) this.scheduleNext();
  };

  private scheduleNext(): void {
    if (!this.running || this.contextLost || this.scheduled || this.disposed) return;
    this.scheduled = true;
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly toggleDebug = (event: KeyboardEvent): void => {
    if (event.key !== "`") return;
    if (this.debug) {
      this.debug.remove();
      this.debug = null;
      return;
    }
    this.debug = document.createElement("pre");
    this.debug.className = "stage-debug";
    document.body.append(this.debug);
    this.updateDebug();
  };

  private updateDebug(): void {
    if (!this.debug) return;
    const info = this.renderer.info.render;
    const fps = this.governor.fps;
    this.debug.textContent = [
      `fps       ${fps === null ? "idle" : fps.toFixed(0)}`,
      `calls     ${info.calls}`,
      `triangles ${info.triangles}`,
      `tier      ${this.governor.name}`,
      `ratio     ${this.renderer.getPixelRatio()}`,
    ].join("\n");
  }
}
