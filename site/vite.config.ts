import { readFileSync } from "node:fs";
import { defineConfig, type Plugin } from "vite";
import { parse } from "yaml";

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
        // Read from disk: some packages (three) do not export their package.json.
        const meta = JSON.parse(readFileSync(new URL(`./node_modules/${name}/package.json`, import.meta.url), "utf8"));
        const repo = typeof meta.repository === "string" ? meta.repository : meta.repository?.url;
        return { name, version: meta.version, license: meta.license ?? "UNKNOWN", url: meta.homepage ?? repo ?? "" };
      });
      return `export default ${JSON.stringify(entries)};`;
    },
  };
}

// Preloads the heading faces so the title does not reflow when they arrive.
function fontPreloadPlugin(): Plugin {
  const manifest = JSON.parse(readFileSync(new URL("./src/fonts/manifest.json", import.meta.url), "utf8")) as {
    faces: { id: string; file: string }[];
  };
  const preload = new Set(["display-cjk", "display-latin"]);
  const files = manifest.faces.filter((f) => preload.has(f.id)).map((f) => f.file);
  let base = "/";
  return {
    name: "font-preload",
    configResolved(config) {
      base = config.base === "" ? "./" : config.base;
    },
    transformIndexHtml(_html, ctx) {
      const hrefs = files.map((file) => {
        if (!ctx.bundle) return `${base}src/fonts/${file}`;
        const asset = Object.values(ctx.bundle).find(
          (out) => out.type === "asset" && out.originalFileNames.some((name) => name.endsWith(`src/fonts/${file}`)),
        );
        if (!asset) throw new Error(`font-preload: ${file} is not in the bundle`);
        return `${base}${asset.fileName}`;
      });
      return hrefs.map((href) => ({
        tag: "link",
        attrs: { rel: "preload", href, as: "font", type: "font/woff2", crossorigin: "" },
        injectTo: "head",
      }));
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [yamlPlugin(), codeSourcesPlugin(), fontPreloadPlugin()],
  // The physics reads ../shared/params.json, which sits outside the site folder.
  server: { fs: { allow: [".."] } },
  worker: { format: "es" },
});
