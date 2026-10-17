import type { Row } from "../../lib/todos/grouping.ts";
import { blockEnd, insertionIndex, siblingIndices } from "../../lib/todos/ordering.ts";
import type { Todo } from "../../shared/types.ts";

/** Pointer travel before a press on a row becomes a drag; shorter presses stay clicks. */
const THRESHOLD_PX = 6;
/** Distance from the scroller's top or bottom edge that scrolls it while dragging. */
const EDGE_PX = 32;
const MAX_SCROLL_PX = 14;

export interface RowDragDeps {
  /** The scrolling container of the rows. */
  readonly scroller: HTMLElement;
  /** Gets the `dragging` class while a drag runs. */
  readonly host: HTMLElement;
  /** A drop that changes the order: the sibling to-dos in display order, one moved from `from` to `to`. */
  readonly onDrop: (siblings: readonly Todo[], from: number, to: number) => void;
  /** Every drag end, dropped or cancelled, after `onDrop` and after the event that ended it. */
  readonly onEnd: () => void;
}

export interface RowDrag {
  /** Starts tracking a press on a row. `rows` are the rows of the row's list, in order. */
  readonly start: (e: PointerEvent, row: HTMLElement, rows: readonly Row[], index: number) => void;
  /** True while a press is being tracked; the panel holds off re-rendering the rows until it ends. */
  readonly active: () => boolean;
  /** Ends a drag without dropping. */
  readonly cancel: () => void;
}

interface Block {
  readonly els: readonly HTMLElement[];
  /** Vertical middle in scroll-content coordinates, measured before anything moves. */
  readonly mid: number;
}

interface DragSession {
  readonly win: Window;
  readonly row: HTMLElement;
  readonly pointerId: number;
  readonly rows: readonly Row[];
  /** The element rendered for each row. */
  readonly els: readonly HTMLElement[];
  /** Row indices of the dragged row and its siblings. */
  readonly siblings: readonly number[];
  /** Position of the dragged row in `siblings`. */
  readonly from: number;
  /** Elements of the dragged row and its descendants. */
  readonly block: readonly HTMLElement[];
  readonly blockHeight: number;
  /** The other siblings' blocks, in order. */
  readonly others: readonly Block[];
  readonly startY: number;
  readonly startScroll: number;
  readonly y: number;
  readonly dragging: boolean;
  /** Position among the siblings after the drop. */
  readonly to: number;
}

const translate = (els: readonly HTMLElement[], dy: number): void => {
  for (const el of els) {
    if (dy === 0) el.style.removeProperty("transform");
    else el.style.transform = `translateY(${String(dy)}px)`;
  }
};

const swallowClick = (ev: Event): void => {
  ev.stopPropagation();
  ev.preventDefault();
};

/** Elements of the block led by `rows[index]`, with its scroll-content top and bottom. */
function measure(rows: readonly Row[], els: readonly HTMLElement[], index: number, scroll: number) {
  const block = els.slice(index, blockEnd(rows, index) + 1);
  const top = (block[0]?.getBoundingClientRect().top ?? 0) + scroll;
  const bottom = (block.at(-1)?.getBoundingClientRect().bottom ?? 0) + scroll;
  return { block, top, bottom };
}

export function createRowDrag(deps: RowDragDeps): RowDrag {
  let session: DragSession | undefined;
  let frame = 0;

  /** Moves the dragged block with the pointer, finds the drop position and slides the others to open a gap. */
  const update = (s: DragSession): DragSession => {
    const scroll = deps.scroller.scrollTop;
    translate(s.block, s.y - s.startY + scroll - s.startScroll);
    const to = insertionIndex(
      s.others.map((o) => o.mid),
      s.y + scroll,
    );
    s.others.forEach((o, k) => {
      const up = s.from < to && k >= s.from && k < to;
      const down = to < s.from && k >= to && k < s.from;
      translate(o.els, up ? -s.blockHeight : down ? s.blockHeight : 0);
    });
    return { ...s, to };
  };

  const autoScroll = (): void => {
    const s = session;
    if (s?.dragging !== true) return;
    const r = deps.scroller.getBoundingClientRect();
    const speed = (dist: number): number => Math.ceil((MAX_SCROLL_PX * (EDGE_PX - dist)) / EDGE_PX);
    const delta = s.y < r.top + EDGE_PX ? -speed(s.y - r.top) : s.y > r.bottom - EDGE_PX ? speed(r.bottom - s.y) : 0;
    if (delta !== 0) {
      const before = deps.scroller.scrollTop;
      deps.scroller.scrollBy(0, delta);
      if (deps.scroller.scrollTop !== before) session = update(s);
    }
    frame = requestAnimationFrame(autoScroll);
  };

  const onMove = (e: PointerEvent): void => {
    const s = session;
    if (s === undefined || e.pointerId !== s.pointerId) return;
    // Moves with no button held are not part of this drag (a missed release is ended by the next press).
    if ((e.buttons & 1) === 0) return;
    const moved = { ...s, y: e.clientY };
    if (!s.dragging && Math.abs(moved.y - s.startY) < THRESHOLD_PX) {
      session = moved;
      return;
    }
    if (!s.dragging) {
      // Captured only once it is a drag, so a short press still clicks the element under it.
      s.row.setPointerCapture(s.pointerId);
      for (const el of s.block) el.classList.add("drag-source");
      deps.host.classList.add("dragging");
      frame = requestAnimationFrame(autoScroll);
    }
    session = update({ ...moved, dragging: true });
  };

  function finish(commit: boolean): void {
    const s = session;
    if (s === undefined) return;
    session = undefined;
    cancelAnimationFrame(frame);
    s.win.removeEventListener("pointermove", onMove, true);
    s.win.removeEventListener("pointerup", onUp, true);
    s.win.removeEventListener("pointerdown", onCancel, true);
    s.win.removeEventListener("pointercancel", onCancel, true);
    s.win.removeEventListener("blur", onCancel);
    if (s.row.hasPointerCapture(s.pointerId)) s.row.releasePointerCapture(s.pointerId);
    deps.host.classList.remove("dragging");
    for (const el of s.els) el.classList.remove("drag-source");
    translate(s.els, 0);
    if (commit && s.dragging && s.to !== s.from) {
      deps.onDrop(
        s.siblings.flatMap((i) => s.rows[i]?.todo ?? []),
        s.from,
        s.to,
      );
    }
    // The click that follows a drag's release would open the editor of the row under it.
    if (s.dragging) s.win.addEventListener("click", swallowClick, { capture: true, once: true });
    // After the current event: a press that ends a stale drag must reach its own row before the
    // rows are rebuilt, and that click is dispatched by then.
    s.win.setTimeout(() => {
      s.win.removeEventListener("click", swallowClick, true);
      deps.onEnd();
    }, 0);
  }

  function onUp(e: PointerEvent): void {
    if (e.pointerId === session?.pointerId) finish(true);
  }

  function onCancel(): void {
    finish(false);
  }

  return {
    active: () => session !== undefined,
    cancel: onCancel,
    start: (e, row, rows, index) => {
      if (e.button !== 0) return;
      // A session still open here missed its release; end it rather than ignore the new press.
      finish(false);
      const win = row.ownerDocument.defaultView;
      const list = row.closest("ul");
      const els = list === null ? [] : [...list.children].filter((c) => c instanceof HTMLElement);
      const siblings = siblingIndices(rows, index);
      if (win === null || els.length !== rows.length || siblings.length < 2) return;
      // No text selection while pressing; the click still fires.
      e.preventDefault();
      // Capture (taken when the drag starts) keeps events coming when the pointer leaves the page,
      // but it can fail to take (the button not counted as pressed), so listen on the window,
      // where events from our shadow root still arrive.
      win.addEventListener("pointermove", onMove, true);
      win.addEventListener("pointerup", onUp, true);
      // A press while a drag is open means its release was missed; registered during this
      // press, so it only sees later ones.
      win.addEventListener("pointerdown", onCancel, true);
      win.addEventListener("pointercancel", onCancel, true);
      win.addEventListener("blur", onCancel);
      const from = siblings.indexOf(index);
      const scroll = deps.scroller.scrollTop;
      const dragged = measure(rows, els, index, scroll);
      const others = siblings
        .filter((i) => i !== index)
        .map((i) => {
          const m = measure(rows, els, i, scroll);
          return { els: m.block, mid: (m.top + m.bottom) / 2 };
        });
      session = {
        win,
        row,
        pointerId: e.pointerId,
        rows,
        els,
        siblings,
        from,
        block: dragged.block,
        blockHeight: dragged.bottom - dragged.top,
        others,
        startY: e.clientY,
        startScroll: scroll,
        y: e.clientY,
        dragging: false,
        to: from,
      };
    },
  };
}
