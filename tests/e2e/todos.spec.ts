import { vtodo } from "../mock-caldav/mock.ts";
import { expect, localDate, openPanel, panel, test } from "./fixtures.ts";
import type { MockCalDav } from "../mock-caldav/mock.ts";

const LIST = "/dav/calendars/user/e2e@example.test/todos/";

function seed(mock: MockCalDav): void {
  mock.seed([
    {
      id: "todos",
      name: "To Dos",
      todos: [
        {
          name: "over.ics",
          ics: vtodo({ UID: "over", SUMMARY: "Overdue thing", "DUE;VALUE=DATE": localDate(-2) }),
        },
        {
          name: "today.ics",
          ics: vtodo({
            UID: "today",
            SUMMARY: "Today thing",
            "DUE;VALUE=DATE": localDate(0),
            PRIORITY: "1",
          }),
        },
        {
          name: "tom.ics",
          ics: vtodo({ UID: "tom", SUMMARY: "Tomorrow thing", "DUE;VALUE=DATE": localDate(1) }),
        },
        {
          name: "later.ics",
          ics: vtodo({ UID: "later", SUMMARY: "Later thing", "DUE;VALUE=DATE": localDate(20) }),
        },
        {
          name: "nodue.ics",
          ics: vtodo(
            {
              UID: "nodue",
              SUMMARY: "Someday thing",
              DESCRIPTION: "Some notes",
              "X-APPLE-SORT-ORDER": "5",
            },
            "BEGIN:VALARM\nACTION:DISPLAY\nTRIGGER:-PT15M\nDESCRIPTION:Reminder\nEND:VALARM",
          ),
        },
        {
          name: "child.ics",
          ics: vtodo({ UID: "child", SUMMARY: "Child thing", "RELATED-TO": "nodue" }),
        },
        {
          name: "done.ics",
          ics: vtodo({
            UID: "done",
            SUMMARY: "Done thing",
            STATUS: "COMPLETED",
            COMPLETED: "20261001T100000Z",
          }),
        },
        {
          name: "rec.ics",
          ics: vtodo({ UID: "rec", SUMMARY: "Recurring thing", RRULE: "FREQ=WEEKLY" }),
        },
        { name: "xss.ics", ics: vtodo({ UID: "xss", SUMMARY: "<img src=x onerror=alert(1)>" }) },
      ],
    },
  ]);
}

test.beforeEach(async ({ mock, seedCreds }) => {
  seed(mock);
  await seedCreds();
});

test("renders sections, order, labels and safe text", async ({ fastmail }) => {
  await openPanel(fastmail);
  const p = panel(fastmail);
  await expect(p.row("Today thing")).toBeVisible();
  const sections = await p.root
    .locator("section")
    .evaluateAll((els) => els.map((e) => (e instanceof HTMLElement ? e.dataset["section"] : undefined)));
  expect(sections).toEqual(["overdue", "today", "upcoming", "nodue", "completed"]);
  await expect(p.section("overdue").locator(".row-title")).toHaveText(["Overdue thing"]);
  await expect(p.section("overdue").locator(".due")).toHaveClass(/overdue/u);
  await expect(p.section("today").locator(".due")).toHaveText("Today");
  await expect(p.section("today").locator(".prio-high")).toHaveCount(1);
  await expect(p.section("upcoming").locator(".row-title")).toHaveText(["Tomorrow thing", "Later thing"]);
  await expect(p.section("upcoming").locator(".due").first()).toHaveText("Tomorrow");
  // Child renders indented right below its parent.
  const titles = await p.section("nodue").locator(".row-title").allTextContents();
  expect(titles.indexOf("Child thing")).toBe(titles.indexOf("Someday thing") + 1);
  await expect(p.row("Child thing")).toHaveAttribute("style", /padding-left:36px/u);
  await expect(p.row("Someday thing").locator(".icon-notes")).toHaveCount(1);
  // Completed is collapsed by default.
  await expect(p.section("completed").locator(".section-toggle")).toHaveText("Completed (1)");
  await expect(p.row("Done thing")).toHaveCount(0);
  await p.section("completed").locator(".section-toggle").click();
  await expect(p.row("Done thing")).toBeVisible();
  // Data renders as text.
  await expect(p.row("<img src=x onerror=alert(1)>")).toBeVisible();
  await expect(p.root.locator("img")).toHaveCount(0);
  // Recurring checkbox is disabled.
  await expect(p.row("Recurring thing").locator(".check")).toHaveAttribute("aria-disabled", "true");
  await expect(p.row("Recurring thing").locator(".icon-repeat")).toHaveCount(1);
});

test("quick add creates with If-None-Match", async ({ fastmail, mock }) => {
  await openPanel(fastmail);
  const p = panel(fastmail);
  await expect(p.quickAdd).toBeFocused();
  await p.quickAdd.fill("Buy milk; eggs, bread");
  await p.quickAdd.press("Enter");
  await expect(p.quickAdd).toHaveValue("");
  await expect(p.row("Buy milk; eggs, bread")).toBeVisible();
  await expect(p.row("Buy milk; eggs, bread")).not.toHaveClass(/pending/u);
  const put = mock.requestsFor("PUT").at(-1);
  expect(put?.headers["if-none-match"]).toBe("*");
  expect(put?.headers["content-type"]).toBe("text/calendar; charset=utf-8");
  expect(put?.body).toMatch(/^BEGIN:VCALENDAR\r\n/u);
  expect(put?.body).toContain("SUMMARY:Buy milk\\; eggs\\, bread\r\n");
  expect(put?.body).toContain("STATUS:NEEDS-ACTION\r\n");
});

test("quick add failure restores the text", async ({ fastmail, mock }) => {
  await openPanel(fastmail);
  const p = panel(fastmail);
  await expect(p.row("Today thing")).toBeVisible();
  mock.failNext(500);
  await p.quickAdd.fill("Will fail");
  await p.quickAdd.press("Enter");
  await expect(p.quickAdd).toHaveValue("Will fail");
  await expect(p.toast).toContainText("Fastmail had a problem");
  await expect(p.row("Will fail")).toHaveCount(0);
});

test("edit title, notes, due and priority preserves unknown data", async ({ fastmail, mock }) => {
  await openPanel(fastmail);
  const p = panel(fastmail);
  await p.row("Someday thing").locator(".row-main").click();
  const editor = p.root.locator(".editor");
  await expect(editor.locator("[data-field=title]")).toBeFocused();
  await editor.locator("[data-field=title]").fill("Someday renamed");
  await editor.locator("[data-field=notes]").fill("Line 1\nLine 2");
  const due = localDate(3);
  await editor.locator("[data-field=date]").fill(`${due.slice(0, 4)}-${due.slice(4, 6)}-${due.slice(6, 8)}`);
  await editor.getByRole("radio", { name: "High" }).click();
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(p.row("Someday renamed")).toBeVisible();
  await expect(p.section("upcoming").locator(".row-title", { hasText: "Someday renamed" })).toHaveCount(1);

  const put = mock.requestsFor("PUT").at(-1);
  expect(put?.headers["if-match"]).toMatch(/^"etag-/u);
  const ics = mock.getIcs(`${LIST}nodue.ics`) ?? "";
  expect(ics).toContain("SUMMARY:Someday renamed\r\n");
  expect(ics).toContain("DESCRIPTION:Line 1\\nLine 2\r\n");
  expect(ics).toContain(`DUE;VALUE=DATE:${due}\r\n`);
  expect(ics).toContain("PRIORITY:1\r\n");
  expect(ics).toContain("X-APPLE-SORT-ORDER:5\r\n");
  expect(ics).toContain("BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT15M\r\n");

  // Add a time: stored as UTC.
  await p.row("Someday renamed").locator(".row-main").click();
  await editor.getByRole("button", { name: "Add time" }).click();
  await editor.locator("[data-field=time]").fill("14:30");
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor).toHaveCount(0);
  expect(mock.getIcs(`${LIST}nodue.ics`)).toMatch(/\r\nDUE:\d{8}T\d{6}Z\r\n/u);
  await expect(p.row("Someday renamed").locator(".due")).toContainText(":30");
});

test("complete and uncomplete", async ({ fastmail, mock }) => {
  await openPanel(fastmail);
  const p = panel(fastmail);
  await p.row("Tomorrow thing").locator(".check").click();
  await expect(p.row("Tomorrow thing").locator(".check")).toHaveAttribute("aria-checked", "true");
  // Stays in place briefly, then moves to Completed (collapsed).
  await expect(p.section("upcoming").locator(".row-title", { hasText: "Tomorrow thing" })).toHaveCount(0);
  await expect(p.section("completed").locator(".section-toggle")).toHaveText("Completed (2)");
  const ics = mock.getIcs(`${LIST}tom.ics`) ?? "";
  expect(ics).toContain("STATUS:COMPLETED\r\n");
  expect(ics).toContain("PERCENT-COMPLETE:100\r\n");
  expect(ics).toMatch(/\r\nCOMPLETED:\d{8}T\d{6}Z\r\n/u);

  await p.section("completed").locator(".section-toggle").click();
  await p.row("Tomorrow thing").locator(".check").click();
  await expect(p.section("upcoming").locator(".row-title", { hasText: "Tomorrow thing" })).toHaveCount(1);
  const back = mock.getIcs(`${LIST}tom.ics`) ?? "";
  expect(back).toContain("STATUS:NEEDS-ACTION\r\n");
  expect(back).not.toContain("PERCENT-COMPLETE");
});

test("delete with undo sends no DELETE; without undo it commits", async ({ fastmail, mock }) => {
  await openPanel(fastmail);
  const p = panel(fastmail);
  await p.row("Later thing").hover();
  await p.row("Later thing").getByRole("button", { name: "Delete" }).click();
  await expect(p.row("Later thing")).toHaveCount(0);
  await expect(p.toast).toContainText("To-do deleted");
  await p.toast.getByRole("button", { name: "Undo" }).click();
  await expect(p.row("Later thing")).toBeVisible();
  await fastmail.waitForTimeout(5500);
  expect(mock.requestsFor("DELETE")).toHaveLength(0);
  expect(mock.getIcs(`${LIST}later.ics`)).toBeDefined();

  await p.row("Later thing").hover();
  await p.row("Later thing").getByRole("button", { name: "Delete" }).click();
  await expect(p.row("Later thing")).toHaveCount(0);
  await expect.poll(() => mock.requestsFor("DELETE").length, { timeout: 8000 }).toBe(1);
  expect(mock.requestsFor("DELETE")[0]?.headers["if-match"]).toMatch(/^"etag-/u);
  expect(mock.getIcs(`${LIST}later.ics`)).toBeUndefined();
});
