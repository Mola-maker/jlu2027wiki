import codeSources from "virtual:code-sources";
import { sources as fontSources } from "../fonts/manifest.json";
import { citesRelayedSource, citesUncheckedSource, numberSources } from "../content/numbering";
import { parseCues } from "../content/beats";
import { KINDS, parseSourceRef, type Beat, type Block, type Content, type Lang, type Section, type Source, type Stat } from "../content/types";
import { KIND_LABEL, SOURCE_GROUPS, UI, beatCount, pageLabel } from "../i18n";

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

// Drawn as SVG so the shapes match on every system; font glyphs for these vary and some render as emoji.
const KIND_ICON: Record<Block["kind"], string> = {
  background: '<rect x="2" y="2" width="12" height="12" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.6"/><rect x="5.5" y="5.5" width="5" height="5" fill="currentColor"/>',
  research: '<path d="M8 1.5 14.5 8 8 14.5 1.5 8Z" fill="currentColor"/>',
  demo: '<path d="M4 2.5v11L13.5 8Z" fill="currentColor"/>',
  idea: '<path d="M8 2 14 8 8 14 2 8Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2.2 1.6"/>',
  model: '<path d="M3.5 2.5h9v2.2H7l3.6 3.3L7 11.3h5.5v2.2h-9v-1.8L7.6 8 3.5 4.3Z" fill="currentColor"/>',
};

function icon(kind: Block["kind"]): Element {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "badge-icon");
  svg.innerHTML = KIND_ICON[kind];
  return svg;
}

function badge(kind: Block["kind"], lang: Lang): HTMLElement {
  return h("span", { class: `badge badge-${kind}` }, icon(kind), KIND_LABEL[kind][lang]);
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
    block.external && h("span", { class: "badge badge-external" }, UI.external[lang]),
    citesRelayedSource(content, block.sources) && h("span", { class: "badge badge-relayed" }, UI.relayed[lang]),
    citesUncheckedSource(content, block.sources) && h("span", { class: "badge badge-relayed" }, UI.unchecked[lang]),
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

/** A caption with the words that name something in the scene marked, for the 3D layer to tie together. */
function renderCaption(text: string): Child[] {
  return parseCues(text).map((span) => (span.cue ? h("span", { class: "cue", "data-cue": span.cue }, span.text) : span.text));
}

function renderStat(stat: Stat, lang: Lang): HTMLElement {
  return h(
    "p",
    { class: "beat-stat" },
    h("data", { class: "stat-value", value: String(stat.value) }, String(stat.value)),
    " ",
    h("span", { class: "stat-unit" }, stat.unit),
    " ",
    h("span", { class: "stat-label" }, stat.label[lang]),
    " ",
    badge(stat.kind, lang),
  );
}

interface Ctx {
  content: Content;
  numbers: Map<string, number>;
  lang: Lang;
  base: string;
}

/**
 * One beat: the caption says what to look at in the scene, the blocks under it explain it, and the
 * details hold what a reader can open. The 3D layer reads the data attributes to play the beat.
 */
function renderBeat(beat: Beat, index: number, total: number, blocks: Map<string, Block>, ctx: Ctx): HTMLElement {
  const render = (id: string) => renderBlock(blocks.get(id)!, ctx.content, ctx.numbers, ctx.lang, ctx.base);
  const attrs: Record<string, string> = { class: "beat", id: `beat-${beat.id}`, "data-beat": beat.id };
  if (beat.frames) attrs["data-frames"] = beat.frames.join(" ");
  if (beat.labels?.length) attrs["data-labels"] = beat.labels.join(" ");
  const body = beat.blocks ?? [];
  const more = beat.more ?? [];
  return h(
    "div",
    attrs,
    h("p", { class: "beat-meta" }, badge(beat.kind, ctx.lang), h("span", { class: "beat-count" }, beatCount(index, total))),
    h("p", { class: "beat-caption" }, ...renderCaption(beat.caption[ctx.lang])),
    beat.stat && renderStat(beat.stat, ctx.lang),
    body.length > 0 && h("div", { class: "beat-body" }, ...body.map(render)),
    // Open on the static page, which reads as a document; the 3D layer closes them to keep its captions short.
    more.length > 0 && h("details", { class: "beat-more", open: "" }, h("summary", {}, UI.more[ctx.lang]), ...more.map(render)),
  );
}

function renderSection(section: Section, content: Content, numbers: Map<string, number>, lang: Lang, base: string): HTMLElement {
  const ctx: Ctx = { content, numbers, lang, base };
  const blocks = new Map(section.blocks.map((b) => [b.id, b]));
  const beats = h("div", { class: "beats" });
  // The four needle types stay one list, as on the page before beats.
  let list: HTMLElement | null = null;
  section.beats.forEach((beat, i) => {
    const node = renderBeat(beat, i, section.beats.length, blocks, ctx);
    const isType = (beat.blocks ?? []).some((id) => blocks.get(id)?.role === "needle-type");
    if (!isType) {
      list = null;
      beats.append(node);
      return;
    }
    if (!list) {
      list = h("div", { class: "needle-types", role: "list" });
      beats.append(list);
    }
    node.setAttribute("role", "listitem");
    list.append(node);
  });
  return h(
    "section",
    {
      class: "chapter",
      id: section.id,
      "aria-labelledby": `h-${section.id}`,
      "data-order": String(section.order),
      style: `--beats: ${section.beats.length}`,
    },
    h(
      "div",
      { class: "chapter-frame" },
      h(
        "header",
        { class: "chapter-head" },
        h("p", { class: "chapter-no", "aria-hidden": "true" }, String(section.order).padStart(2, "0")),
        h("h2", { id: `h-${section.id}` }, section.title[lang]),
      ),
      beats,
    ),
    ...section.blocks.filter((b) => b.role === "figure").map((b) => renderBlock(b, content, numbers, lang, base)),
  );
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
          !source.verified && h("span", { class: "badge badge-relayed" }, source.via ? UI.relayed[lang] : UI.unchecked[lang]),
        ),
      );
    }
    if (group.types.includes("asset")) {
      for (const font of fontSources) {
        list.append(h("li", {}, `${font.name} (${font.license}) `, h("a", { href: font.url, rel: "noopener" }, font.url)));
      }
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
    h("p", { class: "scroll-hint", "aria-hidden": "true" }, UI.scrollHint[lang]),
  );
  const main = h("main", { id: "content", tabindex: "-1" }, ...content.sections.map((s) => renderSection(s, content, numbers, lang, base)));
  return { header, nav: renderNav(content, lang), main, footer: renderSources(content, numbers, lang) };
}
