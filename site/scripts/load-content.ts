import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { parse } from "yaml";
import type { Content, GlossaryTerm, Section, Source } from "../src/content/types";

export const siteRoot = fileURLToPath(new URL("..", import.meta.url));
export const repoRoot = join(siteRoot, "..");

function readYaml<T>(path: string): T {
  return parse(readFileSync(path, "utf8")) as T;
}

export function loadContent(dir = join(siteRoot, "content")): Content {
  const sectionDir = join(dir, "sections");
  const sections = readdirSync(sectionDir)
    .filter((name) => name.endsWith(".yaml"))
    .sort()
    .map((name) => readYaml<Section>(join(sectionDir, name)));
  return {
    sections,
    sources: readYaml<Source[]>(join(dir, "sources.yaml")),
    glossary: readYaml<GlossaryTerm[]>(join(dir, "glossary.yaml")),
  };
}

export function missingStills(content: Content, stillsDir = join(siteRoot, "public", "stills")): string[] {
  return content.sections
    .flatMap((section) => section.blocks)
    .filter((block) => block.still && !existsSync(join(stillsDir, block.still)))
    .map((block) => `block ${block.id}: still ${block.still} is missing from public/stills`);
}
