import { describe, expect, it } from "vitest";
import { loadContent } from "../../scripts/load-content";
import type { Block, Content, Section } from "./types";
import { validateContent } from "./validate";

function needle(id: string, needle: Block["needle"], extra: Partial<Block> = {}): Block {
  return { id, kind: "background", role: "needle-type", needle, sources: ["intro"], zh: "针", en: "needle", ...extra };
}

function section(order: number, id: string, blocks: Block[]): Section {
  return { id, order, nav: { zh: "节", en: "Part" }, title: { zh: "标题", en: "Title" }, blocks };
}

function minimal(overrides: { principle?: Block[]; extra?: Block[]; glossary?: Content["glossary"] } = {}): Content {
  const principle = overrides.principle ?? [
    needle("n1", "solid"),
    needle("n2", "coated"),
    needle("n3", "dissolving"),
    needle("n4", "hollow"),
  ];
  const plain: Block = { id: "b1", kind: "background", sources: ["intro#p2"], zh: "正文", en: "Text" };
  return {
    sections: [
      section(1, "a", [plain, ...(overrides.extra ?? [])]),
      section(2, "b", [{ ...plain, id: "b2" }]),
      section(3, "principle", principle),
      section(4, "d", [{ ...plain, id: "b4" }]),
      section(5, "e", [{ ...plain, id: "b5" }]),
      section(6, "f", [{ ...plain, id: "b6" }]),
    ],
    sources: [{ id: "intro", type: "text", cite: "Intro", verified: true }],
    glossary: overrides.glossary ?? [],
  };
}

describe("validateContent", () => {
  it("accepts minimal valid content", () => {
    expect(validateContent(minimal())).toEqual({ errors: [], warnings: [] });
  });

  it("accepts the site's real content", () => {
    expect(validateContent(loadContent()).errors).toEqual([]);
  });

  it("rejects an unknown kind", () => {
    const report = validateContent(minimal({ extra: [{ id: "x", kind: "fact" as Block["kind"], zh: "a", en: "b" }] }));
    expect(report.errors).toContain('block x: unknown kind "fact"');
  });

  it("requires a source for research blocks", () => {
    const report = validateContent(minimal({ extra: [{ id: "x", kind: "research", zh: "a", en: "b" }] }));
    expect(report.errors).toContain("block x: kind research needs at least one source");
  });

  it("rejects a source missing from the source list", () => {
    const report = validateContent(minimal({ extra: [{ id: "x", kind: "demo", sources: ["nope"], zh: "a", en: "b" }] }));
    expect(report.errors).toContain('block x: source "nope" is not in sources.yaml');
  });

  it("rejects an unreferenced source", () => {
    const content = minimal();
    content.sources.push({ id: "spare", type: "text", cite: "Spare", verified: true });
    expect(validateContent(content).errors).toContain("source spare: not referenced by any block");
  });

  it("rejects an empty translation", () => {
    const report = validateContent(minimal({ extra: [{ id: "x", kind: "demo", zh: "示意", en: " " }] }));
    expect(report.errors).toContain("block x: en is empty");
  });

  it("requires the English term when the Chinese text uses a glossary term", () => {
    const glossary = [{ zh: "角质层", en: ["stratum corneum"] }];
    const extra: Block[] = [{ id: "x", kind: "demo", zh: "角质层很薄", en: "The outer layer is thin" }];
    expect(validateContent(minimal({ extra, glossary })).errors).toContain(
      'block x: zh uses "角质层" but en has none of: stratum corneum',
    );
  });

  it("requires exactly the four needle types in the principle section", () => {
    const principle = [needle("n1", "solid"), needle("n2", "coated"), needle("n3", "dissolving")];
    const report = validateContent(minimal({ principle }));
    expect(report.errors[0]).toMatch(/needle-type blocks must be exactly solid, coated, dissolving, hollow/);
  });

  it("rejects hydrogel listed as a needle type", () => {
    const principle = [
      needle("n1", "solid"),
      needle("n2", "coated"),
      needle("n3", "dissolving", { zh: "水凝胶微针" }),
      needle("n4", "hollow"),
    ];
    expect(validateContent(minimal({ principle })).errors).toContain(
      "block n3: hydrogel must not be listed as a needle type",
    );
  });

  it("requires the not-to-scale note on figure captions", () => {
    const extra: Block[] = [{ id: "fig", kind: "demo", role: "figure", zh: "示意，未按比例。剖面", en: "A cross-section" }];
    expect(validateContent(minimal({ extra })).errors).toContain(
      'block fig: en caption must include "Illustrative, not to scale"',
    );
  });

  it("warns about unverified sources without failing", () => {
    const content = minimal();
    content.sources.push({ id: "paper", type: "text", cite: "Paper", via: "intro", verified: false });
    content.sections[0]!.blocks[0]!.sources = ["intro", "paper"];
    const report = validateContent(content);
    expect(report.errors).toEqual([]);
    expect(report.warnings).toEqual(["source paper is not verified against the original (relayed by intro)"]);
  });
});
