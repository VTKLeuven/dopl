import { expect, test } from "@playwright/test";

/**
 * Dark mode (D-147): picked from the user menu, kept across reloads before the
 * first paint, and an embedded public form stays light whatever was picked,
 * unless the page around it passes `?theme=` (D-162).
 */
test("the theme switch in the user menu turns Dopl dark and back", async ({ page }) => {
  await page.goto("/vtk/home");
  await expect(page.locator("html[data-realtime]")).toBeAttached();
  const html = page.locator("html");

  const pick = async (name: "Light" | "Dark" | "System") => {
    await page.getByRole("button", { name: /Bram Janssens/ }).click();
    await page.getByRole("menuitem", { name: /Theme/ }).hover();
    await page.getByRole("menuitemradio", { name }).click();
  };

  await pick("Dark");
  await expect(html).toHaveClass(/\bdark\b/);
  const canvas = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(await canvas()).toBe("rgb(18, 18, 20)");

  // Settled by the head script on a full load, not after hydration.
  await page.reload();
  await expect(html).toHaveClass(/\bdark\b/);

  await page.goto("/f/it-support?embed=1");
  await expect(html).not.toHaveClass(/\bdark\b/);
  await page.goto("/f/it-support?embed=1&theme=dark");
  await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
  await expect(html).toHaveClass(/\bdark\b/);

  await page.goto("/vtk/home");
  await expect(page.locator("html[data-realtime]")).toBeAttached();
  await pick("Light");
  await expect(html).not.toHaveClass(/\bdark\b/);
  await pick("System");
  expect(await page.evaluate(() => localStorage.getItem("dopl-theme"))).toBeNull();
});
