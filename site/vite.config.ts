import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { defineConfig, type Plugin } from "vite";
import { parse } from "yaml";

const require = createRequire(import.meta.url);

function yamlPlugin(): Plugin {
  return {
    name: "content-yaml",
    transform(code, id) {
      if (!id.endsWith(".yaml")) return null;
      return { code: `export default ${JSON.stringify(parse(code))};`, map: null };
    },
  };
}

// Lists the packages that ship in the page bundle, for the code sources in the footer.
function codeSourcesPlugin(): Plugin {
  const virtualId = "virtual:code-sources";
  const resolvedId = "\0" + virtualId;
  return {
    name: "code-sources",
    resolveId(id) {
      return id === virtualId ? resolvedId : null;
    },
    load(id) {
      if (id !== resolvedId) return null;
      const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));
      const names = Object.keys(pkg.dependencies ?? {});
      const entries = names.map((name) => {
        const meta = require(`${name}/package.json`);
        const repo = typeof meta.repository === "string" ? meta.repository : meta.repository?.url;
        return { name, version: meta.version, license: meta.license ?? "UNKNOWN", url: meta.homepage ?? repo ?? "" };
      });
      return `export default ${JSON.stringify(entries)};`;
    },
  };
}

export default defineConfig({
  base: "/jlu2027wiki/",
  plugins: [yamlPlugin(), codeSourcesPlugin()],
});
