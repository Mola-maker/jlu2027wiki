import { describe, expect, it } from "vitest";
import { deliveryAt, deliveryConstants, deliveryDuration } from "./delivery";

const c = { dissolvingMinutes: 10, coatingMinutes: 2, coatingEfficiency: 0.8, hollowFlow: 60, channelMinutes: 30 };

describe("deliveryAt", () => {
  it("dissolves the needle linearly over its dissolving time", () => {
    expect(deliveryAt("dissolving", 5, c).progress).toBeCloseTo(0.5, 12);
    expect(deliveryAt("dissolving", 20, c).delivered).toBe(1);
  });

  it("releases the coating to its efficiency", () => {
    expect(deliveryAt("coated", 0, c).delivered).toBe(0);
    expect(deliveryAt("coated", 2, c).delivered).toBeCloseTo(0.8, 12);
  });

  it("infuses at the steady flow rate through a hollow needle", () => {
    expect(deliveryAt("hollow", 30, c).volume).toBeCloseTo(30, 12);
  });

  it("lets the channels of a solid needle close after a while", () => {
    expect(deliveryAt("solid", 0, c).progress).toBe(1);
    expect(deliveryAt("solid", 15, c).progress).toBeCloseTo(0.5, 12);
    expect(deliveryAt("solid", 45, c).progress).toBe(0);
  });

  it("rejects negative time", () => {
    expect(() => deliveryAt("solid", -1, c)).toThrow(RangeError);
  });
});

describe("deliveryDuration", () => {
  it("reads the constants from params.json", () => {
    const k = deliveryConstants();
    expect(deliveryDuration("dissolving", k)).toBe(k.dissolvingMinutes);
    expect(deliveryDuration("hollow", k)).toBe(60);
  });
});
