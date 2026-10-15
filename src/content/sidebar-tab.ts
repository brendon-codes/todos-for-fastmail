import { S } from "../shared/strings.ts";
import { findShowSidebarButton, findSidebar } from "./fastmail-dom.ts";
import type { SidebarParts } from "./fastmail-dom.ts";

const ACTIVE_ATTR = "data-fmt-active";
const TABS_ATTR = "data-fmt-tabs";
const TAB_ATTR = "data-fmt-tab";
const STYLE_ID = "fmt-sidebar-style";

/**
 * Light-DOM rules. Fastmail's own tab bar is never modified; while our tab is active these rules
 * hide Fastmail's tab content and make its selected tab look unselected (mirroring Fastmail's
 * `.v-PushSelect` CSS, captured 2026-10-15).
 */
const ACTIVE = `.v-ContextualSidebar[${ACTIVE_ATTR}]`;
const THEIRS = `.v-PushSelect:not([${TABS_ATTR}])`;
const PAGE_CSS = `
${ACTIVE} > .u-flex-auto > :not(#fmt-root) { display: none !important; }
.v-ContextualSidebar:not([${ACTIVE_ATTR}]) #fmt-root { display: none !important; }
${ACTIVE} ${THEIRS} > .v-PushSelect-indicator { opacity: 0 !important; }
${ACTIVE} ${THEIRS} > .v-PushSelect-option.is-selected {
  color: var(--ui-page-color-fg-subtle) !important;
  cursor: pointer !important;
}
${ACTIVE} ${THEIRS} > .v-PushSelect-option.is-selected > .v-PushSelect-text > span { opacity: 1 !important; }
${ACTIVE} ${THEIRS} > .v-PushSelect-option.is-selected > .v-PushSelect-text::after { opacity: 0 !important; }
.v-ContextualSidebar:not([${ACTIVE_ATTR}]) [${TABS_ATTR}] > .v-PushSelect-indicator { opacity: 0; }
[${TABS_ATTR}] { flex: none; }
`;

export interface SidebarTab {
  readonly start: () => void;
  readonly stop: () => void;
  /** Shows the To Dos tab, opening Fastmail's sidebar first when it is hidden. */
  readonly show: () => void;
  readonly isActive: () => boolean;
}

function buildTabList(): { readonly wrapper: HTMLElement; readonly tab: HTMLElement; readonly indicator: HTMLElement } {
  const indicator = document.createElement("span");
  indicator.className = "v-PushSelect-indicator";
  const inner = document.createElement("span");
  inner.textContent = S.title;
  const text = document.createElement("span");
  text.className = "v-PushSelect-text";
  // Fastmail renders the selected label from data-text (bold, without changing the width).
  text.dataset["text"] = S.title;
  text.append(inner);
  const tab = document.createElement("label");
  tab.className = "v-PushSelect-option";
  tab.setAttribute("role", "tab");
  tab.setAttribute("aria-selected", "false");
  tab.setAttribute("tabindex", "0");
  tab.setAttribute(TAB_ATTR, "");
  tab.append(text);
  const wrapper = document.createElement("div");
  wrapper.className = "v-PushSelect";
  wrapper.setAttribute(TABS_ATTR, "");
  wrapper.setAttribute("role", "tablist");
  wrapper.append(indicator, tab);
  return { wrapper, tab, indicator };
}

/**
 * Adds a "To Dos" tab next to the tabs of Fastmail's contextual sidebar and swaps the sidebar
 * content to our host element while it is selected. The tab lives in its own `.v-PushSelect`
 * so Fastmail's CSS styles it identically while Fastmail's tab logic never sees it.
 */
export function createSidebarTab(host: HTMLElement, onActiveChange: (active: boolean) => void): SidebarTab {
  const { wrapper, tab, indicator } = buildTabList();
  let parts: SidebarParts | null = null;
  let active = false;
  let observer: MutationObserver | null = null;
  let scheduled = 0;
  let pendingActivate = false;

  const placeIndicator = (): void => {
    const s = indicator.style;
    s.left = `${String(tab.offsetLeft)}px`;
    s.top = "1px";
    s.width = `${String(tab.offsetWidth)}px`;
    s.height = `${String(tab.offsetHeight)}px`;
  };
  const resize = new ResizeObserver(placeIndicator);

  const setActive = (next: boolean): void => {
    if (next && parts === null) return;
    const changed = next !== active;
    active = next;
    parts?.root.toggleAttribute(ACTIVE_ATTR, next);
    tab.classList.toggle("is-selected", next);
    tab.setAttribute("aria-selected", String(next));
    placeIndicator();
    if (changed) onActiveChange(next);
  };

  // Any click on one of Fastmail's tabs leaves ours; Fastmail handles the rest itself.
  const onTheirClick = (e: Event): void => {
    if (active && e.target instanceof Element && e.target.closest(".v-PushSelect-option") !== null) setActive(false);
  };

  const detachFrom = (p: SidebarParts | null): void => {
    p?.tablist.removeEventListener("click", onTheirClick, true);
  };

  /** Keeps our tab and host attached as Fastmail re-renders the sidebar. */
  const sync = (): void => {
    const found = findSidebar();
    if (found === null) {
      if (active) setActive(false);
      detachFrom(parts);
      parts = null;
      return;
    }
    if (parts?.root !== found.root && active) setActive(false);
    if (parts?.tablist !== found.tablist) {
      detachFrom(parts);
      found.tablist.addEventListener("click", onTheirClick, true);
    }
    parts = found;
    if (wrapper.previousElementSibling !== found.tablist) found.tablist.after(wrapper);
    if (host.parentElement !== found.content) found.content.append(host);
    found.root.toggleAttribute(ACTIVE_ATTR, active);
    if (pendingActivate) {
      pendingActivate = false;
      setActive(true);
    }
  };

  tab.addEventListener("click", (e) => {
    e.preventDefault();
    setActive(true);
  });
  // A focused tab activates with Enter or Space, as native tabs do.
  tab.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setActive(true);
    }
  });

  return {
    isActive: () => active,
    start: () => {
      if (document.querySelector(`#${STYLE_ID}`) === null) {
        const style = document.createElement("style");
        style.id = STYLE_ID;
        style.textContent = PAGE_CSS;
        document.head.append(style);
      }
      sync();
      observer = new MutationObserver(() => {
        if (scheduled !== 0) return;
        scheduled = requestAnimationFrame(() => {
          scheduled = 0;
          sync();
        });
      });
      observer.observe(document.body, { childList: true, subtree: true });
      resize.observe(tab);
    },
    stop: () => {
      if (active) setActive(false);
      observer?.disconnect();
      resize.disconnect();
      if (scheduled !== 0) cancelAnimationFrame(scheduled);
      detachFrom(parts);
      wrapper.remove();
      host.remove();
      document.querySelector(`#${STYLE_ID}`)?.remove();
    },
    show: () => {
      if (active) return;
      if (wrapper.isConnected) {
        setActive(true);
        return;
      }
      const btn = findShowSidebarButton();
      if (btn !== null) {
        pendingActivate = true;
        btn.click();
      }
    },
  };
}
