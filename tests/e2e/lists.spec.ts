import { vtodo } from "../mock-caldav/mock.ts";
import { APP_URL, expect, openPanel, panel, test } from "./fixtures.ts";

test("no to-do lists: create one with a VTODO component set", async ({ fastmail, mock, seedCreds }) => {
  mock.seed([{ id: "cal", name: "Personal", components: ["VEVENT"] }]);
  await seedCreds();
  await openPanel(fastmail);
  const p = panel(fastmail);
  await expect(p.state).toContainText("You don't have a to-do list yet");
  const input = p.state.getByLabel("List name");
  await input.fill("Groceries");
  await p.state.getByRole("button", { name: "Create" }).click();
  await expect(p.root.locator(".switcher-btn .name")).toHaveText("Groceries");
  await expect(p.state).toContainText("Nothing to do.");
  const mk = mock.requestsFor("MKCALENDAR")[0];
  expect(mk?.body).toContain('<c:comp name="VTODO"/>');
  expect(mk?.body).toContain("<d:displayname>Groceries</d:displayname>");
  await expect(p.quickAdd).toBeFocused();
});

test("switching lists; the last list is remembered", async ({ context, fastmail, mock, seedCreds }) => {
  mock.seed([
    {
      id: "a",
      name: "Alpha",
      order: 1,
      todos: [{ name: "1.ics", ics: vtodo({ UID: "1", SUMMARY: "In alpha" }) }],
    },
    {
      id: "b",
      name: "Beta",
      order: 2,
      todos: [{ name: "2.ics", ics: vtodo({ UID: "2", SUMMARY: "In beta" }) }],
    },
  ]);
  await seedCreds();
  await openPanel(fastmail);
  const p = panel(fastmail);
  await expect(p.row("In alpha")).toBeVisible();
  await p.root.locator(".switcher-btn").click();
  const menu = p.root.locator(".menu");
  await expect(menu.getByRole("menuitemradio", { name: /Alpha/u })).toHaveAttribute("aria-checked", "true");
  await menu.getByRole("menuitemradio", { name: /Beta/u }).click();
  await expect(p.row("In beta")).toBeVisible();
  await expect(p.row("In alpha")).toHaveCount(0);

  const page2 = await context.newPage();
  await page2.goto(APP_URL);
  await openPanel(page2);
  await expect(panel(page2).root.locator(".switcher-btn .name")).toHaveText("Beta");
});

test("new list from the switcher menu", async ({ fastmail, mock, seedCreds }) => {
  mock.seed([{ id: "a", name: "Alpha" }]);
  await seedCreds();
  await openPanel(fastmail);
  const p = panel(fastmail);
  await p.root.locator(".switcher-btn").click();
  await p.root.locator(".menu").getByRole("menuitem", { name: "New list…" }).click();
  const input = p.root.locator(".menu input");
  await input.fill("Errands");
  await input.press("Enter");
  await expect(p.root.locator(".switcher-btn .name")).toHaveText("Errands");
});

test("read-only list hides quick-add and disables editing", async ({ fastmail, mock, seedCreds }) => {
  mock.seed([
    {
      id: "shared",
      name: "Shared",
      readOnly: true,
      todos: [{ name: "s.ics", ics: vtodo({ UID: "s", SUMMARY: "Shared task" }) }],
    },
  ]);
  await seedCreds();
  await openPanel(fastmail);
  const p = panel(fastmail);
  await expect(p.row("Shared task")).toBeVisible();
  await expect(p.quickAdd).toBeHidden();
  await expect(p.row("Shared task").locator(".check")).toHaveAttribute("aria-disabled", "true");
  await p.row("Shared task").locator(".row-main").click();
  await expect(p.root.locator(".editor input[data-field=title]")).toBeDisabled();
  await expect(p.root.locator(".editor").getByRole("button", { name: "Save" })).toBeDisabled();
  await p.root.locator(".switcher-btn").click();
  await expect(p.root.locator(".menu .icon-lock")).toHaveCount(1);
});
