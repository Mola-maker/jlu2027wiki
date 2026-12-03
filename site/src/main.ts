import "./fonts/fonts.css";
import "./styles.css";
import { content } from "./content";
import type { Lang } from "./content/types";
import { Enhancer } from "./enhance";
import { HTML_LANG, STORAGE_KEY, UI, resolveLang } from "./i18n";
import { renderPage } from "./ui/render";

const root = document.getElementById("app")!;
const skip = document.querySelector<HTMLAnchorElement>(".skip-link")!;
let observer: IntersectionObserver | null = null;
const enhancer = new Enhancer(import.meta.env.BASE_URL);

function readStoredLang(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeLang(lang: Lang): void {
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Storage can be blocked; the URL parameter still carries the choice.
  }
}

function trackCurrentSection(nav: HTMLElement): void {
  observer?.disconnect();
  const links = new Map<string, HTMLAnchorElement>();
  nav.querySelectorAll<HTMLAnchorElement>("a[data-section]").forEach((a) => links.set(a.dataset.section!, a));
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        links.forEach((a, id) => {
          if (id === entry.target.id) a.setAttribute("aria-current", "location");
          else a.removeAttribute("aria-current");
        });
      }
    },
    { rootMargin: "-45% 0px -50% 0px" },
  );
  document.querySelectorAll("section.chapter").forEach((section) => observer!.observe(section));
}

function currentSectionId(): string | null {
  return document.querySelector<HTMLAnchorElement>(".progress a[aria-current]")?.dataset.section ?? null;
}

function render(lang: Lang): void {
  const keep = currentSectionId();
  document.documentElement.lang = HTML_LANG[lang];
  document.title = UI.siteTitle[lang];
  skip.textContent = UI.skip[lang];

  const page = renderPage(content, lang, import.meta.env.BASE_URL);
  root.replaceChildren(page.header, page.nav, page.main, page.footer);
  page.header.querySelector("button.lang-switch")!.addEventListener("click", () => switchLang(lang === "zh" ? "en" : "zh"));
  trackCurrentSection(page.nav);
  if (keep) document.getElementById(keep)?.scrollIntoView({ block: "start", behavior: "instant" });
  enhancer.update(lang);
}

function switchLang(lang: Lang): void {
  storeLang(lang);
  const url = new URL(window.location.href);
  url.searchParams.set("lang", lang);
  history.replaceState(null, "", url);
  render(lang);
  document.querySelector<HTMLButtonElement>("button.lang-switch")?.focus();
}

render(resolveLang(window.location.search, readStoredLang()));
