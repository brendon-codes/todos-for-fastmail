import { vtodo } from "../mock-caldav/mock.ts";
import { expect, openPanel, panel, test } from "./fixtures.ts";

test.beforeEach(async ({ mock, seedCreds }) => {
  mock.seed([
    {
      id: "todos",
      name: "To Dos",
      todos: [
        { name: "a.ics", ics: vtodo({ UID: "a", SUMMARY: "First", CREATED: "20260101T000000Z" }) },
        { name: "b.ics", ics: vtodo({ UID: "b", SUMMARY: "Second", CREATED: "20260102T000000Z" }) },
      ],
    },
  ]);
  await seedCreds();
});

test("panel follows Fastmail light/dark theme live", async ({ fastmail }) => {
  await openPanel(fastmail);
  const p = panel(fastmail);
  const fg = () => p.root.locator(".root").evaluate((el) => getComputedStyle(el).color);
  expect(await fg()).toBe("rgb(27, 30, 32)");
  await fastmail.evaluate(() => {
    document.documentElement.className = "t-dark";
  });
  await expect(p.root).toHaveAttribute("data-theme", "dark");
  await expect.poll(fg).toBe("rgb(214, 216, 218)");
});

test("typing in the panel does not reach page shortcuts", async ({ fastmail }) => {
  await openPanel(fastmail);
  const p = panel(fastmail);
  await expect(p.row("First")).toBeVisible();
  await fastmail.evaluate(() => {
    Reflect.set(window, "fmtKeys", []);
  });
  await p.quickAdd.click();
  await fastmail.keyboard.type("c/?jk");
  await expect(p.quickAdd).toHaveValue("c/?jk");
  expect(await fastmail.evaluate((): unknown => Reflect.get(window, "fmtKeys"))).toEqual([]);
});

test("quick-add is focused on open; Esc dismisses the editor", async ({ fastmail }) => {
  await openPanel(fastmail);
  const p = panel(fastmail);
  await expect(p.row("First")).toBeVisible();
  await expect(p.quickAdd).toBeFocused();
  await p.row("First").locator(".row-main").click();
  await expect(p.root.locator(".editor [data-field=title]")).toBeFocused();
  await fastmail.keyboard.press("Escape");
  await expect(p.root.locator(".editor")).toHaveCount(0);
  await expect(p.el).toBeVisible();
});

test("footer: credit links on the left, account and sync status on the right", async ({ fastmail }) => {
  await openPanel(fastmail);
  const p = panel(fastmail);
  await expect(p.row("First")).toBeVisible();
  const footer = p.root.locator(".footer");
  const credit = footer.locator(".credit");
  await expect(credit).toHaveText("To Dos for Fastmail by Aphex Creations");
  // Only "Aphex Creations" is a link; the name is plain text.
  await expect(credit.getByRole("link")).toHaveCount(1);
  const author = credit.getByRole("link", { name: "Aphex Creations" });
  await expect(author).toHaveAttribute("href", "https://aphex.io/?f=tdff");
  await expect(author).toHaveCSS("text-decoration-line", "underline");
  await expect(author).toHaveAttribute("target", "_blank");
  await expect(author).toHaveAttribute("rel", "noopener noreferrer");
  await expect(footer).toHaveText(
    /^To Dos for Fastmail by Aphex Creations\s*e2e@example\.test\s*\u00B7\s*Synced just now$/u,
  );

  const box = async (sel: string) => (await footer.locator(sel).boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  const [f, c, u, s] = await Promise.all([box(":scope"), box(".credit"), box(".user"), box(".sync")]);
  expect(c.x + c.width).toBeLessThan(u.x);
  expect(u.x + u.width).toBeLessThan(s.x);
  expect(Math.abs(c.y + c.height / 2 - (s.y + s.height / 2))).toBeLessThan(2);
  // Sync status is flush right.
  expect(Math.abs(f.x + f.width - 16 - (s.x + s.width))).toBeLessThan(2);

  // Narrow sidebar: nothing overflows and the email is what gets shortened.
  await fastmail.evaluate(() => {
    document.querySelector<HTMLElement>(".v-ContextualSidebar")?.style.setProperty("width", "300px");
  });
  const overflow = await footer.evaluate((el) => {
    const user = el.querySelector<HTMLElement>(".user");
    if (!user) return { footer: true, userTruncated: false };
    return {
      footer: el.scrollWidth > el.clientWidth,
      userTruncated: user.scrollWidth > user.clientWidth,
    };
  });
  expect(overflow).toEqual({ footer: false, userTruncated: true });
});
