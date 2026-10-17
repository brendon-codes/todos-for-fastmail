import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getProp, parseIcs } from "../../src/lib/ical/component.ts";
import type { Component } from "../../src/lib/ical/component.ts";
import type { TodoStatus } from "../../src/shared/types.ts";
import { serializeIcs } from "../../src/lib/ical/component.ts";
import {
  applyTodoPatch,
  componentToTodo,
  createTodoIcs,
  findMasterTodo,
  parseTodoResource,
} from "../../src/lib/ical/vtodo.ts";

const FIX = join(import.meta.dir, "../fixtures/ics");
const load = (name: string): string => readFileSync(join(FIX, name), "utf8");
const META = {
  href: "/dav/calendars/user/u/list/x.ics",
  etag: '"1"',
  listHref: "/dav/calendars/user/u/list/",
};
const NOW = Date.parse("2026-10-15T12:34:56Z");

function todoOf(ics: string): Component {
  const t = findMasterTodo(parseIcs(ics));
  if (!t) throw new Error("no todo");
  return t;
}

function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("expected a value");
  return value;
}

const v = (fields: string[]): string =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VTODO", ...fields, "END:VTODO", "END:VCALENDAR", ""].join("\r\n");

describe("componentToTodo", () => {
  test("Apple Reminders fixture", () => {
    const t = parseTodoResource(load("apple-reminders.ics"), META);
    expect(t).toMatchObject({
      uid: "A1B2C3D4-APPLE-0001",
      summary: "Buy milk, eggs; and bread",
      status: "NEEDS-ACTION",
      priority: 1,
      due: { kind: "date", date: "2026-10-20" },
      sortOrder: 802171234,
      recurring: false,
      createdAt: "2026-09-01T12:00:00.000Z",
      modifiedAt: "2026-09-02T08:00:00.000Z",
    });
    expect(t?.description.startsWith("Line one\nLine two")).toBe(true);
    expect(t?.description.includes("folded across")).toBe(true);
  });

  test("Thunderbird fixture with IANA TZID", () => {
    const t = parseTodoResource(load("thunderbird.ics"), META);
    expect(t?.status).toBe("IN-PROCESS");
    expect(t?.percent).toBe(40);
    expect(t?.summary).toBe("Prepare slides für Präsentation");
    expect(t?.due).toEqual({
      kind: "zoned",
      local: "2026-10-16T17:00:00",
      tzid: "Europe/Berlin",
      iso: "2026-10-16T15:00:00.000Z",
    });
    expect(t?.start?.kind).toBe("zoned");
  });

  test("tasks.org fixture: RELATED-TO, CATEGORIES, completion by COMPLETED prop", () => {
    const t = parseTodoResource(load("tasksorg.ics"), META);
    expect(t?.parentUid).toBe("1234567890123456789");
    expect(t?.categories).toEqual(["home", "errands", "weekend"]);
    expect(t?.status).toBe("COMPLETED");
    expect(t?.completedAt).toBe("2026-10-02T08:00:00.000Z");
    expect(t?.priority).toBe(9);
    expect(t?.due).toEqual({ kind: "utc", iso: "2026-10-18T15:00:00.000Z" });
  });

  test("recurring fixture uses the master and flags recurrence", () => {
    const t = parseTodoResource(load("recurring.ics"), META);
    expect(t?.summary).toBe("Take out bins");
    expect(t?.recurring).toBe(true);
  });

  test("bogus TZID becomes floating", () => {
    const t = parseTodoResource(load("bogus-tz.ics"), META);
    expect(t?.due).toEqual({ kind: "floating", local: "2026-10-20T08:30:00" });
    expect(t?.status).toBe("COMPLETED");
    expect(t?.summary).toBe("");
  });

  test.each<[string[], TodoStatus]>([
    [["STATUS:CANCELLED"], "CANCELLED"],
    [["STATUS:bogus"], "NEEDS-ACTION"],
    [["PERCENT-COMPLETE:100"], "COMPLETED"],
    [[], "NEEDS-ACTION"],
  ])("status %p -> %p", (fields, status) => {
    expect(parseTodoResource(v(["UID:x", ...fields]), META)?.status).toBe(status);
  });

  test.each([
    ["PRIORITY:5", 5],
    ["PRIORITY:12", 0],
    ["PRIORITY:abc", 0],
  ])("priority %p", (line, p) => {
    expect(parseTodoResource(v(["UID:x", line]), META)?.priority).toBe(p);
  });

  test("floating DUE and RELATED-TO with other RELTYPE", () => {
    const t = parseTodoResource(v(["UID:x", "DUE:20261020T083000", "RELATED-TO;RELTYPE=SIBLING:y"]), META);
    expect(t?.due).toEqual({ kind: "floating", local: "2026-10-20T08:30:00" });
    expect(t?.parentUid).toBeUndefined();
  });

  test("missing UID falls back to href; non-UTC CREATED is ignored", () => {
    const t = parseTodoResource(
      v(["CREATED:20261001T100000", "LAST-MODIFIED;TZID=Europe/Berlin:20261001T100000"]),
      META,
    );
    expect(t?.uid).toBe(META.href);
    expect(t?.createdAt).toBeUndefined();
    expect(t?.modifiedAt).toBe("2026-10-01T08:00:00.000Z");
  });

  test("no VTODO returns undefined", () => {
    expect(componentToTodo(parseIcs("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n"), META)).toBeUndefined();
  });
});

describe("createTodoIcs", () => {
  test("builds a valid template", () => {
    const ics = createTodoIcs(
      {
        summary: "Call Bob; re: Q4, budget",
        description: "line1\nline2",
        due: { kind: "date", date: "2026-10-20" },
        priority: 1,
      },
      { uid: "uid-1", now: NOW, version: "0.1.0" },
    );
    expect(
      ics.startsWith(
        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//fastmail-todo//To Dos for Fastmail 0.1.0//EN\r\nCALSCALE:GREGORIAN\r\nBEGIN:VTODO\r\n",
      ),
    ).toBe(true);
    expect(ics.endsWith("END:VTODO\r\nEND:VCALENDAR\r\n")).toBe(true);
    expect(ics).toContain("UID:uid-1\r\n");
    expect(ics).toContain("DTSTAMP:20261015T123456Z\r\n");
    expect(ics).toContain("CREATED:20261015T123456Z\r\n");
    expect(ics).toContain("LAST-MODIFIED:20261015T123456Z\r\n");
    expect(ics).toContain("SUMMARY:Call Bob\\; re: Q4\\, budget\r\n");
    expect(ics).toContain("DESCRIPTION:line1\\nline2\r\n");
    expect(ics).toContain("DUE;VALUE=DATE:20261020\r\n");
    expect(ics).toContain("PRIORITY:1\r\n");
    expect(ics).toContain("STATUS:NEEDS-ACTION\r\n");
    const t = parseTodoResource(ics, META);
    expect(t?.summary).toBe("Call Bob; re: Q4, budget");
  });

  test("timed due is written in UTC; minimal draft has no optional props", () => {
    const ics = createTodoIcs(
      {
        summary: "x",
        due: { kind: "zoned", local: "2026-10-20T09:00:00", tzid: "America/Los_Angeles" },
      },
      { uid: "u", now: NOW, version: "1" },
    );
    expect(ics).toContain("DUE:20261020T160000Z\r\n");
    const min = createTodoIcs({ summary: "x" }, { uid: "u", now: NOW, version: "1" });
    expect(min).not.toContain("DESCRIPTION");
    expect(min).not.toContain("DUE");
    expect(min).not.toContain("PRIORITY");
  });
});

describe("applyTodoPatch", () => {
  const base = v([
    "UID:p1",
    "DTSTAMP:20260101T000000Z",
    "SUMMARY:Old",
    "DESCRIPTION:Notes",
    "PRIORITY:5",
    "DTSTART;VALUE=DATE:20261010",
    "DURATION:P1D",
    "SEQUENCE:2",
    "X-CUSTOM;X-P=1:keep",
  ]);

  test("touches only affected props and refreshes stamps", () => {
    const out = applyTodoPatch(base, { summary: "New" }, NOW);
    const t = todoOf(out);
    expect(getProp(t, "SUMMARY")?.value).toBe("New");
    expect(getProp(t, "DESCRIPTION")?.value).toBe("Notes");
    expect(getProp(t, "DTSTAMP")?.value).toBe("20261015T123456Z");
    expect(getProp(t, "LAST-MODIFIED")?.value).toBe("20261015T123456Z");
    expect(getProp(t, "SEQUENCE")?.value).toBe("3");
    expect(getProp(t, "X-CUSTOM")?.params).toEqual([["X-P", ["1"]]]);
    expect(t.props.map((p) => p.name).slice(0, 3)).toEqual(["UID", "DTSTAMP", "SUMMARY"]);
  });

  test("sortOrder writes X-APPLE-SORT-ORDER as an integer", () => {
    const first = applyTodoPatch(base, { sortOrder: 1500 }, NOW);
    const t = todoOf(first);
    expect(getProp(t, "X-APPLE-SORT-ORDER")?.value).toBe("1500");
    expect(getProp(t, "SUMMARY")?.value).toBe("Old");
    const moved = todoOf(applyTodoPatch(first, { sortOrder: -3 }, NOW));
    expect(moved.props.filter((p) => p.name === "X-APPLE-SORT-ORDER").map((p) => p.value)).toEqual(["-3"]);
  });

  test("does not add SEQUENCE when absent", () => {
    const out = applyTodoPatch(v(["UID:x"]), { summary: "a" }, NOW);
    expect(getProp(todoOf(out), "SEQUENCE")).toBeUndefined();
  });

  test("bad SEQUENCE resets to 1", () => {
    const out = applyTodoPatch(v(["UID:x", "SEQUENCE:abc"]), { summary: "a" }, NOW);
    expect(getProp(todoOf(out), "SEQUENCE")?.value).toBe("1");
  });

  test("complete and uncomplete", () => {
    const done = applyTodoPatch(base, { completed: true }, NOW);
    const t = todoOf(done);
    expect(getProp(t, "STATUS")?.value).toBe("COMPLETED");
    expect(getProp(t, "COMPLETED")?.value).toBe("20261015T123456Z");
    expect(getProp(t, "PERCENT-COMPLETE")?.value).toBe("100");
    const undone = todoOf(applyTodoPatch(done, { completed: false }, NOW));
    expect(getProp(undone, "STATUS")?.value).toBe("NEEDS-ACTION");
    expect(getProp(undone, "COMPLETED")).toBeUndefined();
    expect(getProp(undone, "PERCENT-COMPLETE")).toBeUndefined();
  });

  test("empty description, null due and priority 0 remove props", () => {
    const withDue = applyTodoPatch(base, { due: { kind: "date", date: "2026-10-12" } }, NOW);
    const t1 = todoOf(withDue);
    expect(getProp(t1, "DUE")?.value).toBe("20261012");
    expect(getProp(t1, "DURATION")).toBeUndefined();
    const t2 = todoOf(applyTodoPatch(withDue, { description: "", due: null, priority: 0 }, NOW));
    expect(getProp(t2, "DESCRIPTION")).toBeUndefined();
    expect(getProp(t2, "DUE")).toBeUndefined();
    expect(getProp(t2, "PRIORITY")).toBeUndefined();
  });

  test("timed due becomes UTC; description is escaped", () => {
    const t = todoOf(
      applyTodoPatch(base, { due: { kind: "utc", iso: "2026-10-20T08:00:00.000Z" }, description: "a;b" }, NOW),
    );
    expect(getProp(t, "DUE")?.value).toBe("20261020T080000Z");
    expect(getProp(t, "DESCRIPTION")?.value).toBe("a\\;b");
  });

  test("rejects DUE before DTSTART", () => {
    expect(() => applyTodoPatch(base, { due: { kind: "date", date: "2026-10-01" } }, NOW)).toThrow("before the start");
    expect(() =>
      applyTodoPatch(
        v(["UID:x", "DTSTART:20261010T100000Z"]),
        { due: { kind: "utc", iso: "2026-10-10T09:00:00.000Z" } },
        NOW,
      ),
    ).toThrow("before the start");
  });

  test("same-day date due with date start is allowed", () => {
    expect(() => applyTodoPatch(base, { due: { kind: "date", date: "2026-10-10" } }, NOW)).not.toThrow();
  });

  test("throws without a VTODO", () => {
    expect(() => applyTodoPatch("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n", {}, NOW)).toThrow("no VTODO");
  });

  test("patching the recurring master leaves overrides untouched", () => {
    const out = applyTodoPatch(load("recurring.ics"), { summary: "Bins" }, NOW);
    const cal = parseIcs(out);
    expect(cal.children).toHaveLength(2);
    expect(getProp(must(cal.children[0]), "SUMMARY")?.value).toBe("Bins");
    expect(getProp(must(cal.children[1]), "SUMMARY")?.value).toBe("Take out bins (moved)");
  });
});

describe("round-trip preservation", () => {
  test.each(["apple-reminders.ics", "thunderbird.ics", "tasksorg.ics", "recurring.ics", "bogus-tz.ics"])(
    "%p parse(serialize(parse(x))) equals parse(x)",
    (name) => {
      const parsed = parseIcs(load(name));
      expect(parseIcs(serializeIcs(parsed))).toEqual(parsed);
    },
  );

  test("unknown props, params, VALARM and VTIMEZONE survive an edit", () => {
    const src = load("apple-reminders.ics");
    const before = parseIcs(src);
    const after = parseIcs(applyTodoPatch(src, { summary: "Changed", completed: true }, NOW));
    const tb = must(findMasterTodo(before));
    const ta = must(findMasterTodo(after));
    expect(ta.children).toEqual(tb.children);
    for (const name of ["X-APPLE-SORT-ORDER", "X-APPLE-EMAIL-ID", "UID", "CREATED", "DUE", "PRIORITY"]) {
      expect(getProp(ta, name)).toEqual(getProp(tb, name));
    }
    const tbz = parseIcs(load("thunderbird.ics"));
    const taz = parseIcs(applyTodoPatch(load("thunderbird.ics"), { priority: 1 }, NOW));
    expect(taz.children[0]).toEqual(tbz.children[0]);
    expect(getProp(must(findMasterTodo(taz)), "X-MOZ-GENERATION")?.value).toBe("4");
  });
});
