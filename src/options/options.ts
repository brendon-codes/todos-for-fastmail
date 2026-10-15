import { call } from "../shared/api.ts";
import type { CredsTestData } from "../shared/messages.ts";
import type { AppError } from "../shared/result.ts";
import { ERROR_TEXT } from "../shared/strings.ts";
import type { Credentials } from "../shared/types.ts";

type ResultKind = "ok" | "err" | "";

/** The element with this id, checked to be of the expected type. */
function byId<T extends HTMLElement>(id: string, type: new () => T): T {
  const el = document.querySelector(`#${id}`);
  if (!(el instanceof type)) throw new Error(`Missing #${id}`);
  return el;
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

function connectedSummary(username: string, d: CredsTestData): string {
  const lists = plural(d.todoLists, "to-do list", "to-do lists");
  const calendars = plural(d.eventOnlyCalendars, "event-only calendar", "event-only calendars");
  return `Connected as ${username}. ${lists}, ${calendars}.`;
}

/** Permission problems carry a specific message (which extra access, or read-only). */
const errorText = (e: AppError): string =>
  e.code === "SCOPE" || e.code === "READONLY" ? e.message : ERROR_TEXT[e.code];

const media = matchMedia("(prefers-color-scheme: dark)");
const applyTheme = (): void => {
  document.documentElement.dataset["theme"] = media.matches ? "dark" : "light";
};
applyTheme();
media.addEventListener("change", applyTheme);

const form = byId("creds", HTMLFormElement);
const username = byId("username", HTMLInputElement);
const password = byId("password", HTMLInputElement);
const togglePw = byId("toggle-pw", HTMLButtonElement);
const testBtn = byId("test", HTMLButtonElement);
const saveBtn = byId("save", HTMLButtonElement);
const disconnectBtn = byId("disconnect", HTMLButtonElement);
const result = byId("result", HTMLParagraphElement);

byId("version", HTMLSpanElement).textContent = chrome.runtime.getManifest().version;

const setResult = (kind: ResultKind, text: string): void => {
  result.className = `result ${kind}`;
  result.textContent = text;
};

const setBusy = (busy: boolean): void => {
  for (const b of [testBtn, saveBtn, disconnectBtn]) b.disabled = busy;
};

const showSaved = (saved: boolean): void => {
  password.placeholder = saved ? "Saved" : "";
  disconnectBtn.hidden = !saved;
};

function readCreds(): Credentials | undefined {
  const u = username.value.trim();
  const p = password.value;
  if (u === "" || p === "") {
    setResult("err", "Enter your Fastmail username and app password.");
    (u === "" ? username : password).focus();
    return undefined;
  }
  return { username: u, password: p };
}

async function run(type: "creds.test" | "creds.save"): Promise<void> {
  const creds = readCreds();
  if (creds === undefined) return;
  setBusy(true);
  setResult("", type === "creds.test" ? "Testing…" : "Saving…");
  const res = await call(type, creds);
  setBusy(false);
  if (!res.ok) {
    setResult("err", errorText(res.error));
    return;
  }
  const summary = connectedSummary(creds.username, res.data);
  if (type === "creds.save") {
    password.value = "";
    showSaved(true);
    setResult("ok", `${summary} Saved. Reload open Fastmail tabs if the panel was already open.`);
  } else {
    setResult("ok", summary);
  }
}

async function disconnect(): Promise<void> {
  if (!confirm("Disconnect from Fastmail? The saved app password will be removed from this browser.")) return;
  setBusy(true);
  const res = await call("creds.clear");
  setBusy(false);
  if (!res.ok) {
    setResult("err", ERROR_TEXT[res.error.code]);
    return;
  }
  showSaved(false);
  setResult("", "Disconnected. Remember to revoke the app password in Fastmail.");
}

testBtn.addEventListener("click", () => {
  void run("creds.test");
});
form.addEventListener("submit", (e) => {
  e.preventDefault();
  void run("creds.save");
});
disconnectBtn.addEventListener("click", () => {
  void disconnect();
});

togglePw.addEventListener("click", () => {
  const show = password.type === "password";
  const label = show ? "Hide password" : "Show password";
  password.type = show ? "text" : "password";
  togglePw.setAttribute("aria-label", label);
  togglePw.title = label;
  togglePw.setAttribute("aria-pressed", String(show));
  togglePw.querySelector(".eye-open")?.toggleAttribute("hidden", show);
  togglePw.querySelector(".eye-closed")?.toggleAttribute("hidden", !show);
});

const init = async (): Promise<void> => {
  const status = await call("status.get");
  if (!status.ok || !status.data.configured) return;
  username.value = status.data.username ?? "";
  showSaved(true);
  setResult("ok", `Connected as ${status.data.username ?? ""}.`);
};
void init();
