import { describe, expect, it } from "vitest";
import { spreadLabels } from "./labels";

describe("spreadLabels", () => {
  it("leaves labels that do not touch where they are", () => {
    expect(spreadLabels([
      { x: 0, y: 10, width: 50, height: 20 },
      { x: 100, y: 12, width: 50, height: 20 },
      { x: 0, y: 60, width: 50, height: 20 },
    ])).toEqual([10, 12, 60]);
  });

  it("stacks labels whose anchors crowd together, in screen order", () => {
    const ys = spreadLabels(
      [
        { x: 10, y: 30, width: 80, height: 20 },
        { x: 0, y: 25, width: 80, height: 20 },
        { x: 20, y: 28, width: 80, height: 20 },
      ],
      4,
    );
    expect(ys).toEqual([73, 25, 49]);
  });

  it("never moves a label above its anchor", () => {
    const boxes = Array.from({ length: 8 }, (_, i) => ({ x: (i * 7) % 30, y: 100 - i * 3, width: 60, height: 18 }));
    const ys = spreadLabels(boxes);
    ys.forEach((y, i) => expect(y).toBeGreaterThanOrEqual(boxes[i]!.y));
    for (let a = 0; a < ys.length; a++)
      for (let b = a + 1; b < ys.length; b++) expect(Math.abs(ys[a]! - ys[b]!)).toBeGreaterThanOrEqual(18);
  });
});
