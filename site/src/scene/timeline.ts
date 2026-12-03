/**
 * Where scrolling puts the storyboard. A scene's scrolling is a title, then one span per beat, then
 * a short exit. Within a beat the clip moves over the first part of the span and holds over the
 * rest, so every beat ends on a still frame the reader can look at while reading its caption.
 */

/** Scroll lengths in screen heights. */
export interface Spans {
  title: number;
  beat: number;
  exit: number;
}

/** The clip frames a beat plays. */
export interface BeatFrames {
  from: number;
  to: number;
}

export interface Place {
  /** The beat on screen, or −1 while the title shows and after the last beat has finished. */
  beat: number;
  /** The clip frame the scroll position asks for. */
  frame: number;
  /** How much of the scene has played, 0 to 1. */
  played: number;
  /** Whether the chapter title shows. */
  title: boolean;
}

/** Share of a beat's span scrolled before the clip starts to move: the caption comes in first. */
export const LEAD = 0.05;
/** Share of a beat's span the move takes; the rest is a hold. */
export const MOVE = 0.7;

/** Eases in and out with zero speed and acceleration at both ends. */
export function smootherstep(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * t * (t * (6 * t - 15) + 10);
}

/** How far through its move a beat is when `u` of its span has been scrolled. */
export function pace(u: number): number {
  return smootherstep((u - LEAD) / MOVE);
}

/** The scene's total scrolling, in screens, before its frame leaves the window. */
export function sceneLength(beats: number, spans: Spans): number {
  return spans.title + beats * spans.beat + spans.exit;
}

/** Where `scrolled` screens into a scene puts it. Negative values are before the scene has arrived. */
export function locate(scrolled: number, beats: readonly BeatFrames[], spans: Spans): Place {
  if (beats.length === 0) return { beat: -1, frame: 0, played: 0, title: true };
  const playing = beats.length * spans.beat;
  const into = scrolled - spans.title;
  const played = Math.min(1, Math.max(0, scrolled / (spans.title + playing)));
  if (into < 0) return { beat: -1, frame: beats[0]!.from, played, title: true };
  if (into >= playing) return { beat: -1, frame: beats.at(-1)!.to, played, title: false };
  const index = Math.min(beats.length - 1, Math.floor(into / spans.beat));
  const u = (into - index * spans.beat) / spans.beat;
  const { from, to } = beats[index]!;
  return { beat: index, frame: from + (to - from) * pace(u), played, title: false };
}

/** Screens into a scene at which beat `index` has finished its move, for jumping straight to it. */
export function settledAt(index: number, spans: Spans): number {
  return spans.title + (index + (LEAD + MOVE + 1) / 2) * spans.beat;
}

/**
 * Moves a shown frame towards the frame asked for, at the speed of a camera operator following
 * the scroll: `lag` seconds to cover about two thirds of the way.
 */
export function follow(shown: number, wanted: number, dt: number, lag: number): number {
  const next = wanted + (shown - wanted) * Math.exp(-dt / lag);
  return Math.abs(next - wanted) < 1e-3 ? wanted : next;
}
