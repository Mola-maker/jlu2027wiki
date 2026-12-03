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

/** The section in the middle of the window and how far into it the window is, to return there after a re-render. */
function readingPlace(): { id: string; offset: number } | null {
  const middle = window.innerHeight / 2;
  for (const section of document.querySelectorAll<HTMLElement>("section.chapter")) {
    const rect = section.getBoundingClientRect();
    if (rect.top <= middle && rect.bottom > middle) return { id: section.id, offset: -rect.top };
  }
  return null;
}

function render(lang: Lang): void {
  const keep = readingPlace();
  document.documentElement.lang = HTML_LANG[lang];
  document.title = UI.siteTitle[lang];
  skip.textContent = UI.skip[lang];

  const page = renderPage(content, lang, import.meta.env.BASE_URL);
  root.replaceChildren(page.header, page.nav, page.main, page.footer);
  page.header.querySelector("button.lang-switch")!.addEventListener("click", () => switchLang(lang === "zh" ? "en" : "zh"));
  trackCurrentSection(page.nav);
  enhancer.update(lang);
  const section = keep && document.getElementById(keep.id);
  if (section) window.scrollTo({ top: section.getBoundingClientRect().top + window.scrollY + keep.offset, behavior: "instant" });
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
