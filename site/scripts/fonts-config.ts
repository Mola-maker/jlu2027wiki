import type { Content } from "../src/content/types";
import { KIND_LABEL, SOURCE_GROUPS, UI } from "../src/i18n";
import { LAB } from "../src/lab/strings";
import { STAGE } from "../src/scene/strings";

const COMMIT = "659809eda7ec80537c26fcc286990c183a71dab0";

export interface FontSource {
  file: string;
  url: string;
  sha256: string;
  licenseUrl: string;
  name: string;
}

function google(dir: string, file: string, sha256: string, name: string): FontSource {
  const base = `https://raw.githubusercontent.com/google/fonts/${COMMIT}/ofl/${dir}`;
  return { file, url: `${base}/${encodeURIComponent(file)}`, sha256, licenseUrl: `${base}/OFL.txt`, name };
}

export const SOURCES = {
  notoSerifSC: google("notoserifsc", "NotoSerifSC[wght].ttf", "050080d9255a86808f2945bffac582b31ef32bc36411ce29563b4961670c66f9", "Noto Serif SC"),
  sourceSerif4: google("sourceserif4", "SourceSerif4[opsz,wght].ttf", "97b2d4da6e3cb494b5a1e66ae176914d852ccabef49e0c02c0df25f3e39aca0b", "Source Serif 4"),
  sourceSans3: google("sourcesans3", "SourceSans3[wght].ttf", "042fe2cc0b933e328410d7acbd0aa6a1873dca5aef81875f4bc214b08825c7b9", "Source Sans 3"),
  sourceCodePro: google("sourcecodepro", "SourceCodePro[wght].ttf", "b400fc584e10aff25d0e775ce181b4fc1c5ea1b5dc37b81aeb2084375b945790", "Source Code Pro"),
} satisfies Record<string, FontSource>;

/** Code points set in a CJK face; everything below falls to the Latin face of the same family. */
export function isCjk(char: string): boolean {
  return char.codePointAt(0)! >= 0x2e80;
}

const BASIC_LATIN = Array.from({ length: 0x7f - 0x20 }, (_, i) => String.fromCodePoint(0x20 + i)).join("");
const LATIN_1 = Array.from({ length: 0x100 - 0xa0 }, (_, i) => String.fromCodePoint(0xa0 + i)).join("");
// Typographic punctuation and the symbols the section 5 readouts use.
const EXTRA = "‘’“”–—…•·−×÷±≈≤≥→←↑↓²³⁴µπδεθλνσΔΣ∑∇√∞°‰′″";

export interface RequiredText {
  display: string;
  text: string;
}

function collectStrings(value: unknown, out: string[]): void {
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => collectStrings(v, out));
  else if (value && typeof value === "object") Object.values(value).forEach((v) => collectStrings(v, out));
}

/** Strings set in the display face: the page title and every h2. */
export function displayStrings(content: Content): string[] {
  const out: string[] = [];
  collectStrings([UI.siteTitle, UI.sources, LAB.title], out);
  for (const section of content.sections) collectStrings(section.title, out);
  return out;
}

/** Every string the page can show, in both languages. */
export function allStrings(content: Content): string[] {
  const out: string[] = [];
  collectStrings([UI, KIND_LABEL, SOURCE_GROUPS.map((g) => g.label), LAB, STAGE], out);
  for (const section of content.sections) collectStrings(section, out);
  for (const source of content.sources) collectStrings(source.cite, out);
  return out;
}

export function charsOf(strings: string[], keep: (char: string) => boolean): Set<string> {
  const set = new Set<string>();
  for (const s of strings) for (const char of s) if (keep(char) && char.codePointAt(0)! >= 0x20) set.add(char);
  return set;
}

export interface Face {
  id: string;
  family: string;
  source: FontSource;
  /** Pinned axis values, or a range that stays variable. */
  axes: Record<string, number | { min: number; max: number }>;
  weight: string;
  /** Characters the face must cover, given the page text. */
  required(content: Content): Set<string>;
  /** Characters to put in the subset: the required ones plus a margin for small edits. */
  subset(content: Content): Set<string>;
  preload?: boolean;
}

const latinMargin = new Set([...BASIC_LATIN, ...LATIN_1, ...EXTRA]);
const notCjk = (c: string) => !isCjk(c);

export const FACES: Face[] = [
  {
    id: "display-cjk",
    family: "Wiki Display",
    source: SOURCES.notoSerifSC,
    axes: { wght: 600 },
    weight: "600",
    required: (content) => charsOf(displayStrings(content), isCjk),
    subset: (content) => charsOf(displayStrings(content), isCjk),
    preload: true,
  },
  {
    id: "display-latin",
    family: "Wiki Display",
    source: SOURCES.sourceSerif4,
    axes: { opsz: 36, wght: 600 },
    weight: "600",
    required: (content) => charsOf(displayStrings(content), notCjk),
    subset: (content) => new Set([...latinMargin, ...charsOf(displayStrings(content), notCjk)]),
    preload: true,
  },
  {
    id: "text-latin",
    family: "Wiki Text",
    source: SOURCES.sourceSans3,
    axes: { wght: { min: 400, max: 650 } },
    weight: "400 650",
    required: (content) => charsOf(allStrings(content), notCjk),
    subset: (content) => new Set([...latinMargin, ...charsOf(allStrings(content), notCjk)]),
  },
  {
    id: "data",
    family: "Wiki Data",
    source: SOURCES.sourceCodePro,
    axes: { wght: { min: 400, max: 600 } },
    weight: "400 600",
    required: () => new Set(),
    subset: () => latinMargin,
  },
];

/** Collapses code points into the shortest unicode-range list. */
export function unicodeRange(chars: Iterable<string>): string {
  const points = [...new Set([...chars].map((c) => c.codePointAt(0)!))].sort((a, b) => a - b);
  const parts: string[] = [];
  let start = points[0];
  let prev = points[0];
  const hex = (n: number) => n.toString(16).toUpperCase();
  const flush = () => {
    if (start === undefined || prev === undefined) return;
    parts.push(start === prev ? `U+${hex(start)}` : `U+${hex(start)}-${hex(prev)}`);
  };
  for (const p of points.slice(1)) {
    if (p === prev! + 1) {
      prev = p;
      continue;
    }
    flush();
    start = p;
    prev = p;
  }
  flush();
  return parts.join(", ");
}
