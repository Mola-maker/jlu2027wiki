import {
  KINDS,
  NEEDLES,
  SOURCE_TYPES,
  parseSourceRef,
  type Block,
  type Content,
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

      for (const term of content.glossary) {
        if (!textOf(block, "zh").includes(term.zh)) continue;
        const en = textOf(block, "en").toLowerCase();
        if (!term.en.some((variant) => en.includes(variant.toLowerCase()))) {
          errors.push(`${at}: zh uses "${term.zh}" but en has none of: ${term.en.join(", ")}`);
        }
      }
    }

    for (const term of content.glossary) {
      if (!section.title?.zh?.includes(term.zh)) continue;
      const en = section.title.en.toLowerCase();
      if (!term.en.some((variant) => en.includes(variant.toLowerCase()))) {
        errors.push(`${where}: title uses "${term.zh}" but en title has none of: ${term.en.join(", ")}`);
      }
    }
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
