import { expect, test, type Page } from "@playwright/test";

const SECTIONS = ["problem", "what-is", "principle", "fit", "engineering", "outlook"];

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  return errors;
}

for (const lang of ["zh", "en"] as const) {
  test(`shows all six sections with their stills in ${lang}`, async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    // The stills belong to the static page; with WebGL the storyboard takes their place.
    await page.goto(`./?lang=${lang}&3d=off`);
    await expect(page.locator("html")).toHaveAttribute("lang", lang === "zh" ? "zh-CN" : "en");

    for (const id of SECTIONS) {
      const section = page.locator(`section#${id}`);
      await section.scrollIntoViewIfNeeded();
      await expect(section.locator("h2")).toBeVisible();
      const still = section.locator("figure img");
      await still.scrollIntoViewIfNeeded();
      await expect.poll(() => still.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`${lang}-${id}.png`) });
    }
    expect(errors).toEqual([]);
  });
}

test("labels every block and links every citation to a listed source", async ({ page }) => {
  await page.goto("./");
  const blocks = page.locator("main .block");
  const count = await blocks.count();
  expect(count).toBeGreaterThan(0);
  await expect(page.locator("main .block .block-meta .badge:first-child")).toHaveCount(count);

  const targets = await page.locator("a.cite").evaluateAll((links) => links.map((a) => a.getAttribute("href")));
  expect(targets.length).toBeGreaterThan(0);
  for (const href of new Set(targets)) {
    await expect(page.locator(`footer.sources ${href}`)).toHaveCount(1);
  }
});

test("tells every section in beats whose captions read as plain text", async ({ page }) => {
  await page.goto("./?3d=off");
  for (const id of SECTIONS) {
    expect(await page.locator(`section#${id} .beat`).count()).toBeGreaterThan(0);
  }
  for (const caption of await page.locator(".beat-caption").allTextContents()) {
    expect(caption).not.toMatch(/\]\(/);
  }
  await expect(page.locator(".beat-caption .cue").first()).toBeVisible();
  // The static page reads as a document, so the details are open.
  await expect(page.locator("details.beat-more:not([open])")).toHaveCount(0);
});

test("lists exactly four needle types", async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#principle .needle-types > [role=listitem]")).toHaveCount(4);
});

test("switches language and remembers the choice", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: "切换到英文" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page).toHaveURL(/\?lang=en$/);
  await expect(page.locator("h1")).toContainText("Microneedles");

  await page.goto("./");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("marks the section in view in the side navigation", async ({ page }) => {
  // On L0: the tracking is the same on both layers, and on a software GPU the 3D layer's start-up
  // blocks the main thread for seconds, which holds the observer's callback past the timeout.
  await page.goto("./?3d=off");
  await page.locator("section#fit").evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
  await expect(page.locator('.progress a[data-section="fit"]')).toHaveAttribute("aria-current", "location");
});

test("reads fully with reduced motion", async ({ page }) => {
  const errors = collectErrors(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("./");
  await expect(page.locator("section.chapter")).toHaveCount(SECTIONS.length);
  await expect(page.locator("footer.sources h2")).toBeVisible();
  expect(errors).toEqual([]);
});
