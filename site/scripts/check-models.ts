import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readParamsHash, sha256 } from "./glb";
import { repoRoot, siteRoot } from "./load-content";

const expected = sha256(readFileSync(join(repoRoot, "shared", "params.json")));
const modelsDir = join(siteRoot, "public", "models");
const models = existsSync(modelsDir) ? readdirSync(modelsDir).filter((name) => name.endsWith(".glb")) : [];

const errors: string[] = [];
for (const name of models) {
  const hash = readParamsHash(readFileSync(join(modelsDir, name)));
  if (!hash) errors.push(`${name}: no params hash in asset.extras; export it with blender/scripts/export.py`);
  else if (hash !== expected) errors.push(`${name}: exported from an older shared/params.json; run blender/scripts/export.py again`);
}

// The section texture's layer bands come from the layer thicknesses in params.json.
const tissue = JSON.parse(readFileSync(join(repoRoot, "shared", "tissue_textures.json"), "utf8")) as { paramsHash?: string; tiles: Record<string, unknown> };
if (tissue.paramsHash !== expected) errors.push("shared/tissue_textures.json: baked from an older shared/params.json; run blender/scripts/bake_textures.py again");
for (const name of Object.keys(tissue.tiles)) {
  for (const kind of ["color", "normal"]) {
    const file = `textures/${name}-${kind}.webp`;
    if (!existsSync(join(siteRoot, "public", file))) errors.push(`${file}: missing; run blender/scripts/bake_textures.py`);
  }
}
const needle = JSON.parse(readFileSync(join(repoRoot, "shared", "needle_textures.json"), "utf8")) as { tiles: Record<string, unknown> };
for (const name of Object.keys(needle.tiles)) {
  for (const kind of ["detail", "normal"]) {
    const file = `textures/needle-${name}-${kind}.webp`;
    if (!existsSync(join(siteRoot, "public", file))) errors.push(`${file}: missing; run blender/scripts/bake_textures.py`);
  }
}

for (const error of errors) console.error(`error: ${error}`);
if (errors.length > 0) process.exit(1);
console.log(`model check passed: ${models.length} model(s) and the tissue textures match shared/params.json; the needle textures are present`);
