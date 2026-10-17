import type { Locator, Page } from "@playwright/test";
import { vtodo } from "../mock-caldav/mock.ts";
import { expect, localDate, openPanel, panel, test } from "./fixtures.ts";

const LIST = "/dav/calendars/user/e2e@example.test/todos/";

/** Drags `source` by its handle (or another part of it) to just inside the top or bottom edge of `target`. */
async function dragRow(
  page: Page,
  source: Locator,
  target: Locator,
  edge: "top" | "bottom",
  grip = ".drag-handle",
): Promise<void> {
  await source.hover();
  const from = await source.locator(grip).boundingBox();
  const to = await target.boundingBox();
  if (from === null || to === null) throw new Error("row not visible");
  const x = from.x + Math.min(from.width / 2, 20);
  await page.mouse.move(x, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, edge === "top" ? to.y + 2 : to.y + to.height - 2, { steps: 8 });
  await page.mouse.up();
}

const sortOrderOf = (ics: string | undefined): string | undefined =>
  /\r\nX-APPLE-SORT-ORDER:(-?\d+)\r\n/u.exec(ics ?? "")?.[1];

test.beforeEach(async ({ seedCreds }) => {
  await seedCreds();
});

test.describe("without sort orders", () => {
  test.beforeEach(({ mock }) => {
    mock.seed([
      {
        id: "todos",
        name: "To Dos",
        todos: [
          { name: "a.ics", ics: vtodo({ UID: "a", SUMMARY: "Alpha", CREATED: "20260101T000000Z" }) },
          { name: "b.ics", ics: vtodo({ UID: "b", SUMMARY: "Bravo", CREATED: "20260102T000000Z" }) },
          { name: "c.ics", ics: vtodo({ UID: "c", SUMMARY: "Charlie", CREATED: "20260103T000000Z" }) },
          { name: "bc.ics", ics: vtodo({ UID: "bc", SUMMARY: "Bravo child", "RELATED-TO": "b" }) },
          { name: "d.ics", ics: vtodo({ UID: "d", SUMMARY: "Dated", "DUE;VALUE=DATE": localDate(3) }) },
          {
            name: "x.ics",
            ics: vtodo({ UID: "x", SUMMARY: "Finished", STATUS: "COMPLETED", COMPLETED: "20261001T100000Z" }),
          },
        ],
      },
    ]);
  });

  test("drag renumbers siblings, then moves one with a single write", async ({ fastmail, mock }) => {
    await openPanel(fastmail);
    const p = panel(fastmail);
    const titles = p.section("nodue").locator(".row-title");
    await expect(titles).toHaveText(["Alpha", "Bravo", "Bravo child", "Charlie"]);
    // Only rows with siblings get a handle.
    await expect(p.row("Alpha").locator(".drag-handle")).toHaveCount(1);
    await expect(p.row("Bravo child").locator(".drag-handle")).toHaveCount(0);
    await expect(p.row("Dated").locator(".drag-handle")).toHaveCount(0);
    await p.section("completed").locator(".section-toggle").click();
    await expect(p.row("Finished").locator(".drag-handle")).toHaveCount(0);

    await dragRow(fastmail, p.row("Charlie"), p.row("Alpha"), "top");
    await expect(titles).toHaveText(["Charlie", "Alpha", "Bravo", "Bravo child"]);
    await expect.poll(() => mock.requestsFor("PUT").length).toBe(3);
    expect(sortOrderOf(mock.getIcs(`${LIST}c.ics`))).toBe("1000");
    expect(sortOrderOf(mock.getIcs(`${LIST}a.ics`))).toBe("2000");
    expect(sortOrderOf(mock.getIcs(`${LIST}b.ics`))).toBe("3000");
    expect(mock.requestsFor("PUT").every((r) => (r.headers["if-match"] ?? "").startsWith('"etag-'))).toBe(true);

    // Alpha below Bravo's block: lands after the child, one write.
    await dragRow(fastmail, p.row("Alpha"), p.row("Bravo child"), "bottom");
    await expect(titles).toHaveText(["Charlie", "Bravo", "Bravo child", "Alpha"]);
    await expect.poll(() => mock.requestsFor("PUT").length).toBe(4);
    expect(sortOrderOf(mock.getIcs(`${LIST}a.ics`))).toBe("4000");

    // The order survives a reload from the server.
    await p.root.getByRole("button", { name: "Refresh" }).click();
    await expect(p.root.locator(".sync")).not.toHaveText("Syncing…");
    await expect(titles).toHaveText(["Charlie", "Bravo", "Bravo child", "Alpha"]);
  });

  test("a short press on the handle is not a drag", async ({ fastmail, mock }) => {
    await openPanel(fastmail);
    const p = panel(fastmail);
    await p.row("Charlie").hover();
    await p.row("Charlie").locator(".drag-handle").click();
    await expect(p.section("nodue").locator(".row-title")).toHaveText(["Alpha", "Bravo", "Bravo child", "Charlie"]);
    await expect(p.root.locator(".editor")).toHaveCount(0);
    expect(mock.requestsFor("PUT")).toHaveLength(0);
  });

  test("the title is a drag handle too; a drag does not open the editor", async ({ fastmail, mock }) => {
    await openPanel(fastmail);
    const p = panel(fastmail);
    const titles = p.section("nodue").locator(".row-title");
    await dragRow(fastmail, p.row("Charlie"), p.row("Alpha"), "top", ".row-title");
    await expect(titles).toHaveText(["Charlie", "Alpha", "Bravo", "Bravo child"]);
    await expect.poll(() => mock.requestsFor("PUT").length).toBe(3);
    await expect(p.root.locator(".editor")).toHaveCount(0);
    // A plain click on the title still opens the editor.
    await p.row("Alpha").locator(".row-title").click();
    await expect(p.root.locator(".editor")).toHaveCount(1);
  });

  test("the checkbox and action buttons do not start a drag", async ({ fastmail, mock }) => {
    await openPanel(fastmail);
    const p = panel(fastmail);
    const titles = p.section("nodue").locator(".row-title");
    await dragRow(fastmail, p.row("Charlie"), p.row("Alpha"), "top", ".check");
    await dragRow(fastmail, p.row("Charlie"), p.row("Alpha"), "top", "button[aria-label='Edit']");
    await expect(titles).toHaveText(["Alpha", "Bravo", "Bravo child", "Charlie"]);
    await expect(p.row("Charlie")).not.toHaveClass(/drag-source/u);
    expect(mock.requestsFor("PUT")).toHaveLength(0);
  });

  test("a press whose release never arrives does not block the next drag", async ({ fastmail, mock }) => {
    await openPanel(fastmail);
    const p = panel(fastmail);
    const titles = p.section("nodue").locator(".row-title");
    await expect(titles).toHaveText(["Alpha", "Bravo", "Bravo child", "Charlie"]);
    // A pointerdown with no pointerup, as when pointer capture fails and the release lands elsewhere.
    await p.row("Bravo").locator(".drag-handle").dispatchEvent("pointerdown", {
      button: 0,
      buttons: 1,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
    });
    await dragRow(fastmail, p.row("Charlie"), p.row("Alpha"), "top");
    await expect(titles).toHaveText(["Charlie", "Alpha", "Bravo", "Bravo child"]);
    await expect.poll(() => mock.requestsFor("PUT").length).toBe(3);
  });

  test("a stray move with no button held does not end the drag", async ({ fastmail, mock }) => {
    await openPanel(fastmail);
    const p = panel(fastmail);
    const titles = p.section("nodue").locator(".row-title");
    await p.row("Charlie").hover();
    const handle = await p.row("Charlie").locator(".drag-handle").boundingBox();
    const to = await p.row("Alpha").boundingBox();
    if (handle === null || to === null) throw new Error("row not visible");
    const x = handle.x + handle.width / 2;
    await fastmail.mouse.move(x, handle.y + handle.height / 2);
    await fastmail.mouse.down();
    await fastmail.mouse.move(x, handle.y - 20, { steps: 4 });
    // As seen when a second input source shares the mouse pointer.
    await fastmail.evaluate(() => {
      document.body.dispatchEvent(
        new PointerEvent("pointermove", {
          pointerId: 1,
          pointerType: "mouse",
          buttons: 0,
          clientY: 600,
          bubbles: true,
        }),
      );
    });
    await fastmail.mouse.move(x, to.y + 2, { steps: 4 });
    await fastmail.mouse.up();
    await expect(titles).toHaveText(["Charlie", "Alpha", "Bravo", "Bravo child"]);
    await expect.poll(() => mock.requestsFor("PUT").length).toBe(3);
  });
});

test.describe("with sort orders", () => {
  test.beforeEach(({ mock }) => {
    mock.seed([
      {
        id: "todos",
        name: "To Dos",
        todos: [
          { name: "a.ics", ics: vtodo({ UID: "a", SUMMARY: "Alpha", "X-APPLE-SORT-ORDER": "1000" }) },
          { name: "b.ics", ics: vtodo({ UID: "b", SUMMARY: "Bravo", "X-APPLE-SORT-ORDER": "2000" }) },
          { name: "c.ics", ics: vtodo({ UID: "c", SUMMARY: "Charlie", "X-APPLE-SORT-ORDER": "3000" }) },
        ],
      },
    ]);
  });

  test("moves between neighbours; a failed write puts it back", async ({ fastmail, mock }) => {
    await openPanel(fastmail);
    const p = panel(fastmail);
    const titles = p.section("nodue").locator(".row-title");
    await expect(titles).toHaveText(["Alpha", "Bravo", "Charlie"]);

    await dragRow(fastmail, p.row("Charlie"), p.row("Bravo"), "top");
    await expect(titles).toHaveText(["Alpha", "Charlie", "Bravo"]);
    await expect.poll(() => mock.requestsFor("PUT").length).toBe(1);
    expect(sortOrderOf(mock.getIcs(`${LIST}c.ics`))).toBe("1500");

    mock.failNext(500);
    await dragRow(fastmail, p.row("Alpha"), p.row("Bravo"), "bottom");
    await expect(p.toast).toContainText("Fastmail had a problem");
    await expect(titles).toHaveText(["Alpha", "Charlie", "Bravo"]);
    expect(sortOrderOf(mock.getIcs(`${LIST}a.ics`))).toBe("1000");
  });
});
