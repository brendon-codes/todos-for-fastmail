import { describe, expect, test } from "bun:test";
import { memoryKV } from "../../src/background/storage.ts";
import { createTodoService } from "../../src/background/todos-service.ts";
import type { TodoService } from "../../src/background/todos-service.ts";
import { createCalDavClient } from "../../src/lib/caldav/client.ts";
import type { CalDavClient } from "../../src/lib/caldav/client.ts";
import { findExtraAccess, writeProbeIcs } from "../../src/lib/caldav/scope.ts";
import type { FetchLike } from "../../src/lib/http/request.ts";
import { parseIcs } from "../../src/lib/ical/component.ts";
import { isAppFailure } from "../../src/shared/result.ts";
import type { AppFailure } from "../../src/shared/result.ts";
import { TEST_HOME, TEST_PASSWORD, TEST_USERNAME } from "../fixtures/credentials.ts";
import { createMockCalDav } from "../mock-caldav/mock.ts";
import type { MockCalDav } from "../mock-caldav/mock.ts";

const ORIGIN = "https://caldav.fastmail.com";
const CREDS = { username: TEST_USERNAME, password: TEST_PASSWORD };

function service(mock: MockCalDav, fetchImpl: FetchLike = mock.fetch): TodoService {
  return createTodoService({
    origin: ORIGIN,
    version: "test",
    fetch: fetchImpl,
    local: memoryKV(),
    session: memoryKV(),
    broadcast: () => {},
    uuid: () => "fixed",
    http: { retryDelaysMs: [] },
  });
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

describe("findExtraAccess", () => {
  test("reports services that accept the password", async () => {
    const mock = createMockCalDav();
    expect(await findExtraAccess(TEST_USERNAME, TEST_PASSWORD, { fetch: mock.fetch })).toEqual([]);
    mock.extraAccess.add("files");
    expect(await findExtraAccess(TEST_USERNAME, TEST_PASSWORD, { fetch: mock.fetch })).toEqual(["files"]);
    mock.extraAccess.add("contacts");
    expect(await findExtraAccess(TEST_USERNAME, TEST_PASSWORD, { fetch: mock.fetch })).toEqual(["contacts", "files"]);
    const probes = mock.requests.filter((r) => !r.url.startsWith(ORIGIN));
    expect(probes.every((r) => r.method === "PROPFIND" && r.headers["depth"] === "0")).toBe(true);
  });

  test("403 counts as no access; other failures throw", async () => {
    const forbid: FetchLike = () => Promise.resolve(new Response("", { status: 403 }));
    expect(await findExtraAccess("u", "p", { fetch: forbid })).toEqual([]);
    const broken: FetchLike = () => Promise.resolve(new Response("", { status: 500 }));
    expect((await failure(findExtraAccess("u", "p", { fetch: broken, retryDelaysMs: [] }))).code).toBe("SERVER");
  });
});

describe("probeWrite", () => {
  const client = (fetchImpl: FetchLike): CalDavClient =>
    createCalDavClient({ origin: ORIGIN, username: "u", password: "p", fetch: fetchImpl });

  test("412 means writable; 401/403 mean read-only; nothing is written", async () => {
    const mock = createMockCalDav();
    const list = mock.addList({ id: "l", name: "L" });
    const c = createCalDavClient({ origin: ORIGIN, ...CREDS, fetch: mock.fetch });
    expect(await c.probeWrite(list, "probe.ics", writeProbeIcs("VTODO", "x", "20261015T000000Z"))).toBe("writable");
    const put = mock.requestsFor("PUT")[0];
    expect(put?.headers["if-match"]).toBe('"fmt-write-check-never-matches"');
    expect(mock.collections.get(list)?.resources.size).toBe(0);
    mock.configure({ readOnlyPassword: true });
    expect(await c.probeWrite(list, "probe.ics", "x")).toBe("readonly");
    expect(
      await client(() => Promise.resolve(new Response("", { status: 401 }))).probeWrite("/dav/l/", "p.ics", "x"),
    ).toBe("readonly");
  });

  test("a server that ignores If-Match gets the resource deleted again", async () => {
    const calls: string[] = [];
    const lax: FetchLike = (url, init) => {
      calls.push(`${init.method ?? "GET"} ${new URL(url).pathname}`);
      return Promise.resolve(new Response("", { status: init.method === "PUT" ? 201 : 204 }));
    };
    expect(await client(lax).probeWrite("/dav/l/", "probe one.ics", "x")).toBe("writable");
    expect(calls).toEqual(["PUT /dav/l/probe%20one.ics", "DELETE /dav/l/probe%20one.ics"]);
  });

  test("writeProbeIcs builds valid VTODO and VEVENT resources", () => {
    expect(parseIcs(writeProbeIcs("VTODO", "a", "20261015T000000Z")).children[0]?.name).toBe("VTODO");
    const ev = writeProbeIcs("VEVENT", "a", "20261015T000000Z");
    expect(ev).toContain("DTSTART:20261015T000000Z\r\n");
  });
});

describe("TodoService.testCredentials permission checks", () => {
  test("accepts a Calendars-only, writable password", async () => {
    const mock = createMockCalDav().seed([{ id: "l", name: "L" }]);
    expect(await service(mock).testCredentials(CREDS)).toEqual({
      todoLists: 1,
      eventOnlyCalendars: 0,
    });
    // The write check never creates anything.
    expect(mock.collections.get(`${TEST_HOME}l/`)?.resources.size).toBe(0);
  });

  test("rejects passwords with contacts or files access, and does not save them", async () => {
    const mock = createMockCalDav().seed([{ id: "l", name: "L" }]);
    mock.extraAccess.add("contacts");
    const svc = service(mock);
    const e = await failure(svc.saveCredentials(CREDS));
    expect(e.code).toBe("SCOPE");
    expect(e.message).toContain("can also access your contacts");
    expect((await svc.status()).configured).toBe(false);
  });

  test("rejects read-only passwords (write check and privilege set)", async () => {
    const mock = createMockCalDav().seed([{ id: "cal", name: "Personal", components: ["VEVENT"] }]);
    mock.configure({ readOnlyPassword: true });
    const e = await failure(service(mock).testCredentials(CREDS));
    expect(e.code).toBe("READONLY");

    // Privileges say writable but the server refuses the write.
    const mock2 = createMockCalDav().seed([{ id: "cal", name: "Personal", components: ["VEVENT"] }]);
    const refuse: FetchLike = (url, init) =>
      init.method === "PUT" ? Promise.resolve(new Response("", { status: 403 })) : mock2.fetch(url, init);
    expect((await failure(service(mock2, refuse).testCredentials(CREDS))).code).toBe("READONLY");
    expect(mock2.requestsFor("PUT")).toHaveLength(0);
  });

  test("uses an event calendar when there is no to-do list; skips when there are no calendars", async () => {
    const mock = createMockCalDav().seed([{ id: "cal", name: "Personal", components: ["VEVENT"] }]);
    await service(mock).testCredentials(CREDS);
    expect(mock.requestsFor("PUT")[0]?.body).toContain("BEGIN:VEVENT");
    const empty = createMockCalDav();
    expect(await service(empty).testCredentials(CREDS)).toEqual({
      todoLists: 0,
      eventOnlyCalendars: 0,
    });
    expect(empty.requestsFor("PUT")).toHaveLength(0);
  });

  test("an unexpected write-check answer fails closed", async () => {
    const mock = createMockCalDav().seed([{ id: "l", name: "L" }]);
    const odd: FetchLike = (url, init) =>
      init.method === "PUT" ? Promise.resolve(new Response("", { status: 409 })) : mock.fetch(url, init);
    const e = await failure(service(mock, odd).testCredentials(CREDS));
    expect(e.code).toBe("PROTOCOL");
    expect(e.message).toContain("HTTP 409");
    const down: FetchLike = (url, init) =>
      init.method === "PUT" ? Promise.resolve(new Response("", { status: 503 })) : mock.fetch(url, init);
    expect((await failure(service(mock, down).testCredentials(CREDS))).code).toBe("SERVER");
  });
});
