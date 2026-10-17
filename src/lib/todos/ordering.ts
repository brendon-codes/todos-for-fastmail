import type { Todo } from "../../shared/types.ts";
import type { Row } from "./grouping.ts";

/** Gap between renumbered sort orders, leaving room for later single-item moves. */
export const SORT_STEP = 1000;

/** Rows deeper than this share a capped depth, so their parent can't be told from the layout. */
export const MAX_DRAG_DEPTH = 2;

export interface SortUpdate {
  readonly href: string;
  readonly sortOrder: number;
}

/** Indices of the rows sharing the parent of `rows[index]`: same depth, with no shallower row between. */
export function siblingIndices(rows: readonly Row[], index: number): readonly number[] {
  const depth = rows[index]?.depth;
  if (depth === undefined) return [];
  const isOutside = (i: number): boolean => (rows[i]?.depth ?? -1) < depth;
  let start = index;
  while (start > 0 && !isOutside(start - 1)) start -= 1;
  let end = index;
  while (end + 1 < rows.length && !isOutside(end + 1)) end += 1;
  return Array.from({ length: end - start + 1 }, (_, k) => start + k).filter((i) => rows[i]?.depth === depth);
}

/** Index of the last row in the block led by `rows[index]` (the row and its descendants). */
export function blockEnd(rows: readonly Row[], index: number): number {
  const depth = rows[index]?.depth;
  if (depth === undefined) return index;
  let end = index;
  while (end + 1 < rows.length && (rows[end + 1]?.depth ?? -1) > depth) end += 1;
  return end;
}

/** Where a dragged item lands among the others: the number of their midpoints above `y`. */
export function insertionIndex(midpoints: readonly number[], y: number): number {
  return midpoints.filter((m) => m < y).length;
}

const between = (n: number, lo: number | undefined, hi: number | undefined): boolean =>
  Number.isSafeInteger(n) && (lo === undefined || n > lo) && (hi === undefined || n < hi);

/** One sort order that places the moved item between its new neighbours, if one fits. */
function singleWrite(rest: readonly Todo[], to: number): number | undefined {
  const orders = rest.map((t) => t.sortOrder);
  const increasing = orders.every((o, i) => o !== undefined && (i === 0 || o > (orders[i - 1] ?? o)));
  if (!increasing) return undefined;
  const lo = orders[to - 1];
  const hi = orders[to];
  const candidate =
    lo === undefined ? (hi ?? 0) - SORT_STEP : hi === undefined ? lo + SORT_STEP : Math.floor((lo + hi) / 2);
  return between(candidate, lo, hi) ? candidate : undefined;
}

/**
 * Moves `siblings[from]` to position `to` (in the order after the move) and returns the sort-order
 * writes that produce that order. Writes one item when its new neighbours leave room, otherwise
 * renumbers the siblings and returns only the ones that change.
 */
export function planMove(siblings: readonly Todo[], from: number, to: number): readonly SortUpdate[] {
  const moved = siblings[from];
  if (moved === undefined || from === to || to < 0 || to >= siblings.length) return [];
  const rest = siblings.filter((_, i) => i !== from);
  const single = singleWrite(rest, to);
  if (single !== undefined) return [{ href: moved.href, sortOrder: single }];
  const order = [...rest.slice(0, to), moved, ...rest.slice(to)];
  return order
    .map((t, i) => ({ todo: t, sortOrder: (i + 1) * SORT_STEP }))
    .filter(({ todo, sortOrder }) => todo.sortOrder !== sortOrder)
    .map(({ todo, sortOrder }) => ({ href: todo.href, sortOrder }));
}

/** Applies sort-order writes to a set of to-dos. */
export function withSortOrders(todos: readonly Todo[], updates: readonly SortUpdate[]): readonly Todo[] {
  const byHref = new Map(updates.map((u) => [u.href, u.sortOrder]));
  return todos.map((t) => {
    const sortOrder = byHref.get(t.href);
    return sortOrder === undefined ? t : { ...t, sortOrder };
  });
}
