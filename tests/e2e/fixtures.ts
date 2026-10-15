import { test as base, chromium, expect } from "@playwright/test";
import type { BrowserContext, Page, Route, Worker } from "@playwright/test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EXTENSION_ID } from "../../src/manifest.ts";
import { TEST_PASSWORD, TEST_USERNAME } from "../fixtures/credentials.ts";
import { createMockCalDav, isMockNetworkError } from "../mock-caldav/mock.ts";
import type { MockCalDav } from "../mock-caldav/mock.ts";

// Playwright runs from the repository root.
const ROOT = process.cwd();
const EXT_DIR = join(ROOT, "dist-e2e");
const SHELL_HTML = readFileSync(join(ROOT, "tests/e2e/fastmail-shell.html"), "utf8");

export const APP_URL = "https://app.fastmail.com/mail/Inbox/";

export interface ShellOptions {
  /** Fastmail's contextual sidebar: shown, hidden (with a Show sidebar button), or absent. */
  sidebar: "open" | "closed" | "none";
  theme: "light" | "dark";
}

interface Fixtures {
  shell: ShellOptions;
  mock: MockCalDav;
  context: BrowserContext;
  sw: Worker;
  extensionId: string;
  unexpected: string[];
  seedCreds: () => Promise<void>;
  setPrefs: (prefs: Record<string, unknown>) => Promise<void>;
  fastmail: Page;
}

function shellHtml(opts: ShellOptions): string {
  return SHELL_HTML.replace(
    '<html class="t-light" data-sidebar="open"',
    `<html class="t-${opts.theme}" data-sidebar="${opts.sidebar}"`,
  );
}

export const test = base.extend<Fixtures>({
  shell: [{ sidebar: "open", theme: "light" }, { option: true }],

  mock: async ({}, use) => {
    await use(createMockCalDav());
  },

  unexpected: async ({}, use) => {
    await use([]);
  },

  context: async ({ shell, mock, unexpected }, use) => {
    const dir = mkdtempSync(join(tmpdir(), "fmt-e2e-"));
    const context = await chromium.launchPersistentContext(dir, {
      channel: "chromium",
      args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`],
    });
    // Registered first, so it only handles what later routes do not.
    await context.route("**/*", (route) => {
      const url = route.request().url();
      // Extension pages (chrome-extension://) load their own files.
      if (!/^https?:/u.test(url)) return route.continue();
      unexpected.push(url);
      return route.abort();
    });
    await context.route("https://example.test/**", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<html><body><p>Other site</p></body></html>",
      }),
    );
    await context.route("https://app.fastmail.com/**", (route) => {
      if (route.request().resourceType() === "document") {
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: shellHtml(shell) });
      }
      return route.fulfill({ status: 404, body: "" });
    });
    const handleDav = async (route: Route): Promise<void> => {
      const req = route.request();
      try {
        const res = await mock.handle({
          method: req.method(),
          url: req.url(),
          headers: await req.allHeaders(),
          body: req.postData() ?? "",
        });
        await route.fulfill({ status: res.status, headers: res.headers, body: res.body });
      } catch (e) {
        if (isMockNetworkError(e)) await route.abort("internetdisconnected");
        else throw e;
      }
    };
    for (const host of ["caldav", "carddav", "myfiles"]) {
      await context.route(`https://${host}.fastmail.com/**`, handleDav);
    }
    await use(context);
    await context.close();
    rmSync(dir, { recursive: true, force: true });
  },

  sw: async ({ context }, use) => {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    await use(sw);
  },

  extensionId: async ({ sw }, use) => {
    const id = new URL(sw.url()).host;
    expect(id).toBe(EXTENSION_ID);
    await use(id);
  },

  seedCreds: async ({ sw }, use) => {
    await use(async () => {
      await sw.evaluate(([username, password]) => chrome.storage.local.set({ creds: { username, password } }), [
        TEST_USERNAME,
        TEST_PASSWORD,
      ] as const);
    });
  },

  setPrefs: async ({ sw }, use) => {
    await use(async (prefs) => {
      await sw.evaluate(async (p) => {
        const cur = (await chrome.storage.local.get("prefs"))["prefs"] ?? {};
        await chrome.storage.local.set({
          prefs: { showCompleted: false, ...cur, ...p },
        });
      }, prefs);
    });
  },

  fastmail: async ({ context, sw }, use) => {
    void sw;
    const page = await context.newPage();
    await page.goto(APP_URL);
    await expect(page.locator("#fmt-sidebar-style")).toBeAttached();
    await use(page);
  },
});

test.afterEach(({ unexpected }) => {
  expect(unexpected, "unexpected network requests").toEqual([]);
});

export { expect };

/** Selects the To Dos tab in Fastmail's sidebar. */
export async function openPanel(page: Page): Promise<void> {
  await page.locator("[data-fmt-tab]").click();
  await expect(page.locator("#fmt-root .panel")).toBeVisible();
}

export function panel(page: Page) {
  const root = page.locator("#fmt-root");
  return {
    root,
    tab: page.locator("[data-fmt-tab]"),
    el: root.locator(".panel"),
    quickAdd: root.locator(".quick-add input"),
    rows: root.locator("li.row"),
    row: (title: string) => root.locator("li.row", { has: page.locator(".row-title", { hasText: title }) }),
    section: (id: string) => root.locator(`section[data-section="${id}"]`),
    toast: root.locator(".toast"),
    state: root.locator(".state"),
    banner: root.locator(".banner"),
  };
}

/** YYYY-MM-DD offset from today in the browser's local zone. */
export function localDate(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}
