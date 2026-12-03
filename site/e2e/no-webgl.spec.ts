import { expect, test } from "@playwright/test";

test.use({ launchOptions: { args: ["--disable-webgl", "--disable-webgl2"] } });

test("serves the static page with its stills when WebGL is missing, even if 3D is asked for", async ({ page }) => {
  await page.goto("./?3d=on");
  await expect(page.locator("html")).not.toHaveClass(/\bl1\b/);
  await expect(page.locator("canvas.stage")).toHaveCount(0);
  const still = page.locator("section#problem figure img");
  await expect(still).toBeVisible();
});
