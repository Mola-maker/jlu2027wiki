export type Lang = "zh" | "en";

export const KINDS = ["background", "research", "demo", "idea", "model"] as const;
export type Kind = (typeof KINDS)[number];

export const NEEDLES = ["solid", "coated", "dissolving", "hollow"] as const;
export type Needle = (typeof NEEDLES)[number];

export const SOURCE_TYPES = ["text", "image", "code", "asset"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export interface Localized {
  zh: string;
  en: string;
}

export interface Block {
  id: string;
  kind: Kind;
  /** Source ids, optionally with a page: `intro2027#p3`. */
  sources?: string[];
  role?: "figure" | "needle-type" | "material-note";
  needle?: Needle;
  /** File name under `public/stills/`, for figure blocks. */
  still?: string;
  title?: Localized;
  zh: string;
  en: string;
}

export interface Section {
  id: string;
  order: number;
  nav: Localized;
  title: Localized;
  blocks: Block[];
}

export interface Source {
  id: string;
  type: SourceType;
  cite: string | Localized;
  url?: string;
  doi?: string;
  license?: string;
  /** Id of the source that relays this one, when the original has not been read. */
  via?: string;
  verified: boolean;
}

export interface GlossaryTerm {
  zh: string;
  en: string[];
}

export interface Content {
  sections: Section[];
  sources: Source[];
  glossary: GlossaryTerm[];
}

export interface SourceRef {
  id: string;
  page?: number;
}

export function parseSourceRef(ref: string): SourceRef | null {
  const match = /^([a-z0-9]+)(?:#p(\d+))?$/.exec(ref);
  if (!match) return null;
  const [, id, page] = match;
  return page ? { id: id!, page: Number(page) } : { id: id! };
}
