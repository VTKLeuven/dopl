import { expect, test, type Page } from "@playwright/test";

/** Waits until no change is still being written (see UnsavedChangesGuard). */
async function waitForSaved(page: Page) {
  await expect(page.locator("html:not([data-saving])")).toBeAttached();
}

const uniq = () => Math.random().toString(36).slice(2, 7);

async function openSandbox(page: Page) {
  await page.goto("/vtk/p/E2E/items");
  const list = page.getByRole("radio", { name: "List" });
  if ((await list.getAttribute("data-state")) !== "on") await list.click();
  await expect(page.getByTestId("new-item")).toBeVisible();
}

test("create an item with the keyboard and find it in the list", async ({ page }) => {
  await openSandbox(page);
  const title = `E2E create ${uniq()}`;
  await page.keyboard.press("c");
  await page.getByRole("textbox", { name: "Issue title" }).fill(title);
  await page.keyboard.press("Meta+Enter");
  await expect(page.getByText(/E2E-\d+ created/)).toBeVisible();
  await expect(page.getByTestId("item-row").filter({ hasText: title })).toBeVisible();
});

test("paste several lines to create several items", async ({ page }) => {
  await openSandbox(page);
  const tag = uniq();
  await page.getByTestId("new-item").click();
  const input = page.getByRole("textbox", { name: "Issue title" });
  await input.focus();
  await page.evaluate((t) => {
    const el = document.activeElement as HTMLInputElement;
    const data = new DataTransfer();
    data.setData("text/plain", `- first ${t}\n- second ${t}\n- third ${t}`);
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, tag);
  await expect(page.getByText("Pasted 3 lines")).toBeVisible();
  await page.getByRole("button", { name: "Create 3 items" }).click();
  await expect(page.getByText("3 items created")).toBeVisible();
  for (const w of ["first", "second", "third"]) {
    await expect(page.getByTestId("item-row").filter({ hasText: `${w} ${tag}` })).toBeVisible();
  }
});

test("change priority inline with the keyboard; it survives a reload", async ({ page }) => {
  await openSandbox(page);
  const title = `E2E priority ${uniq()}`;
  await page.keyboard.press("c");
  await page.getByRole("textbox", { name: "Issue title" }).fill(title);
  await page.keyboard.press("Meta+Enter");
  const row = page.getByTestId("item-row").filter({ hasText: title });
  await row.hover();
  await expect(row).toHaveAttribute("data-focused", "true");
  await page.keyboard.press("p");
  await page.getByRole("option", { name: "High" }).click();
  await expect(row.getByRole("button", { name: "Priority: High" })).toBeVisible();
  await waitForSaved(page);
  await page.reload();
  await expect(
    page
      .getByTestId("item-row")
      .filter({ hasText: title })
      .getByRole("button", { name: "Priority: High" }),
  ).toBeVisible();
});

async function createItem(page: Page, title: string) {
  await page.keyboard.press("c");
  await page.getByRole("textbox", { name: "Issue title" }).fill(title);
  await page.keyboard.press("Meta+Enter");
  const row = page.getByTestId("item-row").filter({ hasText: title });
  await expect(row).toBeVisible();
  return row;
}

test("open peek, comment, and close with Escape", async ({ page }) => {
  await openSandbox(page);
  const row = await createItem(page, `E2E peek ${uniq()}`);
  await row.click();
  const peek = page.getByTestId("peek");
  await expect(peek).toBeVisible();
  await expect(page).toHaveURL(/peek=E2E-\d+/);
  const text = `Looks good from here ${uniq()}`;
  await peek.locator(".ProseMirror").last().click();
  await page.keyboard.type(text);
  await page.keyboard.press("Meta+Enter");
  await expect(peek.getByText(text)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Escape");
  await expect(peek).toBeHidden();
});

test("delete an item and undo it", async ({ page }) => {
  await openSandbox(page);
  const title = `E2E delete ${uniq()}`;
  await page.keyboard.press("c");
  await page.getByRole("textbox", { name: "Issue title" }).fill(title);
  await page.keyboard.press("Meta+Enter");
  const row = page.getByTestId("item-row").filter({ hasText: title });
  await row.hover();
  await expect(row).toHaveAttribute("data-focused", "true");
  await page.keyboard.press("Meta+Backspace");
  await expect(row).toBeHidden();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByTestId("item-row").filter({ hasText: title })).toBeVisible();
});

test("done items are hidden by default and can be shown (D-053)", async ({ page }) => {
  await openSandbox(page);
  const row = await createItem(page, `E2E done ${uniq()}`);
  await row.getByRole("button", { name: /^State:/ }).click();
  await page.getByRole("option", { name: "Done" }).click();
  await waitForSaved(page);
  await page.reload();
  const chip = page.getByTestId("done-toggle");
  if ((await chip.textContent())?.includes("Showing done")) await chip.click();
  await expect(chip).toContainText("Done hidden");
  await expect(chip).toContainText(/Done hidden · \d+/);
  const hidden = Number((await chip.textContent())?.match(/(\d+)/)?.[1] ?? 0);
  expect(hidden).toBeGreaterThan(0);
  await chip.click();
  await expect(chip).toContainText("Showing done");
  // The list is virtualized: scroll to the end, where the Done group lives.
  const grid = page.getByRole("grid");
  for (let i = 0; i < 8; i++) await grid.evaluate((el) => el.scrollTo(0, el.scrollHeight));
  await expect(page.locator('[data-testid=group-header][data-group="Done"]')).toBeVisible();
  await chip.click(); // restore the default
  await expect(chip).toContainText("Done hidden");
});

test("drag a card to another column on the board", async ({ page }) => {
  await page.goto("/vtk/p/E2E/items");
  await page.getByRole("radio", { name: "Board" }).click();
  await expect(page.getByTestId("board")).toBeVisible();
  const todo = page.getByRole("region", { name: "Todo" });
  const inProgress = page.getByRole("region", { name: "In progress" });
  // Create a fresh card in Todo via the column's "+" (prefills the state).
  const title = `E2E drag ${uniq()}`;
  await todo.getByRole("button", { name: "New item" }).click();
  await page.getByRole("textbox", { name: "Issue title" }).fill(title);
  await page.keyboard.press("Meta+Enter");
  const card = todo.getByTestId("board-card").filter({ hasText: title });
  await expect(card).toBeVisible();
  const from = await card.boundingBox();
  const to = await inProgress.boundingBox();
  if (!from || !to) throw new Error("no boxes");
  await page.mouse.move(from.x + 40, from.y + 20);
  await page.mouse.down();
  await page.mouse.move(from.x + 60, from.y + 30, { steps: 5 });
  await page.mouse.move(to.x + 60, to.y + 80, { steps: 15 });
  await page.mouse.up();
  await expect(inProgress.getByTestId("board-card").filter({ hasText: title })).toBeVisible();
  await waitForSaved(page);
  await page.reload();
  await expect(
    page
      .getByRole("region", { name: "In progress" })
      .getByTestId("board-card")
      .filter({ hasText: title }),
  ).toBeVisible();
  await page.getByRole("radio", { name: "List" }).click();
  await page.waitForTimeout(1200); // let the debounced layout preference save
});

test("attach a file to an item and download it", async ({ page }) => {
  await openSandbox(page);
  const row = await createItem(page, `E2E attach ${uniq()}`);
  await row.click();
  const peek = page.getByTestId("peek");
  await expect(peek).toBeVisible();
  const name = `notes-${uniq()}.txt`;
  await peek
    .getByTestId("attachment-input")
    .setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from("hello from e2e") });
  const link = peek.getByRole("link", { name: new RegExp(name) });
  await expect(link).toBeVisible();
  const href = await link.getAttribute("href");
  const res = await page.request.get(href ?? "");
  expect(res.status()).toBe(200);
  expect(res.headers()["content-disposition"]).toContain("attachment");
  expect(await res.text()).toBe("hello from e2e");
});

/** A 4×4 red PNG, as a screenshot on the clipboard would be. */
const PNG_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP4z8AARwzEcQCukw/x0F8jngAAAABJRU5ErkJggg==";

async function pasteImage(page: Page, name: string) {
  await page.evaluate(
    ([b64, filename]) => {
      const bytes = Uint8Array.from(atob(b64 ?? ""), (c) => c.charCodeAt(0));
      const data = new DataTransfer();
      data.items.add(new File([bytes], filename ?? "shot.png", { type: "image/png" }));
      document.activeElement?.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    },
    [PNG_BASE64, name],
  );
}

test("paste a screenshot into the description and a comment", async ({ page }) => {
  await openSandbox(page);
  const row = await createItem(page, `E2E screenshot ${uniq()}`);
  await row.click();
  const peek = page.getByTestId("peek");
  await expect(peek).toBeVisible();

  const description = peek.locator(".ProseMirror").first();
  await description.click();
  await pasteImage(page, "description.png");
  const img = description.locator("img[data-attachment-id]");
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(4);
  // It's also listed under Attachments.
  await expect(peek.getByRole("link", { name: /description\.png/ })).toBeVisible();
  await page.locator("body").click({ position: { x: 5, y: 5 } }); // blur → save
  await waitForSaved(page);

  const composer = peek.locator(".ProseMirror").last();
  await composer.click();
  await pasteImage(page, "comment.png");
  await expect(composer.locator("img[data-attachment-id]")).toBeVisible();
  await page.keyboard.press("Meta+Enter");
  const comment = peek.getByTestId("comment").last();
  await expect(comment.locator("img")).toBeVisible();
  await expect
    .poll(() => comment.locator("img").evaluate((el: HTMLImageElement) => el.naturalWidth))
    .toBe(4);

  await page.reload();
  await expect(page.locator(".ProseMirror img[data-attachment-id]").first()).toBeVisible();
});

test("paste a screenshot while creating an item", async ({ page }) => {
  await openSandbox(page);
  const title = `E2E create shot ${uniq()}`;
  await page.keyboard.press("c");
  await page.getByRole("textbox", { name: "Issue title" }).fill(title);
  const editor = page.getByRole("dialog").locator(".ProseMirror");
  await editor.click();
  await pasteImage(page, "new.png");
  await expect(editor.locator("img")).toBeVisible();
  // The cursor lands after the image, so typing doesn't replace it.
  await page.keyboard.type("Steps to reproduce");
  await expect(editor.locator("img")).toBeVisible();
  await expect(editor).toContainText("Steps to reproduce");
  await page.keyboard.press("Meta+Enter");
  const row = page.getByTestId("item-row").filter({ hasText: title });
  await row.click();
  const peek = page.getByTestId("peek");
  const img = peek.locator(".ProseMirror").first().locator("img[data-attachment-id]");
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(4);
  await expect(peek.locator(".ProseMirror").first()).toContainText("Steps to reproduce");
  await expect(peek.getByRole("link", { name: /new\.png/ })).toBeVisible();
});
