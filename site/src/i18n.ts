import type { Kind, Lang, Localized, SourceType } from "./content/types";

export const STORAGE_KEY = "lang";

/** Picks the page language: the `lang` URL parameter, then the stored choice, then Chinese. */
export function resolveLang(search: string, stored: string | null): Lang {
  const fromUrl = new URLSearchParams(search).get("lang");
  if (fromUrl === "zh" || fromUrl === "en") return fromUrl;
  if (stored === "zh" || stored === "en") return stored;
  return "zh";
}

export const HTML_LANG: Record<Lang, string> = { zh: "zh-CN", en: "en" };

export const UI = {
  siteTitle: { zh: "微针：帮药物越过皮肤的第一道屏障", en: "Microneedles: helping medicine past the skin's first barrier" },
  subtitle: { zh: "写给非专业读者的微针介绍", en: "An introduction to microneedles for non-specialists" },
  switchTo: { zh: "English", en: "中文" },
  switchLabel: { zh: "切换到英文", en: "Switch to Chinese" },
  skip: { zh: "跳到正文", en: "Skip to content" },
  nav: { zh: "章节", en: "Sections" },
  legend: { zh: "每块内容都标出了性质：", en: "Every block is labelled by what it is:" },
  relayed: { zh: "转述，原文待核", en: "Paraphrased, original not yet checked" },
  sources: { zh: "来源", en: "Sources" },
  noCode: { zh: "本页运行时没有使用外部代码库。", en: "The page uses no external code libraries at run time." },
  doi: { zh: "DOI", en: "DOI" },
} satisfies Record<string, Localized>;

export const KIND_LABEL: Record<Kind, Localized & { icon: string }> = {
  background: { zh: "背景知识", en: "Background", icon: "▣" },
  research: { zh: "研究结果", en: "Research finding", icon: "◆" },
  demo: { zh: "演示", en: "Demonstration", icon: "▶" },
  idea: { zh: "设想", en: "Idea", icon: "◇" },
  model: { zh: "模型计算", en: "Model calculation", icon: "∑" },
};

export const SOURCE_GROUPS: { types: SourceType[]; label: Localized }[] = [
  { types: ["text"], label: { zh: "文字来源", en: "Text sources" } },
  { types: ["image", "asset"], label: { zh: "图像来源", en: "Image sources" } },
  { types: ["code"], label: { zh: "代码来源", en: "Code sources" } },
];

export function pageLabel(lang: Lang, page: number): string {
  return lang === "zh" ? `第 ${page} 页` : `p. ${page}`;
}
