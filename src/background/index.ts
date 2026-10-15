import { PORT_NAME } from "../shared/messages.ts";
import type { TabMessage } from "../shared/messages.ts";
import { createPortHub } from "./ports.ts";
import { createRouter } from "./router.ts";
import type { Handlers } from "./router.ts";
import { chromeKV } from "./storage.ts";
import { createTodoService } from "./todos-service.ts";

const APP_ORIGIN = "https://app.fastmail.com";
const APP_URL = `${APP_ORIGIN}/`;

// Keep credentials out of reach of content scripts.
chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }).catch((error: unknown) => {
  console.warn("setAccessLevel failed", error);
});

const hub = createPortHub();
const service = createTodoService({
  origin: __CALDAV_ORIGIN__,
  version: __VERSION__,
  fetch: async (input, init) => fetch(input, init),
  local: chromeKV(chrome.storage.local),
  session: chromeKV(chrome.storage.session),
  broadcast: hub.broadcast,
});

const handlers: Handlers = {
  "status.get": async () => service.status(),
  "lists.get": async (p) => service.getLists(p.force),
  "lists.create": async (p) => service.createList(p.name),
  "todos.get": async (p) => service.getTodos(p.listHref, p.force),
  "todo.create": async (p) => service.createTodo(p.listHref, p.draft),
  "todo.update": async (p) => service.updateTodo(p.href, p.etag, p.patch),
  "todo.delete": async (p) => service.deleteTodo(p.href, p.etag),
  "todo.undoDelete": async (p) => Promise.resolve().then(() => service.undoDelete(p.undoToken)),
  "prefs.get": async () => service.getPrefs(),
  "prefs.set": async (p) => service.setPrefs(p),
  "options.open": async () => {
    await chrome.runtime.openOptionsPage();
    return null;
  },
  "creds.test": async (p) => service.testCredentials(p),
  "creds.save": async (p) => service.saveCredentials(p),
  "creds.clear": async () => service.clearCredentials(),
};

const route = createRouter(handlers, {
  extensionId: chrome.runtime.id,
  optionsUrl: chrome.runtime.getURL("options.html"),
  appOrigin: APP_ORIGIN,
});

chrome.runtime.onMessage.addListener((msg: unknown, sender, sendResponse) => {
  void route(msg, sender).then(sendResponse);
  // Chrome's contract: returning true keeps sendResponse valid for the async reply.
  // oxlint-disable-next-line typescript/strict-void-return
  return true;
});

chrome.runtime.onConnect.addListener((port) => {
  const sender = port.sender;
  const fromApp = sender?.origin === APP_ORIGIN;
  const fromExtension = sender?.url?.startsWith(chrome.runtime.getURL("")) === true;
  if (port.name !== PORT_NAME || sender?.id !== chrome.runtime.id || (!fromApp && !fromExtension)) {
    port.disconnect();
    return;
  }
  hub.add(port);
});

async function showPanel(tabId: number | undefined): Promise<void> {
  const msg: TabMessage = { type: "panel.show" };
  if (tabId !== undefined) {
    try {
      await chrome.tabs.sendMessage(tabId, msg);
      return;
    } catch {
      // Not a Fastmail tab, or the content script is not injected yet.
    }
  }
  await chrome.tabs.create({ url: APP_URL });
}

chrome.action.onClicked.addListener((tab) => {
  void showPanel(tab.id);
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install" && __MODE__ !== "e2e") void chrome.runtime.openOptionsPage();
});
