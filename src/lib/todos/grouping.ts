import type { Todo } from "../../shared/types.ts";
import { dateKeyInZone, dateValueDateKey, dateValueInstant } from "../ical/datetime.ts";
import { isOverdue } from "./labels.ts";

export type SectionId = "overdue" | "today" | "upcoming" | "nodue" | "completed";

export const SECTION_ORDER: SectionId[] = ["overdue", "today", "upcoming", "nodue", "completed"];

export interface Row {
  todo: Todo;
  depth: number;
}

export interface Section {
  id: SectionId;
  rows: Row[];
  /** Number of top-level and nested to-dos in the section. */
  count: number;
}

export function isDone(t: Todo): boolean {
  return t.status === "COMPLETED" || t.status === "CANCELLED";
}

export function sectionFor(t: Todo, now: number, timeZone: string): SectionId {
  if (isDone(t)) return "completed";
  if (!t.due) return "nodue";
  if (isOverdue(t.due, now, timeZone)) return "overdue";
  if (dateValueDateKey(t.due, timeZone) === dateKeyInZone(now, timeZone)) return "today";
  return "upcoming";
}

function priorityRank(p: number): number {
  return p === 0 ? 10 : p;
}

/** Manually ordered to-dos (X-APPLE-SORT-ORDER) come first, by that order; ties and the rest use `fallback`. */
function compareSortOrder(a: Todo, b: Todo): number {
  if (a.sortOrder === b.sortOrder) return 0;
  if (a.sortOrder === undefined) return 1;
  if (b.sortOrder === undefined) return -1;
  return a.sortOrder < b.sortOrder ? -1 : 1;
}

export function compareOpen(timeZone: string): (a: Todo, b: Todo) => number {
  return (a, b) => {
    const manual = compareSortOrder(a, b);
    if (manual !== 0) return manual;
    const da = a.due ? dateValueInstant(a.due, timeZone) : Number.POSITIVE_INFINITY;
    const db = b.due ? dateValueInstant(b.due, timeZone) : Number.POSITIVE_INFINITY;
    if (da !== db) return da < db ? -1 : 1;
    const pa = priorityRank(a.priority);
    const pb = priorityRank(b.priority);
    if (pa !== pb) return pa - pb;
    const ca = a.createdAt ?? "";
    const cb = b.createdAt ?? "";
    if (ca !== cb) return ca < cb ? -1 : 1;
    return a.summary.localeCompare(b.summary);
  };
}

function compareCompleted(a: Todo, b: Todo): number {
  const ca = a.completedAt ?? "";
  const cb = b.completedAt ?? "";
  if (ca !== cb) return ca > cb ? -1 : 1;
  return a.summary.localeCompare(b.summary);
}

/** Groups to-dos into sections; children follow their parent when both share a section. */
export function groupTodos(todos: Todo[], now: number, timeZone: string): Section[] {
  const buckets = new Map<SectionId, Todo[]>(SECTION_ORDER.map((id) => [id, []]));
  for (const t of todos) buckets.get(sectionFor(t, now, timeZone))?.push(t);
  const open = compareOpen(timeZone);

  return SECTION_ORDER.map((id) => {
    const items = buckets.get(id) ?? [];
    items.sort(id === "completed" ? compareCompleted : open);
    const uids = new Set(items.map((t) => t.uid));
    const childrenOf = new Map<string, Todo[]>();
    const top: Todo[] = [];
    for (const t of items) {
      if (t.parentUid !== undefined && t.parentUid !== t.uid && uids.has(t.parentUid)) {
        const list = childrenOf.get(t.parentUid) ?? [];
        list.push(t);
        childrenOf.set(t.parentUid, list);
      } else {
        top.push(t);
      }
    }
    const rows: Row[] = [];
    const seen = new Set<string>();
    const visit = (t: Todo, depth: number): void => {
      if (seen.has(t.href)) return;
      seen.add(t.href);
      rows.push({ todo: t, depth });
      for (const c of childrenOf.get(t.uid) ?? []) visit(c, Math.min(depth + 1, 3));
    };
    for (const t of top) visit(t, 0);
    // Cycles leave items unvisited; render them top-level.
    for (const t of items) if (!seen.has(t.href)) visit(t, 0);
    return { id, rows, count: rows.length };
  });
}
