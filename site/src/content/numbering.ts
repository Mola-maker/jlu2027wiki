import { parseSourceRef, type Content } from "./types";

/** Numbers sources in the order the page first cites them; sources cited only through `via` come after. */
export function numberSources(content: Content): Map<string, number> {
  const numbers = new Map<string, number>();
  const add = (id: string) => {
    if (!numbers.has(id)) numbers.set(id, numbers.size + 1);
  };
  for (const section of content.sections) {
    for (const block of section.blocks) {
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
