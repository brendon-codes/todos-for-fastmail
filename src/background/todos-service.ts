import { assertHrefUnder, createCalDavClient } from "../lib/caldav/client.ts";
import type { CalDavClient, CollectionsResult, Discovery, RemoteResource } from "../lib/caldav/client.ts";
import { findExtraAccess, readOnlyFailure, scopeFailure, writeProbeIcs } from "../lib/caldav/scope.ts";
import { formatUtc } from "../lib/ical/datetime.ts";
import { applyTodoPatch, createTodoIcs, parseTodoResource } from "../lib/ical/vtodo.ts";
import type { FetchLike } from "../lib/http/request.ts";
import type { AppEvent, CredsTestData, StatusInfo, TodosData } from "../shared/messages.ts";
import { appFailure, isAppFailure } from "../shared/result.ts";
import type { ErrorCode } from "../shared/result.ts";
import { DEFAULT_PREFS } from "../shared/types.ts";
import type { Credentials, Prefs, TaskList, Todo, TodoDraft, TodoPatch } from "../shared/types.ts";
import {
  createTodoCache,
  emptyListCache,
  etagSignature,
  refreshed,
  withItem,
  withoutItem,
  withoutTags,
} from "./cache.ts";
import type { CachedItem, ListCache } from "./cache.ts";
import { clearCredentials, getCredentials, setCredentials } from "./credentials.ts";
import { isRecord } from "./storage.ts";
import type { KV } from "./storage.ts";

export const FRESH_MS = 15_000;
export const UNDO_MS = 5000;

/** Schedules `fn` after `ms` and returns a function that cancels it. */
export type Schedule = (fn: () => void, ms: number) => () => void;

export interface ServiceDeps {
  readonly origin: string;
  readonly version: string;
  readonly fetch: FetchLike;
  readonly local: KV;
  readonly session: KV;
  readonly broadcast: (e: AppEvent) => void;
  readonly now?: () => number;
  readonly uuid?: () => string;
  readonly schedule?: Schedule;
  /** Overrides retry/timeout for tests. */
  readonly http?: { readonly timeoutMs?: number; readonly retryDelaysMs?: readonly number[] };
}

export interface TodoService {
  readonly checkHref: (href: string) => Promise<string>;
  readonly status: () => Promise<StatusInfo>;
  readonly getPrefs: () => Promise<Prefs>;
  readonly setPrefs: (patch: Partial<Prefs>) => Promise<Prefs>;
  /** Verifies the app password works for CalDAV, can write, and has no other access. Saves nothing. */
  readonly testCredentials: (creds: Credentials) => Promise<CredsTestData>;
  readonly saveCredentials: (creds: Credentials) => Promise<CredsTestData>;
  readonly clearCredentials: () => Promise<null>;
  readonly getLists: (force?: boolean) => Promise<readonly TaskList[]>;
  readonly createList: (name: string) => Promise<TaskList>;
  readonly getTodos: (listHref: string, force?: boolean) => Promise<TodosData>;
  readonly createTodo: (listHref: string, draft: TodoDraft) => Promise<Todo>;
  readonly updateTodo: (href: string, etag: string, patch: TodoPatch) => Promise<Todo>;
  readonly deleteTodo: (href: string, etag: string) => Promise<{ readonly undoToken: string }>;
  /** Commits a deferred delete now (exposed for tests). */
  readonly commitDelete: (token: string) => Promise<void>;
  /** Cancels a pending delete; throws NOT_FOUND when there is nothing to undo. */
  readonly undoDelete: (token: string) => Todo;
  /** Resolves when every pending delete has committed or been undone (tests). */
  readonly settled: () => Promise<void>;
}

interface PendingDelete {
  readonly href: string;
  readonly etag: string;
  readonly listHref: string;
  readonly item: CachedItem;
  readonly cancel: () => void;
  readonly done: Promise<void>;
  readonly resolve: () => void;
}

interface ListsSnapshot extends CollectionsResult {
  readonly at: number;
}

interface Session {
  readonly creds: Credentials;
  readonly client: CalDavClient;
  readonly discovery?: Discovery;
  readonly lists?: ListsSnapshot;
}

const DISCOVERY_KEY = "discovery";

const defaultSchedule: Schedule = (fn, ms) => {
  const id = setTimeout(fn, ms);
  return () => {
    clearTimeout(id);
  };
};

const isStoredDiscovery = (v: unknown): v is Discovery & { readonly username: string } =>
  isRecord(v) &&
  typeof v["principal"] === "string" &&
  typeof v["home"] === "string" &&
  typeof v["username"] === "string";

function toPrefs(v: unknown): Prefs {
  if (!isRecord(v)) return DEFAULT_PREFS;
  const last = v["lastListHref"];
  const showCompleted = v["showCompleted"];
  return {
    showCompleted: typeof showCompleted === "boolean" ? showCompleted : DEFAULT_PREFS.showCompleted,
    ...(typeof last === "string" ? { lastListHref: last } : {}),
  };
}

const sameCreds = (a: Credentials, b: Credentials): boolean => a.username === b.username && a.password === b.password;

const listOf = (href: string): string => href.slice(0, href.lastIndexOf("/") + 1);

const ensureSlash = (p: string): string => (p.endsWith("/") ? p : `${p}/`);

function toItems(listHref: string, resources: readonly RemoteResource[]): ReadonlyMap<string, CachedItem> {
  return new Map(
    resources.flatMap((r): Array<[string, CachedItem]> => {
      try {
        const todo = parseTodoResource(r.ics, { href: r.href, etag: r.etag, listHref });
        return todo ? [[r.href, { etag: r.etag, ics: r.ics, todo }]] : [];
      } catch (error) {
        console.warn("Skipping unparsable to-do", r.href, error);
        return [];
      }
    }),
  );
}

function tagUnchanged(cached: ListCache, tag: { readonly ctag?: string; readonly syncToken?: string }): boolean {
  if (tag.ctag !== undefined) return tag.ctag === cached.ctag;
  return tag.syncToken !== undefined && tag.syncToken === cached.syncToken;
}

function parseOrFail(res: RemoteResource, listHref: string): Todo {
  const todo = parseTodoResource(res.ics, { href: res.href, etag: res.etag, listHref });
  if (!todo) throw appFailure("PROTOCOL", "Server returned no VTODO");
  return todo;
}

export function createTodoService(deps: ServiceDeps): TodoService {
  const cache = createTodoCache(deps.session);
  const schedule = deps.schedule ?? defaultSchedule;
  const now = (): number => deps.now?.() ?? Date.now();
  const uuid = (): string => deps.uuid?.() ?? crypto.randomUUID();
  const httpOptions = { fetch: deps.fetch, ...deps.http };

  // The service worker's only mutable state: replaced wholesale, never edited in place.
  let session: Session | undefined;
  let lastErrorCode: ErrorCode | undefined;
  const pending = new Map<string, PendingDelete>();
  const pendingByToken = new Map<string, string>();
  const inflight = new Map<string, Promise<TodosData>>();

  const makeClient = (creds: Credentials): CalDavClient =>
    createCalDavClient({ origin: deps.origin, username: creds.username, password: creds.password, ...httpOptions });

  const track = async <T>(p: Promise<T>): Promise<T> => {
    try {
      const v = await p;
      lastErrorCode = undefined;
      return v;
    } catch (error) {
      if (isAppFailure(error) && error.code !== "INVALID" && error.code !== "CONFLICT") lastErrorCode = error.code;
      throw error;
    }
  };

  const getSession = async (): Promise<Session> => {
    const creds = await getCredentials(deps.local);
    if (!creds) throw appFailure("NOT_CONFIGURED", "Not connected to Fastmail");
    if (session === undefined || !sameCreds(session.creds, creds)) session = { creds, client: makeClient(creds) };
    return session;
  };

  const updateSession = (s: Session, patch: Partial<Pick<Session, "discovery" | "lists">>): void => {
    if (session === s) session = { ...s, ...patch };
  };

  const discover = async (s: Session): Promise<Discovery> => {
    if (s.discovery) return s.discovery;
    const stored = await deps.session.get(DISCOVERY_KEY);
    const d =
      isStoredDiscovery(stored) && stored.username === s.creds.username
        ? { principal: stored.principal, home: stored.home }
        : await s.client.discover();
    if (!isStoredDiscovery(stored) || stored.username !== s.creds.username) {
      await deps.session.set(DISCOVERY_KEY, { ...d, username: s.creds.username });
    }
    updateSession(s, { discovery: d });
    return d;
  };

  const checkHref = async (href: string): Promise<string> => {
    const s = await getSession();
    const d = await track(discover(s));
    return assertHrefUnder(href, deps.origin, d.home);
  };

  const getPrefs = async (): Promise<Prefs> => toPrefs(await deps.local.get("prefs"));

  const checkWritable = async (client: CalDavClient, cols: CollectionsResult): Promise<void> => {
    const candidates = [
      ...cols.lists.map((l) => ({ href: l.href, readOnly: l.readOnly, todo: true })),
      ...cols.eventCalendars.map((c) => ({ ...c, todo: false })),
    ];
    // No calendars at all: creating the first list will surface any permission problem.
    if (candidates.length === 0) return;
    const target = candidates.find((c) => !c.readOnly);
    if (!target) throw readOnlyFailure();
    const uid = `fmt-write-check-${uuid()}`;
    const ics = writeProbeIcs(target.todo ? "VTODO" : "VEVENT", uid, formatUtc(now()));
    const result = await client.probeWrite(target.href, `${uid}.ics`, ics).catch((error: unknown) => {
      if (isAppFailure(error) && (error.code === "NETWORK" || error.code === "SERVER")) throw error;
      const detail = isAppFailure(error) && error.status !== undefined ? ` (HTTP ${String(error.status)})` : "";
      throw appFailure("PROTOCOL", `Couldn't confirm that this app password can make changes${detail}.`);
    });
    if (result === "readonly") throw readOnlyFailure();
  };

  const testCredentials = async (creds: Credentials): Promise<CredsTestData> => {
    const client = makeClient(creds);
    const d = await client.discover();
    const cols = await client.listCollections(d.home);
    const extra = await findExtraAccess(creds.username, creds.password, httpOptions);
    if (extra.length > 0) throw scopeFailure(extra);
    await checkWritable(client, cols);
    return { todoLists: cols.lists.length, eventOnlyCalendars: cols.eventOnlyCount };
  };

  const resetState = async (): Promise<void> => {
    for (const p of pending.values()) {
      p.cancel();
      p.resolve();
    }
    pending.clear();
    pendingByToken.clear();
    session = undefined;
    lastErrorCode = undefined;
    await cache.clear();
    await deps.session.remove(DISCOVERY_KEY);
  };

  const getLists = async (force = false): Promise<readonly TaskList[]> => {
    const s = await getSession();
    if (!force && s.lists !== undefined && now() - s.lists.at < FRESH_MS) return s.lists.lists;
    const result = await track(discover(s).then(async (d) => s.client.listCollections(d.home)));
    updateSession(session ?? s, { lists: { at: now(), ...result } });
    return result.lists;
  };

  const visibleTodos = (lc: ListCache): readonly Todo[] =>
    [...lc.items].filter(([href]) => !pending.has(href)).map(([, it]) => it.todo);

  const fetchTodos = async (listHref: string, force: boolean): Promise<TodosData> => {
    const s = await getSession();
    const cached = await cache.get(listHref);
    if (cached && !force && now() - cached.fetchedAt < FRESH_MS) {
      return { todos: visibleTodos(cached), fetchedAt: cached.fetchedAt };
    }
    return track(
      (async (): Promise<TodosData> => {
        const tag = await s.client.getCtag(listHref);
        if (cached && tagUnchanged(cached, tag)) {
          const next = refreshed(cached, now());
          await cache.set(listHref, next);
          return { todos: visibleTodos(next), fetchedAt: next.fetchedAt };
        }
        const resources = await s.client.queryTodos(listHref);
        const lc: ListCache = { fetchedAt: now(), items: toItems(listHref, resources), ...tag };
        await cache.set(listHref, lc);
        if (cached && etagSignature(cached.items) !== etagSignature(lc.items)) {
          deps.broadcast({ type: "todos.changed", listHref });
        }
        return { todos: visibleTodos(lc), fetchedAt: lc.fetchedAt };
      })(),
    );
  };

  const refreshAfterConflict = async (listHref: string): Promise<void> => {
    await fetchTodos(listHref, true).catch(() => {
      // Best effort; the caller already reports the conflict.
    });
    deps.broadcast({ type: "todos.changed", listHref });
  };

  /** Stores a changed item; dropping the change tags makes the next check refetch the list. */
  const storeItem = async (listHref: string, item: CachedItem): Promise<void> => {
    const lc = (await cache.get(listHref)) ?? emptyListCache;
    await cache.set(listHref, withoutTags(withItem(lc, item.todo.href, item)));
  };

  const listForHref = (href: string): string => cache.findItem(href)?.listHref ?? listOf(href);

  const conflict = async (listHref: string): Promise<never> => {
    await refreshAfterConflict(listHref);
    throw appFailure("CONFLICT", "This to-do changed elsewhere", 412);
  };

  const commitDelete = async (token: string): Promise<void> => {
    const href = pendingByToken.get(token);
    pendingByToken.delete(token);
    const p = href === undefined ? undefined : pending.get(href);
    if (!p) return;
    try {
      const s = await getSession();
      await track(s.client.del(p.href, p.etag));
      const lc = await cache.get(p.listHref);
      if (lc) await cache.set(p.listHref, withoutTags(withoutItem(lc, p.href)));
    } catch (error) {
      console.warn("Deferred delete failed", error);
      await refreshAfterConflict(p.listHref);
    } finally {
      pending.delete(p.href);
      p.resolve();
      deps.broadcast({ type: "todos.changed", listHref: p.listHref });
    }
  };

  return {
    checkHref,

    status: async () => {
      const creds = await getCredentials(deps.local);
      return {
        configured: creds !== undefined,
        ...(creds === undefined ? {} : { username: creds.username }),
        ...(lastErrorCode === undefined ? {} : { lastErrorCode }),
      };
    },

    getPrefs,

    setPrefs: async (patch) => {
      const next = { ...(await getPrefs()), ...patch };
      await deps.local.set("prefs", next);
      deps.broadcast({ type: "prefs.changed", prefs: next });
      return next;
    },

    testCredentials,

    saveCredentials: async (creds) => {
      const result = await testCredentials(creds);
      await resetState();
      await setCredentials(deps.local, creds);
      deps.broadcast({ type: "auth.changed" });
      return result;
    },

    clearCredentials: async () => {
      await clearCredentials(deps.local);
      await resetState();
      deps.broadcast({ type: "auth.changed" });
      return null;
    },

    getLists,

    createList: async (name) => {
      const s = await getSession();
      const href = await track(discover(s).then(async (d) => s.client.mkcalendar(d.home, name, uuid())));
      const lists = await getLists(true);
      deps.broadcast({ type: "lists.changed" });
      return lists.find((l) => l.href === href) ?? { href, name, readOnly: false };
    },

    getTodos: async (listHref, force = false) => {
      const path = await checkHref(listHref);
      const key = `${path}|${String(force)}`;
      const running = inflight.get(key);
      if (running) return running;
      const p = fetchTodos(path, force).finally(() => {
        inflight.delete(key);
      });
      inflight.set(key, p);
      return p;
    },

    createTodo: async (listHref, draft) => {
      const path = await checkHref(listHref);
      const s = await getSession();
      const uid = uuid();
      const ics = createTodoIcs(draft, { uid, now: now(), version: deps.version });
      const res = await track(s.client.put(`${ensureSlash(path)}${uid}.ics`, ics));
      const todo = parseOrFail(res, path);
      await storeItem(path, { etag: res.etag, ics: res.ics, todo });
      deps.broadcast({ type: "todos.changed", listHref: path });
      return todo;
    },

    updateTodo: async (href, etag, patch) => {
      const path = await checkHref(href);
      const s = await getSession();
      const listHref = listForHref(path);
      const found = cache.findItem(path);
      const base = found?.item.etag === etag ? found.item : await track(s.client.getResource(path));
      if (base.etag !== etag) return conflict(listHref);
      const current = parseTodoResource(base.ics, { href: path, etag, listHref });
      if (current?.recurring === true && patch.completed !== undefined) {
        throw appFailure("INVALID", "Recurring to-dos can't be completed here yet");
      }
      const next = applyTodoPatch(base.ics, patch, now());
      const res = await track(s.client.put(path, next, etag)).catch(async (error: unknown) => {
        if (isAppFailure(error) && (error.code === "CONFLICT" || error.code === "NOT_FOUND")) {
          await refreshAfterConflict(listHref);
        }
        throw error;
      });
      const todo = parseOrFail(res, listHref);
      await storeItem(listHref, { etag: res.etag, ics: res.ics, todo });
      deps.broadcast({ type: "todos.changed", listHref });
      return todo;
    },

    deleteTodo: async (href, etag) => {
      const path = await checkHref(href);
      const s = await getSession();
      if (pending.has(path)) throw appFailure("NOT_FOUND", "Already deleted");
      const listHref = listForHref(path);
      const found = cache.findItem(path);
      const item: CachedItem =
        found?.item ??
        (await track(s.client.getResource(path)).then((r) => {
          const todo = parseTodoResource(r.ics, { href: path, etag: r.etag, listHref });
          if (!todo) throw appFailure("PROTOCOL", "Resource has no VTODO");
          return { etag: r.etag, ics: r.ics, todo };
        }));
      if (item.etag !== etag) return conflict(listHref);
      const token = uuid();
      const { promise: done, resolve } = Promise.withResolvers<void>();
      const cancel = schedule(() => {
        void commitDelete(token);
      }, UNDO_MS);
      pending.set(path, { href: path, etag, listHref, item, cancel, done, resolve });
      pendingByToken.set(token, path);
      deps.broadcast({ type: "todos.changed", listHref });
      return { undoToken: token };
    },

    commitDelete,

    undoDelete: (token) => {
      const href = pendingByToken.get(token);
      const p = href === undefined ? undefined : pending.get(href);
      if (href === undefined || !p) throw appFailure("NOT_FOUND", "Nothing to undo");
      p.cancel();
      pendingByToken.delete(token);
      pending.delete(href);
      p.resolve();
      deps.broadcast({ type: "todos.changed", listHref: p.listHref });
      return p.item.todo;
    },

    settled: async () => {
      await Promise.all([...pending.values()].map(async (p) => p.done));
    },
  };
}
