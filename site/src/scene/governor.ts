/**
 * Quality tiers, best first. Each step down gives up one thing without ever leaving 3D:
 * full → pixel ratio 1 → no shadows → reduced detail (wrinkles as normals / half micro density).
 */
export const TIERS = ["full", "pixelRatio1", "noShadows", "low"] as const;
export type Tier = (typeof TIERS)[number];

export interface GovernorOptions {
  /** Frame rate below which the governor counts toward stepping down. */
  minFps: number;
  /** How long, in ms, the rate must stay below `minFps` before a step down. */
  holdMs: number;
  /** Frames longer than this, in ms, are hitches or a background tab; they restart the count. */
  maxFrameMs: number;
}

export const DEFAULT_GOVERNOR: GovernorOptions = { minFps: 24, holdMs: 3000, maxFrameMs: 250 };

/** Steps the 3D quality down when the frame rate stays below the floor; never steps back up and never exits 3D. */
export class Governor {
  tier = 0;
  private average: number | null = null;
  private belowSince: number | null = null;

  constructor(private readonly options: GovernorOptions = DEFAULT_GOVERNOR) {}

  get name(): Tier {
    return TIERS[this.tier]!;
  }

  /** The smoothed frame rate, or null before the first frame. */
  get fps(): number | null {
    return this.average === null ? null : 1000 / this.average;
  }

  /**
   * Records one rendered frame that took `frameMs` and ended at `now` (both ms).
   * Returns the new tier when this frame causes a step down, otherwise null.
   */
  sample(frameMs: number, now: number): Tier | null {
    if (!(frameMs > 0) || frameMs > this.options.maxFrameMs) {
      this.reset();
      return null;
    }
    // An exponential average over roughly the last 20 frames.
    this.average = this.average === null ? frameMs : this.average + (frameMs - this.average) * 0.05;
    if (1000 / this.average >= this.options.minFps) {
      this.belowSince = null;
      return null;
    }
    this.belowSince ??= now;
    if (now - this.belowSince < this.options.holdMs || this.tier >= TIERS.length - 1) return null;
    this.tier += 1;
    this.reset();
    return this.name;
  }

  /** Forgets the measurements, for example after a pause in rendering. */
  reset(): void {
    this.average = null;
    this.belowSince = null;
  }
}
