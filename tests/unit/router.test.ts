import { describe, expect, test } from "bun:test";
import { createRouter, parseRequest, senderError } from "../../src/background/router.ts";
import type { Handlers } from "../../src/background/router.ts";
import { appFailure } from "../../src/shared/result.ts";

const ENV = {
  extensionId: "ext",
  optionsUrl: "chrome-extension://ext/options.html",
  appOrigin: "https://app.fastmail.com",
};
const CONTENT = {
  id: "ext",
  origin: "https://app.fastmail.com",
  url: "https://app.fastmail.com/mail/",
};
const OPTIONS = {
  id: "ext",
  origin: "chrome-extension://ext",
  url: "chrome-extension://ext/options.html",
};

const msg = (type: string, payload?: unknown): unknown => ({ v: 1, type, payload });

const unused = (): Promise<never> => Promise.reject(new Error("not used in this test"));

function handlers(): Handlers {
  return {
    "status.get": () => Promise.resolve({ configured: false }),
    "lists.get": unused,
    "lists.create": (p) => Promise.resolve({ href: "/l/", name: p.name, readOnly: false }),
    "todos.get": unused,
    "todo.create": unused,
    "todo.update": unused,
    "todo.delete": unused,
    "todo.undoDelete": unused,
    "prefs.get": unused,
    "prefs.set": unused,
    "options.open": () => Promise.resolve(null),
    "creds.test": () => Promise.reject(appFailure("AUTH", "nope", 401)),
    "creds.save": unused,
    "creds.clear": () => Promise.reject(new Error("boom")),
  };
}

describe("parseRequest", () => {
  test.each([
    [null, "object"],
    [{ v: 2, type: "status.get" }, "version"],
    [{ v: 1, type: "nope" }, "unknown type"],
    [msg("lists.create", { name: "" }), "empty"],
    [msg("lists.create", { name: "x".repeat(201) }), "too long"],
    [msg("lists.get", { force: "yes" }), "boolean"],
    [msg("todos.get", {}), "string"],
    [msg("todo.create", { listHref: "/l/", draft: { summary: " " } }), "empty"],
    [msg("todo.create", { listHref: "/l/", draft: { summary: "x".repeat(1001) } }), "too long"],
    [
      msg("todo.create", {
        listHref: "/l/",
        draft: { summary: "a", description: "x".repeat(20001) },
      }),
      "too long",
    ],
    [msg("todo.create", { listHref: "/l/", draft: { summary: "a", priority: 3 } }), "priority"],
    [
      msg("todo.create", {
        listHref: "/l/",
        draft: { summary: "a", due: { kind: "date", date: "2026-13-45" } },
      }),
      "bad date",
    ],
    [
      msg("todo.create", {
        listHref: "/l/",
        draft: { summary: "a", due: { kind: "utc", iso: "2026-10-01T00:00:00" } },
      }),
      "bad iso",
    ],
    [
      msg("todo.create", {
        listHref: "/l/",
        draft: { summary: "a", due: { kind: "floating", local: "x" } },
      }),
      "bad local",
    ],
    [
      msg("todo.create", {
        listHref: "/l/",
        draft: { summary: "a", due: { kind: "zoned", local: "x", tzid: "UTC" } },
      }),
      "bad zoned",
    ],
    [msg("todo.create", { listHref: "/l/", draft: { summary: "a", due: { kind: "other" } } }), "kind"],
    [msg("todo.create", { listHref: "/l/", draft: [] }), "object"],
    [msg("todo.update", { href: "/x", etag: "", patch: {} }), "empty"],
    [msg("todo.update", { href: "/x", etag: "e", patch: { completed: 1 } }), "boolean"],
    [msg("todo.update", { href: "/x", etag: "e", patch: { sortOrder: 1.5 } }), "sortOrder"],
    [msg("todo.update", { href: "/x", etag: "e", patch: { sortOrder: "1" } }), "sortOrder"],
    [msg("todo.delete", { href: 1, etag: "e" }), "string"],
    [msg("todo.undoDelete", {}), "string"],
    [msg("prefs.set", { showCompleted: "no" }), "boolean"],
    [msg("creds.save", { username: "a@b", password: "" }), "empty"],
  ])("rejects %p", (m, err) => {
    expect(() => parseRequest(m)).toThrow(err);
  });

  test("normalizes valid payloads", () => {
    expect(parseRequest(msg("lists.get"))).toEqual({ v: 1, type: "lists.get", payload: {} });
    expect(parseRequest(msg("lists.get", { force: true }))).toEqual({
      v: 1,
      type: "lists.get",
      payload: { force: true },
    });
    expect(parseRequest(msg("lists.create", { name: "  Groceries " })).payload).toEqual({
      name: "Groceries",
    });
    expect(parseRequest(msg("todos.get", { listHref: "/l/", force: false })).payload).toEqual({
      listHref: "/l/",
      force: false,
    });
    expect(
      parseRequest(
        msg("todo.create", {
          listHref: "/l/",
          draft: {
            summary: "a",
            description: "d",
            priority: 5,
            due: { kind: "date", date: "2026-10-15" },
            extra: 1,
          },
        }),
      ).payload,
    ).toEqual({
      listHref: "/l/",
      draft: {
        summary: "a",
        description: "d",
        priority: 5,
        due: { kind: "date", date: "2026-10-15" },
      },
    });
    expect(
      parseRequest(
        msg("todo.update", {
          href: "/x",
          etag: '"1"',
          patch: { due: null, completed: true, summary: "" },
        }),
      ).payload,
    ).toEqual({ href: "/x", etag: '"1"', patch: { due: null, completed: true, summary: "" } });
    expect(parseRequest(msg("todo.update", { href: "/x", etag: '"1"', patch: { sortOrder: -2000 } })).payload).toEqual({
      href: "/x",
      etag: '"1"',
      patch: { sortOrder: -2000 },
    });
    expect(
      parseRequest(
        msg("todo.update", {
          href: "/x",
          etag: "e",
          patch: { due: { kind: "utc", iso: "2026-10-15T10:00:00.000Z" } },
        }),
      ).payload,
    ).toMatchObject({ patch: { due: { kind: "utc" } } });
    expect(
      parseRequest(
        msg("todo.update", {
          href: "/x",
          etag: "e",
          patch: { due: { kind: "floating", local: "2026-10-15T10:00" } },
        }),
      ).payload,
    ).toMatchObject({ patch: { due: { kind: "floating" } } });
    expect(
      parseRequest(
        msg("todo.update", {
          href: "/x",
          etag: "e",
          patch: { due: { kind: "zoned", local: "2026-10-15T10:00:00", tzid: "UTC" } },
        }),
      ).payload,
    ).toMatchObject({ patch: { due: { kind: "zoned", tzid: "UTC" } } });
    expect(parseRequest(msg("todo.delete", { href: "/x", etag: "e" })).payload).toEqual({
      href: "/x",
      etag: "e",
    });
    expect(parseRequest(msg("todo.undoDelete", { undoToken: "t" })).payload).toEqual({
      undoToken: "t",
    });
    expect(
      parseRequest(msg("prefs.set", { launcher: "none", showCompleted: true, lastListHref: "/l/" })).payload,
    ).toEqual({
      showCompleted: true,
      lastListHref: "/l/",
    });
    expect(parseRequest(msg("creds.test", { username: " u@x.test ", password: "p" })).payload).toEqual({
      username: "u@x.test",
      password: "p",
    });
    expect(parseRequest(msg("status.get", { ignored: true })).payload).toBeUndefined();
  });
});

describe("senderError", () => {
  test("rejects foreign extensions and origins", () => {
    expect(senderError("status.get", { ...CONTENT, id: "other" }, ENV)).toBe("Unknown sender");
    expect(
      senderError("status.get", { id: "ext", origin: "https://evil.test", url: "https://evil.test/" }, ENV),
    ).toContain("origin");
    expect(senderError("status.get", CONTENT, ENV)).toBeUndefined();
    expect(senderError("todo.create", OPTIONS, ENV)).toBeUndefined();
  });

  test("content scripts cannot manage credentials", () => {
    expect(senderError("creds.test", CONTENT, ENV)).toContain("options page");
    expect(senderError("creds.save", { id: "ext" }, ENV)).toContain("options page");
    expect(senderError("creds.clear", OPTIONS, ENV)).toBeUndefined();
  });
});

describe("createRouter", () => {
  const route = createRouter(handlers(), ENV);

  test("dispatches valid requests", async () => {
    expect(await route(msg("status.get"), CONTENT)).toEqual({
      ok: true,
      data: { configured: false },
    });
    expect(await route(msg("lists.create", { name: "x" }), CONTENT)).toEqual({
      ok: true,
      data: { href: "/l/", name: "x", readOnly: false },
    });
  });

  test("maps failures to Result errors", async () => {
    expect(await route(msg("nope"), CONTENT)).toMatchObject({
      ok: false,
      error: { code: "INVALID" },
    });
    expect(await route(msg("creds.test", { username: "u", password: "p" }), CONTENT)).toMatchObject({
      ok: false,
      error: { code: "INVALID" },
    });
    expect(await route(msg("creds.test", { username: "u", password: "p" }), OPTIONS)).toEqual({
      ok: false,
      error: { code: "AUTH", message: "nope", status: 401 },
    });
    expect(await route(msg("creds.clear"), OPTIONS)).toEqual({
      ok: false,
      error: { code: "PROTOCOL", message: "boom" },
    });
  });
});
