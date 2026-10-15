/**
 * The single place that knows about Fastmail's DOM. Structure verified in the logged-in app on
 * 2026-10-15. Every consumer has a fallback (no tab when the sidebar is absent, CSS variable
 * fallbacks for theme tokens).
 */

export type Theme = "light" | "dark";

/**
 * Fastmail's contextual sidebar (Calendar / People / Attachments):
 *
 *   div.v-ContextualSidebar
 *     div.v-Toolbar
 *       div.v-PushSelect[role=tablist]
 *         span.v-PushSelect-indicator          inline left/top/width/height
 *         label.v-PushSelect-option[role=tab]  (.is-selected) > span.v-PushSelect-text > span
 *     div.u-flex-auto > div.v-Page             content of the selected tab
 */
export interface SidebarParts {
  root: HTMLElement;
  tablist: HTMLElement;
  indicator: HTMLElement | null;
  content: HTMLElement;
}

export const SIDEBAR_SELECTOR = ".v-ContextualSidebar";

export function findSidebar(doc: Document = document): SidebarParts | null {
  const root = doc.querySelector<HTMLElement>(SIDEBAR_SELECTOR);
  if (!root) return null;
  const tablist = root.querySelector<HTMLElement>(
    ":scope > .v-Toolbar .v-PushSelect[role=tablist]:not([data-fmt-tabs])",
  );
  const content = root.querySelector<HTMLElement>(":scope > .u-flex-auto");
  if (!tablist || !content) return null;
  return {
    root,
    tablist,
    indicator: tablist.querySelector<HTMLElement>(":scope > .v-PushSelect-indicator"),
    content,
  };
}

/** The app-rail button that opens the sidebar when it is hidden. */
export function findShowSidebarButton(doc: Document = document): HTMLElement | null {
  return doc.querySelector("svg.i-showsidebar")?.closest<HTMLElement>("button, a") ?? null;
}

export function currentTheme(doc: Document = document): Theme {
  const cl = doc.documentElement.classList;
  if (cl.contains("t-dark")) return "dark";
  if (cl.contains("t-light")) return "light";
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export function observeTheme(cb: (t: Theme) => void, doc: Document = document): () => void {
  let last = currentTheme(doc);
  cb(last);
  const mo = new MutationObserver(() => {
    const t = currentTheme(doc);
    if (t !== last) {
      last = t;
      cb(t);
    }
  });
  mo.observe(doc.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => mo.disconnect();
}

export function isLoginPath(pathname: string): boolean {
  return /^\/login(\/|$)/u.test(pathname);
}
