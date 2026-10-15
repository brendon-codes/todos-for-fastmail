import { describe, expect, test } from "bun:test";
import { createTodoCache } from "../../src/background/cache.ts";
import { createPortHub } from "../../src/background/ports.ts";
import { chromeKV, memoryKV } from "../../src/background/storage.ts";
import type { StorageAreaLike } from "../../src/background/storage.ts";
import { FRESH_MS, createTodoService, UNDO_MS } from "../../src/background/todos-service.ts";
import { isAppEvent, isTabMessage } from "../../src/shared/messages.ts";
import type { AppEvent } from "../../src/shared/messages.ts";
import { fail, isAppFailure, ok } from "../../src/shared/result.ts";
import { TEST_HOME, TEST_PASSWORD, TEST_USERNAME } from "../fixtures/credentials.ts";
import { createMockCalDav, vtodo } from "../mock-caldav/mock.ts";

const ORIGIN = "https://caldav.fastmail.com";

function setup(opts: { creds?: boolean } = {}) {
  const mock = createMockCalDav();
  mock.seed([
    {
      id: "work",
      name: "Work",
      todos: [
        { name: "a.ics", ics: vtodo({ UID: "a", SUMMARY: "Alpha", "X-KEEP": "1" }) },
        { name: "r.ics", ics: vtodo({ UID: "r", SUMMARY: "Rec", RRULE: "FREQ=DAILY" }) },
      ],
    },
    { id: "cal", name: "Calendar", components: ["VEVENT"] },
  ]);
  const local = memoryKV();
  const session = memoryKV();
  if (opts.creds !== false) local.data.set("creds", { username: TEST_USERNAME, password: TEST_PASSWORD });
  const events: AppEvent[] = [];
  let clock = Date.parse("2026-10-15T12:00:00Z");
  let ids = 0;
  const timers = new Map<number, () => void>();
  let timerId = 0;
  const service = createTodoService({
    origin: ORIGIN,
    version: "0.0.0-test",
    fetch: mock.fetch,
    local,
    session,
    broadcast: (e) => {
      events.push(e);
    },
    now: () => clock,
    uuid: () => `id-${++ids}`,
    schedule: (fn) => {
      timerId += 1;
      const id = timerId;
      timers.set(id, fn);
      return () => {
        timers.delete(id);
      };
    },
    http: { retryDelaysMs: [] },
  });
  return {
    mock,
    local,
    session,
    events,
    service,
    timers,
    advance(ms: number) {
      clock += ms;
    },
    runTimers() {
      const fns = [...timers.values()];
      timers.clear();
      for (const f of fns) f();
    },
  };
}

const WORK = `${TEST_HOME}work/`;

function syncCode(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return isAppFailure(error) ? error.code : "other";
  }
  return "none";
}

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return isAppFailure(e) ? e.code : `other:${String(e)}`;
  }
  return "none";
}

describe("TodoService", () => {
  test("status, prefs and NOT_CONFIGURED", async () => {
    const s = setup({ creds: false });
    expect(await s.service.status()).toEqual({ configured: false });
    expect(await code(s.service.getLists())).toBe("NOT_CONFIGURED");
    expect(await s.service.getPrefs()).toEqual({ showCompleted: false });
    expect(await s.service.setPrefs({ showCompleted: true })).toMatchObject({
      showCompleted: true,
    });
    expect(s.events.at(-1)).toMatchObject({ type: "prefs.changed" });
  });

  test("credentials test/save/clear", async () => {
    const s = setup({ creds: false });
    expect(await code(s.service.testCredentials({ username: TEST_USERNAME, password: "bad" }))).toBe("AUTH");
    expect(await s.service.saveCredentials({ username: TEST_USERNAME, password: TEST_PASSWORD })).toEqual({
      todoLists: 1,
      eventOnlyCalendars: 1,
    });
    expect(s.events.at(-1)).toEqual({ type: "auth.changed" });
    expect(await s.service.status()).toEqual({ configured: true, username: TEST_USERNAME });
    await s.service.getLists();
    await s.service.clearCredentials();
    expect(s.local.data.has("creds")).toBe(false);
    expect(s.session.data.size).toBe(0);
  });

  test("lists are cached for FRESH_MS and lastErrorCode is tracked", async () => {
    const s = setup();
    const lists = await s.service.getLists();
    expect(lists.map((l) => l.name)).toEqual(["Work"]);
    const before = s.mock.requests.length;
    await s.service.getLists();
    expect(s.mock.requests.length).toBe(before);
    s.advance(FRESH_MS + 1);
    s.mock.failNext("network");
    expect(await code(s.service.getLists())).toBe("NETWORK");
    expect((await s.service.status()).lastErrorCode).toBe("NETWORK");
    await s.service.getLists(true);
    expect((await s.service.status()).lastErrorCode).toBeUndefined();
  });

  test("discovery is reused from session storage", async () => {
    const s = setup();
    await s.service.getLists();
    const s2 = createTodoService({
      origin: ORIGIN,
      version: "x",
      fetch: s.mock.fetch,
      local: s.local,
      session: s.session,
      broadcast: () => {},
    });
    const n = s.mock.requests.length;
    await s2.getLists();
    expect(s.mock.requests.slice(n).map((r) => r.method)).toEqual(["PROPFIND"]);
  });

  test("createList", async () => {
    const s = setup();
    const list = await s.service.createList("Groceries");
    expect(list).toMatchObject({ href: `${TEST_HOME}id-1/`, name: "Groceries", readOnly: false });
    expect(s.events).toContainEqual({ type: "lists.changed" });
  });

  test("getTodos uses cache, ctag and broadcasts changes", async () => {
    const s = setup();
    const first = await s.service.getTodos(WORK);
    expect(first.todos.map((t) => t.summary).toSorted()).toEqual(["Alpha", "Rec"]);
    const n = s.mock.requests.length;
    await s.service.getTodos(WORK);
    expect(s.mock.requests.length).toBe(n);
    s.advance(FRESH_MS + 1);
    await s.service.getTodos(WORK);
    expect(s.mock.requests.slice(n).map((r) => r.method)).toEqual(["PROPFIND"]);
    s.mock.mutateExternally(`${WORK}a.ics`, (ics) => ics.replace("SUMMARY:Alpha", "SUMMARY:Alpha2"));
    const forced = await s.service.getTodos(WORK, true);
    expect(forced.todos.find((t) => t.uid === "a")?.summary).toBe("Alpha2");
    expect(s.events).toContainEqual({ type: "todos.changed", listHref: WORK });
  });

  test("getTodos rejects hrefs outside the home", async () => {
    const s = setup();
    expect(await code(s.service.getTodos("https://evil.test/x/"))).toBe("INVALID");
    expect(await code(s.service.getTodos("/dav/calendars/user/other@x/"))).toBe("INVALID");
  });

  test("getTodos skips unparsable resources and hydrates from session cache", async () => {
    const s = setup();
    s.mock.putExternally(WORK, "bad.ics", "BEGIN:VCALENDAR\r\nBEGIN:VTODO\r\nEND:VCALENDAR\r\n");
    const r = await s.service.getTodos(WORK);
    expect(r.todos).toHaveLength(2);
    const cache = createTodoCache(s.session);
    const lc = await cache.get(WORK);
    expect(lc?.items.size).toBe(2);
    expect(cache.findItem(`${WORK}a.ics`)).toBeDefined();
    expect(cache.findItem("/nope")).toBeUndefined();
  });

  test("create, update, conflict", async () => {
    const s = setup();
    const created = await s.service.createTodo(WORK, { summary: "New", priority: 1 });
    expect(created).toMatchObject({ href: `${WORK}id-1.ics`, summary: "New", priority: 1 });
    expect(s.mock.getIcs(created.href)).toContain("UID:id-1");
    const updated = await s.service.updateTodo(created.href, created.etag, { completed: true });
    expect(updated.status).toBe("COMPLETED");
    expect(await code(s.service.updateTodo(created.href, created.etag, { summary: "x" }))).toBe("CONFLICT");
    // Server-side change behind the cache's back.
    s.mock.mutateExternally(created.href, (ics) => ics);
    expect(await code(s.service.updateTodo(created.href, updated.etag, { summary: "x" }))).toBe("CONFLICT");
  });

  test("update preserves unknown props and uses GET when not cached", async () => {
    const s = setup();
    const a = (await s.service.getTodos(WORK)).todos.find((t) => t.uid === "a");
    if (!a) throw new Error("missing");
    const s2 = setup();
    const res = await s2.service.updateTodo(a.href, a.etag, { summary: "Renamed" });
    expect(res.summary).toBe("Renamed");
    expect(s2.mock.getIcs(a.href)).toContain("X-KEEP:1");
    expect(s2.mock.requestsFor("GET")).toHaveLength(1);
  });

  test("recurring to-dos cannot be completed", async () => {
    const s = setup();
    const r = (await s.service.getTodos(WORK)).todos.find((t) => t.uid === "r");
    if (!r) throw new Error("missing");
    expect(await code(s.service.updateTodo(r.href, r.etag, { completed: true }))).toBe("INVALID");
    expect((await s.service.updateTodo(r.href, r.etag, { summary: "ok" })).summary).toBe("ok");
  });

  test("update 404 refreshes and rethrows", async () => {
    const s = setup();
    const a = (await s.service.getTodos(WORK)).todos.find((t) => t.uid === "a");
    if (!a) throw new Error("missing");
    s.mock.failNext(404);
    expect(await code(s.service.updateTodo(a.href, a.etag, { summary: "z" }))).toBe("NOT_FOUND");
  });

  test("deferred delete commits after the timer; undo cancels", async () => {
    const s = setup();
    const todos = (await s.service.getTodos(WORK)).todos;
    const a = todos.find((t) => t.uid === "a");
    const r = todos.find((t) => t.uid === "r");
    if (!a || !r) throw new Error("missing");

    const { undoToken } = await s.service.deleteTodo(a.href, a.etag);
    expect((await s.service.getTodos(WORK)).todos.map((t) => t.uid)).toEqual(["r"]);
    expect(await code(s.service.deleteTodo(a.href, a.etag))).toBe("NOT_FOUND");
    const restored = s.service.undoDelete(undoToken);
    expect(restored.uid).toBe("a");
    expect(s.timers.size).toBe(0);
    expect(s.mock.requestsFor("DELETE")).toHaveLength(0);
    expect(syncCode(() => s.service.undoDelete(undoToken))).toBe("NOT_FOUND");

    await s.service.deleteTodo(r.href, r.etag);
    s.runTimers();
    await s.service.settled();
    expect(s.mock.requestsFor("DELETE")).toHaveLength(1);
    expect(s.mock.getIcs(r.href)).toBeUndefined();
    await s.service.commitDelete("unknown");
    expect(UNDO_MS).toBe(5000);
  });

  test("delete with stale etag conflicts; failed commit refreshes", async () => {
    const s = setup();
    const a = (await s.service.getTodos(WORK)).todos.find((t) => t.uid === "a");
    if (!a) throw new Error("missing");
    expect(await code(s.service.deleteTodo(a.href, '"stale"'))).toBe("CONFLICT");
    s.mock.mutateExternally(a.href, (ics) => ics);
    await s.service.deleteTodo(a.href, a.etag);
    s.runTimers();
    await s.service.settled();
    // The server copy changed, so the DELETE failed with 412 and the item is back.
    expect(s.mock.getIcs(a.href)).toBeDefined();
    expect((await s.service.getTodos(WORK)).todos.some((t) => t.uid === "a")).toBe(true);
  });

  test("delete of an uncached item fetches it first", async () => {
    const s = setup();
    const href = `${WORK}a.ics`;
    const etag = s.mock.collections.get(WORK)?.resources.get("a.ics")?.etag ?? "";
    await s.service.deleteTodo(href, etag);
    expect(s.mock.requestsFor("GET")).toHaveLength(1);
    expect(s.timers.size).toBe(1);
    // Disconnecting cancels pending deletes.
    await s.service.clearCredentials();
    expect(s.timers.size).toBe(0);
  });
});

describe("PortHub", () => {
  test("broadcasts and drops broken/disconnected ports", () => {
    const hub = createPortHub();
    const got: unknown[] = [];
    let disconnect = (): void => {};
    hub.add({
      postMessage: (m) => {
        got.push(m);
      },
      onDisconnect: {
        addListener: (cb) => {
          disconnect = cb;
        },
      },
    });
    let disconnect2 = (): void => {};
    hub.add({
      postMessage: () => {
        throw new Error("closed");
      },
      onDisconnect: {
        addListener: (cb) => {
          disconnect2 = cb;
        },
      },
    });
    hub.broadcast({ type: "lists.changed" });
    expect(got).toEqual([{ type: "lists.changed" }]);
    expect(hub.size()).toBe(1);
    disconnect();
    disconnect2();
    expect(hub.size()).toBe(0);
  });
});

describe("message guards", () => {
  test("isAppEvent / isTabMessage", () => {
    expect(isTabMessage({ type: "panel.show" })).toBe(true);
    expect(isTabMessage({ type: "panel.toggle" })).toBe(false);
    expect(isTabMessage(null)).toBe(false);
    for (const e of [
      { type: "lists.changed" },
      { type: "auth.changed" },
      { type: "todos.changed", listHref: "/l/" },
      { type: "prefs.changed", prefs: {} },
    ]) {
      expect(isAppEvent(e)).toBe(true);
    }
    for (const e of [null, 1, { type: "todos.changed" }, { type: "prefs.changed" }, { type: "x" }]) {
      expect(isAppEvent(e)).toBe(false);
    }
  });
});

describe("chromeKV", () => {
  test("wraps a storage area", async () => {
    const data: Record<string, unknown> = {};
    const area: StorageAreaLike = {
      get: (k) => Promise.resolve({ [k]: data[k] }),
      set: (o) => {
        Object.assign(data, o);
        return Promise.resolve();
      },
      remove: (k) => {
        Reflect.deleteProperty(data, k);
        return Promise.resolve();
      },
    };
    const kv = chromeKV(area);
    await kv.set("a", 1);
    expect(await kv.get("a")).toBe(1);
    await kv.remove("a");
    expect(await kv.get("a")).toBeUndefined();
  });
});

describe("result helpers", () => {
  test("ok/fail", () => {
    expect(ok(1)).toEqual({ ok: true, data: 1 });
    expect(fail("SERVER", "x", 500)).toEqual({
      ok: false,
      error: { code: "SERVER", message: "x", status: 500 },
    });
  });
});
