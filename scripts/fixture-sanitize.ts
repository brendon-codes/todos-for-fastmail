/**
 * Sanitizes real CalDAV responses captured by `scripts/capture-fixtures.ts` so they can be
 * committed as test fixtures. Rule-based (allowlists), followed by a leak check that fails closed.
 */
import { parseLine, serializeLine } from "../src/lib/ical/lines.ts";
import type { Param, Prop } from "../src/lib/ical/lines.ts";

export const FIXTURE_USER = "user@example.test";
const SAFE_DOMAIN = "example.test";

/** Properties whose values are not personal and are kept verbatim (UIDs still get emails scrubbed). */
const KEEP_VALUE: ReadonlySet<string> = new Set([
  "BEGIN",
  "END",
  "VERSION",
  "PRODID",
  "CALSCALE",
  "METHOD",
  "UID",
  "DTSTAMP",
  "CREATED",
  "LAST-MODIFIED",
  "DTSTART",
  "DUE",
  "DURATION",
  "COMPLETED",
  "STATUS",
  "PRIORITY",
  "PERCENT-COMPLETE",
  "SEQUENCE",
  "RRULE",
  "RDATE",
  "EXDATE",
  "RECURRENCE-ID",
  "CLASS",
  "TRANSP",
  "TZID",
  "TZOFFSETFROM",
  "TZOFFSETTO",
  "TZNAME",
  "X-LIC-LOCATION",
  "ACTION",
  "TRIGGER",
  "REPEAT",
  "ACKNOWLEDGED",
  "RELATED-TO",
  "ORGANIZER",
  "ATTENDEE",
  "X-APPLE-SORT-ORDER",
  "X-MOZ-GENERATION",
  "X-MOZ-LASTACK",
]);

/** Free-text properties replaced with neutral placeholders. */
const TEXT_PROPS: ReadonlySet<string> = new Set(["SUMMARY", "DESCRIPTION", "LOCATION", "COMMENT", "CONTACT"]);

/** Parameters whose values are kept; any other parameter value becomes `redacted`. */
const KEEP_PARAMS: ReadonlySet<string> = new Set([
  "TZID",
  "VALUE",
  "RELTYPE",
  "RELATED",
  "ENCODING",
  "FMTTYPE",
  "LANGUAGE",
  "ROLE",
  "PARTSTAT",
  "RSVP",
  "CUTYPE",
  "RANGE",
]);

/** Email-like strings, raw or with `@` URL-encoded (hrefs). UIDs such as `x@host` match too. */
const EMAIL_RE = /(?:[A-Za-z0-9._+-]|%[0-9A-F]{2})+(?:@|%40)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/giu;
/** A collection segment below a calendar home, which some clients derive from the list name. */
const COLLECTION_RE = /(\/dav\/calendars\/user\/[^/<>"\s]+\/)([^/<>"\s]+)\//gu;
const KEEP_COLLECTIONS: ReadonlySet<string> = new Set(["inbox", "outbox"]);
const MIN_SECRET_LENGTH = 5;
const PLACEHOLDER_RE =
  /^(?:(?:List|To-do|Notes line|Category|Resource) \d+|Reminder|Location|Comment|Contact|redacted)$/u;
const CDATA_RE = /^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/u;

const ENTITIES: ReadonlyMap<string, string> = new Map([
  ["lt", "<"],
  ["gt", ">"],
  ["amp", "&"],
  ["quot", '"'],
  ["apos", "'"],
]);

export function xmlUnescape(s: string): string {
  return s.replaceAll(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/giu, (m, e: string) => {
    if (e.startsWith("#x") || e.startsWith("#X")) return String.fromCodePoint(Number.parseInt(e.slice(2), 16));
    if (e.startsWith("#")) return String.fromCodePoint(Number(e.slice(1)));
    return ENTITIES.get(e.toLowerCase()) ?? m;
  });
}

/** Element text by local name, for any (or no) namespace prefix. Groups: prefix, attributes, content. */
function elementRe(local: string): RegExp {
  return new RegExp(`<((?:[\\w.-]+:)?)${local}(\\s[^>]*)?>([\\s\\S]*?)</\\1${local}>`, "gu");
}

/** The calendar-data payloads of a multistatus body, unescaped. */
export function extractCalendarData(xml: string): readonly string[] {
  return [...xml.matchAll(elementRe("calendar-data"))].map((m) => {
    const inner = m[3] ?? "";
    const cdata = CDATA_RE.exec(inner);
    return cdata ? (cdata[1] ?? "") : xmlUnescape(inner);
  });
}

function decodeLoose(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s.replaceAll(/%40/giu, "@");
  }
}

interface LineGroup {
  /** The physical lines, folding included. */
  readonly raw: string;
  /** The unfolded content line. */
  readonly logical: string;
}

function groupLines(src: string, eol: string): readonly LineGroup[] {
  const groups: LineGroup[] = [];
  for (const line of src.split(/\r\n|\n|\r/u)) {
    const last = groups.at(-1);
    if (last && (line.startsWith(" ") || line.startsWith("\t"))) {
      groups[groups.length - 1] = { raw: last.raw + eol + line, logical: last.logical + line.slice(1) };
    } else if (line !== "") {
      groups.push({ raw: line, logical: line });
    }
  }
  return groups;
}

function textPlaceholder(name: string, value: string, comp: string | undefined, todoNumber: number): string {
  if (comp === "VALARM") return "Reminder";
  if (name === "SUMMARY") return `To-do ${String(todoNumber)}`;
  if (name === "DESCRIPTION") {
    const lines = value.split(/\\n/iu).length;
    return Array.from({ length: lines }, (_, i) => `Notes line ${String(i + 1)}`).join("\\n");
  }
  return name.charAt(0) + name.slice(1).toLowerCase();
}

function sameProp(a: Prop, b: Prop): boolean {
  return a.value === b.value && a.params.every(([, vs], i) => vs.join() === b.params[i]?.[1].join());
}

export interface FixtureSanitizer {
  /** Sanitizes one iCalendar document, keeping unchanged lines (and their folding) verbatim. */
  readonly ics: (src: string) => string;
  /** Sanitizes a multistatus body: calendar-data, display names, email addresses, collection names. */
  readonly xml: (body: string) => string;
  /**
   * Categories (never values) of known secrets that still appear in `output`. Free text is
   * searched outside hrefs and PRODID values, where a list or to-do name can match by chance.
   */
  readonly leaks: (output: string) => readonly string[];
}

/**
 * One sanitizer per capture run, so that every file maps the same address, collection and
 * to-do to the same placeholder, and the leak check knows every value it replaced.
 */
export function createFixtureSanitizer(username: string, password: string): FixtureSanitizer {
  const user = username.toLowerCase();
  const emails = new Map<string, string>();
  const collections = new Map<string, string>();
  const secrets = new Map<string, string>();
  let others = 0;
  let lists = 0;
  let todos = 0;

  const remember = (category: string, value: string): void => {
    const v = value.trim();
    if (v.length >= MIN_SECRET_LENGTH && !PLACEHOLDER_RE.test(v)) secrets.set(v, category);
  };

  const email = (match: string): string => {
    // A resource name `<uid>.ics` must map like the bare UID inside the resource.
    const suffix = /\.ics$/iu.exec(match)?.[0] ?? "";
    const found = match.slice(0, match.length - suffix.length);
    const key = decodeLoose(found).toLowerCase();
    if (key.endsWith(`@${SAFE_DOMAIN}`)) return match;
    const out = emails.get(key) ?? (key === user ? FIXTURE_USER : `other-${String(++others)}@${SAFE_DOMAIN}`);
    emails.set(key, out);
    return (found.includes("@") ? out : out.replace("@", "%40")) + suffix;
  };

  const scrubEmails = (s: string): string => s.replaceAll(EMAIL_RE, email);

  const collection = (segment: string): string => {
    if (KEEP_COLLECTIONS.has(segment)) return segment;
    const out = collections.get(segment) ?? `collection-${String(collections.size + 1)}`;
    collections.set(segment, out);
    return out;
  };

  const sanitizeParam = ([name, values]: Param): Param => {
    if (KEEP_PARAMS.has(name)) return [name, values.map((v) => scrubEmails(v))];
    for (const v of values) remember(`parameter ${name}`, v);
    return [name, values.map(() => "redacted")];
  };

  const sanitizeValue = (p: Prop, comp: string | undefined): string => {
    if (KEEP_VALUE.has(p.name)) return scrubEmails(p.value);
    if (TEXT_PROPS.has(p.name)) {
      remember(`property ${p.name}`, p.value);
      return textPlaceholder(p.name, p.value, comp, todos);
    }
    if (p.name === "CATEGORIES" || p.name === "RESOURCES") {
      const items = p.value.split(",");
      for (const v of items) remember(`property ${p.name}`, v);
      const label = p.name === "CATEGORIES" ? "Category" : "Resource";
      return items.map((_, i) => `${label} ${String(i + 1)}`).join(",");
    }
    remember(`property ${p.name}`, p.value);
    return "redacted";
  };

  const parseOrUndefined = (logical: string): Prop | undefined => {
    try {
      return parseLine(logical);
    } catch {
      return undefined;
    }
  };

  const ics = (src: string): string => {
    const eol = src.includes("\r\n") ? "\r\n" : "\n";
    const stack: string[] = [];
    const out = groupLines(src, eol).map((g) => {
      const p = parseOrUndefined(g.logical);
      if (p === undefined) {
        remember("unparseable line", g.logical);
        return "X-FMT-UNPARSEABLE:redacted";
      }
      if (p.name === "BEGIN") {
        stack.push(p.value.toUpperCase());
        if (p.value.toUpperCase() === "VTODO") todos++;
      }
      const clean: Prop = { name: p.name, params: p.params.map(sanitizeParam), value: sanitizeValue(p, stack.at(-1)) };
      if (p.name === "END") stack.pop();
      return sameProp(clean, p) ? g.raw : serializeLine(clean).replaceAll("\r\n", eol);
    });
    return out.join(eol) + (/\r?\n$/u.test(src) ? eol : "");
  };

  const calendarData = (prefix: string, attrs: string, inner: string): string => {
    const open = `<${prefix}calendar-data${attrs}>`;
    const close = `</${prefix}calendar-data>`;
    const cdata = CDATA_RE.exec(inner);
    if (cdata) return `${open}<![CDATA[${ics(cdata[1] ?? "").replaceAll("]]>", "]]]]><![CDATA[>")}]]>${close}`;
    const escaped = ics(xmlUnescape(inner)).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const crAsEntity = /&#(?:13|x0*d);/iu.test(inner);
    return `${open}${crAsEntity ? escaped.replaceAll("\r", "&#13;") : escaped}${close}`;
  };

  const displayName = (prefix: string, attrs: string, inner: string): string => {
    remember("display name", xmlUnescape(inner));
    lists++;
    return `<${prefix}displayname${attrs}>List ${String(lists)}</${prefix}displayname>`;
  };

  /** Applies `fn` to every element `local`, in document order, with its prefix, attributes and content. */
  const mapElements = (body: string, local: string, fn: (prefix: string, attrs: string, inner: string) => string) =>
    body.replaceAll(elementRe(local), (_m, prefix: string, attrs: string | undefined, inner: string) =>
      fn(prefix, attrs ?? "", inner),
    );

  const xml = (body: string): string => {
    const withIcs = mapElements(body, "calendar-data", calendarData);
    const withNames = mapElements(withIcs, "displayname", displayName);
    return scrubEmails(withNames).replaceAll(
      COLLECTION_RE,
      (_m, home: string, segment: string) => `${home}${collection(segment)}/`,
    );
  };

  const leaks = (output: string): readonly string[] => {
    const flat = xmlUnescape(output).replaceAll(/\r?\n[ \t]/gu, "");
    const lower = flat.toLowerCase();
    const local = user.split("@")[0] ?? "";
    const text = flat.replaceAll(elementRe("href"), "").replaceAll(/^PRODID[;:].*$/gmu, "");
    const foreignEmail = [...flat.matchAll(EMAIL_RE)].some(
      (m) => !decodeLoose(m[0]).toLowerCase().includes(`@${SAFE_DOMAIN}`),
    );
    const checks: ReadonlyArray<readonly [string, boolean]> = [
      ["username", lower.includes(user) || lower.includes(encodeURIComponent(user).toLowerCase())],
      ["username local part", local.length >= MIN_SECRET_LENGTH && lower.includes(local)],
      ["password", password !== "" && flat.includes(password)],
      ["email address", foreignEmail],
      ...[...secrets].map(([secret, category]): readonly [string, boolean] => [category, text.includes(secret)]),
    ];
    return [...new Set(checks.filter(([, hit]) => hit).map(([category]) => category))];
  };

  return { ics, xml, leaks };
}
