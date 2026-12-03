import { parseSourceRef, type Block, type Content, type Section } from "./types";

/** A section's blocks in the order the page shows them: beat by beat, details after the body, figures last. */
export function blocksInReadingOrder(section: Section): Block[] {
  const byId = new Map(section.blocks.map((b) => [b.id, b]));
  const ids = (section.beats ?? []).flatMap((beat) => [...(beat.blocks ?? []), ...(beat.more ?? [])]);
  const told = ids.map((id) => byId.get(id)).filter((b): b is Block => b !== undefined);
  const rest = section.blocks.filter((b) => !ids.includes(b.id));
  return [...told, ...rest];
}

/** Numbers sources in the order the page first cites them; sources cited only through `via` come after. */
export function numberSources(content: Content): Map<string, number> {
  const numbers = new Map<string, number>();
  const add = (id: string) => {
    if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
  };
  for (const section of content.sections) {
    for (const block of blocksInReadingOrder(section)) {
      for (const ref of block.sources ?? []) {
        const parsed = parseSourceRef(ref);
        if (parsed) add(parsed.id);
      }
    }
  }
  for (const source of content.sources) {
    if (source.via && numbers.has(source.id)) add(source.via);
  }
  return numbers;
}

/** Whether any source a block cites is relayed through another source and not yet checked. */
export function citesRelayedSource(content: Content, refs: string[] | undefined): boolean {
  return (refs ?? []).some((ref) => {
    const source = content.sources.find((s) => s.id === parseSourceRef(ref)?.id);
    return Boolean(source?.via && !source.verified);
  });
}

/** True when a cited source was found by search but not yet read, and is not relayed through another source. */
export function citesUncheckedSource(content: Content, refs: string[] | undefined): boolean {
  return (refs ?? []).some((ref) => {
    const source = content.sources.find((s) => s.id === parseSourceRef(ref)?.id);
    return Boolean(source && !source.via && !source.verified);
  });
}
