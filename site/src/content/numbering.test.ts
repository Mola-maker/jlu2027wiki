import { describe, expect, it } from "vitest";
import { citesRelayedSource, numberSources } from "./numbering";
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

describe("citesRelayedSource", () => {
  it("is true when a cited source is relayed and unverified", () => {
    expect(citesRelayedSource(content, ["paper"])).toBe(true);
    expect(citesRelayedSource(content, ["intro#p2"])).toBe(false);
  });
});
