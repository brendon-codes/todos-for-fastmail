import { describe, expect, test } from "bun:test";
import { groupTodos, isDone, sectionFor } from "../../src/lib/todos/grouping.ts";
import { dayDiff, dueLabel, isOverdue, priorityLevel, syncedLabel } from "../../src/lib/todos/labels.ts";
import type { DateValue, Todo } from "../../src/shared/types.ts";

let n = 0;
function todo(p: Partial<Todo>): Todo {
  n += 1;
  return {
    href: `/l/${n}.ics`,
    etag: `"${n}"`,
    listHref: "/l/",
    uid: `u${n}`,
    summary: `T${n}`,
    description: "",
    priority: 0,
    status: "NEEDS-ACTION",
    categories: [],
    recurring: false,
    ...p,
  };
}

const date = (d: string): DateValue => ({ kind: "date", date: d });
const utc = (iso: string): DateValue => ({ kind: "utc", iso });

describe("sectionFor", () => {
  const tz = "America/Los_Angeles";
  // 2026-10-15 23:30 in Los Angeles.
  const now = Date.parse("2026-10-16T06:30:00Z");

  test("classifies by due date in the viewer zone", () => {
    expect(sectionFor(todo({ due: date("2026-10-14") }), now, tz)).toBe("overdue");
    expect(sectionFor(todo({ due: date("2026-10-15") }), now, tz)).toBe("today");
    expect(sectionFor(todo({ due: date("2026-10-16") }), now, tz)).toBe("upcoming");
    expect(sectionFor(todo({}), now, tz)).toBe("nodue");
    expect(sectionFor(todo({ status: "CANCELLED", due: date("2026-10-01") }), now, tz)).toBe("completed");
    // 23:45 today local is still upcoming-today; 23:00 has passed.
    expect(sectionFor(todo({ due: utc("2026-10-16T06:45:00.000Z") }), now, tz)).toBe("today");
    expect(sectionFor(todo({ due: utc("2026-10-16T06:00:00.000Z") }), now, tz)).toBe("overdue");
  });

  test("Auckland midnight boundary", () => {
    const akl = "Pacific/Auckland";
    // 2026-10-16 00:10 in Auckland (NZDT, UTC+13).
    const t = Date.parse("2026-10-15T11:10:00Z");
    expect(sectionFor(todo({ due: date("2026-10-15") }), t, akl)).toBe("overdue");
    expect(sectionFor(todo({ due: date("2026-10-16") }), t, akl)).toBe("today");
  });

  test("isDone", () => {
    expect(isDone(todo({ status: "COMPLETED" }))).toBe(true);
    expect(isDone(todo({ status: "IN-PROCESS" }))).toBe(false);
  });
});

describe("groupTodos", () => {
  const tz = "UTC";
  const now = Date.parse("2026-10-15T12:00:00Z");

  test("orders by due, then priority (0 last), then createdAt", () => {
    const a = todo({ summary: "a", due: date("2026-10-20"), priority: 0 });
    const b = todo({ summary: "b", due: date("2026-10-20"), priority: 9 });
    const c = todo({ summary: "c", due: date("2026-10-20"), priority: 1 });
    const d = todo({ summary: "d", due: date("2026-10-18") });
    const e = todo({
      summary: "e",
      due: date("2026-10-20"),
      priority: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    const f = todo({ summary: "f", due: utc("2026-10-20T10:00:00.000Z") });
    const sections = groupTodos([a, b, c, d, e, f], now, tz);
    const upcoming = sections.find((s) => s.id === "upcoming");
    expect(upcoming?.rows.map((r) => r.todo.summary)).toEqual(["d", "f", "c", "e", "b", "a"]);
    expect(sections.map((s) => s.id)).toEqual(["overdue", "today", "upcoming", "nodue", "completed"]);
  });

  test("ties fall back to summary; completed sorts by completedAt desc", () => {
    const x = todo({ summary: "y", createdAt: "2026-01-01" });
    const y = todo({ summary: "x", createdAt: "2026-01-01" });
    const c1 = todo({
      summary: "c1",
      status: "COMPLETED",
      completedAt: "2026-10-01T00:00:00.000Z",
    });
    const c2 = todo({
      summary: "c2",
      status: "COMPLETED",
      completedAt: "2026-10-02T00:00:00.000Z",
    });
    const c3 = todo({ summary: "c3", status: "COMPLETED" });
    const c4 = todo({ summary: "c0", status: "COMPLETED" });
    const s = groupTodos([x, y, c1, c2, c3, c4], now, tz);
    expect(s.find((q) => q.id === "nodue")?.rows.map((r) => r.todo.summary)).toEqual(["x", "y"]);
    expect(s.find((q) => q.id === "completed")?.rows.map((r) => r.todo.summary)).toEqual(["c2", "c1", "c0", "c3"]);
  });

  test("manual sort order comes first and wins over due and priority", () => {
    const a = todo({ summary: "a", due: date("2026-10-18"), priority: 1 });
    const b = todo({ summary: "b", due: date("2026-10-25"), sortOrder: 2000 });
    const c = todo({ summary: "c", due: date("2026-10-30"), sortOrder: -5 });
    const d = todo({ summary: "d", due: date("2026-10-17") });
    const e = todo({ summary: "e", due: date("2026-10-20"), sortOrder: 2000, priority: 1 });
    const s = groupTodos([a, b, c, d, e], now, tz);
    expect(s.find((q) => q.id === "upcoming")?.rows.map((r) => r.todo.summary)).toEqual(["c", "e", "b", "d", "a"]);
  });

  test("children follow parents in the same section; orphans and cycles are top-level", () => {
    const p = todo({ uid: "P", summary: "parent" });
    const c = todo({ uid: "C", summary: "child", parentUid: "P" });
    const g = todo({ uid: "G", summary: "grandchild", parentUid: "C" });
    const o = todo({ uid: "O", summary: "orphan", parentUid: "missing" });
    const done = todo({ uid: "D", summary: "done child", parentUid: "P", status: "COMPLETED" });
    const cy1 = todo({ uid: "X1", summary: "cy1", parentUid: "X2" });
    const cy2 = todo({ uid: "X2", summary: "cy2", parentUid: "X1" });
    const self = todo({ uid: "S", summary: "self", parentUid: "S" });
    const s = groupTodos([g, c, p, o, done, cy1, cy2, self], now, tz);
    const rows = s.find((q) => q.id === "nodue")?.rows ?? [];
    const byName = Object.fromEntries(rows.map((r) => [r.todo.summary, r.depth]));
    expect(byName).toMatchObject({ parent: 0, child: 1, grandchild: 2, orphan: 0, self: 0 });
    expect(rows.findIndex((r) => r.todo.summary === "child")).toBe(
      rows.findIndex((r) => r.todo.summary === "parent") + 1,
    );
    expect(rows).toHaveLength(7);
    expect(s.find((q) => q.id === "completed")?.rows[0]?.depth).toBe(0);
    expect(s.find((q) => q.id === "nodue")?.count).toBe(7);
  });
});

describe("labels", () => {
  const tz = "America/Los_Angeles";
  const now = Date.parse("2026-10-15T19:00:00Z"); // Thu 12:00 in LA

  test.each([
    ["2026-10-15", "Today", false],
    ["2026-10-16", "Tomorrow", false],
    ["2026-10-14", "Yesterday", true],
    ["2026-10-19", "Monday", false],
    ["2026-11-03", "Nov 3", false],
    ["2027-01-05", "Jan 5, 2027", false],
    ["2026-10-01", "Oct 1", true],
  ])("date %p -> %p", (d, text, overdue) => {
    expect(dueLabel(date(d), now, tz, "en-US")).toEqual({ text, overdue });
  });

  test("timed labels include the local time", () => {
    expect(dueLabel(utc("2026-10-15T22:30:00.000Z"), now, tz, "en-US")).toEqual({
      text: "Today, 3:30 PM",
      overdue: false,
    });
    expect(dueLabel(utc("2026-10-15T15:00:00.000Z"), now, tz, "en-US").overdue).toBe(true);
    // Across DST change in LA on 2026-11-01.
    expect(dueLabel(utc("2026-11-02T17:00:00.000Z"), now, tz, "en-US").text).toBe("Nov 2, 9:00 AM");
  });

  test("helpers", () => {
    expect(dayDiff("2026-10-31", "2026-11-02")).toBe(2);
    expect(isOverdue(date("2026-10-15"), now, tz)).toBe(false);
    expect(priorityLevel(0)).toBe("none");
    expect(priorityLevel(3)).toBe("high");
    expect(priorityLevel(5)).toBe("medium");
    expect(priorityLevel(7)).toBe("low");
    const t0 = 1_000_000;
    expect(syncedLabel(t0, t0 + 10_000)).toBe("Synced just now");
    expect(syncedLabel(t0, t0 + 5 * 60_000)).toBe("Synced 5 min ago");
    expect(syncedLabel(t0, t0 + 3 * 3_600_000)).toBe("Synced 3 h ago");
    expect(syncedLabel(t0, t0 + 50 * 3_600_000)).toBe("Synced 2 d ago");
    expect(syncedLabel(t0 + 5, t0)).toBe("Synced just now");
  });
});
