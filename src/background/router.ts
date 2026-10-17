import { isRequestType, OPTIONS_ONLY, PROTOCOL_VERSION } from "../shared/messages.ts";
import type { Request, RequestMap, RequestType } from "../shared/messages.ts";
import { appFailure, fail, ok, toAppError } from "../shared/result.ts";
import type { Result } from "../shared/result.ts";
import type { Credentials, DateValue, DraftPriority, Prefs, TodoDraft, TodoPatch } from "../shared/types.ts";
import { isRecord } from "./storage.ts";

export const LIMITS = { summary: 1000, description: 20_000, name: 200, password: 1000 } as const;

export interface SenderInfo {
  readonly id?: string | undefined;
  readonly origin?: string | undefined;
  readonly url?: string | undefined;
  readonly tab?: unknown;
}

export interface RouterEnv {
  readonly extensionId: string;
  readonly optionsUrl: string;
  readonly appOrigin: string;
}

export type Handlers = {
  readonly [T in RequestType]: (payload: RequestMap[T]["payload"]) => Promise<RequestMap[T]["data"]>;
};

type Obj = Readonly<Record<string, unknown>>;

const invalid = (message: string): Error => appFailure("INVALID", message);

function obj(v: unknown, what: string): Obj {
  if (!isRecord(v)) throw invalid(`${what} must be an object`);
  return v;
}

interface StrOptions {
  readonly nonEmpty?: boolean;
}

function str(o: Obj, key: string, max: number, opts: StrOptions = {}): string {
  const v = o[key];
  if (typeof v !== "string") throw invalid(`${key} must be a string`);
  if (v.length > max) throw invalid(`${key} is too long`);
  if (opts.nonEmpty === true && v.trim() === "") throw invalid(`${key} must not be empty`);
  return v;
}

function optStr(o: Obj, key: string, max: number): string | undefined {
  return o[key] === undefined ? undefined : str(o, key, max);
}

function bool(o: Obj, key: string): boolean | undefined {
  const v = o[key];
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") throw invalid(`${key} must be a boolean`);
  return v;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const LOCAL_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/u;

function dateValue(v: unknown): DateValue {
  const o = obj(v, "date");
  switch (o["kind"]) {
    case "date": {
      const date = str(o, "date", 10);
      if (!DATE_RE.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) throw invalid("bad date");
      return { kind: "date", date };
    }
    case "utc": {
      const iso = str(o, "iso", 40);
      if (Number.isNaN(Date.parse(iso)) || !iso.endsWith("Z")) throw invalid("bad iso");
      return { kind: "utc", iso };
    }
    case "floating": {
      const local = str(o, "local", 19);
      if (!LOCAL_RE.test(local)) throw invalid("bad local");
      return { kind: "floating", local };
    }
    case "zoned": {
      const local = str(o, "local", 19);
      const tzid = str(o, "tzid", 100);
      if (!LOCAL_RE.test(local) || tzid === "") throw invalid("bad zoned");
      return { kind: "zoned", local, tzid };
    }
    default:
      throw invalid("bad date kind");
  }
}

function priority(v: unknown): DraftPriority {
  if (v === 0 || v === 1 || v === 5 || v === 9) return v;
  throw invalid("bad priority");
}

/** Fields shared by drafts and patches; absent keys stay absent. */
function commonFields(o: Obj): Omit<TodoPatch, "summary" | "completed" | "sortOrder"> {
  const description = optStr(o, "description", LIMITS.description);
  const due = o["due"];
  const prio = o["priority"];
  return {
    ...(description === undefined ? {} : { description }),
    ...(due === undefined ? {} : { due: due === null ? null : dateValue(due) }),
    ...(prio === undefined ? {} : { priority: priority(prio) }),
  };
}

function parseDraft(v: unknown): TodoDraft {
  const o = obj(v, "draft");
  return { summary: str(o, "summary", LIMITS.summary, { nonEmpty: true }), ...commonFields(o) };
}

function sortOrderOf(v: unknown): number {
  if (typeof v === "number" && Number.isSafeInteger(v)) return v;
  throw invalid("bad sortOrder");
}

function parsePatch(v: unknown): TodoPatch {
  const o = obj(v, "patch");
  const summary = optStr(o, "summary", LIMITS.summary);
  const completed = bool(o, "completed");
  const sortOrder = o["sortOrder"];
  return {
    ...(summary === undefined ? {} : { summary }),
    ...commonFields(o),
    ...(completed === undefined ? {} : { completed }),
    ...(sortOrder === undefined ? {} : { sortOrder: sortOrderOf(sortOrder) }),
  };
}

function prefsPatch(v: unknown): Partial<Prefs> {
  const o = obj(v, "prefs");
  const last = optStr(o, "lastListHref", 2000);
  const showCompleted = bool(o, "showCompleted");
  return {
    ...(last === undefined ? {} : { lastListHref: last }),
    ...(showCompleted === undefined ? {} : { showCompleted }),
  };
}

function creds(v: unknown): Credentials {
  const o = obj(v, "credentials");
  return {
    username: str(o, "username", 320, { nonEmpty: true }).trim(),
    password: str(o, "password", LIMITS.password, { nonEmpty: true }),
  };
}

/** Validates the envelope and payload shape; returns a normalized request. */
export function parseRequest(msg: unknown): Request {
  const o = obj(msg, "message");
  if (o["v"] !== PROTOCOL_VERSION) throw invalid("unsupported protocol version");
  const type = o["type"];
  if (typeof type !== "string" || !isRequestType(type)) throw invalid("unknown type");
  const p = o["payload"];
  const v = PROTOCOL_VERSION;
  switch (type) {
    case "status.get":
    case "prefs.get":
    case "options.open":
    case "creds.clear":
      return { v, type, payload: undefined };
    case "lists.get": {
      const force = p === undefined ? undefined : bool(obj(p, "payload"), "force");
      return { v, type, payload: force === undefined ? {} : { force } };
    }
    case "lists.create":
      return { v, type, payload: { name: str(obj(p, "payload"), "name", LIMITS.name, { nonEmpty: true }).trim() } };
    case "todos.get": {
      const po = obj(p, "payload");
      const force = bool(po, "force");
      const listHref = str(po, "listHref", 2000, { nonEmpty: true });
      return { v, type, payload: force === undefined ? { listHref } : { listHref, force } };
    }
    case "todo.create": {
      const po = obj(p, "payload");
      return {
        v,
        type,
        payload: { listHref: str(po, "listHref", 2000, { nonEmpty: true }), draft: parseDraft(po["draft"]) },
      };
    }
    case "todo.update": {
      const po = obj(p, "payload");
      return {
        v,
        type,
        payload: {
          href: str(po, "href", 2000, { nonEmpty: true }),
          etag: str(po, "etag", 500, { nonEmpty: true }),
          patch: parsePatch(po["patch"]),
        },
      };
    }
    case "todo.delete": {
      const po = obj(p, "payload");
      return {
        v,
        type,
        payload: { href: str(po, "href", 2000, { nonEmpty: true }), etag: str(po, "etag", 500, { nonEmpty: true }) },
      };
    }
    case "todo.undoDelete":
      return { v, type, payload: { undoToken: str(obj(p, "payload"), "undoToken", 100, { nonEmpty: true }) } };
    case "prefs.set":
      return { v, type, payload: prefsPatch(p) };
    case "creds.test":
    case "creds.save":
      return { v, type, payload: creds(p) };
  }
}

/** Returns an error message when the sender may not issue this request type. */
export function senderError(type: RequestType, sender: SenderInfo, env: RouterEnv): string | undefined {
  if (sender.id !== env.extensionId) return "Unknown sender";
  const fromOptions = typeof sender.url === "string" && sender.url.startsWith(env.optionsUrl);
  if (OPTIONS_ONLY.has(type)) return fromOptions ? undefined : "Only the options page may manage credentials";
  if (fromOptions) return undefined;
  if (sender.origin !== env.appOrigin) return "Sender origin not allowed";
  return undefined;
}

/** Type-safe dispatch: each case narrows the payload to its handler's parameter type. */
async function dispatch(h: Handlers, req: Request): Promise<unknown> {
  switch (req.type) {
    case "status.get":
      return h["status.get"](req.payload);
    case "lists.get":
      return h["lists.get"](req.payload);
    case "lists.create":
      return h["lists.create"](req.payload);
    case "todos.get":
      return h["todos.get"](req.payload);
    case "todo.create":
      return h["todo.create"](req.payload);
    case "todo.update":
      return h["todo.update"](req.payload);
    case "todo.delete":
      return h["todo.delete"](req.payload);
    case "todo.undoDelete":
      return h["todo.undoDelete"](req.payload);
    case "prefs.get":
      return h["prefs.get"](req.payload);
    case "prefs.set":
      return h["prefs.set"](req.payload);
    case "options.open":
      return h["options.open"](req.payload);
    case "creds.test":
      return h["creds.test"](req.payload);
    case "creds.save":
      return h["creds.save"](req.payload);
    case "creds.clear":
      return h["creds.clear"](req.payload);
  }
}

export function createRouter(
  handlers: Handlers,
  env: RouterEnv,
): (msg: unknown, sender: SenderInfo) => Promise<Result<unknown>> {
  return async (msg, sender) => {
    const parsed = ((): Request | Result<unknown> => {
      try {
        return parseRequest(msg);
      } catch (error) {
        return fail("INVALID", error instanceof Error ? error.message : "Invalid message");
      }
    })();
    if ("ok" in parsed) return parsed;
    const denied = senderError(parsed.type, sender, env);
    if (denied !== undefined) return fail("INVALID", denied);
    try {
      return ok(await dispatch(handlers, parsed));
    } catch (error) {
      return { ok: false, error: toAppError(error) };
    }
  };
}
