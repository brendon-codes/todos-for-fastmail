import type { ErrorCode, Result } from "./result.ts";
import type { Credentials, Prefs, TaskList, Todo, TodoDraft, TodoPatch } from "./types.ts";

export const PROTOCOL_VERSION = 1;
export const PORT_NAME = "fmt-events";

export interface StatusInfo {
  readonly configured: boolean;
  readonly username?: string;
  readonly lastErrorCode?: ErrorCode;
}

export interface TodosData {
  readonly todos: readonly Todo[];
  readonly fetchedAt: number;
}

export interface CredsTestData {
  readonly todoLists: number;
  readonly eventOnlyCalendars: number;
}

interface Exchange<P, D> {
  readonly payload: P;
  readonly data: D;
}

export interface RequestMap {
  readonly "status.get": Exchange<undefined, StatusInfo>;
  readonly "lists.get": Exchange<{ readonly force?: boolean }, readonly TaskList[]>;
  readonly "lists.create": Exchange<{ readonly name: string }, TaskList>;
  readonly "todos.get": Exchange<{ readonly listHref: string; readonly force?: boolean }, TodosData>;
  readonly "todo.create": Exchange<{ readonly listHref: string; readonly draft: TodoDraft }, Todo>;
  readonly "todo.update": Exchange<{ readonly href: string; readonly etag: string; readonly patch: TodoPatch }, Todo>;
  readonly "todo.delete": Exchange<{ readonly href: string; readonly etag: string }, { readonly undoToken: string }>;
  readonly "todo.undoDelete": Exchange<{ readonly undoToken: string }, Todo>;
  readonly "prefs.get": Exchange<undefined, Prefs>;
  readonly "prefs.set": Exchange<Partial<Prefs>, Prefs>;
  readonly "options.open": Exchange<undefined, null>;
  readonly "creds.test": Exchange<Credentials, CredsTestData>;
  readonly "creds.save": Exchange<Credentials, CredsTestData>;
  readonly "creds.clear": Exchange<undefined, null>;
}

export type RequestType = keyof RequestMap;

export type Request<T extends RequestType = RequestType> = T extends RequestType
  ? { readonly v: typeof PROTOCOL_VERSION; readonly type: T; readonly payload: RequestMap[T]["payload"] }
  : never;

export type ResponseFor<T extends RequestType> = Result<RequestMap[T]["data"]>;

export const REQUEST_TYPES: readonly RequestType[] = [
  "status.get",
  "lists.get",
  "lists.create",
  "todos.get",
  "todo.create",
  "todo.update",
  "todo.delete",
  "todo.undoDelete",
  "prefs.get",
  "prefs.set",
  "options.open",
  "creds.test",
  "creds.save",
  "creds.clear",
];

const REQUEST_TYPE_SET: ReadonlySet<string> = new Set(REQUEST_TYPES);

export function isRequestType(t: string): t is RequestType {
  return REQUEST_TYPE_SET.has(t);
}

/** Request types only the extension options page may send. */
export const OPTIONS_ONLY: ReadonlySet<RequestType> = new Set(["creds.test", "creds.save", "creds.clear"]);

export type AppEvent =
  | { readonly type: "todos.changed"; readonly listHref: string }
  | { readonly type: "lists.changed" }
  | { readonly type: "auth.changed" }
  | { readonly type: "prefs.changed"; readonly prefs: Prefs };

/** Direct tab message from the toolbar icon: show the To Dos sidebar tab. */
export interface TabMessage {
  readonly type: "panel.show";
}

const isObject = (m: unknown): m is Readonly<Record<string, unknown>> => typeof m === "object" && m !== null;

export function isTabMessage(m: unknown): m is TabMessage {
  return isObject(m) && m["type"] === "panel.show";
}

export function isAppEvent(m: unknown): m is AppEvent {
  if (!isObject(m)) return false;
  switch (m["type"]) {
    case "lists.changed":
    case "auth.changed":
      return true;
    case "todos.changed":
      return typeof m["listHref"] === "string";
    case "prefs.changed":
      return isObject(m["prefs"]);
    default:
      return false;
  }
}
