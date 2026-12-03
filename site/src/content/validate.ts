import { parseCues, parseLabelSpec, stripCues } from "./beats";
import {
  KINDS,
  NEEDLES,
  SOURCE_TYPES,
  parseSourceRef,
  type Beat,
  type Block,
  type Content,
  type GlossaryTerm,
  type Localized,
  type Section,
} from "./types";

export const FIGURE_NOTE: Localized = { zh: "示意，未按比例", en: "Illustrative, not to scale" };
export const PRINCIPLE_SECTION = "principle";
export const SECTION_COUNT = 6;

const KINDS_NEEDING_SOURCES = new Set(["background", "research", "model"]);

export interface Report {
  errors: string[];
  warnings: string[];
}

function textOf(block: Block, lang: "zh" | "en"): string {
  return [block.title?.[lang] ?? "", block[lang]].join(" ");
}

function isLocalized(value: unknown): value is Localized {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.zh === "string" && v.zh.trim() !== "" && typeof v.en === "string" && v.en.trim() !== "";
}

function checkSection(section: Section, where: string, errors: string[]): void {
  if (!isLocalized(section.title)) errors.push(`${where}: title needs non-empty zh and en`);
  if (!isLocalized(section.nav)) errors.push(`${where}: nav needs non-empty zh and en`);
  if (!Array.isArray(section.blocks) || section.blocks.length === 0) errors.push(`${where}: has no blocks`);
}

function checkGlossary(zh: string, en: string, glossary: GlossaryTerm[], where: string, errors: string[]): void {
  const lower = en.toLowerCase();
  for (const term of glossary) {
    if (!zh.includes(term.zh)) continue;
    if (!term.en.some((variant) => lower.includes(variant.toLowerCase()))) {
      errors.push(`${where}: zh uses "${term.zh}" but en has none of: ${term.en.join(", ")}`);
    }
  }
}

function cueKeys(text: string): string[] {
  return parseCues(text)
    .map((span) => span.cue)
    .filter((cue): cue is string => cue !== undefined)
    .sort();
}

function checkBeat(beat: Beat, section: Section, glossary: GlossaryTerm[], errors: string[]): void {
  const at = `beat ${beat.id}`;
  if (!KINDS.includes(beat.kind)) errors.push(`${at}: unknown kind "${beat.kind}"`);
  if (!isLocalized(beat.caption)) {
    errors.push(`${at}: caption needs non-empty zh and en`);
    return;
  }
  checkGlossary(stripCues(beat.caption.zh), stripCues(beat.caption.en), glossary, at, errors);

  const labels = new Map<string, number | undefined>();
  for (const spec of beat.labels ?? []) {
    const parsed = parseLabelSpec(spec);
    if (!parsed) {
      errors.push(`${at}: malformed label "${spec}"`);
      continue;
    }
    labels.set(parsed.key, parsed.from);
    if (parsed.from !== undefined && beat.frames && (parsed.from < beat.frames[0] || parsed.from > beat.frames[1])) {
      errors.push(`${at}: label ${parsed.key} waits for frame ${parsed.from}, outside the beat's frames`);
    }
  }
  const zhCues = cueKeys(beat.caption.zh);
  const enCues = cueKeys(beat.caption.en);
  if (zhCues.join(",") !== enCues.join(",")) errors.push(`${at}: zh and en captions mark different labels`);
  for (const cue of new Set([...zhCues, ...enCues])) {
    if (!labels.has(cue)) errors.push(`${at}: caption marks "${cue}", which is not one of the beat's labels`);
  }

  if (beat.frames !== undefined) {
    const [from, to] = beat.frames;
    if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to < from) {
      errors.push(`${at}: frames must be two rising numbers from 0`);
    }
  }
  if (beat.stat !== undefined) {
    const stat = beat.stat;
    if (!KINDS.includes(stat.kind)) errors.push(`${at}: stat has unknown kind "${stat.kind}"`);
    if (!Number.isFinite(stat.value)) errors.push(`${at}: stat value must be a number`);
    if (typeof stat.unit !== "string" || stat.unit.trim() === "") errors.push(`${at}: stat needs a unit`);
    if (!isLocalized(stat.label)) errors.push(`${at}: stat label needs non-empty zh and en`);
  }
  const own = new Set(section.blocks.map((b) => b.id));
  for (const id of [...(beat.blocks ?? []), ...(beat.more ?? [])]) {
    if (!own.has(id)) errors.push(`${at}: block ${id} is not in section ${section.id}`);
  }
}

/**
 * Every block but the figures is told in exactly one beat, so the 3D layer, which shows the
 * beats, leaves nothing out; and the beats' frames follow each other, so the camera never jumps
 * inside a section.
 */
function checkBeats(section: Section, glossary: GlossaryTerm[], beatIds: Set<string>, errors: string[]): void {
  const where = `section ${section.id}`;
  const beats = section.beats ?? [];
  if (beats.length === 0) {
    errors.push(`${where}: has no beats`);
    return;
  }
  const told = new Map<string, number>();
  for (const beat of beats) {
    if (beatIds.has(beat.id)) errors.push(`beat ${beat.id}: duplicate id`);
    beatIds.add(beat.id);
    checkBeat(beat, section, glossary, errors);
    for (const id of [...(beat.blocks ?? []), ...(beat.more ?? [])]) told.set(id, (told.get(id) ?? 0) + 1);
  }
  for (const block of section.blocks ?? []) {
    const count = told.get(block.id) ?? 0;
    if (block.role === "figure" && count > 0) errors.push(`block ${block.id}: figures are not told in beats`);
    if (block.role !== "figure" && count !== 1) errors.push(`block ${block.id}: must be in exactly one beat; found ${count}`);
  }
  const framed = beats.filter((b) => b.frames !== undefined).length;
  if (framed !== 0 && framed !== beats.length) errors.push(`${where}: either every beat has frames or none does`);
  for (let i = 1; i < framed && framed === beats.length; i++) {
    if (beats[i]!.frames![0] !== beats[i - 1]!.frames![1]) {
      errors.push(`beat ${beats[i]!.id}: must start on frame ${beats[i - 1]!.frames![1]}, where the beat before it ends`);
    }
  }
}

function checkPrinciple(section: Section, errors: string[]): void {
  const types = section.blocks.filter((b) => b.role === "needle-type");
  const needles = types.map((b) => b.needle);
  const expected = [...NEEDLES];
  const sameSet = needles.length === expected.length && expected.every((n) => needles.includes(n));
  if (!sameSet) {
    errors.push(
      `section ${section.id}: needle-type blocks must be exactly ${expected.join(", ")}; found ${needles.join(", ") || "none"}`,
    );
  }
  for (const block of types) {
    if (/水凝胶|hydrogel/i.test(textOf(block, "zh") + textOf(block, "en"))) {
      errors.push(`block ${block.id}: hydrogel must not be listed as a needle type`);
    }
  }
}

export function validateContent(content: Content): Report {
  const errors: string[] = [];
  const warnings: string[] = [];

  const sourceIds = new Set<string>();
  for (const source of content.sources) {
    if (sourceIds.has(source.id)) errors.push(`source ${source.id}: duplicate id`);
    sourceIds.add(source.id);
    if (!SOURCE_TYPES.includes(source.type)) errors.push(`source ${source.id}: unknown type "${source.type}"`);
    const cite = source.cite;
    if (typeof cite === "string" ? cite.trim() === "" : !isLocalized(cite)) {
      errors.push(`source ${source.id}: cite is empty`);
    }
    if (typeof source.verified !== "boolean") errors.push(`source ${source.id}: verified must be true or false`);
  }
  for (const source of content.sources) {
    if (source.via && !sourceIds.has(source.via)) errors.push(`source ${source.id}: via "${source.via}" is not a source`);
    if (source.verified === false) {
      warnings.push(`source ${source.id} is not verified against the original${source.via ? ` (relayed by ${source.via})` : ""}`);
    }
  }

  const sections = [...content.sections].sort((a, b) => a.order - b.order);
  const orders = sections.map((s) => s.order).join(",");
  const expectedOrders = Array.from({ length: SECTION_COUNT }, (_, i) => i + 1).join(",");
  if (orders !== expectedOrders) errors.push(`sections must have orders ${expectedOrders}; found ${orders}`);

  const sectionIds = new Set<string>();
  const blockIds = new Set<string>();
  const beatIds = new Set<string>();
  const referenced = new Set<string>();

  for (const section of sections) {
    const where = `section ${section.id}`;
    if (sectionIds.has(section.id)) errors.push(`${where}: duplicate id`);
    sectionIds.add(section.id);
    checkSection(section, where, errors);

    for (const block of section.blocks ?? []) {
      const at = `block ${block.id}`;
      if (blockIds.has(block.id)) errors.push(`${at}: duplicate id`);
      blockIds.add(block.id);

      if (!KINDS.includes(block.kind)) errors.push(`${at}: unknown kind "${block.kind}"`);
      for (const lang of ["zh", "en"] as const) {
        if (typeof block[lang] !== "string" || block[lang].trim() === "") errors.push(`${at}: ${lang} is empty`);
      }
      if (block.title !== undefined && !isLocalized(block.title)) errors.push(`${at}: title needs non-empty zh and en`);

      const refs = block.sources ?? [];
      if (KINDS_NEEDING_SOURCES.has(block.kind) && refs.length === 0) {
        errors.push(`${at}: kind ${block.kind} needs at least one source`);
      }
      for (const ref of refs) {
        const parsed = parseSourceRef(ref);
        if (!parsed) errors.push(`${at}: malformed source reference "${ref}"`);
        else if (!sourceIds.has(parsed.id)) errors.push(`${at}: source "${parsed.id}" is not in sources.yaml`);
        else referenced.add(parsed.id);
      }

      if (block.role === "needle-type" && !block.needle) errors.push(`${at}: needle-type block needs a needle`);
      if (block.role !== "needle-type" && block.needle) errors.push(`${at}: needle is only for needle-type blocks`);
      if (block.role === "needle-type" && section.id !== PRINCIPLE_SECTION) {
        errors.push(`${at}: needle-type blocks belong in section ${PRINCIPLE_SECTION}`);
      }
      if (block.role === "figure") {
        if (block.kind !== "demo") errors.push(`${at}: figure blocks must be kind demo`);
        if (!block.zh.includes(FIGURE_NOTE.zh)) errors.push(`${at}: zh caption must include "${FIGURE_NOTE.zh}"`);
        if (!block.en.includes(FIGURE_NOTE.en)) errors.push(`${at}: en caption must include "${FIGURE_NOTE.en}"`);
      }

      if (block.external && (block.kind !== "research" || refs.length === 0)) {
        errors.push(`${at}: an external project result is kind research and names its source`);
      }

      checkGlossary(textOf(block, "zh"), textOf(block, "en"), content.glossary, at, errors);
    }

    if (isLocalized(section.title)) checkGlossary(section.title.zh, section.title.en, content.glossary, `${where}: title`, errors);
    checkBeats(section, content.glossary, beatIds, errors);
  }

  const principle = sections.find((s) => s.id === PRINCIPLE_SECTION);
  if (!principle) errors.push(`section ${PRINCIPLE_SECTION} is missing`);
  else checkPrinciple(principle, errors);

  for (const source of content.sources) {
    if (source.via) referenced.add(source.via);
  }
  for (const id of sourceIds) {
    if (!referenced.has(id)) errors.push(`source ${id}: not referenced by any block`);
  }

  return { errors, warnings };
}
