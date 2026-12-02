import codeSources from "virtual:code-sources";
import { citesRelayedSource, numberSources } from "../content/numbering";
import { KINDS, parseSourceRef, type Block, type Content, type Lang, type Section, type Source } from "../content/types";
import { KIND_LABEL, SOURCE_GROUPS, UI, pageLabel } from "../i18n";

type Child = Node | string | null | undefined | false;

function h(tag: string, attrs: Record<string, string> = {}, ...children: Child[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(child);
  }
  return el;
}

function badge(kind: Block["kind"], lang: Lang): HTMLElement {
  const label = KIND_LABEL[kind];
  return h("span", { class: `badge badge-${kind}` }, h("span", { "aria-hidden": "true" }, label.icon), " ", label[lang]);
}

function citations(refs: string[] | undefined, numbers: Map<string, number>, lang: Lang): HTMLElement | null {
  if (!refs || refs.length === 0) return null;
  const parts: Child[] = [];
  refs.forEach((ref, index) => {
    const parsed = parseSourceRef(ref);
    if (!parsed) return;
    const n = numbers.get(parsed.id);
    if (index > 0) parts.push(" ");
    parts.push(
      h(
        "a",
        { href: `#src-${parsed.id}`, class: "cite" },
        `[${n}${parsed.page ? `, ${pageLabel(lang, parsed.page)}` : ""}]`,
      ),
    );
  });
  return h("span", { class: "cites" }, ...parts);
}

function meta(block: Block, content: Content, lang: Lang): HTMLElement {
  return h(
    "div",
    { class: "block-meta" },
    badge(block.kind, lang),
    citesRelayedSource(content, block.sources) && h("span", { class: "badge badge-relayed" }, UI.relayed[lang]),
  );
}

function renderBlock(block: Block, content: Content, numbers: Map<string, number>, lang: Lang, base: string): HTMLElement {
  const cites = citations(block.sources, numbers, lang);
  if (block.role === "figure") {
    return h(
      "figure",
      { class: `block block-${block.kind} figure`, id: `b-${block.id}` },
      block.still &&
        h("img", {
          src: `${base}stills/${block.still}`,
          alt: block[lang],
          width: "1280",
          height: "720",
          loading: "lazy",
          decoding: "async",
        }),
      h("figcaption", {}, meta(block, content, lang), h("p", {}, block[lang], cites && " ", cites)),
    );
  }
  return h(
    "article",
    { class: `block block-${block.kind}${block.role ? ` role-${block.role}` : ""}`, id: `b-${block.id}` },
    meta(block, content, lang),
    block.title && h("h3", {}, block.title[lang]),
    h("p", {}, block[lang], cites && " ", cites),
  );
}

function renderSection(section: Section, content: Content, numbers: Map<string, number>, lang: Lang, base: string): HTMLElement {
  const el = h(
    "section",
    { class: "chapter", id: section.id, "aria-labelledby": `h-${section.id}`, "data-order": String(section.order) },
    h("p", { class: "chapter-no", "aria-hidden": "true" }, String(section.order).padStart(2, "0")),
    h("h2", { id: `h-${section.id}` }, section.title[lang]),
  );
  let grid: HTMLElement | null = null;
  for (const block of section.blocks) {
    const node = renderBlock(block, content, numbers, lang, base);
    if (block.role === "needle-type") {
      if (!grid) {
        grid = h("div", { class: "needle-types", role: "list" });
        el.append(grid);
      }
      node.setAttribute("role", "listitem");
      grid.append(node);
    } else {
      grid = null;
      el.append(node);
    }
  }
  return el;
}

function citeText(source: Source, lang: Lang): string {
  return typeof source.cite === "string" ? source.cite : source.cite[lang];
}

function renderSources(content: Content, numbers: Map<string, number>, lang: Lang): HTMLElement {
  const footer = h("footer", { class: "sources", id: "sources", "aria-labelledby": "h-sources" }, h("h2", { id: "h-sources" }, UI.sources[lang]));
  for (const group of SOURCE_GROUPS) {
    const list = h("ol", { class: "source-list" });
    const entries = content.sources
      .filter((s) => group.types.includes(s.type) && numbers.has(s.id))
      .sort((a, b) => numbers.get(a.id)! - numbers.get(b.id)!);
    for (const source of entries) {
      list.append(
        h(
          "li",
          { id: `src-${source.id}`, value: String(numbers.get(source.id)) },
          citeText(source, lang),
          source.doi && " ",
          source.doi && h("a", { href: `https://doi.org/${source.doi}`, rel: "noopener" }, `${UI.doi[lang]} ${source.doi}`),
          source.url && " ",
          source.url && h("a", { href: source.url, rel: "noopener" }, source.url),
          source.license && ` (${source.license})`,
          source.via && !source.verified && h("span", { class: "badge badge-relayed" }, UI.relayed[lang]),
        ),
      );
    }
    if (group.types.includes("code")) {
      for (const pkg of codeSources) {
        list.append(h("li", {}, `${pkg.name} ${pkg.version} (${pkg.license})`, pkg.url && " ", pkg.url && h("a", { href: pkg.url, rel: "noopener" }, pkg.url)));
      }
    }
    const body = list.childElementCount > 0 ? list : group.types.includes("code") ? h("p", {}, UI.noCode[lang]) : null;
    if (body) footer.append(h("section", { class: "source-group" }, h("h3", {}, group.label[lang]), body));
  }
  return footer;
}

function renderNav(content: Content, lang: Lang): HTMLElement {
  const list = h("ol");
  for (const section of content.sections) {
    list.append(
      h(
        "li",
        {},
        h(
          "a",
          { href: `#${section.id}`, "data-section": section.id },
          h("span", { class: "dot", "aria-hidden": "true" }),
          h("span", { class: "nav-label" }, `${section.order} ${section.nav[lang]}`),
        ),
      ),
    );
  }
  return h("nav", { class: "progress", "aria-label": UI.nav[lang] }, list);
}

function renderLegend(lang: Lang): HTMLElement {
  return h("p", { class: "legend" }, UI.legend[lang], " ", ...KINDS.flatMap((kind) => [badge(kind, lang), " "]));
}

export interface Page {
  header: HTMLElement;
  nav: HTMLElement;
  main: HTMLElement;
  footer: HTMLElement;
}

export function renderPage(content: Content, lang: Lang, base: string): Page {
  const numbers = numberSources(content);
  const header = h(
    "header",
    { class: "masthead" },
    h(
      "div",
      { class: "masthead-row" },
      h("div", {}, h("h1", {}, UI.siteTitle[lang]), h("p", { class: "subtitle" }, UI.subtitle[lang])),
      h("button", { type: "button", class: "lang-switch", "aria-label": UI.switchLabel[lang], lang: lang === "zh" ? "en" : "zh-CN" }, UI.switchTo[lang]),
    ),
    renderLegend(lang),
  );
  const main = h("main", { id: "content", tabindex: "-1" }, ...content.sections.map((s) => renderSection(s, content, numbers, lang, base)));
  return { header, nav: renderNav(content, lang), main, footer: renderSources(content, numbers, lang) };
}
