import { describe, expect, it } from "vitest";
import { blocksInReadingOrder, citesRelayedSource, citesUncheckedSource, numberSources } from "./numbering";
import type { Content } from "./types";

const content: Content = {
  sections: [
    {
      id: "a",
      order: 1,
      nav: { zh: "甲", en: "A" },
      title: { zh: "甲", en: "A" },
      blocks: [
        { id: "b1", kind: "research", sources: ["paper"], zh: "一", en: "one" },
        { id: "b2", kind: "background", sources: ["intro#p3", "paper"], zh: "二", en: "two" },
      ],
      beats: [{ id: "t1", kind: "research", caption: { zh: "看", en: "Look" }, blocks: ["b1", "b2"] }],
    },
  ],
  sources: [
    { id: "intro", type: "text", cite: "Intro", verified: true },
    { id: "paper", type: "text", cite: "Paper", via: "intro", verified: false },
  ],
  glossary: [],
};

describe("numberSources", () => {
  it("numbers sources in order of first citation", () => {
    expect([...numberSources(content)]).toEqual([
      ["paper", 1],
      ["intro", 2],
    ]);
  });
});

describe("blocksInReadingOrder", () => {
  it("follows the beats, puts details after the body and untold blocks last", () => {
    const section = {
      ...content.sections[0]!,
      blocks: [...content.sections[0]!.blocks, { id: "fig", kind: "demo" as const, role: "figure" as const, zh: "图", en: "fig" }],
      beats: [
        { id: "t1", kind: "demo" as const, caption: { zh: "看", en: "Look" }, blocks: ["b2"], more: ["b1"] },
      ],
    };
    expect(blocksInReadingOrder(section).map((b) => b.id)).toEqual(["b2", "b1", "fig"]);
  });
});

describe("citesRelayedSource", () => {
  it("is true when a cited source is relayed and unverified", () => {
    expect(citesRelayedSource(content, ["paper"])).toBe(true);
    expect(citesRelayedSource(content, ["intro#p2"])).toBe(false);
  });
});

describe("citesUncheckedSource", () => {
  it("is true only for an unverified source that is not relayed", () => {
    const withSearch: Content = { ...content, sources: [...content.sources, { id: "found", type: "text", cite: "Found", verified: false }] };
    expect(citesUncheckedSource(withSearch, ["found"])).toBe(true);
    expect(citesUncheckedSource(withSearch, ["paper"])).toBe(false);
    expect(citesUncheckedSource(withSearch, ["intro"])).toBe(false);
  });
});
