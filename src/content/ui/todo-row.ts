import { priorityLevel } from "../../lib/todos/labels.ts";
import { dueLabel } from "../../lib/todos/labels.ts";
import { S } from "../../shared/strings.ts";
import type { Todo } from "../../shared/types.ts";
import { h } from "./dom.ts";
import { icon } from "./icons.ts";

export interface RowContext {
  now: number;
  timeZone: string;
  canWrite: boolean;
  depth: number;
  checked: boolean;
  pending: boolean;
  onToggle: (t: Todo) => void;
  onEdit: (t: Todo) => void;
  onDelete: (t: Todo) => void;
  /** Present when the row can be dragged to a new position: by any part of it except its buttons. */
  onDragStart?: ((e: PointerEvent, row: HTMLElement) => void) | undefined;
}

const PRIORITY_LABEL = {
  high: S.priorityHigh,
  medium: S.priorityMedium,
  low: S.priorityLow,
} as const;

export function renderRow(t: Todo, ctx: RowContext): HTMLLIElement {
  const meta = h("div", { class: "row-meta" });
  if (t.due) {
    const label = dueLabel(t.due, ctx.now, ctx.timeZone);
    const overdue = label.overdue && !ctx.checked;
    meta.append(h("span", { class: `meta due${overdue ? " overdue" : ""}` }, label.text));
  }
  const level = priorityLevel(t.priority);
  if (level !== "none") {
    const flag = h(
      "span",
      { class: `meta prio-${level}`, title: `${S.priority}: ${PRIORITY_LABEL[level]}` },
      icon("flag", 14),
    );
    flag.append(h("span", { class: "sr-only" }, `${S.priority}: ${PRIORITY_LABEL[level]}`));
    meta.append(flag);
  }
  if (t.description) meta.append(h("span", { class: "meta", title: S.hasNotes }, icon("notes", 14)));
  if (t.recurring) meta.append(h("span", { class: "meta", title: S.recurring }, icon("repeat", 14)));

  const checkDisabled = !ctx.canWrite || t.recurring || ctx.pending;
  const check = h(
    "button",
    {
      class: "check",
      type: "button",
      role: "checkbox",
      "aria-checked": String(ctx.checked),
      "aria-label": ctx.checked ? S.markIncomplete : S.markComplete,
      "aria-disabled": checkDisabled ? "true" : undefined,
      title: t.recurring ? S.recurringNoComplete : undefined,
      dataset: { focus: "check" },
    },
    icon("check", 14),
  );
  check.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!checkDisabled) ctx.onToggle(t);
  });

  const title = t.summary.trim() === "" ? S.noTitle : t.summary;
  const main = h(
    "div",
    { class: "row-main", onclick: () => ctx.onEdit(t) },
    h("span", { class: "row-title", title }, title),
    meta,
  );

  const actions = h("div", { class: "row-actions" });
  if (!ctx.pending) {
    actions.append(
      h(
        "button",
        {
          class: "icon-btn sm",
          type: "button",
          "aria-label": S.edit,
          title: S.edit,
          dataset: { focus: "edit" },
          onclick: (e: Event) => {
            e.stopPropagation();
            ctx.onEdit(t);
          },
        },
        icon("edit", 16),
      ),
    );
    if (ctx.canWrite) {
      actions.append(
        h(
          "button",
          {
            class: "icon-btn sm danger",
            type: "button",
            "aria-label": S.delete,
            title: S.delete,
            dataset: { focus: "delete" },
            onclick: (e: Event) => {
              e.stopPropagation();
              ctx.onDelete(t);
            },
          },
          icon("trash", 16),
        ),
      );
    }
  }

  const { onDragStart } = ctx;
  const handle =
    onDragStart === undefined
      ? null
      : h("span", { class: "drag-handle", title: S.dragToReorder, "aria-hidden": "true" }, icon("grip", 16));

  const row = h(
    "li",
    {
      class: `row${ctx.checked ? " done" : ""}${ctx.pending ? " pending" : ""}`,
      role: "listitem",
      "aria-label": title,
      style: ctx.depth > 0 ? `padding-left:${16 + ctx.depth * 24}px` : undefined,
      dataset: { href: t.href },
    },
    handle,
    check,
    main,
    actions,
  );
  if (onDragStart !== undefined) {
    row.addEventListener("pointerdown", (e) => {
      if (e.target instanceof Element && e.target.closest("button") !== null) return;
      onDragStart(e, row);
    });
  }
  return row;
}
