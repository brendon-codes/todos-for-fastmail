import { describe, expect, test } from "bun:test";
import { mkcalendarBody } from "../../src/lib/caldav/bodies.ts";
import { assertHrefUnder, createCalDavClient, normalizeHref, principalFallback } from "../../src/lib/caldav/client.ts";
import type { CalDavClient } from "../../src/lib/caldav/client.ts";
import { basicAuth } from "../../src/lib/http/basic-auth.ts";
import { request } from "../../src/lib/http/request.ts";
import type { FetchLike } from "../../src/lib/http/request.ts";
import { isAppFailure } from "../../src/shared/result.ts";
import type { AppFailure } from "../../src/shared/result.ts";
import { TEST_HOME, TEST_PASSWORD, TEST_PRINCIPAL, TEST_USERNAME } from "../fixtures/credentials.ts";
import { createMockCalDav, vtodo } from "../mock-caldav/mock.ts";
import type { MockCalDav } from "../mock-caldav/mock.ts";

const ORIGIN = "https://caldav.fastmail.com";
const noSleep = async (): Promise<void> => {};

function setup(password = TEST_PASSWORD, fetchImpl?: FetchLike): { mock: MockCalDav; client: CalDavClient } {
  const mock = createMockCalDav();
  mock.seed([
    { id: "events", name: "Personal", components: ["VEVENT"] },
    {
      id: "todos",
      name: "To Dos",
      color: "#ff0000",
      order: 2,
      todos: [{ name: "a.ics", ics: vtodo({ UID: "a", SUMMARY: "A" }) }],
    },
    { id: "mixed", name: "Mixed", components: ["VEVENT", "VTODO"], order: 1 },
    { id: "all", name: "All comps", components: null },
    { id: "shared", name: "Shared", readOnly: true },
  ]);
  mock.putExternally(
    mock.listHref("todos"),
    "event.ics",
    "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:e\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
  );
  const client = createCalDavClient({
    origin: ORIGIN,
    username: TEST_USERNAME,
    password,
    fetch: fetchImpl ?? mock.fetch,
    sleep: noSleep,
  });
  return { mock, client };
}

async function failure(p: Promise<unknown>): Promise<AppFailure> {
  try {
    await p;
  } catch (e) {
    if (isAppFailure(e)) return e;
    throw e;
  }
  throw new Error("expected failure");
}

describe("CalDavClient", () => {
  test("discovers principal and home", async () => {
    const { client, mock } = setup();
    expect(await client.discover()).toEqual({ principal: TEST_PRINCIPAL, home: TEST_HOME });
    const first = mock.requests[0];
    expect(first?.method).toBe("PROPFIND");
    expect(first?.headers["depth"]).toBe("0");
    expect(first?.headers["authorization"]).toBe(basicAuth(TEST_USERNAME, TEST_PASSWORD));
    expect(first?.headers["content-type"]).toBe("application/xml; charset=utf-8");
  });

  test("falls back to the principal path when current-user-principal is missing", async () => {
    const { mock } = setup();
    const fetchImpl: FetchLike = async (url, init) => {
      if (new URL(url).pathname === "/dav/calendars/") {
        return new Response(
          `<d:multistatus xmlns:d="DAV:"><d:response><d:href>/dav/calendars/</d:href><d:propstat><d:prop><d:current-user-principal/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response></d:multistatus>`,
          { status: 207 },
        );
      }
      return mock.fetch(url, init);
    };
    const client = createCalDavClient({
      origin: ORIGIN,
      username: TEST_USERNAME,
      password: TEST_PASSWORD,
      fetch: fetchImpl,
    });
    expect((await client.discover()).principal).toBe(TEST_PRINCIPAL);
  });

  test("lists VTODO-capable collections, sorted, with metadata", async () => {
    const { client } = setup();
    const { lists, eventOnlyCount } = await client.listCollections(TEST_HOME);
    expect(eventOnlyCount).toBe(1);
    expect(lists.map((l) => l.name)).toEqual(["Mixed", "To Dos", "All comps", "Shared"]);
    const todos = lists.find((l) => l.name === "To Dos");
    expect(todos).toMatchObject({
      href: `${TEST_HOME}todos/`,
      color: "#ff0000",
      order: 2,
      readOnly: false,
      ctag: "ctag-2",
    });
    expect(todos?.syncToken).toBeDefined();
    expect(lists.find((l) => l.name === "Shared")?.readOnly).toBe(true);
  });

  test("getCtag", async () => {
    const { client, mock } = setup();
    expect((await client.getCtag(mock.listHref("todos"))).ctag).toBe("ctag-2");
  });

  test("queryTodos returns VTODO resources only with CRs preserved", async () => {
    const { client, mock } = setup();
    const res = await client.queryTodos(mock.listHref("todos"));
    expect(res).toHaveLength(1);
    expect(res[0]?.href).toBe(`${TEST_HOME}todos/a.ics`);
    expect(res[0]?.ics).toContain("SUMMARY:A\r\n");
    expect(mock.requests.at(-1)?.body).toContain('<c:comp-filter name="VTODO"/>');
  });

  test("put create uses If-None-Match and returns the ETag", async () => {
    const { client, mock } = setup();
    const href = `${mock.listHref("todos")}new.ics`;
    const r = await client.put(href, vtodo({ UID: "new" }));
    expect(r.etag).toMatch(/^"etag-/u);
    expect(mock.requests.at(-1)?.headers["if-none-match"]).toBe("*");
    expect(mock.requests.at(-1)?.headers["content-type"]).toBe("text/calendar; charset=utf-8");
    expect((await failure(client.put(href, vtodo({ UID: "new" })))).code).toBe("CONFLICT");
  });

  test("put update uses If-Match; stale etag -> CONFLICT", async () => {
    const { client, mock } = setup();
    const [a] = await client.queryTodos(mock.listHref("todos"));
    if (!a) throw new Error("missing");
    const updated = await client.put(a.href, vtodo({ UID: "a", SUMMARY: "B" }), a.etag);
    expect(mock.requests.at(-1)?.headers["if-match"]).toBe(a.etag);
    expect(updated.etag).not.toBe(a.etag);
    const e = await failure(client.put(a.href, vtodo({ UID: "a" }), a.etag));
    expect(e.code).toBe("CONFLICT");
    expect(e.status).toBe(412);
  });

  test("put without ETag header follows up with GET", async () => {
    const { client, mock } = setup();
    mock.configure({ omitPutEtag: true });
    const r = await client.put(`${mock.listHref("todos")}n.ics`, vtodo({ UID: "n" }));
    expect(mock.requests.at(-1)?.method).toBe("GET");
    expect(r.etag).toMatch(/^"etag-/u);
    expect(r.ics).toContain("UID:n");
  });

  test("GET without ETag is a protocol error", async () => {
    const client = createCalDavClient({
      origin: ORIGIN,
      username: "u",
      password: "p",
      fetch: () => Promise.resolve(new Response("x", { status: 200 })),
    });
    expect((await failure(client.getResource("/dav/x.ics"))).code).toBe("PROTOCOL");
  });

  test("delete with If-Match; 404 counts as success", async () => {
    const { client, mock } = setup();
    const href = `${mock.listHref("todos")}a.ics`;
    const [a] = await client.queryTodos(mock.listHref("todos"));
    await client.del(href, a?.etag ?? "");
    expect(mock.requests.at(-1)?.headers["if-match"]).toBe(a?.etag ?? "");
    await client.del(href, '"gone"');
    expect(mock.getIcs(href)).toBeUndefined();
  });

  test("mkcalendar sends a VTODO component set", async () => {
    const { client, mock } = setup();
    const href = await client.mkcalendar(TEST_HOME, "Groceries & <Stuff>", "abc-123");
    expect(href).toBe(`${TEST_HOME}abc-123/`);
    const req = mock.requests.at(-1);
    expect(req?.method).toBe("MKCALENDAR");
    expect(req?.body).toContain('<c:comp name="VTODO"/>');
    expect(req?.body).toContain("Groceries &amp; &lt;Stuff&gt;");
    expect(mock.collections.get(href)?.name).toBe("Groceries & <Stuff>");
    expect((await client.listCollections(TEST_HOME)).lists.some((l) => l.href === href)).toBe(true);
  });

  test("mkcalendar non-201 is a protocol error", async () => {
    const client = createCalDavClient({
      origin: ORIGIN,
      username: "u",
      password: "p",
      fetch: () => Promise.resolve(new Response("", { status: 200 })),
    });
    expect((await failure(client.mkcalendar("/dav/calendars/user/u/", "x", "y"))).code).toBe("PROTOCOL");
  });

  test("wrong password -> AUTH", async () => {
    const { client } = setup("wrong");
    expect((await failure(client.discover())).code).toBe("AUTH");
  });

  test("retries reads on network/server errors, not writes", async () => {
    const { client, mock } = setup();
    mock.failNext("network");
    mock.failNext(503);
    await client.getCtag(mock.listHref("todos"));
    expect(mock.requestsFor("PROPFIND")).toHaveLength(3);
    mock.failNext(503);
    expect((await failure(client.put(`${mock.listHref("todos")}z.ics`, vtodo({ UID: "z" })))).code).toBe("SERVER");
    expect(mock.requestsFor("PUT")).toHaveLength(1);
    mock.failNext("network", 3);
    expect((await failure(client.getCtag(mock.listHref("todos")))).code).toBe("NETWORK");
  });

  test("timeout maps to NETWORK", async () => {
    const hang: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });
    const client = createCalDavClient({
      origin: ORIGIN,
      username: "u",
      password: "p",
      fetch: hang,
      timeoutMs: 10,
      retryDelaysMs: [],
    });
    expect((await failure(client.getCtag("/dav/calendars/user/u/x/"))).code).toBe("NETWORK");
  });

  test("non-207 PROPFIND/REPORT and bad XML are protocol errors", async () => {
    const ok200: FetchLike = () => Promise.resolve(new Response("<x/>", { status: 200 }));
    const c1 = createCalDavClient({ origin: ORIGIN, username: "u", password: "p", fetch: ok200 });
    expect((await failure(c1.getCtag("/dav/x/"))).code).toBe("PROTOCOL");
    expect((await failure(c1.queryTodos("/dav/x/"))).code).toBe("PROTOCOL");
    const bad: FetchLike = () => Promise.resolve(new Response("<d:multistatus", { status: 207 }));
    const c2 = createCalDavClient({ origin: ORIGIN, username: "u", password: "p", fetch: bad });
    expect((await failure(c2.getCtag("/dav/x/"))).code).toBe("PROTOCOL");
    const wrongRoot: FetchLike = () => Promise.resolve(new Response("<a/>", { status: 207 }));
    const c3 = createCalDavClient({ origin: ORIGIN, username: "u", password: "p", fetch: wrongRoot });
    expect((await failure(c3.getCtag("/dav/x/"))).code).toBe("PROTOCOL");
    const empty: FetchLike = () => Promise.resolve(new Response(`<multistatus xmlns="DAV:"/>`, { status: 207 }));
    const c4 = createCalDavClient({ origin: ORIGIN, username: "u", password: "p", fetch: empty });
    expect(await c4.getCtag("/dav/x/")).toEqual({});
    expect((await failure(c4.discover())).code).toBe("PROTOCOL");
  });
});

describe("href validation", () => {
  test("normalizeHref", () => {
    expect(normalizeHref(`${ORIGIN}/dav/a/b.ics`, ORIGIN)).toBe("/dav/a/b.ics");
    expect(normalizeHref("/dav/a/", ORIGIN)).toBe("/dav/a/");
    expect(() => normalizeHref("https://evil.test/dav/", ORIGIN)).toThrow("Foreign");
    expect(() => normalizeHref("/dav/../x", ORIGIN)).toThrow("..");
    expect(() => normalizeHref("/dav/%2e%2e/x", ORIGIN)).toThrow("..");
    expect(() => normalizeHref("http://[bad", ORIGIN)).toThrow("Malformed");
  });

  test("assertHrefUnder", () => {
    expect(assertHrefUnder(`${TEST_HOME}l/x.ics`, ORIGIN, TEST_HOME)).toBe(`${TEST_HOME}l/x.ics`);
    expect(() => assertHrefUnder(TEST_HOME, ORIGIN, TEST_HOME)).toThrow("outside");
    expect(() => assertHrefUnder("/dav/calendars/user/other@x/l/", ORIGIN, TEST_HOME)).toThrow("outside");
    expect(() => assertHrefUnder(`${TEST_HOME}l/x.ics`, ORIGIN, TEST_HOME.slice(0, -1))).not.toThrow();
  });

  test("principalFallback keeps @ readable", () => {
    expect(principalFallback("a b@x.test")).toBe("/dav/principals/user/a%20b@x.test/");
  });
});

describe("misc", () => {
  test("basicAuth is UTF-8 safe", () => {
    expect(basicAuth("jörg@example.test", "päss€")).toBe(
      `Basic ${Buffer.from("jörg@example.test:päss€", "utf8").toString("base64")}`,
    );
  });

  test("request returns allowed non-2xx statuses", async () => {
    const res = await request(
      { method: "DELETE", url: `${ORIGIN}/x`, allow: [404] },
      { fetch: () => Promise.resolve(new Response("", { status: 404 })) },
    );
    expect(res.status).toBe(404);
  });

  test("request maps 403/404 and unknown 4xx", async () => {
    for (const [status, code] of [
      [403, "FORBIDDEN"],
      [404, "NOT_FOUND"],
      [400, "PROTOCOL"],
    ] as const) {
      const e = await failure(
        request({ method: "PUT", url: `${ORIGIN}/x` }, { fetch: () => Promise.resolve(new Response("", { status })) }),
      );
      expect(e.code).toBe(code);
    }
  });

  test("request retries with the default sleep and tolerates unreadable bodies", async () => {
    let calls = 0;
    const res = await request(
      { method: "GET", url: `${ORIGIN}/x` },
      {
        retryDelaysMs: [1],
        fetch: () => {
          calls += 1;
          if (calls === 1) return Promise.reject(new TypeError("offline"));
          const r = new Response("ignored", { status: 200 });
          r.text = () => Promise.reject(new Error("stream broke"));
          return Promise.resolve(r);
        },
      },
    );
    expect(calls).toBe(2);
    expect(res.body).toBe("");
  });

  test("request handles non-Error throws", async () => {
    const e = await failure(
      request(
        { method: "PUT", url: `${ORIGIN}/x` },
        {
          // Deliberately rejects with a non-Error to cover that branch.
          // oxlint-disable-next-line prefer-promise-reject-errors, typescript/prefer-promise-reject-errors
          fetch: () => Promise.reject("boom"),
        },
      ),
    );
    expect(e.message).toContain("boom");
  });

  test("mkcalendarBody escapes the name", () => {
    expect(mkcalendarBody(`"x"`)).toContain("<d:displayname>&quot;x&quot;</d:displayname>");
  });
});
