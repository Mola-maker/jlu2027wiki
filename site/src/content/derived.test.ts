import { describe, expect, it } from "vitest";
import { loadContent } from "../../scripts/load-content";
import { value } from "../physics/params";

const content = loadContent();
const block = (id: string) => content.sections.flatMap((s) => s.blocks).find((b) => b.id === id)!;
const beat = (id: string) => content.sections.flatMap((s) => s.beats).find((b) => b.id === id)!;

describe("numbers written into the content", () => {
  it("give section 6 the needle volume that params.json implies", () => {
    const length = value("needle.length_um") / 1000;
    const radius = value("needle.base_radius_um") / 1000;
    const needles = value("array.rows") * value("array.cols");
    const cone = (Math.PI * radius ** 2 * length) / 3;
    const text = block("s6-calc-volume");
    expect(text.zh).toContain(`针长 ${value("needle.length_um")} 微米`);
    expect(text.zh).toContain(`针根半径 ${value("needle.base_radius_um")} 微米`);
    expect(text.zh).toContain(`约 ${cone.toFixed(3)} 立方毫米`);
    expect(text.zh).toContain(`约 ${Math.round(cone * 1000)} 纳升`);
    expect(text.zh).toContain(`${needles} 根针，合计约 ${(cone * needles).toFixed(1)} 微升`);
    expect(text.en).toContain(`about ${Math.round(cone * 1000)} nanolitres`);
    expect(text.en).toContain(`about ${(cone * needles).toFixed(1)} microlitres`);
    expect(beat("s6-delivery").stat?.value).toBe(Math.round(cone * 1000));
  });
});
