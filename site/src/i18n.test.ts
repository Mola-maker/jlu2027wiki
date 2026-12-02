import { describe, expect, it } from "vitest";
import { resolveLang } from "./i18n";

describe("resolveLang", () => {
  it("prefers the URL parameter", () => {
    expect(resolveLang("?lang=en", "zh")).toBe("en");
  });

  it("falls back to the stored choice", () => {
    expect(resolveLang("", "en")).toBe("en");
  });

  it("ignores unknown values and defaults to Chinese", () => {
    expect(resolveLang("?lang=fr", "de")).toBe("zh");
  });
});
