import { describe, expect, test } from "bun:test";
import {
  dateKeyInZone,
  dateValueDateKey,
  dateValueInstant,
  dateValueToProp,
  formatUtc,
  isValidTimeZone,
  parseDateValue,
  utcStampToIso,
  zonedToInstant,
} from "../../src/lib/ical/datetime.ts";
import { parseLine } from "../../src/lib/ical/lines.ts";

describe("datetime", () => {
  test("formatUtc and utcStampToIso", () => {
    expect(formatUtc(Date.parse("2026-01-02T03:04:05Z"))).toBe("20260102T030405Z");
    expect(formatUtc(new Date("2026-01-02T03:04:05Z"))).toBe("20260102T030405Z");
    expect(utcStampToIso("20260102T030405Z")).toBe("2026-01-02T03:04:05.000Z");
    expect(utcStampToIso("20260102")).toBeUndefined();
  });

  test("isValidTimeZone", () => {
    expect(isValidTimeZone("Pacific/Auckland")).toBe(true);
    expect(isValidTimeZone("Nope/Zone")).toBe(false);
  });

  test("zonedToInstant across DST", () => {
    // Los Angeles: PDT (UTC-7) before 2026-11-01, PST (UTC-8) after.
    expect(new Date(zonedToInstant("2026-10-31T12:00:00", "America/Los_Angeles")).toISOString()).toBe(
      "2026-10-31T19:00:00.000Z",
    );
    expect(new Date(zonedToInstant("2026-11-02T12:00:00", "America/Los_Angeles")).toISOString()).toBe(
      "2026-11-02T20:00:00.000Z",
    );
    // Auckland: NZDT (UTC+13) in October.
    expect(new Date(zonedToInstant("2026-10-15T00:30:00", "Pacific/Auckland")).toISOString()).toBe(
      "2026-10-14T11:30:00.000Z",
    );
    expect(() => zonedToInstant("bad", "UTC")).toThrow();
  });

  test("parseDateValue variants", () => {
    expect(parseDateValue(parseLine("DUE;VALUE=DATE:20261020"))).toEqual({
      kind: "date",
      date: "2026-10-20",
    });
    expect(parseDateValue(parseLine("DUE:20261020"))).toEqual({ kind: "date", date: "2026-10-20" });
    expect(parseDateValue(parseLine("DUE:20261020T080000Z"))).toEqual({
      kind: "utc",
      iso: "2026-10-20T08:00:00.000Z",
    });
    expect(parseDateValue(parseLine("DUE:20261020T080000"))).toEqual({
      kind: "floating",
      local: "2026-10-20T08:00:00",
    });
    expect(parseDateValue(parseLine("DUE;TZID=Bogus:20261020T080000"))).toEqual({
      kind: "floating",
      local: "2026-10-20T08:00:00",
    });
    expect(parseDateValue(parseLine("DUE:garbage"))).toBeUndefined();
  });

  test("dateValueToProp variants", () => {
    expect(dateValueToProp("DUE", { kind: "date", date: "2026-10-20" })).toEqual({
      name: "DUE",
      params: [["VALUE", ["DATE"]]],
      value: "20261020",
    });
    expect(dateValueToProp("DUE", { kind: "utc", iso: "2026-10-20T08:00:00.000Z" }).value).toBe("20261020T080000Z");
    expect(dateValueToProp("DUE", { kind: "floating", local: "2026-10-20T08:00:00" }).value).toBe("20261020T080000");
    expect(dateValueToProp("DUE", { kind: "zoned", local: "2026-10-20T08:00:00", tzid: "Europe/Paris" })).toEqual({
      name: "DUE",
      params: [["TZID", ["Europe/Paris"]]],
      value: "20261020T080000",
    });
  });

  test("dateValueInstant / dateValueDateKey", () => {
    const tz = "Pacific/Auckland";
    expect(dateValueDateKey({ kind: "date", date: "2026-10-20" }, tz)).toBe("2026-10-20");
    expect(dateValueDateKey({ kind: "floating", local: "2026-10-20T23:00:00" }, tz)).toBe("2026-10-20");
    // 2026-10-20T12:00Z is 2026-10-21 01:00 in Auckland.
    expect(dateValueDateKey({ kind: "utc", iso: "2026-10-20T12:00:00.000Z" }, tz)).toBe("2026-10-21");
    expect(dateValueInstant({ kind: "zoned", local: "2026-10-20T08:00:00", tzid: "UTC" }, tz)).toBe(
      Date.parse("2026-10-20T08:00:00Z"),
    );
    expect(dateValueInstant({ kind: "zoned", local: "2026-10-20T08:00:00", tzid: "Bogus" }, tz)).toBe(
      zonedToInstant("2026-10-20T08:00:00", tz),
    );
    expect(dateValueInstant({ kind: "zoned", local: "x", tzid: "UTC", iso: "2026-10-20T08:00:00.000Z" }, tz)).toBe(
      Date.parse("2026-10-20T08:00:00Z"),
    );
    expect(dateKeyInZone(Date.parse("2026-10-20T12:00:00Z"), "America/Los_Angeles")).toBe("2026-10-20");
  });
});
