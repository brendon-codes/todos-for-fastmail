import { appFailure } from "../../shared/result.ts";
import type { TaskList } from "../../shared/types.ts";
import { basicAuth } from "../http/basic-auth.ts";
import { request } from "../http/request.ts";
import type { FetchLike, HttpOptions, HttpRequest, HttpResponse } from "../http/request.ts";
import { attr, child, children, text } from "../xml/parse.ts";
import {
  COLLECTIONS_BODY,
  CTAG_BODY,
  HOME_BODY,
  mkcalendarBody,
  NS_APPLE,
  NS_CALDAV,
  NS_CS,
  NS_DAV,
  PRINCIPAL_BODY,
  TODO_QUERY_BODY,
} from "./bodies.ts";
import { findProp, okProps, parseMultiStatus } from "./multistatus.ts";
import type { MultiStatusResponse } from "./multistatus.ts";

export interface CalDavClientOptions {
  readonly origin: string;
  readonly username: string;
  readonly password: string;
  readonly fetch: FetchLike;
  readonly timeoutMs?: number;
  readonly retryDelaysMs?: readonly number[];
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface Discovery {
  readonly principal: string;
  readonly home: string;
}

export interface CalendarRef {
  readonly href: string;
  readonly readOnly: boolean;
}

export interface CollectionsResult {
  readonly lists: readonly TaskList[];
  readonly eventOnlyCount: number;
  /** Event-only calendars (not shown as lists; used to check write access). */
  readonly eventCalendars: readonly CalendarRef[];
}

export type WriteProbeResult = "writable" | "readonly";

export interface RemoteResource {
  readonly href: string;
  readonly etag: string;
  readonly ics: string;
}

export interface CtagInfo {
  readonly ctag?: string;
  readonly syncToken?: string;
}

export interface CalDavClient {
  readonly origin: string;
  readonly username: string;
  readonly discover: () => Promise<Discovery>;
  readonly listCollections: (home: string) => Promise<CollectionsResult>;
  readonly getCtag: (listHref: string) => Promise<CtagInfo>;
  readonly queryTodos: (listHref: string) => Promise<readonly RemoteResource[]>;
  readonly getResource: (href: string) => Promise<RemoteResource>;
  /** PUT with `If-Match` (update) or `If-None-Match: *` (create); GETs when no ETag comes back. */
  readonly put: (href: string, ics: string, ifMatch?: string) => Promise<RemoteResource>;
  /**
   * Checks write access without writing: a PUT whose If-Match can never match. A server that
   * allows writes answers 412; a read-only credential gets 401/403. A resource created by a
   * server that ignores the precondition is deleted at once.
   */
  readonly probeWrite: (collectionHref: string, name: string, ics: string) => Promise<WriteProbeResult>;
  readonly del: (href: string, etag: string) => Promise<void>;
  readonly mkcalendar: (home: string, name: string, id: string) => Promise<string>;
}

const XML_TYPE = "application/xml; charset=utf-8";
const ICS_TYPE = "text/calendar; charset=utf-8";
const WRITE_PRIVILEGES: ReadonlySet<string> = new Set(["write", "write-content", "bind", "all"]);

/** Path-only form of an href, resolved against the origin. Throws on a foreign origin or `..`. */
export function normalizeHref(href: string, origin: string): string {
  if (href.split("/").some((seg) => seg === ".." || seg.toLowerCase() === "%2e%2e")) {
    throw appFailure("INVALID", "Href must not contain '..'");
  }
  // URL.canParse is available from Chrome 120 (the manifest minimum); URL.parse is not.
  if (!URL.canParse(href, origin)) throw appFailure("INVALID", "Malformed href");
  const url = new URL(href, origin);
  if (url.origin !== new URL(origin).origin) throw appFailure("INVALID", "Foreign href origin");
  return url.pathname;
}

/** Validates that an href stays on the CalDAV origin and below the calendar home. */
export function assertHrefUnder(href: string, origin: string, home: string): string {
  const path = normalizeHref(href, origin);
  const base = normalizeHref(home, origin);
  if (!path.startsWith(ensureSlash(base)) || path === base) {
    throw appFailure("INVALID", "Href outside calendar home");
  }
  return path;
}

export function principalFallback(username: string): string {
  return `/dav/principals/user/${encodeURIComponent(username).replaceAll("%40", "@")}/`;
}

function normalizeColor(c: string): string | undefined {
  const m = /^#(?<rgb>[0-9a-f]{6})(?:[0-9a-f]{2})?$/iu.exec(c.trim());
  return m?.groups?.["rgb"] === undefined ? undefined : `#${m.groups["rgb"]}`;
}

function ensureSlash(p: string): string {
  return p.endsWith("/") ? p : `${p}/`;
}

function nonEmpty(s: string): string | undefined {
  return s === "" ? undefined : s;
}

function privilegesAllowWrite(r: MultiStatusResponse): boolean {
  const privSet = findProp(r, NS_DAV, "current-user-privilege-set");
  if (!privSet) return true;
  return children(privSet, NS_DAV, "privilege")
    .flatMap((p) => p.children.map((c) => c.local))
    .some((p) => WRITE_PRIVILEGES.has(p));
}

function supportsTodos(r: MultiStatusResponse): boolean {
  const compSet = findProp(r, NS_CALDAV, "supported-calendar-component-set");
  // A missing component set means every component is allowed (RFC 4791).
  if (!compSet) return true;
  return children(compSet, NS_CALDAV, "comp").some((c) => (attr(c, "name") ?? "").toUpperCase() === "VTODO");
}

function isTaskCalendar(r: MultiStatusResponse): boolean {
  const rt = findProp(r, NS_DAV, "resourcetype");
  return (
    child(rt, NS_CALDAV, "calendar") !== undefined &&
    child(rt, NS_CALDAV, "schedule-inbox") === undefined &&
    child(rt, NS_CALDAV, "schedule-outbox") === undefined
  );
}

function toTaskList(r: MultiStatusResponse, href: string): TaskList {
  const color = normalizeColor(text(findProp(r, NS_APPLE, "calendar-color")));
  const orderText = text(findProp(r, NS_APPLE, "calendar-order"));
  const order = orderText !== "" && Number.isFinite(Number(orderText)) ? Number(orderText) : undefined;
  const ctag = nonEmpty(text(findProp(r, NS_CS, "getctag")));
  const syncToken = nonEmpty(text(findProp(r, NS_DAV, "sync-token")));
  return {
    href,
    name: nonEmpty(text(findProp(r, NS_DAV, "displayname"))) ?? "Untitled",
    readOnly: !privilegesAllowWrite(r),
    ...(color === undefined ? {} : { color }),
    ...(order === undefined ? {} : { order }),
    ...(ctag === undefined ? {} : { ctag }),
    ...(syncToken === undefined ? {} : { syncToken }),
  };
}

function compareLists(a: TaskList, b: TaskList): number {
  return (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name);
}

/** Splits a calendar-home PROPFIND (Depth 1) into to-do lists and event-only calendars. */
export function parseCollections(
  responses: readonly MultiStatusResponse[],
  origin: string,
  home: string,
): CollectionsResult {
  const homePath = ensureSlash(normalizeHref(home, origin));
  const calendars = responses
    .map((r) => ({ r, href: ensureSlash(normalizeHref(r.href, origin)) }))
    .filter(({ r, href }) => href !== homePath && isTaskCalendar(r));
  const lists = calendars
    .filter(({ r }) => supportsTodos(r))
    .map(({ r, href }) => toTaskList(r, href))
    .toSorted(compareLists);
  const eventCalendars = calendars
    .filter(({ r }) => !supportsTodos(r))
    .map(({ r, href }) => ({ href, readOnly: !privilegesAllowWrite(r) }));
  return { lists, eventOnlyCount: eventCalendars.length, eventCalendars };
}

function firstHrefProp(
  responses: readonly MultiStatusResponse[],
  ns: string,
  local: string,
  origin: string,
): string | undefined {
  const href = responses.map((r) => text(child(findProp(r, ns, local), NS_DAV, "href"))).find((h) => h !== "");
  return href === undefined ? undefined : normalizeHref(href, origin);
}

function toRemoteResource(r: MultiStatusResponse, origin: string): RemoteResource | undefined {
  const props = okProps(r);
  const etag = text(props.find((p) => p.ns === NS_DAV && p.local === "getetag"));
  const data = props.find((p) => p.ns === NS_CALDAV && p.local === "calendar-data");
  if (data === undefined || etag === "") return undefined;
  return { href: normalizeHref(r.href, origin), etag, ics: data.text };
}

export function createCalDavClient(opts: CalDavClientOptions): CalDavClient {
  const { origin, username } = opts;
  const auth = basicAuth(username, opts.password);
  const http: HttpOptions = {
    fetch: opts.fetch,
    ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }),
    ...(opts.retryDelaysMs === undefined ? {} : { retryDelaysMs: opts.retryDelaysMs }),
    ...(opts.sleep === undefined ? {} : { sleep: opts.sleep }),
  };

  const send = async (req: Omit<HttpRequest, "url"> & { readonly href: string }): Promise<HttpResponse> => {
    const { href, ...rest } = req;
    const url = new URL(normalizeHref(href, origin), origin).toString();
    return request({ ...rest, url, headers: { Authorization: auth, ...rest.headers } }, http);
  };

  const propfind = async (href: string, depth: 0 | 1, body: string): Promise<readonly MultiStatusResponse[]> => {
    const res = await send({
      method: "PROPFIND",
      href,
      headers: { Depth: String(depth), "Content-Type": XML_TYPE },
      body,
    });
    if (res.status !== 207) throw appFailure("PROTOCOL", `PROPFIND returned ${String(res.status)}`);
    return parseMultiStatus(res.body);
  };

  const getResource = async (href: string): Promise<RemoteResource> => {
    const res = await send({ method: "GET", href });
    const etag = res.headers.get("ETag");
    if (etag === null || etag === "") throw appFailure("PROTOCOL", "GET returned no ETag");
    return { href: normalizeHref(href, origin), etag, ics: res.body };
  };

  return {
    origin,
    username,

    discover: async () => {
      const first = await propfind("/dav/calendars/", 0, PRINCIPAL_BODY);
      const principal = firstHrefProp(first, NS_DAV, "current-user-principal", origin) ?? principalFallback(username);
      const second = await propfind(principal, 0, HOME_BODY);
      const home = firstHrefProp(second, NS_CALDAV, "calendar-home-set", origin);
      if (home === undefined) throw appFailure("PROTOCOL", "No calendar-home-set");
      return { principal, home: ensureSlash(home) };
    },

    listCollections: async (home) => parseCollections(await propfind(home, 1, COLLECTIONS_BODY), origin, home),

    getCtag: async (listHref) => {
      const [r] = await propfind(listHref, 0, CTAG_BODY);
      if (r === undefined) return {};
      const ctag = nonEmpty(text(findProp(r, NS_CS, "getctag")));
      const syncToken = nonEmpty(text(findProp(r, NS_DAV, "sync-token")));
      return {
        ...(ctag === undefined ? {} : { ctag }),
        ...(syncToken === undefined ? {} : { syncToken }),
      };
    },

    queryTodos: async (listHref) => {
      const res = await send({
        method: "REPORT",
        href: listHref,
        headers: { Depth: "1", "Content-Type": XML_TYPE },
        body: TODO_QUERY_BODY,
      });
      if (res.status !== 207) throw appFailure("PROTOCOL", `REPORT returned ${String(res.status)}`);
      return parseMultiStatus(res.body)
        .map((r) => toRemoteResource(r, origin))
        .filter((r): r is RemoteResource => r !== undefined);
    },

    getResource,

    put: async (href, ics, ifMatch) => {
      const precondition = ifMatch === undefined ? { "If-None-Match": "*" } : { "If-Match": ifMatch };
      const res = await send({
        method: "PUT",
        href,
        headers: { "Content-Type": ICS_TYPE, ...precondition },
        body: ics,
      });
      const etag = res.headers.get("ETag");
      if (etag === null || etag === "") return getResource(href);
      return { href: normalizeHref(href, origin), etag, ics };
    },

    probeWrite: async (collectionHref, name, ics) => {
      const href = `${ensureSlash(normalizeHref(collectionHref, origin))}${encodeURIComponent(name)}`;
      const res = await send({
        method: "PUT",
        href,
        headers: { "Content-Type": ICS_TYPE, "If-Match": '"fmt-write-check-never-matches"' },
        body: ics,
        allow: [401, 403, 412],
      });
      if (res.status === 412) return "writable";
      if (res.status === 401 || res.status === 403) return "readonly";
      await send({ method: "DELETE", href, allow: [404] });
      return "writable";
    },

    del: async (href, etag) => {
      await send({ method: "DELETE", href, headers: { "If-Match": etag }, allow: [404] });
    },

    mkcalendar: async (home, name, id) => {
      const href = `${ensureSlash(normalizeHref(home, origin))}${encodeURIComponent(id)}/`;
      const res = await send({
        method: "MKCALENDAR",
        href,
        headers: { "Content-Type": XML_TYPE },
        body: mkcalendarBody(name),
      });
      if (res.status !== 201) throw appFailure("PROTOCOL", `MKCALENDAR returned ${String(res.status)}`);
      return href;
    },
  };
}
