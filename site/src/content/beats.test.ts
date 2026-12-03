import { describe, expect, it } from "vitest";
import { parseCues, parseLabelSpec, stripCues } from "./beats";

describe("parseCues", () => {
  it("splits marked words from the plain text around them", () => {
    expect(parseCues("药物停在[角质层](sc)上方。")).toEqual([{ text: "药物停在" }, { text: "角质层", cue: "sc" }, { text: "上方。" }]);
  });

  it("reads several cues and keys with dashes", () => {
    expect(parseCues("[a](x)[b c](idea-sensing)")).toEqual([
      { text: "a", cue: "x" },
      { text: "b c", cue: "idea-sensing" },
    ]);
  });

  it("leaves brackets that are not cues alone", () => {
    expect(parseCues("8 × 8 [note] (x)")).toEqual([{ text: "8 × 8 [note] (x)" }]);
  });
});

describe("stripCues", () => {
  it("keeps the words and drops the marks", () => {
    expect(stripCues("A [solid microneedle](solid) first")).toBe("A solid microneedle first");
  });
});

describe("parseLabelSpec", () => {
  it("reads a key alone or with the frame it waits for", () => {
    expect(parseLabelSpec("sc")).toEqual({ key: "sc" });
    expect(parseLabelSpec("channel@26")).toEqual({ key: "channel", from: 26 });
    expect(parseLabelSpec("idea-sensing@60.5")).toEqual({ key: "idea-sensing", from: 60.5 });
  });

  it("rejects anything else", () => {
    expect(parseLabelSpec("")).toBeNull();
    expect(parseLabelSpec("sc@")).toBeNull();
    expect(parseLabelSpec("@3")).toBeNull();
    expect(parseLabelSpec("a b")).toBeNull();
  });
});
