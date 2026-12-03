import type { Lang } from "../content/types";
import type { DeliveryState } from "../physics/delivery";
import type { Spread } from "../physics/montecarlo";
import { param } from "../physics/params";
import type { Preset } from "./scene";
import { BACKINGS, GUIDE_STEPS, NEEDLE_TYPES, SITES, SLIDERS, fromPosition, sliderRange, toPosition, type BenchState, type Outcome, type Slider } from "./state";
import { LAB, fill } from "./strings";

export type Mode = "guided" | "free";
export type Slot = "a" | "b";
const PRESETS: Preset[] = ["overview", "section", "edge", "needle"];
const PRESET_LABEL: Record<Preset, keyof typeof LAB> = { overview: "viewOverview", section: "viewSection", edge: "viewEdge", needle: "viewNeedle" };
/** Positions on a log slider; enough that each keyboard step changes the rounded value. */
const LOG_STEPS = 100;

/** Everything the panel shows. The bench rebuilds this after every change and hands it to `sync`. */
export interface PanelModel {
  state: BenchState;
  mode: Mode;
  step: number;
  stepComplete: boolean;
  showHint: boolean;
  outcome: Outcome | null;
  stale: boolean;
  busy: boolean;
  many: { edge: Spread; samples: number } | null;
  manyProgress: { done: number; total: number } | null;
  sharesShown: boolean;
  slots: Record<Slot, Outcome | null>;
  heatmap: boolean;
  preset: Preset;
  delivery: { available: boolean; minutes: number; duration: number; playing: boolean; state: DeliveryState | null };
}

export interface PanelActions {
  set(change: Partial<BenchState>): void;
  press(): void;
  lift(): void;
  pressMany(): void;
  mode(mode: Mode): void;
  nextStep(): void;
  restart(): void;
  heatmap(on: boolean): void;
  preset(preset: Preset): void;
  zoom(factor: number): void;
  save(slot: Slot): void;
  deliveryAt(minutes: number): void;
  play(): void;
}

type Attrs = Record<string, string | boolean | undefined>;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Node | string | null)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    el.setAttribute(key, v === true ? "" : v);
  }
  for (const child of children) if (child !== null) el.append(child);
  return el;
}

let uid = 0;
const id = (name: string) => `bench-${name}-${++uid}`;

/** Number formats for one language. */
export function formats(lang: Lang) {
  const locale = lang === "zh" ? "zh-CN" : "en";
  const pct = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 });
  const num = (digits: number) => new Intl.NumberFormat(locale, { maximumSignificantDigits: digits });
  return {
    percent: (v: number) => pct.format(v),
    number: (v: number, digits = 2) => num(digits).format(v),
    unit: (v: number, unit: string, digits = 2) => `${num(digits).format(v)} ${unit}`,
  };
}

/** The bench's controls and readouts. Built once per language; `sync` only updates what changes. */
export class Panel {
  readonly element: HTMLElement;
  private readonly f: ReturnType<typeof formats>;
  private readonly refs = {
    modes: new Map<Mode, HTMLButtonElement>(),
    radios: new Map<string, HTMLInputElement>(),
    sliders: new Map<Slider["key"], { input: HTMLInputElement; output: HTMLOutputElement; slider: Slider }>(),
    presets: new Map<Preset, HTMLButtonElement>(),
    slotButtons: new Map<Slot, HTMLButtonElement>(),
  };
  private readonly guide: HTMLElement;
  private readonly stepOf: HTMLElement;
  private readonly task: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly nextButton: HTMLButtonElement;
  private readonly restartButton: HTMLButtonElement;
  private readonly rigidNote: HTMLElement;
  private readonly pressButton: HTMLButtonElement;
  private readonly liftButton: HTMLButtonElement;
  private readonly manyButton: HTMLButtonElement;
  private readonly status: HTMLElement;
  private readonly summary: HTMLElement;
  private readonly staleNote: HTMLElement;
  private readonly details: HTMLElement;
  private readonly legendShare: HTMLElement;
  private readonly heatmapBox: HTMLInputElement;
  private readonly heatmapScale: HTMLElement;
  private readonly compare: HTMLTableSectionElement;
  private readonly deliveryRange: HTMLInputElement;
  private readonly deliveryOutput: HTMLOutputElement;
  private readonly deliveryPlay: HTMLButtonElement;
  private readonly deliveryText: HTMLElement;
  private readonly notes: HTMLDialogElement;

  constructor(
    private readonly lang: Lang,
    private readonly actions: PanelActions,
  ) {
    this.f = formats(lang);
    const t = (key: keyof typeof LAB) => (LAB[key] as { zh: string; en: string })[lang];
    const titleId = id("title");

    this.notes = h(
      "dialog",
      { class: "bench-notes", "aria-labelledby": `${titleId}-notes` },
      h("h3", { id: `${titleId}-notes` }, t("notesTitle")),
      h("ul", {}, ...LAB.notes.map((n) => h("li", {}, n[lang]))),
      h("form", { method: "dialog" }, h("button", { type: "submit", class: "bench-button" }, t("notesClose"))),
    );
    const notesButton = h("button", { type: "button", class: "bench-link" }, t("notesOpen"));
    notesButton.addEventListener("click", () => this.notes.showModal());
    const head = h(
      "div",
      { class: "bench-head" },
      h("h3", { id: titleId, class: "bench-title" }, t("title")),
      h("span", { class: "badge badge-model" }, t("modelBadge")),
      notesButton,
    );

    const modes = h("div", { class: "bench-modes", role: "group", "aria-label": `${t("modeGuided")} / ${t("modeFree")}` });
    for (const mode of ["guided", "free"] as const) {
      const button = h("button", { type: "button", class: "bench-chip", "aria-pressed": "false" }, t(mode === "guided" ? "modeGuided" : "modeFree"));
      button.addEventListener("click", () => this.actions.mode(mode));
      this.refs.modes.set(mode, button);
      modes.append(button);
    }

    this.stepOf = h("p", { class: "bench-step" });
    this.task = h("p", { class: "bench-task" });
    this.hint = h("p", { class: "bench-hint" });
    this.nextButton = this.button(t("stepNext"), () => this.actions.nextStep(), "bench-button bench-primary");
    this.restartButton = this.button(t("stepRestart"), () => this.actions.restart());
    this.guide = h(
      "section",
      { class: "bench-guide", "aria-label": t("modeGuided") },
      this.stepOf,
      this.task,
      this.hint,
      h("div", { class: "bench-row" }, this.nextButton, this.restartButton),
    );

    const needleGroup = this.group(t("groupNeedle"));
    needleGroup.append(this.radios("type", t("type"), NEEDLE_TYPES, (v) => this.actions.set({ type: v })));
    for (const key of ["length", "tip", "pitch"] as const) needleGroup.append(this.slider(key));
    const backingGroup = this.group(t("groupBacking"));
    backingGroup.append(this.radios("backing", t("backing"), BACKINGS, (v) => this.actions.set({ backing: v })));
    this.rigidNote = h("p", { class: "bench-note" }, t("rigidNote"));
    backingGroup.append(this.rigidNote);
    for (const key of ["thickness", "modulus"] as const) backingGroup.append(this.slider(key));
    const siteGroup = this.group(t("groupSite"));
    siteGroup.append(this.radios("site", t("site"), SITES, (v) => this.actions.set({ site: v })), this.slider("force"));
    const controls = h("div", { class: "bench-controls" }, needleGroup, backingGroup, siteGroup);

    this.pressButton = this.button(t("press"), () => this.actions.press(), "bench-button bench-primary");
    this.liftButton = this.button(t("lift"), () => this.actions.lift());
    this.manyButton = this.button(t("pressMany"), () => this.actions.pressMany());
    this.status = h("p", { class: "bench-status", role: "status" });
    const actionsRow = h("div", { class: "bench-actions" }, this.pressButton, this.liftButton, this.manyButton, this.status);

    this.summary = h("p", { class: "bench-summary", "aria-live": "polite" });
    this.staleNote = h("p", { class: "bench-note bench-stale" }, t("stale"));
    this.details = h("dl", { class: "bench-readout" });
    this.legendShare = h("p", { class: "bench-legend-share" }, t("legendShare"));
    const heatId = id("heat");
    this.heatmapBox = h("input", { type: "checkbox", id: heatId });
    this.heatmapBox.addEventListener("change", () => this.actions.heatmap(this.heatmapBox.checked));
    this.heatmapScale = h("span", { class: "bench-heat-scale" });
    const results = h(
      "section",
      { class: "bench-results", "aria-label": t("results") },
      h("h4", {}, t("results")),
      this.summary,
      this.staleNote,
      this.details,
      h(
        "div",
        { class: "bench-legend" },
        h("p", {}, h("span", { class: "bench-swatch", "aria-hidden": "true" }), t("legendProblem")),
        this.legendShare,
        h("p", {}, this.heatmapBox, " ", h("label", { for: heatId }, t("heatmap")), " ", this.heatmapScale),
      ),
    );

    this.compare = h("tbody");
    const compareHead = h("div", { class: "bench-row" }, h("h4", {}, t("compare")));
    for (const slot of ["a", "b"] as const) {
      const button = this.button(t(slot === "a" ? "saveA" : "saveB"), () => this.actions.save(slot));
      this.refs.slotButtons.set(slot, button);
      compareHead.append(button);
    }
    const compare = h(
      "section",
      { class: "bench-compare" },
      compareHead,
      h(
        "table",
        {},
        h("thead", {}, h("tr", {}, h("th", { scope: "col" }, t("columnMeasure")), h("th", { scope: "col" }, "A"), h("th", { scope: "col" }, "B"), h("th", { scope: "col" }, t("columnNow")))),
        this.compare,
      ),
    );

    const views = h("div", { class: "bench-row", role: "group", "aria-label": t("views") });
    for (const preset of PRESETS) {
      const button = h("button", { type: "button", class: "bench-chip", "aria-pressed": "false" }, t(PRESET_LABEL[preset]));
      button.addEventListener("click", () => this.actions.preset(preset));
      this.refs.presets.set(preset, button);
      views.append(button);
    }
    views.append(
      this.button("+", () => this.actions.zoom(1.25), "bench-chip", t("zoomIn")),
      this.button("−", () => this.actions.zoom(0.8), "bench-chip", t("zoomOut")),
    );
    const viewSection = h("section", { class: "bench-views" }, h("h4", {}, t("views")), views, h("p", { class: "bench-note" }, t("dragHint")));

    const deliveryId = id("delivery");
    this.deliveryRange = h("input", { type: "range", id: deliveryId, min: "0", max: "100", step: "1", value: "0" });
    this.deliveryRange.addEventListener("input", () => this.actions.deliveryAt(Number(this.deliveryRange.value)));
    this.deliveryOutput = h("output", { for: deliveryId });
    this.deliveryPlay = this.button(t("deliveryPlay"), () => this.actions.play());
    this.deliveryText = h("p", { class: "bench-delivery-text" });
    const delivery = h(
      "section",
      { class: "bench-delivery" },
      h("h4", {}, t("delivery")),
      h("div", { class: "bench-field" }, h("label", { for: deliveryId }, t("deliveryTime")), this.deliveryOutput, this.deliveryRange),
      h("div", { class: "bench-row" }, this.deliveryPlay),
      this.deliveryText,
    );

    this.element = h(
      "div",
      { class: "bench-panel", role: "region", "aria-labelledby": titleId, lang: lang === "zh" ? "zh-CN" : "en" },
      head,
      modes,
      this.guide,
      controls,
      actionsRow,
      results,
      compare,
      viewSection,
      delivery,
      this.notes,
    );
  }

  sync(model: PanelModel): void {
    const { lang, f } = this;
    const t = (key: keyof typeof LAB) => (LAB[key] as { zh: string; en: string })[lang];
    const { state, outcome } = model;

    for (const [mode, button] of this.refs.modes) button.setAttribute("aria-pressed", String(mode === model.mode));
    this.guide.hidden = model.mode !== "guided";
    const finished = model.step >= GUIDE_STEPS - 1 && model.stepComplete;
    this.stepOf.textContent = fill(LAB.stepOf[lang], { n: Math.min(model.step + 1, GUIDE_STEPS), total: GUIDE_STEPS });
    this.task.textContent = LAB.guide[Math.min(model.step, GUIDE_STEPS - 1)]![lang];
    this.hint.textContent = model.stepComplete ? (finished ? t("guideFinished") : t("stepDone")) : model.showHint ? LAB.guideHints[model.step]![lang] : "";
    this.hint.classList.toggle("bench-done", model.stepComplete);
    this.nextButton.hidden = !model.stepComplete || finished;
    this.restartButton.hidden = model.step === 0 && !finished;

    for (const [key, input] of this.refs.radios) {
      const [group, v] = key.split(":") as [keyof BenchState, string];
      input.checked = state[group] === v;
    }
    for (const [key, { input, output, slider }] of this.refs.sliders) {
      const v = state[key];
      if (document.activeElement !== input) input.value = String(slider.log ? Math.round(toPosition(slider, v) * LOG_STEPS) : v);
      const text = f.unit(v, slider.unit, 3);
      output.textContent = text;
      input.setAttribute("aria-valuetext", text);
      if (key === "thickness" || key === "modulus") input.disabled = state.backing === "rigid";
    }
    this.rigidNote.hidden = state.backing !== "rigid";

    this.pressButton.disabled = model.busy;
    this.liftButton.disabled = model.busy || !outcome;
    this.manyButton.disabled = model.busy || model.manyProgress !== null;
    this.status.textContent = model.manyProgress
      ? fill(LAB.manyProgress[lang], model.manyProgress)
      : model.busy
        ? t("pressing")
        : "";

    this.summary.textContent = outcome
      ? fill(LAB.summary[lang], {
          force: f.unit(outcome.state.force, "N"),
          centre: f.percent(outcome.metrics.centreInserted),
          edge: f.percent(outcome.metrics.edgeInserted),
          intact: f.percent(outcome.metrics.intactFraction),
        })
      : t("noResult");
    this.staleNote.hidden = !(outcome && model.stale);
    this.details.replaceChildren(...(outcome ? this.readout(model, outcome) : []));
    this.legendShare.hidden = !model.sharesShown;
    this.heatmapBox.checked = model.heatmap;
    this.heatmapScale.textContent = outcome && model.heatmap ? fill(LAB.heatmapScale[lang], { peak: f.unit(outcome.result.peakSkinPressure, "kPa") }) : "";

    for (const button of this.refs.slotButtons.values()) button.disabled = !outcome || model.stale;
    this.compare.replaceChildren(...this.compareRows(model));

    for (const [preset, button] of this.refs.presets) button.setAttribute("aria-pressed", String(preset === model.preset));

    const d = model.delivery;
    this.deliveryRange.disabled = !d.available;
    this.deliveryPlay.disabled = !d.available;
    this.deliveryRange.max = String(d.duration);
    this.deliveryRange.step = String(d.duration / 100);
    if (document.activeElement !== this.deliveryRange) this.deliveryRange.value = String(d.minutes);
    const minutes = fill(LAB.minutes[lang], { n: f.number(d.minutes, 2) });
    this.deliveryOutput.textContent = minutes;
    this.deliveryRange.setAttribute("aria-valuetext", minutes);
    this.deliveryPlay.textContent = d.playing ? t("deliveryPause") : t("deliveryPlay");
    this.deliveryText.textContent = d.available ? this.deliveryLine(state.type, d.state) : t("deliveryNeedsPress");
  }

  dispose(): void {
    if (this.notes.open) this.notes.close();
    this.element.remove();
  }

  // --- pieces ----------------------------------------------------------------------------------

  private group(legend: string): HTMLFieldSetElement {
    return h("fieldset", { class: "bench-group" }, h("legend", {}, legend));
  }

  private button(label: string, onClick: () => void, className = "bench-button", ariaLabel?: string): HTMLButtonElement {
    const button = h("button", { type: "button", class: className, "aria-label": ariaLabel }, label);
    button.addEventListener("click", onClick);
    return button;
  }

  private radios<V extends string>(group: "type" | "backing" | "site", label: string, values: readonly V[], onPick: (v: V) => void): HTMLElement {
    const name = id(group);
    const box = h("div", { class: "bench-radios", role: "radiogroup", "aria-label": label });
    for (const v of values) {
      const input = h("input", { type: "radio", name, value: v, id: `${name}-${v}` });
      input.addEventListener("change", () => input.checked && onPick(v));
      this.refs.radios.set(`${group}:${v}`, input);
      box.append(h("label", { class: "bench-radio" }, input, h("span", {}, (LAB[v as keyof typeof LAB] as { zh: string; en: string })[this.lang])));
    }
    return h("div", { class: "bench-field" }, h("span", { class: "bench-label", "aria-hidden": "true" }, label), box);
  }

  private slider(key: Slider["key"]): HTMLElement {
    const slider = SLIDERS.find((s) => s.key === key)!;
    const { min, max } = sliderRange(slider);
    const inputId = id(key);
    const input = slider.log
      ? h("input", { type: "range", id: inputId, min: "0", max: String(LOG_STEPS), step: "1" })
      : h("input", { type: "range", id: inputId, min: String(min), max: String(max), step: String(slider.step) });
    input.addEventListener("input", () => {
      const raw = Number(input.value);
      this.actions.set({ [key]: slider.log ? fromPosition(slider, raw / LOG_STEPS) : raw });
    });
    const output = h("output", { for: inputId });
    this.refs.sliders.set(key, { input, output, slider });
    const p = param(slider.path);
    const label = (LAB[key] as { zh: string; en: string })[this.lang];
    const tags: (Node | string)[] = [];
    if (p.status === "assumption") tags.push(h("span", { class: "bench-assumption", title: p.note }, (LAB.assumption as { zh: string; en: string })[this.lang]));
    if (p.source && document.getElementById(`src-${p.source}`)) {
      tags.push(h("a", { class: "cite", href: `#src-${p.source}` }, (LAB.see as { zh: string; en: string })[this.lang]));
    }
    return h("div", { class: "bench-field" }, h("label", { for: inputId }, label), output, ...tags, input);
  }

  private readout(model: PanelModel, outcome: Outcome): HTMLElement[] {
    const { lang, f } = this;
    const m = outcome.metrics;
    const r = outcome.result;
    const states = [
      ["inserted", LAB.stateInserted],
      ["touching", LAB.stateTouching],
      ["lifted", LAB.stateLifted],
      ["buckled", LAB.stateBuckled],
      ["sunk", LAB.stateSunk],
    ] as const;
    const counts = states
      .map(([state, label]) => [label[lang], r.needles.filter((n) => n.state === state).length] as const)
      .filter(([, n]) => n > 0)
      .map(([label, n]) => `${label} ${n}`)
      .join(" · ");
    const row = (term: string, desc: string) => [h("dt", {}, term), h("dd", {}, desc)];
    const many = model.many;
    const rows = [
      ...row(LAB.centreEdge[lang], `${f.percent(m.centreInserted)} / ${f.percent(m.edgeInserted)}`),
      ...row(LAB.intact[lang], f.percent(m.intactFraction)),
      ...row(
        LAB.spreadRow[lang],
        many ? fill(LAB.spreadValue[lang], { mean: f.percent(many.edge.mean), sd: f.percent(many.edge.sd), n: many.samples }) : LAB.spreadNone[lang],
      ),
      ...row(LAB.safety[lang], f.number(m.marginOfSafety)),
      ...row(LAB.pressure[lang], f.unit(m.peakSkinPressure, "kPa")),
      ...row(
        LAB.wrinkles[lang],
        r.wrinkle.active
          ? fill(LAB.wrinklesValue[lang], { n: r.wrinkle.count, wavelength: f.unit(r.wrinkle.wavelength, "mm"), lifted: m.wrinkleLifted })
          : LAB.wrinklesNone[lang],
      ),
      ...row(LAB.counts[lang], counts),
    ];
    if (!r.converged) rows.push(h("dd", { class: "bench-note" }, LAB.notConverged[lang]));
    return rows;
  }

  private compareRows(model: PanelModel): HTMLTableRowElement[] {
    const { lang, f } = this;
    const columns = [model.slots.a, model.slots.b, model.stale ? null : model.outcome];
    const rows: [string, (o: Outcome) => string][] = [
      [LAB.type[lang], (o) => LAB[o.state.type][lang]],
      [LAB.backing[lang], (o) => (o.state.backing === "rigid" ? LAB.rigid[lang] : `${LAB[o.state.backing][lang]} ${f.unit(o.state.thickness, "µm")}, ${f.unit(o.state.modulus, "MPa")}`)],
      [LAB.site[lang], (o) => LAB[o.state.site][lang]],
      [LAB.force[lang], (o) => f.unit(o.state.force, "N")],
      [LAB.centreEdge[lang], (o) => `${f.percent(o.metrics.centreInserted)} / ${f.percent(o.metrics.edgeInserted)}`],
      [LAB.intact[lang], (o) => f.percent(o.metrics.intactFraction)],
      [LAB.pressure[lang], (o) => f.unit(o.metrics.peakSkinPressure, "kPa")],
    ];
    return rows.map(([label, cell]) =>
      h("tr", {}, h("th", { scope: "row" }, label), ...columns.map((o) => h("td", {}, o ? cell(o) : LAB.slotEmpty[lang]))),
    );
  }

  private deliveryLine(type: BenchState["type"], state: DeliveryState | null): string {
    const { lang, f } = this;
    if (!state) return "";
    const progress = f.percent(state.progress);
    const delivered = f.percent(state.delivered ?? 0);
    switch (type) {
      case "dissolving":
        return fill(LAB.deliveryDissolving[lang], { progress, delivered });
      case "coated":
        return fill(LAB.deliveryCoated[lang], { progress, delivered });
      case "solid":
        return fill(LAB.deliverySolid[lang], { progress });
      case "hollow":
        return fill(LAB.deliveryHollow[lang], { volume: f.unit(state.volume ?? 0, "µL") });
    }
  }
}
