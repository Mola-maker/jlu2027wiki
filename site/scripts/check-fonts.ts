import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FACES } from "./fonts-config";
import { loadContent, siteRoot } from "./load-content";

interface ManifestFace {
  id: string;
  file: string;
  sha256: string;
  chars: string;
}

const fontDir = join(siteRoot, "src", "fonts");
const manifest = JSON.parse(readFileSync(join(fontDir, "manifest.json"), "utf8")) as { faces: ManifestFace[] };
const content = loadContent();
const errors: string[] = [];

for (const face of FACES) {
  const entry = manifest.faces.find((f) => f.id === face.id);
  if (!entry) {
    errors.push(`${face.id}: missing from src/fonts/manifest.json`);
    continue;
  }
  const hash = createHash("sha256").update(readFileSync(join(fontDir, entry.file))).digest("hex");
  if (hash !== entry.sha256) errors.push(`${entry.file}: does not match the manifest`);
  const have = new Set(entry.chars);
  const missing = [...face.required(content)].filter((c) => !have.has(c));
  if (missing.length > 0) errors.push(`${face.id}: missing ${missing.map((c) => JSON.stringify(c)).join(" ")}`);
}

if (errors.length > 0) {
  for (const error of errors) console.error(`error: ${error}`);
  console.error("font check failed: run npm run fonts to subset the fonts again");
  process.exit(1);
}
console.log(`font check passed: ${manifest.faces.length} faces cover the page text`);
