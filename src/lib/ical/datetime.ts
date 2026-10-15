import type { DateValue } from "../../shared/types.ts";
import { getParam } from "./lines.ts";
import type { Prop } from "./lines.ts";

export interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();

function dtf(timeZone: string): Intl.DateTimeFormat {
  let f = dtfCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    dtfCache.set(timeZone, f);
  }
  return f;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    dtf(tz);
    return true;
  } catch {
    return false;
  }
}

export function partsInZone(ms: number, timeZone: string): ZonedParts {
  const out: Record<string, number> = {};
  for (const p of dtf(timeZone).formatToParts(new Date(ms))) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return {
    year: out["year"] ?? 0,
    month: out["month"] ?? 0,
    day: out["day"] ?? 0,
    hour: out["hour"] ?? 0,
    minute: out["minute"] ?? 0,
    second: out["second"] ?? 0,
  };
}

function offsetAt(ms: number, timeZone: string): number {
  const p = partsInZone(ms, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ms / 1000) * 1000;
}

const LOCAL_RE = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/u;

function localToUtcFields(local: string): number {
  const m = LOCAL_RE.exec(local);
  if (!m) throw new RangeError(`Bad local date-time: ${local}`);
  return Date.UTC(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4] ?? 0),
    Number(m[5] ?? 0),
    Number(m[6] ?? 0),
  );
}

/** Instant (ms) of a wall-clock time `YYYY-MM-DD[THH:mm[:ss]]` in an IANA zone. */
export function zonedToInstant(local: string, timeZone: string): number {
  const guess = localToUtcFields(local);
  const first = guess - offsetAt(guess, timeZone);
  const second = guess - offsetAt(first, timeZone);
  return second;
}

const pad = (n: number, w = 2): string => String(n).padStart(w, "0");

/** `YYYYMMDDTHHMMSSZ` */
export function formatUtc(d: Date | number): string {
  const x = typeof d === "number" ? new Date(d) : d;
  return (
    `${pad(x.getUTCFullYear(), 4)}${pad(x.getUTCMonth() + 1)}${pad(x.getUTCDate())}` +
    `T${pad(x.getUTCHours())}${pad(x.getUTCMinutes())}${pad(x.getUTCSeconds())}Z`
  );
}

/** Parses an iCal UTC stamp (`YYYYMMDDTHHMMSSZ`) to ISO, or undefined. */
export function utcStampToIso(v: string): string | undefined {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/u.exec(v.trim());
  if (!m) return undefined;
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.000Z`;
}

export function parseDateValue(p: Prop): DateValue | undefined {
  const v = p.value.trim();
  const valueType = getParam(p, "VALUE")?.toUpperCase();
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/u.exec(v);
  if (dateOnly && (valueType === "DATE" || valueType === undefined)) {
    return { kind: "date", date: `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}` };
  }
  const iso = utcStampToIso(v);
  if (iso !== undefined) return { kind: "utc", iso };
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/u.exec(v);
  if (!m) return undefined;
  const local = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
  const tzid = getParam(p, "TZID");
  if (tzid !== undefined && isValidTimeZone(tzid)) {
    return { kind: "zoned", local, tzid, iso: new Date(zonedToInstant(local, tzid)).toISOString() };
  }
  return { kind: "floating", local };
}

function compactLocal(local: string): string {
  return local.replaceAll(/[-:]/gu, "");
}

export function dateValueToProp(name: string, dv: DateValue): Prop {
  switch (dv.kind) {
    case "date":
      return { name, params: [["VALUE", ["DATE"]]], value: dv.date.replaceAll("-", "") };
    case "utc":
      return { name, params: [], value: formatUtc(new Date(dv.iso)) };
    case "floating":
      return { name, params: [], value: compactLocal(dv.local) };
    case "zoned":
      return { name, params: [["TZID", [dv.tzid]]], value: compactLocal(dv.local) };
  }
}

/** YYYY-MM-DD of an instant in a zone. */
export function dateKeyInZone(ms: number, timeZone: string): string {
  const p = partsInZone(ms, timeZone);
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)}`;
}

/**
 * Instant (ms) used to order and classify a DateValue in the viewer's zone.
 * Date-only and floating values are interpreted in `timeZone`.
 */
export function dateValueInstant(dv: DateValue, timeZone: string): number {
  switch (dv.kind) {
    case "date":
      return zonedToInstant(`${dv.date}T23:59:59`, timeZone);
    case "utc":
      return Date.parse(dv.iso);
    case "floating":
      return zonedToInstant(dv.local, timeZone);
    case "zoned":
      if (dv.iso !== undefined) return Date.parse(dv.iso);
      return zonedToInstant(dv.local, isValidTimeZone(dv.tzid) ? dv.tzid : timeZone);
  }
}

/** Calendar date (YYYY-MM-DD) a DateValue falls on in the viewer's zone. */
export function dateValueDateKey(dv: DateValue, timeZone: string): string {
  if (dv.kind === "date") return dv.date;
  if (dv.kind === "floating") return dv.local.slice(0, 10);
  return dateKeyInZone(dateValueInstant(dv, timeZone), timeZone);
}

export function hasTime(dv: DateValue): boolean {
  return dv.kind !== "date";
}
