/**
 * Fastmail's real response shapes, captured by `bun scripts/capture-fixtures.ts`. The fixtures
 * only exist after the user runs that script, so every test here skips when they are absent.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  COLLECTIONS_BODY,
  CTAG_BODY,
  HOME_BODY,
  PRINCIPAL_BODY,
  TODO_QUERY_BODY,
} from "../../src/lib/caldav/bodies.ts";
import { createCalDavClient } from "../../src/lib/caldav/client.ts";
import type { CalDavClient } from "../../src/lib/caldav/client.ts";
import { parseMultiStatus } from "../../src/lib/caldav/multistatus.ts";
import type { FetchLike } from "../../src/lib/http/request.ts";
import { parseTodoResource } from "../../src/lib/ical/vtodo.ts";

const ORIGIN = "https://caldav.fastmail.com";
const XML_DIR = join(import.meta.dir, "../fixtures/caldav");
const ICS_DIR = join(import.meta.dir, "../fixtures/ics");
const EMAIL_RE = /(?:[A-Za-z0-9._+-]|%[0-9A-F]{2})+(?:@|%40)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/giu;

const realFiles = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir).filter((f) => f.startsWith("real-")) : [];
const xmlPath = (step: string): string => join(XML_DIR, `real-${step}.xml`);
const hasCollections = existsSync(xmlPath("collections"));
const hasTodos = existsSync(xmlPath("todos")) && existsSync(xmlPath("ctag"));

const STEP_BY_BODY = new Map<string, string>([
  [PRINCIPAL_BODY, "principal"],
  [HOME_BODY, "home"],
  [COLLECTIONS_BODY, "collections"],
  [CTAG_BODY, "ctag"],
  [TODO_QUERY_BODY, "todos"],
]);

/** A client that replays the captured responses, matched by request body as when captured. */
function replayClient(): CalDavClient {
  const fetch: FetchLike = (_url, init) => {
    const step = STEP_BY_BODY.get(typeof init.body === "string" ? init.body : "");
    if (step === undefined || !existsSync(xmlPath(step))) return Promise.resolve(new Response("", { status: 404 }));
    return Promise.resolve(new Response(readFileSync(xmlPath(step), "utf8"), { status: 207 }));
  };
  return createCalDavClient({
    origin: ORIGIN,
    username: "user@example.test",
    password: "unused",
    fetch,
    sleep: async () => {},
  });
}

const parent = (href: string): string => href.slice(0, href.lastIndexOf("/") + 1);

describe.skipIf(!hasCollections)("real Fastmail fixtures", () => {
  test("every captured body is a DAV multistatus with path-only hrefs", () => {
    for (const f of realFiles(XML_DIR)) {
      const responses = parseMultiStatus(readFileSync(join(XML_DIR, f), "utf8"));
      expect(responses.length).toBeGreaterThan(0);
      for (const r of responses) expect(new URL(r.href, ORIGIN).origin).toBe(ORIGIN);
    }
  });

  test("discovery finds the principal and calendar home", async () => {
    const { principal, home } = await replayClient().discover();
    expect(principal).toMatch(/^\/dav\/principals\/user\/user(@|%40)example\.test\/$/u);
    expect(home).toMatch(/^\/dav\/calendars\/user\/user(@|%40)example\.test\/$/u);
  });

  test("collections keep to-do lists and count event-only calendars", async () => {
    const client = replayClient();
    const { home } = await client.discover();
    const { lists, eventOnlyCount, eventCalendars } = await client.listCollections(home);
    expect(lists.length + eventOnlyCount).toBeGreaterThan(0);
    expect(eventCalendars.length).toBe(eventOnlyCount);
    for (const list of [...lists, ...eventCalendars]) {
      expect(list.href.startsWith(home)).toBe(true);
      expect(list.href).not.toBe(home);
      expect(list.href).not.toMatch(/\/(inbox|outbox)\/$/u);
    }
    for (const list of lists) expect(list.name).toMatch(/^List \d+$/u);
  });

  test.skipIf(!hasTodos)("ctag and VTODO query of the captured list", async () => {
    const client = replayClient();
    const { home } = await client.discover();
    const { lists } = await client.listCollections(home);
    const todosXml = readFileSync(xmlPath("todos"), "utf8");
    const first = parseMultiStatus(todosXml)[0];
    const listHref = first ? parent(new URL(first.href, ORIGIN).pathname) : lists[0]?.href;
    if (listHref === undefined) throw new Error("no list to query");
    expect(lists.map((l) => l.href)).toContain(listHref);

    const info = await client.getCtag(listHref);
    expect(info.ctag ?? info.syncToken).toBeDefined();

    const resources = await client.queryTodos(listHref);
    for (const r of resources) {
      expect(parent(r.href)).toBe(listHref);
      expect(r.etag).not.toBe("");
      const todo = parseTodoResource(r.ics, { href: r.href, etag: r.etag, listHref });
      if (!todo) throw new Error("calendar-data without a VTODO");
      expect(todo.uid).not.toBe("");
      expect(todo.summary === "" || /^To-do \d+$/u.test(todo.summary)).toBe(true);
    }
  });

  test("captured ICS files parse as to-dos", () => {
    const listHref = "/dav/calendars/user/user@example.test/collection-1/";
    for (const f of realFiles(ICS_DIR)) {
      const ics = readFileSync(join(ICS_DIR, f), "utf8");
      const todo = parseTodoResource(ics, { href: `${listHref}${f}`, etag: '"1"', listHref });
      expect(todo?.uid).toBeTruthy();
    }
  });

  test("fixtures hold no email address outside example.test", () => {
    const files = [
      ...realFiles(XML_DIR).map((f) => join(XML_DIR, f)),
      ...realFiles(ICS_DIR).map((f) => join(ICS_DIR, f)),
    ];
    for (const path of files) {
      const flat = readFileSync(path, "utf8").replaceAll(/\r?\n[ \t]/gu, "");
      for (const m of flat.matchAll(EMAIL_RE)) {
        expect(m[0].replace(/%40/iu, "@").toLowerCase()).toContain("@example.test");
      }
    }
  });
});
