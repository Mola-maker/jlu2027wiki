import { describe, expect, it } from "vitest";
import { LEAD, MOVE, follow, locate, pace, sceneLength, settledAt, smootherstep } from "./timeline";

const spans = { title: 0.7, beat: 1, exit: 0.4 };
const beats = [
  { from: 0, to: 10 },
  { from: 10, to: 56 },
  { from: 56, to: 82 },
];

describe("smootherstep and pace", () => {
  it("runs from 0 to 1 and stays there outside", () => {
    expect(smootherstep(-1)).toBe(0);
    expect(smootherstep(0.5)).toBeCloseTo(0.5, 12);
    expect(smootherstep(2)).toBe(1);
  });

  it("holds still before the lead and after the move", () => {
    expect(pace(0)).toBe(0);
    expect(pace(LEAD)).toBe(0);
    expect(pace(LEAD + MOVE)).toBe(1);
    expect(pace(0.99)).toBe(1);
  });
});

describe("locate", () => {
  it("shows the title over the first frame until the first beat", () => {
    expect(locate(-0.3, beats, spans)).toEqual({ beat: -1, frame: 0, played: 0, title: true });
    expect(locate(0.5, beats, spans)).toMatchObject({ beat: -1, frame: 0, title: true });
  });

  it("plays each beat from its first frame to its last, then holds", () => {
    expect(locate(0.7, beats, spans)).toMatchObject({ beat: 0, frame: 0, title: false });
    expect(locate(1.7, beats, spans)).toMatchObject({ beat: 1, frame: 10 });
    const middle = locate(1.7 + LEAD + MOVE / 2, beats, spans);
    expect(middle.beat).toBe(1);
    expect(middle.frame).toBeCloseTo(33, 6);
    expect(locate(1.7 + 0.9, beats, spans)).toMatchObject({ beat: 1, frame: 56 });
  });

  it("never runs backwards as the scroll goes down", () => {
    let last = -Infinity;
    for (let s = -1; s < sceneLength(beats.length, spans) + 1; s += 0.01) {
      const { frame } = locate(s, beats, spans);
      expect(frame).toBeGreaterThanOrEqual(last - 1e-9);
      last = frame;
    }
  });

  it("drops the caption and holds the last frame once the beats are over", () => {
    expect(locate(3.8, beats, spans)).toEqual({ beat: -1, frame: 82, played: 1, title: false });
  });

  it("measures how much of the scene has played", () => {
    expect(locate(0, beats, spans).played).toBe(0);
    expect(locate((0.7 + 3) / 2, beats, spans).played).toBeCloseTo(0.5, 12);
  });
});

describe("settledAt", () => {
  it("lands inside the beat's hold", () => {
    for (let i = 0; i < beats.length; i++) {
      const place = locate(settledAt(i, spans), beats, spans);
      expect(place.beat).toBe(i);
      expect(place.frame).toBe(beats[i]!.to);
    }
  });
});

describe("follow", () => {
  it("closes most of the gap in one lag and arrives exactly", () => {
    expect(follow(0, 10, 0.25, 0.25)).toBeCloseTo(10 * (1 - Math.exp(-1)), 9);
    let shown = 0;
    for (let i = 0; i < 200; i++) shown = follow(shown, 10, 1 / 60, 0.25);
    expect(shown).toBe(10);
  });
});
