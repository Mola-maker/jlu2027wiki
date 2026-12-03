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
  /** A result from another team's public project material rather than a published study. */
  external?: boolean;
  needle?: Needle;
  /** File name under `public/stills/`, for figure blocks. */
  still?: string;
  title?: Localized;
  zh: string;
  en: string;
}

/** A number a beat counts up to on L1 and shows beside its caption on L0. */
export interface Stat {
  kind: Kind;
  value: number;
  unit: string;
  label: Localized;
}

/**
 * One step of a section's story: what the 3D scene does while the reader is on it, and the text
 * about it in three layers. The caption says what to look at; `blocks` explain it; `more` holds
 * what a reader can open for the details. Captions mark the words that name something in the
 * scene as `[words](label)`, where `label` is one of the beat's labels.
 */
export interface Beat {
  id: string;
  kind: Kind;
  caption: Localized;
  blocks?: string[];
  more?: string[];
  /** Frames of the section's clip the beat plays, from and to. Sections without a clip have none. */
  frames?: [number, number];
  /** Scene labels shown during the beat; `key@frame` holds one back until that frame. */
  labels?: string[];
  stat?: Stat;
}

export interface Section {
  id: string;
  order: number;
  nav: Localized;
  title: Localized;
  blocks: Block[];
  beats: Beat[];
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
