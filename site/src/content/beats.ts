/** A run of caption text; `cue` names the scene label the words point at. */
export interface CueSpan {
  text: string;
  cue?: string;
}

const CUE = /\[([^\]]+)\]\(([A-Za-z][\w-]*)\)/g;

/** Splits a caption into plain runs and `[words](label)` cues. */
export function parseCues(text: string): CueSpan[] {
  const spans: CueSpan[] = [];
  let last = 0;
  for (const match of text.matchAll(CUE)) {
    if (match.index > last) spans.push({ text: text.slice(last, match.index) });
    spans.push({ text: match[1]!, cue: match[2]! });
    last = match.index + match[0].length;
  }
  if (last < text.length) spans.push({ text: text.slice(last) });
  return spans;
}

/** The caption as a reader sees it, without the cue marks. */
export function stripCues(text: string): string {
  return text.replace(CUE, "$1");
}

/** A scene label a beat shows, from `key` or `key@frame`. */
export interface LabelSpec {
  key: string;
  from?: number;
}

export function parseLabelSpec(spec: string): LabelSpec | null {
  const match = /^([A-Za-z][\w-]*)(?:@(\d+(?:\.\d+)?))?$/.exec(spec);
  if (!match) return null;
  return match[2] === undefined ? { key: match[1]! } : { key: match[1]!, from: Number(match[2]) };
}
