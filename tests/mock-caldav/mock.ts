/**
 * In-memory CalDAV server used by unit tests (Bun) and E2E tests (Playwright on Node).
 * Uses only web-standard APIs so it runs in both runtimes. Its storage is deliberately mutable:
 * it simulates a stateful server.
 */
import { TEST_PASSWORD, TEST_USERNAME } from "../fixtures/credentials.ts";

export interface MockRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface MockResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

export interface MockResource {
  readonly ics: string;
  readonly etag: string;
}

/** Server-side collection state (mutable: the server owns it). */
export interface MockCollection {
  readonly name: string;
  readonly components: readonly string[] | null;
  readonly color?: string;
  readonly order?: number;
  readonly readOnly: boolean;
  ctag: number;
  readonly resources: Map<string, MockResource>;
}

export interface SeedList {
  readonly id: string;
  readonly name: string;
  /** null = no supported-calendar-component-set (all components allowed). */
  readonly components?: readonly string[] | null;
  readonly color?: string;
  readonly order?: number;
  readonly readOnly?: boolean;
  readonly todos?: ReadonlyArray<{ readonly name: string; readonly ics: string }>;
}

export type Failure = number | "network";

export type ExtraService = "contacts" | "files";

export interface MockSettings {
  /** When true, PUT responses carry no ETag header (forces a follow-up GET). */
  readonly omitPutEtag: boolean;
  /** Artificial latency for every response, in ms. */
  readonly delayMs: number;
  /** Simulates a read-only app password: every write is refused with 403. */
  readonly readOnlyPassword: boolean;
}

export interface MockCalDav {
  readonly username: string;
  readonly password: string;
  readonly principal: string;
  readonly home: string;
  readonly collections: Map<string, MockCollection>;
  readonly requests: MockRequest[];
  /** Other Fastmail services the password can also access (CardDAV / Files hosts). */
  readonly extraAccess: Set<ExtraService>;
  /** Current simulation settings; change them with `configure`. */
  readonly settings: () => MockSettings;
  readonly configure: (patch: Partial<MockSettings>) => void;
  readonly seed: (lists: readonly SeedList[]) => MockCalDav;
  readonly addList: (l: SeedList) => string;
  readonly listHref: (id: string) => string;
  /** Writes a resource as another client would (bumps etag and ctag). */
  readonly putExternally: (listHref: string, name: string, ics: string) => string;
  readonly mutateExternally: (href: string, fn: (ics: string) => string) => string;
  readonly deleteExternally: (href: string) => void;
  readonly getIcs: (href: string) => string | undefined;
  readonly failNext: (f: Failure, times?: number) => void;
  readonly requestsFor: (method: string) => readonly MockRequest[];
  readonly handle: (input: MockRequest) => Promise<MockResponse>;
  /** fetch-compatible adapter for unit tests. */
  readonly fetch: (input: string, init: RequestInit) => Promise<Response>;
}

export interface MockNetworkError extends TypeError {
  readonly name: "MockNetworkError";
}

export function isMockNetworkError(e: unknown): e is MockNetworkError {
  return e instanceof TypeError && e.name === "MockNetworkError";
}

const mockNetworkError = (): MockNetworkError =>
  Object.assign(new TypeError("Failed to fetch"), { name: "MockNetworkError" as const });

const XML = "application/xml; charset=utf-8";
const WRITE_METHODS: ReadonlySet<string> = new Set(["PUT", "DELETE", "MKCALENDAR", "PROPPATCH"]);
const EXTRA_HOSTS: Readonly<Record<string, ExtraService>> = {
  "carddav.fastmail.com": "contacts",
  "myfiles.fastmail.com": "files",
};

const status = (code: number, headers: Readonly<Record<string, string>> = {}): MockResponse => ({
  status: code,
  headers,
  body: "",
});

const esc = (s: string): string => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const unesc = (s: string): string =>
  s
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");

function b64(s: string): string {
  return btoa(Array.from(new TextEncoder().encode(s), (b) => String.fromCodePoint(b)).join(""));
}

function multistatus(responses: readonly string[]): MockResponse {
  return {
    status: 207,
    headers: { "Content-Type": XML },
    body: `<?xml version="1.0" encoding="utf-8"?>\n<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:a="http://apple.com/ns/ical/">${responses.join("")}</d:multistatus>`,
  };
}

function response(href: string, okProps: string, missingProps = ""): string {
  const missing =
    missingProps === ""
      ? ""
      : `<d:propstat><d:prop>${missingProps}</d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat>`;
  return `<d:response><d:href>${esc(href)}</d:href><d:propstat><d:prop>${okProps}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>${missing}</d:response>`;
}

const READ_PRIVS =
  "<d:privilege><d:read/></d:privilege><d:privilege><d:read-current-user-privilege-set/></d:privilege>";
const WRITE_PRIVS =
  "<d:privilege><d:read/></d:privilege><d:privilege><d:write/></d:privilege><d:privilege><d:write-content/></d:privilege><d:privilege><d:bind/></d:privilege><d:privilege><d:unbind/></d:privilege>";

function collectionProps(href: string, c: MockCollection, readOnlyPassword: boolean): string {
  const comps =
    c.components === null
      ? ""
      : `<c:supported-calendar-component-set>${c.components.map((n) => `<c:comp name="${n}"/>`).join("")}</c:supported-calendar-component-set>`;
  const privs = c.readOnly || readOnlyPassword ? READ_PRIVS : WRITE_PRIVS;
  const ctag = String(c.ctag);
  return [
    "<d:resourcetype><d:collection/><c:calendar/></d:resourcetype>",
    `<d:displayname>${esc(c.name)}</d:displayname>${comps}`,
    `<cs:getctag>ctag-${ctag}</cs:getctag>`,
    `<d:sync-token>${esc(`https://example.test/sync/${href}${ctag}`)}</d:sync-token>`,
    c.color === undefined ? "" : `<a:calendar-color>${c.color}FF</a:calendar-color>`,
    c.order === undefined ? "" : `<a:calendar-order>${String(c.order)}</a:calendar-order>`,
    `<d:current-user-privilege-set>${privs}</d:current-user-privilege-set>`,
  ].join("");
}

const lowerHeaders = (headers: Readonly<Record<string, string>>): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));

export function createMockCalDav(username = TEST_USERNAME, password = TEST_PASSWORD): MockCalDav {
  const principal = `/dav/principals/user/${username}/`;
  const home = `/dav/calendars/user/${username}/`;
  const collections = new Map<string, MockCollection>();
  const requests: MockRequest[] = [];
  const failures: Failure[] = [];
  let etagCounter = 0;
  let settings: MockSettings = { omitPutEtag: false, delayMs: 0, readOnlyPassword: false };

  const nextEtag = (): string => {
    etagCounter += 1;
    return `"etag-${String(etagCounter)}"`;
  };

  const locate = (path: string): { readonly col: MockCollection | undefined; readonly name: string } => {
    const i = path.lastIndexOf("/");
    return { col: collections.get(path.slice(0, i + 1)), name: path.slice(i + 1) };
  };

  const listHref = (id: string): string => `${home}${id}/`;

  const addList = (l: SeedList): string => {
    const href = listHref(l.id);
    collections.set(href, {
      name: l.name,
      components: l.components === undefined ? ["VTODO"] : l.components,
      readOnly: l.readOnly ?? false,
      ctag: 1,
      resources: new Map((l.todos ?? []).map((t) => [t.name, { ics: t.ics, etag: nextEtag() }])),
      ...(l.color === undefined ? {} : { color: l.color }),
      ...(l.order === undefined ? {} : { order: l.order }),
    });
    return href;
  };

  const putExternally = (href: string, name: string, ics: string): string => {
    const col = collections.get(href);
    if (!col) throw new Error(`No collection ${href}`);
    const etag = nextEtag();
    col.resources.set(name, { ics, etag });
    col.ctag += 1;
    return etag;
  };

  const propfind = (path: string, req: MockRequest): MockResponse => {
    const depth = req.headers["depth"] ?? "infinity";
    if (path === "/dav/calendars/" || path === "/dav/calendars") {
      if (req.body.includes("current-user-principal")) {
        return multistatus([
          response(
            "/dav/calendars/",
            `<d:current-user-principal><d:href>${esc(principal)}</d:href></d:current-user-principal>`,
          ),
        ]);
      }
      return multistatus([response("/dav/calendars/", "<d:resourcetype><d:collection/></d:resourcetype>")]);
    }
    if (path === principal) {
      return multistatus([
        response(principal, `<c:calendar-home-set><d:href>${esc(home)}</d:href></c:calendar-home-set>`),
      ]);
    }
    if (path === home) {
      const self = response(home, "<d:resourcetype><d:collection/></d:resourcetype>", "<d:displayname/>");
      if (depth !== "1") return multistatus([self]);
      return multistatus([
        self,
        response(`${home}inbox/`, "<d:resourcetype><d:collection/><c:schedule-inbox/></d:resourcetype>"),
        response(`${home}outbox/`, "<d:resourcetype><d:collection/><c:schedule-outbox/></d:resourcetype>"),
        ...[...collections].map(([href, c]) => response(href, collectionProps(href, c, settings.readOnlyPassword))),
      ]);
    }
    const col = collections.get(path);
    return col ? multistatus([response(path, collectionProps(path, col, settings.readOnlyPassword))]) : status(404);
  };

  const report = (path: string): MockResponse => {
    const col = collections.get(path);
    if (!col) return status(404);
    return multistatus(
      [...col.resources]
        .filter(([, r]) => /BEGIN:VTODO/iu.test(r.ics))
        .map(([name, r]) =>
          // Real servers entity-escape CRs inside calendar-data.
          response(
            `${path}${name}`,
            `<d:getetag>${esc(r.etag)}</d:getetag><c:calendar-data>${esc(r.ics).replaceAll("\r", "&#13;")}</c:calendar-data>`,
          ),
        ),
    );
  };

  const get = (path: string): MockResponse => {
    const { col, name } = locate(path);
    const r = col?.resources.get(name);
    if (!r) return status(404);
    return { status: 200, headers: { "Content-Type": "text/calendar; charset=utf-8", ETag: r.etag }, body: r.ics };
  };

  const put = (path: string, req: MockRequest): MockResponse => {
    const { col, name } = locate(path);
    if (!col || name === "") return status(409);
    if (col.readOnly) return status(403);
    const existing = col.resources.get(name);
    const ifMatch = req.headers["if-match"];
    if (req.headers["if-none-match"] === "*" && existing) return status(412);
    if (ifMatch !== undefined && existing?.etag !== ifMatch) return status(412);
    if (!req.body.startsWith("BEGIN:VCALENDAR\r\n") || !req.body.endsWith("END:VCALENDAR\r\n")) return status(400);
    const etag = nextEtag();
    col.resources.set(name, { ics: req.body, etag });
    col.ctag += 1;
    return status(existing ? 204 : 201, settings.omitPutEtag ? {} : { ETag: etag });
  };

  const del = (path: string, req: MockRequest): MockResponse => {
    const { col, name } = locate(path);
    const existing = col?.resources.get(name);
    if (!col || !existing) return status(404);
    if (col.readOnly) return status(403);
    const ifMatch = req.headers["if-match"];
    if (ifMatch !== undefined && existing.etag !== ifMatch) return status(412);
    col.resources.delete(name);
    col.ctag += 1;
    return status(204);
  };

  const mkcalendar = (path: string, req: MockRequest): MockResponse => {
    if (!path.startsWith(home) || !path.endsWith("/") || path === home) return status(403);
    if (collections.has(path)) return status(405);
    const name = /<d:displayname>(?<name>[\s\S]*?)<\/d:displayname>/u.exec(req.body)?.groups?.["name"] ?? "Untitled";
    const comps = [...req.body.matchAll(/<c:comp name="(?<comp>[A-Z]+)"\/>/gu)].map((m) => m.groups?.["comp"] ?? "");
    const color = /<a:calendar-color>(?<color>[^<]*)<\/a:calendar-color>/u.exec(req.body)?.groups?.["color"];
    collections.set(path, {
      name: unesc(name),
      components: comps.length > 0 ? comps : null,
      readOnly: false,
      ctag: 1,
      resources: new Map(),
      ...(color === undefined ? {} : { color }),
    });
    return status(201);
  };

  const route = (req: MockRequest): MockResponse => {
    const url = new URL(req.url);
    const extra = EXTRA_HOSTS[url.host];
    if (extra !== undefined) {
      return mock.extraAccess.has(extra)
        ? multistatus([response(url.pathname, "<d:resourcetype><d:collection/></d:resourcetype>")])
        : status(401, { "WWW-Authenticate": `Basic realm="${url.host}", Bearer` });
    }
    const path = decodeURIComponent(url.pathname);
    if (settings.readOnlyPassword && WRITE_METHODS.has(req.method)) return status(403);
    switch (req.method) {
      case "PROPFIND":
        return propfind(path, req);
      case "REPORT":
        return report(path);
      case "GET":
        return get(path);
      case "PUT":
        return put(path, req);
      case "DELETE":
        return del(path, req);
      case "MKCALENDAR":
        return mkcalendar(path, req);
      default:
        return status(405);
    }
  };

  const handle = async (input: MockRequest): Promise<MockResponse> => {
    const req: MockRequest = { ...input, method: input.method.toUpperCase(), headers: lowerHeaders(input.headers) };
    requests.push(req);
    if (settings.delayMs > 0) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, settings.delayMs);
      });
    }
    const failure = failures.shift();
    if (failure === "network") throw mockNetworkError();
    if (typeof failure === "number") return status(failure);
    if (req.headers["authorization"] !== `Basic ${b64(`${username}:${password}`)}`) {
      return status(401, { "WWW-Authenticate": 'Basic realm="caldav.fastmail.com", Bearer' });
    }
    return route(req);
  };

  const mock: MockCalDav = {
    username,
    password,
    principal,
    home,
    collections,
    requests,
    extraAccess: new Set(),
    settings: () => settings,
    configure: (patch) => {
      settings = { ...settings, ...patch };
    },
    seed: (lists) => {
      for (const l of lists) addList(l);
      return mock;
    },
    addList,
    listHref,
    putExternally,
    mutateExternally: (href, fn) => {
      const { col, name } = locate(href);
      const res = col?.resources.get(name);
      if (!res) throw new Error(`No resource ${href}`);
      return putExternally(href.slice(0, href.length - name.length), name, fn(res.ics));
    },
    deleteExternally: (href) => {
      const { col, name } = locate(href);
      if (col?.resources.delete(name) === true) col.ctag += 1;
    },
    getIcs: (href) => {
      const { col, name } = locate(href);
      return col?.resources.get(name)?.ics;
    },
    failNext: (f, times = 1) => {
      failures.push(...Array.from({ length: times }, () => f));
    },
    requestsFor: (method) => requests.filter((r) => r.method === method),
    handle,
    fetch: async (input, init) => {
      const signal = init.signal;
      if (signal?.aborted === true) throw signal.reason;
      const res = await handle({
        method: init.method ?? "GET",
        url: input,
        headers: Object.fromEntries(new Headers(init.headers).entries()),
        body: typeof init.body === "string" ? init.body : "",
      });
      return new Response(res.status === 204 || res.status === 304 ? null : res.body, {
        status: res.status,
        headers: res.headers,
      });
    },
  };
  return mock;
}

/** Builds a minimal VTODO resource for seeding. */
export function vtodo(fields: Readonly<Record<string, string>>, extra = ""): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//test//mock//EN",
    "BEGIN:VTODO",
    ...Object.entries(fields).map(([k, v]) => `${k}:${v}`),
    ...extra.split("\n").filter((l) => l !== ""),
    "END:VTODO",
    "END:VCALENDAR",
  ];
  return `${lines.join("\r\n")}\r\n`;
}
