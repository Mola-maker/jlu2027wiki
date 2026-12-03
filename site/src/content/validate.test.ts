import { describe, expect, it } from "vitest";
import { loadContent } from "../../scripts/load-content";
import type { Beat, Block, Content, Section } from "./types";
import { validateContent } from "./validate";

function needle(id: string, needle: Block["needle"], extra: Partial<Block> = {}): Block {
  return { id, kind: "background", role: "needle-type", needle, sources: ["intro"], zh: "针", en: "needle", ...extra };
}

/** One beat that tells every block but the figures, unless the test gives its own beats. */
function section(order: number, id: string, blocks: Block[], beats?: Beat[]): Section {
  const told = blocks.filter((b) => b.role !== "figure").map((b) => b.id);
  return {
    id,
    order,
    nav: { zh: "节", en: "Part" },
    title: { zh: "标题", en: "Title" },
    blocks,
    beats: beats ?? [{ id: `${id}-beat`, kind: "demo", caption: { zh: "看", en: "Look" }, blocks: told }],
  };
}

function withBeats(beats: Beat[], blocks?: Block[]): Content {
  const content = minimal();
  const first = content.sections[0]!;
  content.sections[0] = section(first.order, first.id, blocks ?? first.blocks, beats);
  return content;
}

const look = (id: string, extra: Partial<Beat> = {}): Beat => ({ id, kind: "demo", caption: { zh: "看", en: "Look" }, ...extra });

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

  it("requires every block but the figures in exactly one beat", () => {
    const blocks: Block[] = [
      { id: "b1", kind: "background", sources: ["intro"], zh: "正文", en: "Text" },
      { id: "fig", kind: "demo", role: "figure", zh: "示意，未按比例。", en: "Illustrative, not to scale." },
    ];
    expect(validateContent(withBeats([look("x")], blocks)).errors).toContain("block b1: must be in exactly one beat; found 0");
    expect(validateContent(withBeats([look("x", { blocks: ["b1"] }), look("y", { more: ["b1"] })], blocks)).errors).toContain(
      "block b1: must be in exactly one beat; found 2",
    );
    expect(validateContent(withBeats([look("x", { blocks: ["b1", "fig"] })], blocks)).errors).toContain(
      "block fig: figures are not told in beats",
    );
  });

  it("rejects a beat that tells another section's block", () => {
    const report = validateContent(withBeats([look("x", { blocks: ["b1", "b2"] })]));
    expect(report.errors).toContain("beat x: block b2 is not in section a");
  });

  it("requires caption cues to be labels of the beat, in both languages", () => {
    const caption = { zh: "看[角质层](sc)", en: "See the [stratum corneum](sc)" };
    expect(validateContent(withBeats([look("x", { blocks: ["b1"], caption })])).errors).toContain(
      'beat x: caption marks "sc", which is not one of the beat\'s labels',
    );
    expect(validateContent(withBeats([look("x", { blocks: ["b1"], caption, labels: ["sc@4"], frames: [0, 10] })])).errors).toEqual([]);
    const lopsided = { zh: "看[角质层](sc)", en: "See the stratum corneum" };
    expect(validateContent(withBeats([look("x", { blocks: ["b1"], caption: lopsided, labels: ["sc"] })])).errors).toContain(
      "beat x: zh and en captions mark different labels",
    );
  });

  it("checks glossary terms in captions without the cue marks", () => {
    const glossary = [{ zh: "角质层", en: ["stratum corneum"] }];
    const content = withBeats([look("x", { blocks: ["b1"], caption: { zh: "[角质层](sc)", en: "[the top layer](sc)" }, labels: ["sc"] })]);
    content.glossary = glossary;
    expect(validateContent(content).errors).toContain('beat x: zh uses "角质层" but en has none of: stratum corneum');
  });

  it("requires beats' frames to follow on from each other", () => {
    const beats = [look("x", { blocks: ["b1"], frames: [0, 10] }), look("y", { frames: [12, 20] })];
    expect(validateContent(withBeats(beats)).errors).toContain("beat y: must start on frame 10, where the beat before it ends");
    expect(validateContent(withBeats([look("x", { blocks: ["b1"], frames: [0, 10] }), look("y")])).errors).toContain(
      "section a: either every beat has frames or none does",
    );
  });

  it("rejects a label that waits for a frame outside its beat", () => {
    const report = validateContent(withBeats([look("x", { blocks: ["b1"], frames: [0, 10], labels: ["sc@12"] })]));
    expect(report.errors).toContain("beat x: label sc waits for frame 12, outside the beat's frames");
  });

  it("checks a beat's stat", () => {
    const stat = { kind: "model" as const, value: Number.NaN, unit: "", label: { zh: "体积", en: "Volume" } };
    const errors = validateContent(withBeats([look("x", { blocks: ["b1"], stat })])).errors;
    expect(errors).toContain("beat x: stat value must be a number");
    expect(errors).toContain("beat x: stat needs a unit");
  });

  it("keeps external project results honest", () => {
    const extra: Block[] = [{ id: "ext", kind: "idea", external: true, zh: "往届参照", en: "A past team" }];
    expect(validateContent(minimal({ extra })).errors).toContain(
      "block ext: an external project result is kind research and names its source",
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
