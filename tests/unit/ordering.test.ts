import { describe, expect, test } from "bun:test";
import type { Row } from "../../src/lib/todos/grouping.ts";
import {
  SORT_STEP,
  blockEnd,
  insertionIndex,
  planMove,
  siblingIndices,
  withSortOrders,
} from "../../src/lib/todos/ordering.ts";
import type { Todo } from "../../src/shared/types.ts";

function todo(name: string, sortOrder?: number): Todo {
  return {
    href: `/l/${name}.ics`,
    etag: `"${name}"`,
    listHref: "/l/",
    uid: name,
    summary: name,
    description: "",
    priority: 0,
    status: "NEEDS-ACTION",
    categories: [],
    recurring: false,
    ...(sortOrder === undefined ? {} : { sortOrder }),
  };
}

const rowsOf = (spec: ReadonlyArray<[string, number]>): Row[] => spec.map(([n, depth]) => ({ todo: todo(n), depth }));

describe("siblingIndices and blockEnd", () => {
  // a
  //   a1
  //     a1x
  //   a2
  // b
  // c
  //   c1
  const rows = rowsOf([
    ["a", 0],
    ["a1", 1],
    ["a1x", 2],
    ["a2", 1],
    ["b", 0],
    ["c", 0],
    ["c1", 1],
  ]);

  test("siblings share a parent and depth", () => {
    expect(siblingIndices(rows, 0)).toEqual([0, 4, 5]);
    expect(siblingIndices(rows, 5)).toEqual([0, 4, 5]);
    expect(siblingIndices(rows, 1)).toEqual([1, 3]);
    expect(siblingIndices(rows, 3)).toEqual([1, 3]);
    expect(siblingIndices(rows, 2)).toEqual([2]);
    expect(siblingIndices(rows, 6)).toEqual([6]);
    expect(siblingIndices(rows, 9)).toEqual([]);
  });

  test("a block is a row and its descendants", () => {
    expect(blockEnd(rows, 0)).toBe(3);
    expect(blockEnd(rows, 1)).toBe(2);
    expect(blockEnd(rows, 3)).toBe(3);
    expect(blockEnd(rows, 4)).toBe(4);
    expect(blockEnd(rows, 5)).toBe(6);
    expect(blockEnd(rows, 9)).toBe(9);
  });
});

test("insertionIndex counts midpoints above the pointer", () => {
  expect(insertionIndex([10, 30, 50], 0)).toBe(0);
  expect(insertionIndex([10, 30, 50], 31)).toBe(2);
  expect(insertionIndex([10, 30, 50], 99)).toBe(3);
  expect(insertionIndex([], 5)).toBe(0);
});

describe("planMove", () => {
  test("no-ops", () => {
    const sibs = [todo("a"), todo("b")];
    expect(planMove(sibs, 0, 0)).toEqual([]);
    expect(planMove(sibs, 2, 0)).toEqual([]);
    expect(planMove(sibs, 0, 2)).toEqual([]);
    expect(planMove(sibs, 0, -1)).toEqual([]);
  });

  test("renumbers when siblings have no sort order, writing only changes", () => {
    const sibs = [todo("a"), todo("b", 2 * SORT_STEP), todo("c")];
    expect(planMove(sibs, 2, 0)).toEqual([
      { href: "/l/c.ics", sortOrder: 1000 },
      { href: "/l/a.ics", sortOrder: 2000 },
      { href: "/l/b.ics", sortOrder: 3000 },
    ]);
    expect(planMove([todo("a", 1000), todo("b", 2000), todo("c"), todo("d")], 3, 2)).toEqual([
      { href: "/l/d.ics", sortOrder: 3000 },
      { href: "/l/c.ics", sortOrder: 4000 },
    ]);
  });

  test("writes only the moved item when its new neighbours leave room", () => {
    const sibs = [todo("a", 1000), todo("b", 2000), todo("c", 3000)];
    expect(planMove(sibs, 2, 0)).toEqual([{ href: "/l/c.ics", sortOrder: 0 }]);
    expect(planMove(sibs, 0, 2)).toEqual([{ href: "/l/a.ics", sortOrder: 4000 }]);
    expect(planMove(sibs, 2, 1)).toEqual([{ href: "/l/c.ics", sortOrder: 1500 }]);
    // The moved item itself may have no sort order.
    expect(planMove([todo("a", 10), todo("b", 20), todo("c")], 2, 1)).toEqual([{ href: "/l/c.ics", sortOrder: 15 }]);
  });

  test("renumbers when there is no gap, a tie, or an out-of-order pair", () => {
    expect(planMove([todo("a", 1), todo("b", 2), todo("c", 3)], 2, 1)).toEqual([
      { href: "/l/a.ics", sortOrder: 1000 },
      { href: "/l/c.ics", sortOrder: 2000 },
      { href: "/l/b.ics", sortOrder: 3000 },
    ]);
    expect(planMove([todo("a", 5), todo("b", 5), todo("c", 9)], 2, 0)).toHaveLength(3);
    expect(planMove([todo("a", 9), todo("b", 5), todo("c", 1)], 0, 2)).toHaveLength(3);
    expect(planMove([todo("a", Number.MAX_SAFE_INTEGER), todo("b")], 1, 0)).toEqual([
      { href: "/l/b.ics", sortOrder: Number.MAX_SAFE_INTEGER - SORT_STEP },
    ]);
    expect(planMove([todo("a", Number.MAX_SAFE_INTEGER), todo("b", 1)], 1, 1)).toEqual([]);
    expect(planMove([todo("a", 1), todo("b", Number.MAX_SAFE_INTEGER)], 0, 1)).toHaveLength(2);
  });
});

test("withSortOrders updates matching to-dos only", () => {
  const a = todo("a");
  const b = todo("b", 3);
  const out = withSortOrders([a, b], [{ href: a.href, sortOrder: 7 }]);
  expect(out[0]?.sortOrder).toBe(7);
  expect(out[1]).toBe(b);
});
