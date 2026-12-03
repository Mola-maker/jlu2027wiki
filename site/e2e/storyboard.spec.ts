import { expect, test } from "@playwright/test";

// Software WebGL, so the storyboard runs on machines without a GPU.
test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] } });

test("draws the storyboard and hands section 5 to the bench, which presses and reports", async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  await page.goto("./?lang=zh&3d=on");
  await expect(page.locator("html")).toHaveClass(/\bl1\b/);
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

  // The panel is taller than the screen; the bench must stay on until the next section starts.
  await page.evaluate(() => window.scrollBy({ top: 1200, behavior: "instant" }));
  await expect(page.locator("html")).toHaveClass(/\bl1-bench\b/);
  expect(errors).toEqual([]);
});

test("holds a storyboard shot for review with ?shot=", async ({ page }) => {
  await page.goto("./?lang=en&3d=on&shot=s3:0.5&chrome=off");
  await expect(page.locator("html")).toHaveClass(/\bl1-clean\b/);
  await expect(page.locator(".stage-label:not([hidden])").first()).toBeVisible({ timeout: 60_000 });
});
