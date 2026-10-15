import type { Page } from "@playwright/test";
import { APP_URL, expect, openPanel, panel, test } from "./fixtures.ts";

const THEMES = {
  light: { fg: "rgb(27, 30, 32)", subtle: "rgb(91, 100, 108)" },
  dark: { fg: "rgb(214, 216, 218)", subtle: "rgb(153, 158, 163)" },
} as const;

/** What a tab looks like: text color and whether its bold "selected" label is showing. */
async function look(page: Page, name: string): Promise<{ color: string; bold: boolean }> {
  return page.locator(".v-PushSelect-option", { hasText: name }).evaluate((el) => {
    const text = el.querySelector(".v-PushSelect-text");
    const innerEl = text?.firstElementChild;
    if (!text || !innerEl) return { color: "", bold: false };
    const after = getComputedStyle(text, "::after");
    const inner = getComputedStyle(innerEl);
    return {
      color: getComputedStyle(el).color,
      bold: after.opacity === "1" && inner.opacity === "0",
    };
  });
}

async function indicatorOpacity(page: Page, ours: boolean): Promise<string> {
  const sel = ours
    ? "[data-fmt-tabs] > .v-PushSelect-indicator"
    : ".v-PushSelect:not([data-fmt-tabs]) > .v-PushSelect-indicator";
  return page.locator(sel).evaluate((el) => getComputedStyle(el).opacity);
}

for (const theme of ["light", "dark"] as const) {
  test.describe(`sidebar tab (${theme})`, () => {
    test.use({ shell: { sidebar: "open", theme } });
    const c = THEMES[theme];

    test("adds a To Dos tab after Fastmail's tabs", async ({ fastmail, extensionId }) => {
      expect(extensionId).toHaveLength(32);
      const names = await fastmail
        .locator(".v-Toolbar .v-PushSelect-option")
        .evaluateAll((els) => els.map((e) => e.textContent.trim()));
      expect(names).toEqual(["Calendar", "People", "Attachments", "To Dos"]);
      // Our tab sits in its own tab list; Fastmail's list is unchanged.
      await expect(fastmail.locator(".v-PushSelect:not([data-fmt-tabs]) > *")).toHaveCount(4);
      expect(await look(fastmail, "To Dos")).toEqual({ color: c.subtle, bold: false });
      expect(await look(fastmail, "Calendar")).toEqual({ color: c.fg, bold: true });
      expect(await indicatorOpacity(fastmail, true)).toBe("0");
      await expect(fastmail.locator("#fm-page")).toBeVisible();
      await expect(panel(fastmail).el).toBeHidden();
    });

    test("selected To Dos looks selected and Fastmail's tab looks unselected", async ({ fastmail }) => {
      await openPanel(fastmail);
      await expect(panel(fastmail).tab).toHaveAttribute("aria-selected", "true");
      expect(await look(fastmail, "To Dos")).toEqual({ color: c.fg, bold: true });
      expect(await look(fastmail, "Calendar")).toEqual({ color: c.subtle, bold: false });
      expect(await indicatorOpacity(fastmail, false)).toBe("0");
      expect(await indicatorOpacity(fastmail, true)).toBe("1");
      const [tabLeft, tabWidth, indLeft, indWidth] = await fastmail.evaluate(() => {
        const t = document.querySelector<HTMLElement>("[data-fmt-tab]");
        const i = document.querySelector<HTMLElement>("[data-fmt-tabs] > .v-PushSelect-indicator");
        return [t?.offsetLeft ?? -1, t?.offsetWidth ?? -1, i?.style.left ?? "", i?.style.width ?? ""];
      });
      expect([indLeft, indWidth]).toEqual([`${tabLeft}px`, `${tabWidth}px`]);
      // Fastmail's own tab state is untouched.
      await expect(fastmail.locator(".v-PushSelect-option.is-selected", { hasText: "Calendar" })).toHaveCount(1);
      await expect(fastmail.locator("#fm-page")).toBeHidden();
    });

    test("Fastmail's tabs switch back, including the one it had selected", async ({ fastmail }) => {
      const p = panel(fastmail);
      await openPanel(fastmail);
      await fastmail.locator(".v-PushSelect-option", { hasText: "Calendar" }).click();
      await expect(fastmail.locator("#fm-page")).toHaveText("Calendar");
      await expect(p.el).toBeHidden();
      await expect(p.tab).toHaveAttribute("aria-selected", "false");
      expect(await look(fastmail, "Calendar")).toEqual({ color: c.fg, bold: true });
      expect(await look(fastmail, "To Dos")).toEqual({ color: c.subtle, bold: false });
      expect(await indicatorOpacity(fastmail, false)).toBe("1");

      await openPanel(fastmail);
      await fastmail.locator(".v-PushSelect-option", { hasText: "People" }).click();
      await expect(fastmail.locator("#fm-page")).toHaveText("People");
      await expect(p.el).toBeHidden();
      expect(await look(fastmail, "People")).toEqual({ color: c.fg, bold: true });
      expect(await look(fastmail, "Calendar")).toEqual({ color: c.subtle, bold: false });
    });
  });
}

test.describe("sidebar tab lifecycle", () => {
  test("survives the sidebar being closed and reopened", async ({ fastmail }) => {
    await openPanel(fastmail);
    await fastmail.locator("#close-sidebar").click();
    await expect(panel(fastmail).tab).toHaveCount(0);
    await fastmail.locator("#show-sidebar").click();
    await expect(panel(fastmail).tab).toHaveCount(1);
    await expect(panel(fastmail).tab).toHaveAttribute("aria-selected", "false");
    await expect(fastmail.locator("#fm-page")).toBeVisible();
    await openPanel(fastmail);
  });

  test("does not run on /login or other origins", async ({ context, sw }) => {
    void sw;
    const page = await context.newPage();
    await page.goto("https://app.fastmail.com/login/");
    await page.waitForTimeout(500);
    await expect(page.locator("#fmt-sidebar-style")).toHaveCount(0);
    await expect(page.locator("[data-fmt-tab]")).toHaveCount(0);
    await page.goto("https://example.test/");
    await page.waitForTimeout(500);
    await expect(page.locator("#fmt-sidebar-style")).toHaveCount(0);
  });

  test("follows SPA route changes", async ({ fastmail }) => {
    await fastmail.evaluate(() => history.pushState({}, "", "/mail/Sent/"));
    await fastmail.waitForTimeout(300);
    await expect(panel(fastmail).tab).toHaveCount(1);
    await fastmail.evaluate(() => history.pushState({}, "", "/login/"));
    await expect(panel(fastmail).tab).toHaveCount(0, { timeout: 3000 });
    await fastmail.evaluate(() => history.pushState({}, "", "/mail/Inbox/"));
    await expect(panel(fastmail).tab).toHaveCount(1, { timeout: 3000 });
  });
});

test.describe("sidebar hidden", () => {
  test.use({ shell: { sidebar: "closed", theme: "light" } });

  test("toolbar icon opens Fastmail's sidebar on the To Dos tab", async ({ fastmail, sw }) => {
    await expect(panel(fastmail).tab).toHaveCount(0);
    await sw.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab?.id !== undefined) await chrome.tabs.sendMessage(tab.id, { type: "panel.show" });
    });
    await expect(panel(fastmail).el).toBeVisible();
    await expect(panel(fastmail).tab).toHaveAttribute("aria-selected", "true");
  });
});

test.describe("no sidebar", () => {
  test.use({ shell: { sidebar: "none", theme: "light" } });

  test("adds nothing to the page", async ({ context, sw }) => {
    void sw;
    const page = await context.newPage();
    await page.goto(APP_URL);
    await expect(page.locator("#fmt-sidebar-style")).toBeAttached();
    await page.waitForTimeout(300);
    await expect(page.locator("[data-fmt-tab]")).toHaveCount(0);
    await expect(page.locator("#fmt-root")).toHaveCount(0);
  });
});
