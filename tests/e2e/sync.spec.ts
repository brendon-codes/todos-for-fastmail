import { vtodo } from "../mock-caldav/mock.ts";
import { APP_URL, expect, openPanel, panel, test } from "./fixtures.ts";

const LIST = "/dav/calendars/user/e2e@example.test/todos/";

test.beforeEach(async ({ mock, seedCreds }) => {
  mock.seed([
    {
      id: "todos",
      name: "To Dos",
      todos: [{ name: "a.ics", ics: vtodo({ UID: "a", SUMMARY: "Original" }) }],
    },
  ]);
  await seedCreds();
});

test("external change appears after refresh", async ({ fastmail, mock }) => {
  await openPanel(fastmail);
  const p = panel(fastmail);
  await expect(p.row("Original")).toBeVisible();
  mock.mutateExternally(`${LIST}a.ics`, (ics) => ics.replace("SUMMARY:Original", "SUMMARY:Changed elsewhere"));
  mock.putExternally(LIST, "b.ics", vtodo({ UID: "b", SUMMARY: "Added elsewhere" }));
  await p.root.getByRole("button", { name: "Refresh" }).click();
  await expect(p.row("Changed elsewhere")).toBeVisible();
  await expect(p.row("Added elsewhere")).toBeVisible();
  await expect(p.root.locator(".footer")).toContainText("Synced just now");
});

test("stale etag: conflict toast and reloaded value", async ({ fastmail, mock }) => {
  await openPanel(fastmail);
  const p = panel(fastmail);
  await expect(p.row("Original")).toBeVisible();
  mock.mutateExternally(`${LIST}a.ics`, (ics) => ics.replace("SUMMARY:Original", "SUMMARY:Server value"));
  await p.row("Original").locator(".row-main").click();
  await p.root.locator(".editor [data-field=title]").fill("Local value");
  await p.root.locator(".editor").getByRole("button", { name: "Save" }).click();
  await expect(p.toast).toContainText("This to-do changed elsewhere. Reloaded.");
  await expect(p.row("Server value")).toBeVisible();
  expect(mock.getIcs(`${LIST}a.ics`)).toContain("SUMMARY:Server value");
});

test("network failure shows offline banner; Retry recovers", async ({ fastmail, mock }) => {
  await openPanel(fastmail);
  const p = panel(fastmail);
  await expect(p.row("Original")).toBeVisible();
  // Initial attempt plus two retries.
  mock.failNext("network", 3);
  await p.root.getByRole("button", { name: "Refresh" }).click();
  await expect(p.banner).toBeVisible();
  await expect(p.banner).toContainText("offline");
  await expect(p.row("Original")).toBeVisible();
  await expect(p.quickAdd).toBeDisabled();
  await p.banner.getByRole("button", { name: "Retry" }).click();
  await expect(p.banner).toBeHidden();
  await expect(p.quickAdd).toBeEnabled();
});

test("a change in one tab appears in another", async ({ context, fastmail }) => {
  await openPanel(fastmail);
  const tabB = await context.newPage();
  await tabB.goto(APP_URL);
  await openPanel(tabB);
  await expect(panel(tabB).row("Original")).toBeVisible();

  await fastmail.bringToFront();
  const a = panel(fastmail);
  await a.quickAdd.fill("From tab A");
  await a.quickAdd.press("Enter");
  await expect(a.row("From tab A")).toBeVisible();
  await expect(panel(tabB).row("From tab A")).toBeVisible();
});
