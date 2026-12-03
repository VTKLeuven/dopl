import { expect, test, type Browser, type Page } from "@playwright/test";

/**
 * Code agents (Phase 9) end to end: a request on the seeded "Website bug"
 * form (auto-fix on) starts a code run in the worker; the fake Hermes reads
 * the ticket through Dopl's MCP server and reports a pull request, which
 * accepts the request and moves the item to In review with a PR card. A
 * question gets "no code change" instead. Needs the worker with the dev
 * fakes and the seed (see docs/ops/code-agents.md §5).
 */

const uniq = () => Math.random().toString(36).slice(2, 7);
const shots = "../../docs/screenshots/phase-9";

async function submit(browser: Browser, summary: string, details: string) {
  const ctx = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await ctx.newPage();
  await page.goto("/f/website-bug");
  await expect(page.getByTestId("public-form")).toBeVisible();
  await page.locator("#pf-summary").fill(summary);
  await page.locator("#pf-details").fill(details);
  await page.locator("#pf-email").fill(`erin-${uniq()}@example.test`);
  await page.locator("#pf-name").fill("Erin External");
  await page.waitForTimeout(2_100); // the minimum fill time
  await page
    .getByRole("button", { name: "Report a bug" })
    .or(page.getByRole("button", { name: "Send" }))
    .first()
    .click();
  await expect(page.getByTestId("form-success")).toContainText(/#\d+/);
  await ctx.close();
}

/** The item, once the agent's pull request has turned the request into a WEB item. */
async function openWebItem(page: Page, title: string) {
  // The list is virtualised; search so the row renders whatever its group.
  const row = page.getByTestId("item-row").filter({ hasText: title });
  await expect(async () => {
    await page.goto("/vtk/p/WEB/items");
    const list = page.getByRole("radio", { name: "List" });
    if ((await list.getAttribute("data-state")) !== "on") await list.click();
    await page.getByRole("textbox", { name: "Search items…" }).fill(title);
    await expect(row).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 45_000 });
  await row.click();
  const peek = page.getByTestId("peek");
  await expect(peek).toBeVisible();
  return peek;
}

test.describe("code agents", () => {
  test("auto-fix turns a form request into a pull request in review", async ({ page, browser }) => {
    const title = `Agenda shows last year ${uniq()}`;
    await submit(browser, title, "On vtk.be/agenda the events are from 2025.");
    const peek = await openWebItem(page, title);
    const pr = peek.getByTestId("pull-request");
    await expect(pr).toBeVisible();
    await expect(pr).toContainText("VTKLeuven/website#");
    await expect(peek.getByTestId("agent-run").first()).toHaveAttribute(
      "data-status",
      "COMPLETED",
      {
        timeout: 30_000,
      },
    );
    await expect(peek.getByTestId("run-branch").first()).toContainText("dopl/web-");
  });

  test("a question gets a note instead of a pull request", async ({ page, browser }) => {
    const title = `How do I change my password ${uniq()}?`;
    await submit(browser, title, "I can't find it.");
    await page.goto("/vtk/p/WEB/intake");
    const row = page.getByTestId("intake-row").filter({ visible: true }).filter({ hasText: title });
    await expect(async () => {
      await page.reload();
      await row.click({ timeout: 2_000 });
      await expect(page.getByTestId("run-no-fix")).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 45_000 });
    await page.screenshot({ path: `${shots}/02-triage-no-fix.png` });
  });
});
