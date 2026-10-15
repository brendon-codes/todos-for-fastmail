import { isAppEvent, isTabMessage, PORT_NAME } from "../shared/messages.ts";
import { isLoginPath, observeTheme } from "./fastmail-dom.ts";
import { mount } from "./mount.ts";
import type { Mounted } from "./mount.ts";
import { createSidebarTab } from "./sidebar-tab.ts";
import type { SidebarTab } from "./sidebar-tab.ts";
import { createStore } from "./store.ts";
import { createPanel } from "./ui/panel.ts";

interface App {
  mounted: Mounted;
  tab: SidebarTab;
  stopTheme: () => void;
  disconnect: () => void;
}

const RECONNECT_DELAYS_MS = [1000, 2000, 5000];

let app: App | null = null;

/** Keeps an event port open while the To Dos tab is shown (so the SW can sleep otherwise). */
function eventPort(onEvent: (e: unknown) => void): { open(): void; close(): void } {
  let port: chrome.runtime.Port | null = null;
  let wanted = false;
  let attempt = 0;
  let timer = 0;
  const connect = (): void => {
    if (!wanted || port) return;
    try {
      port = chrome.runtime.connect({ name: PORT_NAME });
    } catch {
      return; // Extension context invalidated (extension reloaded); give up silently.
    }
    port.onMessage.addListener((m: unknown) => {
      attempt = 0;
      onEvent(m);
    });
    port.onDisconnect.addListener(() => {
      port = null;
      if (!wanted) return;
      const delay = RECONNECT_DELAYS_MS[Math.min(attempt, RECONNECT_DELAYS_MS.length - 1)];
      attempt += 1;
      timer = window.setTimeout(connect, delay);
    });
  };
  return {
    open() {
      wanted = true;
      connect();
    },
    close() {
      wanted = false;
      window.clearTimeout(timer);
      port?.disconnect();
      port = null;
    },
  };
}

function start(): void {
  if (app) return;
  const mounted = mount();
  const store = createStore();
  // The panel and the port refer to each other; the port is only used once the panel opens.
  const created = createPanel(store, {
    onOpenChange: (open) => {
      if (open) port.open();
      else port.close();
    },
  });
  const port = eventPort((m) => {
    if (isAppEvent(m)) created.handleEvent(m);
  });
  mounted.container.append(created.el);
  const stopTheme = observeTheme((t) => {
    mounted.host.dataset["theme"] = t;
  });
  const tab = createSidebarTab(mounted.host, (active) => {
    if (active) created.open();
    else created.close();
  });
  tab.start();
  app = {
    mounted,
    tab,
    stopTheme,
    disconnect: () => {
      port.close();
    },
  };
}

function stop(): void {
  if (!app) return;
  app.tab.stop();
  app.stopTheme();
  app.disconnect();
  app.mounted.destroy();
  app = null;
}

function sync(): void {
  if (isLoginPath(location.pathname)) stop();
  else start();
}

// Toolbar icon: show the To Dos tab (opening Fastmail's sidebar if needed).
chrome.runtime.onMessage.addListener((msg: unknown, _sender, sendResponse) => {
  if (!isTabMessage(msg)) return;
  if (!app) sync();
  app?.tab.show();
  sendResponse({ ok: true });
});

// Fastmail is a SPA: watch same-document navigations.
let lastPath = location.pathname;
const onNav = (): void => {
  if (location.pathname === lastPath) return;
  lastPath = location.pathname;
  sync();
};
// The Navigation API (Chrome 102+) is not in every TypeScript DOM lib; check it at runtime.
const nav: unknown = Reflect.get(window, "navigation");
if (nav instanceof EventTarget) nav.addEventListener("currententrychange", onNav);
window.addEventListener("popstate", onNav);
window.setInterval(onNav, 1000);

sync();
