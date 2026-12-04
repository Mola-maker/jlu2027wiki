import { expect, test } from "@playwright/test";

// Software WebGL, so the storyboard runs on machines without a GPU.
test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] } });
// Avoid running multiple SwiftShader WebGL contexts in parallel on 2-core CI runners.
test.describe.configure({ mode: "serial" });

test("draws the storyboard and hands section 5 to the bench, which presses and reports", async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  await page.goto("./?lang=zh&3d=on");
  await expect(page.locator("html")).toHaveClass(/\bl1\b/, { timeout: 60_000 });
  await expect(page.locator("canvas.stage")).toBeVisible();

  await page.locator("section#engineering").evaluate((el) => window.scrollTo({ top: (el as HTMLElement).offsetTop, behavior: "instant" }));
  const panel = page.locator(".bench-panel");
  await expect(panel).toBeVisible({ timeout: 60_000 });
  await expect(page.locator("html")).toHaveClass(/\bl1-bench\b/);

  const summary = panel.locator(".bench-summary");
  const before = await summary.textContent();
  const press = panel.getByRole("button", { name: "按压", exact: true });
  await press.click();
  await expect(summary).not.toHaveText(before ?? "", { timeout: 120_000 });
  await expect(press).toBeEnabled({ timeout: 120_000 });

  // The panel is taller than the screen; the bench must stay on until the next section reaches the middle of the window.
  await page.locator("section#engineering").evaluate((el) => {
    const bottom = el.getBoundingClientRect().bottom + window.scrollY;
    window.scrollTo({ top: bottom - window.innerHeight / 2 - 40, behavior: "instant" });
  });
  await expect(page.locator("html")).toHaveClass(/\bl1-bench\b/);
  expect(errors).toEqual([]);
});

test("holds a storyboard shot for review with ?shot=", async ({ page }) => {
  await page.goto("./?lang=en&3d=on&shot=s3:0.5&chrome=off");
  await expect(page.locator("html")).toHaveClass(/\bl1-clean\b/, { timeout: 60_000 });
  await expect(page.locator(".stage-label:not([hidden])").first()).toBeVisible({ timeout: 60_000 });
});

test("plays a beat where the reader stops and ties its marked words to the scene", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("./?lang=zh&3d=on");
  await expect(page.locator("html")).toHaveClass(/\bl1\b/, { timeout: 60_000 });
  // Section 1's second beat, where its move has finished: the title, one beat, then most of the next.
  await page.locator("section#problem").evaluate((el) => {
    window.scrollTo({ top: (el as HTMLElement).offsetTop + (0.7 + 1 + 0.875) * window.innerHeight, behavior: "instant" });
  });
  const beat = page.locator("#beat-s1-ointment");
  await expect(beat).toHaveClass(/\bis-active\b/, { timeout: 60_000 });
  await expect(beat.locator(".beat-caption")).toBeVisible();
  await expect(page.locator(".stage-label-cued:not([hidden])")).toHaveCount(1, { timeout: 60_000 });

  await beat.locator(".cue").hover();
  await expect(page.locator(".stage-label-hot")).toHaveCount(1);
});

test("keeps 3D active when desktop window resizes below 960px", async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto("./?lang=zh");
  await expect(page.locator("html")).toHaveClass(/\bl1\b/, { timeout: 60_000 });
  await expect(page.locator("canvas.stage")).toBeVisible();

  await page.setViewportSize({ width: 720, height: 800 });
  await page.waitForTimeout(400);
  await expect(page.locator("html")).toHaveClass(/\bl1\b/);
  await expect(page.locator("canvas.stage")).toBeVisible();
});

test("runs 3D storyboard and pinned bench automatically on a mobile viewport", async ({ browser }) => {
  test.setTimeout(180_000);
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  try {
    await page.goto("./?lang=zh");
    await expect(page.locator("html")).toHaveClass(/\bl1\b/, { timeout: 60_000 });
    await expect(page.locator("canvas.stage")).toBeVisible();

    await page.locator("section#problem").evaluate((el) => {
      window.scrollTo({ top: (el as HTMLElement).offsetTop + (0.7 + 1 + 0.875) * window.innerHeight, behavior: "instant" });
    });
    const beat = page.locator("#beat-s1-ointment");
    await expect(beat).toHaveClass(/\bis-active\b/, { timeout: 60_000 });
    const caption = beat.locator(".beat-caption");
    await expect(caption).toBeVisible();
    const box = await caption.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(390);
    expect(box!.y + box!.height).toBeLessThanOrEqual(844);

    // Ensure storyboard canvas does not steal touch scroll and beats do not trap overscroll on mobile.
    expect(await page.locator("canvas.stage").evaluate((el) => getComputedStyle(el).pointerEvents)).toBe("none");
    expect(await beat.evaluate((el) => getComputedStyle(el).overscrollBehaviorY)).toBe("auto");

    // Advance past beat 3/9 into beat 4/9 and confirm caption stays visible.
    await page.locator("section#problem").evaluate((el) => {
      window.scrollTo({ top: (el as HTMLElement).offsetTop + (0.7 + 3 + 0.875) * window.innerHeight, behavior: "instant" });
    });
    const beat4 = page.locator("#beat-s1-barrier-beat");
    await expect(beat4).toHaveClass(/\bis-active\b/, { timeout: 60_000 });
    await expect(beat4.locator(".beat-caption")).toBeVisible();

    await page.locator("section#engineering").evaluate((el) => window.scrollTo({ top: (el as HTMLElement).offsetTop, behavior: "instant" }));
    const panel = page.locator(".bench-panel");
    await expect(panel).toBeVisible({ timeout: 60_000 });
    await expect(page.locator("html")).toHaveClass(/\bl1-bench\b/);

    const summary = panel.locator(".bench-summary");
    const before = await summary.textContent();
    const press = panel.getByRole("button", { name: "按压", exact: true });
    await press.click();
    await expect(summary).not.toHaveText(before ?? "", { timeout: 120_000 });
    await expect(press).toBeEnabled({ timeout: 120_000 });
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("keeps 3D active under prefers-reduced-motion when WebGL is available", async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("./?lang=zh");
  await expect(page.locator("html")).toHaveClass(/\bl1\b/, { timeout: 60_000 });
  await expect(page.locator("canvas.stage")).toBeVisible();
});
