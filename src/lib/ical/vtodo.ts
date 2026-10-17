import { appFailure } from "../../shared/result.ts";
import type { DateValue, Todo, TodoDraft, TodoPatch, TodoStatus } from "../../shared/types.ts";
import { getProp, getProps, parseIcs, removeProps, serializeIcs, setProp, updateChild } from "./component.ts";
import type { Component } from "./component.ts";
import { dateValueInstant, dateValueToProp, formatUtc, parseDateValue, utcStampToIso } from "./datetime.ts";
import { escapeText, getParam, splitTextList, unescapeText } from "./lines.ts";
import type { Prop } from "./lines.ts";

export interface ResourceMeta {
  readonly href: string;
  readonly etag: string;
  readonly listHref: string;
}

export interface CreateOptions {
  readonly uid: string;
  readonly now: number;
  readonly version: string;
}

type Edit = (t: Component) => Component;

const STATUSES: ReadonlySet<string> = new Set<TodoStatus>(["NEEDS-ACTION", "IN-PROCESS", "COMPLETED", "CANCELLED"]);

const isTodoStatus = (s: string): s is TodoStatus => STATUSES.has(s);

const isMaster = (c: Component): boolean => c.name === "VTODO" && getProp(c, "RECURRENCE-ID") === undefined;

/** The master VTODO: the first one without RECURRENCE-ID (or the first VTODO). */
export function findMasterTodo(cal: Component): Component | undefined {
  return cal.children.find(isMaster) ?? cal.children.find((c) => c.name === "VTODO");
}

const textValue = (c: Component, name: string): string => {
  const p = getProp(c, name);
  return p ? unescapeText(p.value) : "";
};

function stampIso(c: Component, name: string): string | undefined {
  const p = getProp(c, name);
  if (!p) return undefined;
  const iso = utcStampToIso(p.value);
  if (iso !== undefined) return iso;
  const dv = parseDateValue(p);
  if (dv?.kind === "utc") return dv.iso;
  if (dv?.kind === "zoned") return dv.iso;
  return undefined;
}

const dateProp = (c: Component, name: string): DateValue | undefined => {
  const p = getProp(c, name);
  return p ? parseDateValue(p) : undefined;
};

function statusOf(t: Component, percent: number | undefined): TodoStatus {
  const raw = getProp(t, "STATUS")?.value.trim().toUpperCase();
  if (raw !== undefined && isTodoStatus(raw)) return raw;
  if (getProp(t, "COMPLETED") !== undefined || percent === 100) return "COMPLETED";
  return "NEEDS-ACTION";
}

function priorityOf(t: Component): number {
  const n = Number(getProp(t, "PRIORITY")?.value ?? "0");
  return Number.isInteger(n) && n >= 0 && n <= 9 ? n : 0;
}

function parentUidOf(t: Component): string | undefined {
  const parent = getProps(t, "RELATED-TO").find((p) => {
    const rel = getParam(p, "RELTYPE")?.toUpperCase();
    return rel === undefined || rel === "PARENT";
  });
  return parent?.value.trim();
}

function finiteNumber(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

export function componentToTodo(cal: Component, meta: ResourceMeta): Todo | undefined {
  const t = findMasterTodo(cal);
  if (!t) return undefined;
  const percentRaw = getProp(t, "PERCENT-COMPLETE")?.value;
  const percentParsed = percentRaw === undefined ? undefined : Math.trunc(Number(percentRaw));
  const percent = percentParsed !== undefined && Number.isFinite(percentParsed) ? percentParsed : undefined;
  const due = dateProp(t, "DUE");
  const start = dateProp(t, "DTSTART");
  const completedAt = stampIso(t, "COMPLETED");
  const createdAt = stampIso(t, "CREATED");
  const modifiedAt = stampIso(t, "LAST-MODIFIED");
  const parentUid = parentUidOf(t);
  const sortOrder = finiteNumber(getProp(t, "X-APPLE-SORT-ORDER")?.value);
  return {
    href: meta.href,
    etag: meta.etag,
    listHref: meta.listHref,
    uid: getProp(t, "UID")?.value.trim() ?? meta.href,
    summary: textValue(t, "SUMMARY"),
    description: textValue(t, "DESCRIPTION"),
    priority: priorityOf(t),
    status: statusOf(t, percentParsed),
    categories: getProps(t, "CATEGORIES").flatMap((p) => splitTextList(p.value)),
    recurring: getProp(t, "RRULE") !== undefined || getProp(t, "RDATE") !== undefined,
    ...(due === undefined ? {} : { due }),
    ...(start === undefined ? {} : { start }),
    ...(completedAt === undefined ? {} : { completedAt }),
    ...(percent === undefined ? {} : { percent }),
    ...(createdAt === undefined ? {} : { createdAt }),
    ...(modifiedAt === undefined ? {} : { modifiedAt }),
    ...(parentUid === undefined ? {} : { parentUid }),
    ...(sortOrder === undefined ? {} : { sortOrder }),
  };
}

export function parseTodoResource(ics: string, meta: ResourceMeta): Todo | undefined {
  return componentToTodo(parseIcs(ics), meta);
}

const plainProp = (name: string, value: string): Prop => ({ name, params: [], value });
const textProp = (name: string, value: string): Prop => plainProp(name, escapeText(value));
const stampProp = (name: string, now: number): Prop => plainProp(name, formatUtc(now));

const pipe = (t: Component, edits: readonly Edit[]): Component => edits.reduce((acc, edit) => edit(acc), t);

function checkDueAfterStart(t: Component, due: DateValue): void {
  const start = dateProp(t, "DTSTART");
  if (!start) return;
  const before = dateValueInstant(due, "UTC") < dateValueInstant(start, "UTC");
  // Date-only values compare at end of day; keep the check lenient for same-day date values.
  const sameDayDates = due.kind === "date" && start.kind === "date" && due.date >= start.date;
  if (before && !sameDayDates) throw appFailure("INVALID", "Due date must not be before the start date");
}

const setDue =
  (due: DateValue | null): Edit =>
  (t) => {
    if (due === null) return removeProps(t, "DUE");
    checkDueAfterStart(t, due);
    // Date-time values are always written in UTC so no VTIMEZONE is needed.
    const normalized: DateValue =
      due.kind === "date" ? due : { kind: "utc", iso: new Date(dateValueInstant(due, "UTC")).toISOString() };
    return setProp(removeProps(t, "DURATION"), dateValueToProp("DUE", normalized));
  };

const setPriority =
  (priority: number): Edit =>
  (t) =>
    priority === 0 ? removeProps(t, "PRIORITY") : setProp(t, plainProp("PRIORITY", String(priority)));

const setDescription =
  (description: string): Edit =>
  (t) =>
    description === "" ? removeProps(t, "DESCRIPTION") : setProp(t, textProp("DESCRIPTION", description));

const setCompleted =
  (completed: boolean, now: number): Edit =>
  (t) =>
    completed
      ? pipe(t, [
          (c) => setProp(c, plainProp("STATUS", "COMPLETED")),
          (c) => setProp(c, stampProp("COMPLETED", now)),
          (c) => setProp(c, plainProp("PERCENT-COMPLETE", "100")),
        ])
      : pipe(t, [
          (c) => setProp(c, plainProp("STATUS", "NEEDS-ACTION")),
          (c) => removeProps(c, "COMPLETED"),
          (c) => removeProps(c, "PERCENT-COMPLETE"),
        ]);

const bumpSequence: Edit = (t) => {
  const seq = getProp(t, "SEQUENCE");
  if (!seq) return t;
  const n = Math.trunc(Number(seq.value));
  return setProp(t, { name: "SEQUENCE", params: seq.params, value: String(Number.isFinite(n) ? n + 1 : 1) });
};

export function createTodoIcs(draft: TodoDraft, opts: CreateOptions): string {
  const stamp = formatUtc(opts.now);
  const base: Component = {
    name: "VTODO",
    props: [
      plainProp("UID", opts.uid),
      plainProp("DTSTAMP", stamp),
      plainProp("CREATED", stamp),
      plainProp("LAST-MODIFIED", stamp),
      textProp("SUMMARY", draft.summary),
      plainProp("STATUS", "NEEDS-ACTION"),
    ],
    children: [],
  };
  const todo = pipe(base, [
    ...(draft.description === undefined || draft.description === "" ? [] : [setDescription(draft.description)]),
    ...(draft.due === undefined || draft.due === null ? [] : [setDue(draft.due)]),
    ...(draft.priority === undefined || draft.priority === 0 ? [] : [setPriority(draft.priority)]),
  ]);
  return serializeIcs({
    name: "VCALENDAR",
    props: [
      plainProp("VERSION", "2.0"),
      plainProp("PRODID", `-//fastmail-todo//To Dos for Fastmail ${opts.version}//EN`),
      plainProp("CALSCALE", "GREGORIAN"),
    ],
    children: [todo],
  });
}

/** Applies a patch to the master VTODO, touching only affected props. */
export function applyTodoPatch(ics: string, patch: TodoPatch, now: number): string {
  const cal = parseIcs(ics);
  const master = findMasterTodo(cal);
  if (!master) throw appFailure("PROTOCOL", "Resource has no VTODO");
  const { summary, description, due, priority, completed, sortOrder } = patch;
  const edits: readonly Edit[] = [
    ...(summary === undefined ? [] : [(t: Component) => setProp(t, textProp("SUMMARY", summary))]),
    ...(description === undefined ? [] : [setDescription(description)]),
    ...(due === undefined ? [] : [setDue(due)]),
    ...(priority === undefined ? [] : [setPriority(priority)]),
    ...(completed === undefined ? [] : [setCompleted(completed, now)]),
    ...(sortOrder === undefined
      ? []
      : [(t: Component) => setProp(t, plainProp("X-APPLE-SORT-ORDER", String(Math.trunc(sortOrder))))]),
    (t) => setProp(t, stampProp("DTSTAMP", now)),
    (t) => setProp(t, stampProp("LAST-MODIFIED", now)),
    bumpSequence,
  ];
  return serializeIcs(
    updateChild(
      cal,
      (c) => c === master,
      (t) => pipe(t, edits),
    ),
  );
}
