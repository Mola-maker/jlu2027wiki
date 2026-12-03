import { describe, expect, it } from "vitest";
import { loadContent } from "../../scripts/load-content";
import { parseLabelSpec } from "../content/beats";
import { effectAnchors } from "./effects";
import { STAGE } from "./strings";

describe("scene labels", () => {
  it("have text for every label a beat shows", () => {
    const keys = loadContent()
      .sections.flatMap((s) => s.beats)
      .flatMap((beat) => beat.labels ?? [])
      .map((spec) => parseLabelSpec(spec)!.key);
    for (const key of keys) expect(STAGE.labels, key).toHaveProperty([key]);
  });

  it("have text for every anchor the effects add", () => {
    for (const anchor of effectAnchors()) expect(STAGE.labels, anchor.key).toHaveProperty([anchor.key]);
  });
});
