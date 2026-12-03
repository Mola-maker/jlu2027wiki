import raw from "../../../shared/params.json";

export interface Param {
  value: number;
  min?: number;
  max?: number;
  unit: string;
  status: "assumption" | "literature";
  source?: string;
  note?: string;
}

type Group = Record<string, Param>;
export type ParamFile = { about: string } & Record<string, Group>;

export const PARAMS = raw as unknown as ParamFile;

/** Looks up an entry such as "needle.length_um"; throws on a missing key so typos fail in tests. */
export function param(path: string, file: ParamFile = PARAMS): Param {
  const [group, key] = path.split(".");
  const entry = group && key ? (file[group] as Group | undefined)?.[key] : undefined;
  if (!entry || typeof entry !== "object") throw new Error(`params.json has no ${path}`);
  return entry;
}

export const value = (path: string, file?: ParamFile): number => param(path, file).value;

/** Micrometres to millimetres. */
export const mm = (um: number): number => um / 1000;
