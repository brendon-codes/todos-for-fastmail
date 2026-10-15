import { describe, expect, test } from "bun:test";
import { basicAuth } from "../../src/lib/http/basic-auth.ts";
import { TEST_PASSWORD, TEST_USERNAME } from "../fixtures/credentials.ts";
import { createMockCalDav, isMockNetworkError, vtodo } from "../mock-caldav/mock.ts";

const AUTH = { authorization: basicAuth(TEST_USERNAME, TEST_PASSWORD) };
const O = "https://caldav.fastmail.com";

describe("MockCalDav", () => {
  test("requires auth", async () => {
    const m = createMockCalDav();
    const r = await m.handle({
      method: "PROPFIND",
      url: `${O}/dav/calendars/`,
      headers: {},
      body: "",
    });
    expect(r.status).toBe(401);
    expect(r.headers["WWW-Authenticate"]).toContain("Basic");
  });

  test("honors PUT preconditions", async () => {
    const m = createMockCalDav();
    const list = m.addList({ id: "l", name: "L" });
    const url = `${O}${list}x.ics`;
    const ics = vtodo({ UID: "x" });
    const created = await m.handle({
      method: "PUT",
      url,
      headers: { ...AUTH, "If-None-Match": "*" },
      body: ics,
    });
    expect(created.status).toBe(201);
    const again = await m.handle({
      method: "PUT",
      url,
      headers: { ...AUTH, "If-None-Match": "*" },
      body: ics,
    });
    expect(again.status).toBe(412);
    const stale = await m.handle({
      method: "PUT",
      url,
      headers: { ...AUTH, "If-Match": '"nope"' },
      body: ics,
    });
    expect(stale.status).toBe(412);
    const etag = created.headers["ETag"] ?? "";
    const ok = await m.handle({
      method: "PUT",
      url,
      headers: { ...AUTH, "If-Match": etag },
      body: ics,
    });
    expect(ok.status).toBe(204);
    const bad = await m.handle({ method: "PUT", url, headers: AUTH, body: "nope" });
    expect(bad.status).toBe(400);
    const missingCol = await m.handle({
      method: "PUT",
      url: `${O}${list}sub/`,
      headers: AUTH,
      body: ics,
    });
    expect(missingCol.status).toBe(409);
  });

  test("honors DELETE preconditions and read-only lists", async () => {
    const m = createMockCalDav();
    const list = m.addList({
      id: "l",
      name: "L",
      todos: [{ name: "a.ics", ics: vtodo({ UID: "a" }) }],
    });
    const ro = m.addList({
      id: "r",
      name: "R",
      readOnly: true,
      todos: [{ name: "b.ics", ics: vtodo({ UID: "b" }) }],
    });
    expect(
      (
        await m.handle({
          method: "DELETE",
          url: `${O}${list}a.ics`,
          headers: { ...AUTH, "If-Match": '"x"' },
          body: "",
        })
      ).status,
    ).toBe(412);
    expect((await m.handle({ method: "DELETE", url: `${O}${list}a.ics`, headers: AUTH, body: "" })).status).toBe(204);
    expect((await m.handle({ method: "DELETE", url: `${O}${list}a.ics`, headers: AUTH, body: "" })).status).toBe(404);
    expect((await m.handle({ method: "DELETE", url: `${O}${ro}b.ics`, headers: AUTH, body: "" })).status).toBe(403);
    expect(
      (
        await m.handle({
          method: "PUT",
          url: `${O}${ro}c.ics`,
          headers: AUTH,
          body: vtodo({ UID: "c" }),
        })
      ).status,
    ).toBe(403);
  });

  test("misc routes and controls", async () => {
    const m = createMockCalDav();
    const list = m.addList({
      id: "l",
      name: "L",
      todos: [{ name: "a.ics", ics: vtodo({ UID: "a" }) }],
    });
    expect((await m.handle({ method: "GET", url: `${O}${list}zz.ics`, headers: AUTH, body: "" })).status).toBe(404);
    expect((await m.handle({ method: "REPORT", url: `${O}/dav/nope/`, headers: AUTH, body: "" })).status).toBe(404);
    expect((await m.handle({ method: "PROPFIND", url: `${O}/dav/nope/`, headers: AUTH, body: "" })).status).toBe(404);
    expect(
      (
        await m.handle({
          method: "PROPFIND",
          url: `${O}/dav/calendars/`,
          headers: AUTH,
          body: "<x/>",
        })
      ).status,
    ).toBe(207);
    expect(
      (
        await m.handle({
          method: "PROPFIND",
          url: `${O}${m.home}`,
          headers: { ...AUTH, depth: "0" },
          body: "",
        })
      ).body,
    ).not.toContain("inbox");
    expect((await m.handle({ method: "PATCH", url: `${O}${list}`, headers: AUTH, body: "" })).status).toBe(405);
    expect((await m.handle({ method: "MKCALENDAR", url: `${O}/dav/other/`, headers: AUTH, body: "" })).status).toBe(
      403,
    );
    expect((await m.handle({ method: "MKCALENDAR", url: `${O}${list}`, headers: AUTH, body: "" })).status).toBe(405);
    const made = await m.handle({
      method: "MKCALENDAR",
      url: `${O}${m.home}new/`,
      headers: AUTH,
      body: "",
    });
    expect(made.status).toBe(201);
    expect(m.collections.get(`${m.home}new/`)?.components).toBeNull();

    m.failNext("network");
    const failed = await m.handle({ method: "GET", url: `${O}${list}a.ics`, headers: AUTH, body: "" }).then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(isMockNetworkError(failed)).toBe(true);
    m.failNext(500);
    expect((await m.handle({ method: "GET", url: `${O}${list}a.ics`, headers: AUTH, body: "" })).status).toBe(500);

    const before = m.collections.get(list)?.ctag ?? 0;
    m.mutateExternally(`${list}a.ics`, (ics) => ics.replace("UID:a", "UID:a\r\nSUMMARY:changed"));
    expect(m.getIcs(`${list}a.ics`)).toContain("SUMMARY:changed");
    expect(m.collections.get(list)?.ctag).toBe(before + 1);
    m.deleteExternally(`${list}a.ics`);
    expect(m.getIcs(`${list}a.ics`)).toBeUndefined();
    expect(() => m.mutateExternally(`${list}a.ics`, (s) => s)).toThrow();
    expect(() => m.putExternally("/nope/", "x", "")).toThrow();

    m.configure({ delayMs: 1 });
    expect((await m.handle({ method: "GET", url: `${O}${list}zz.ics`, headers: AUTH, body: "" })).status).toBe(404);
  });

  test("fetch adapter honors aborted signals", async () => {
    const m = createMockCalDav();
    const ac = new AbortController();
    ac.abort(new Error("aborted"));
    const error = await m.fetch(`${O}/dav/calendars/`, { signal: ac.signal }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(error instanceof Error ? error.message : "").toBe("aborted");
  });
});
