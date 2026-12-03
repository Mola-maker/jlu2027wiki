import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { defaultBacking, defaultConfig } from "./config";
import { PARAMS, mm, param, value } from "./params";

describe("param", () => {
  it("reads an entry and throws on a missing one", () => {
    expect(value("array.rows")).toBe(8);
    expect(() => param("array.nope")).toThrow();
  });

  it("finds every source named in params.json in sources.yaml", () => {
    const sources = parse(readFileSync(new URL("../../content/sources.yaml", import.meta.url), "utf8")) as { id: string }[];
    const ids = new Set(sources.map((s) => s.id));
    for (const [group, entries] of Object.entries(PARAMS)) {
      if (group === "about") continue;
      for (const [key, entry] of Object.entries(entries)) {
        expect(entry.status, `${group}.${key}`).toMatch(/^(assumption|literature)$/);
        if (entry.source) expect(ids.has(entry.source), `${group}.${key} source ${entry.source}`).toBe(true);
        if (entry.min !== undefined && entry.max !== undefined) {
          expect(entry.value).toBeGreaterThanOrEqual(entry.min);
          expect(entry.value).toBeLessThanOrEqual(entry.max);
        }
      }
    }
  });
});

describe("defaultConfig", () => {
  it("builds the patch from params.json in millimetres", () => {
    const cfg = defaultConfig({ type: "hollow", site: "joint" });
    expect(cfg.pitch).toBeCloseTo(mm(value("array.pitch_um")), 12);
    expect(cfg.needle.type).toBe("hollow");
    expect(cfg.needleModulus).toBe(value("materials.steel_modulus_MPa"));
    expect(cfg.site.kind).toBe("joint");
  });

  it("uses the presets for flexible backings", () => {
    expect(defaultBacking("rigid").rigid).toBe(true);
    expect(defaultBacking("film").thickness).toBeCloseTo(mm(value("backing_presets.film_thickness_um")), 12);
  });
});
