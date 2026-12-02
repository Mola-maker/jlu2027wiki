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

for (const error of errors) console.error(`error: ${error}`);
if (errors.length > 0) process.exit(1);
console.log(`model check passed: ${models.length} model(s) match shared/params.json`);
