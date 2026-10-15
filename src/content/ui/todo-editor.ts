import { dateValueInstant, partsInZone } from "../../lib/ical/datetime.ts";
import { S } from "../../shared/strings.ts";
import type { DateValue, DraftPriority, Todo, TodoPatch } from "../../shared/types.ts";
import { h } from "./dom.ts";

export interface EditorOptions {
  readonly todo: Todo;
  readonly canWrite: boolean;
  readonly timeZone: string;
  readonly onSave: (patch: TodoPatch) => void;
  readonly onCancel: () => void;
  readonly onDelete: () => void;
}

export interface TodoEditor {
  readonly el: HTMLElement;
  readonly href: string;
  readonly focus: () => void;
  /** The minimal patch for what the user changed. */
  readonly patch: () => TodoPatch;
}

/** The editable values, as shown in the form. */
export interface EditorValues {
  readonly summary: string;
  readonly description: string;
  readonly date: string;
  readonly time: string;
  readonly priority: DraftPriority;
}

const pad = (n: number): string => String(n).padStart(2, "0");

const PRIORITY_OPTIONS: ReadonlyArray<readonly [DraftPriority, string]> = [
  [0, S.priorityNone],
  [9, S.priorityLow],
  [5, S.priorityMedium],
  [1, S.priorityHigh],
];

export function priorityToSegment(p: number): DraftPriority {
  if (p >= 1 && p <= 4) return 1;
  if (p === 5) return 5;
  if (p >= 6 && p <= 9) return 9;
  return 0;
}

/** Splits a due value into date/time input values in the viewer's zone. */
export function dueToInputs(
  due: DateValue | undefined,
  timeZone: string,
): { readonly date: string; readonly time: string } {
  if (!due) return { date: "", time: "" };
  if (due.kind === "date") return { date: due.date, time: "" };
  if (due.kind === "floating") return { date: due.local.slice(0, 10), time: due.local.slice(11, 16) };
  const p = partsInZone(dateValueInstant(due, timeZone), timeZone);
  return {
    date: `${String(p.year)}-${pad(p.month)}-${pad(p.day)}`,
    time: `${pad(p.hour)}:${pad(p.minute)}`,
  };
}

/** Builds a DateValue from input values; timed values become UTC instants of local wall time. */
export function inputsToDue(date: string, time: string): DateValue | null {
  if (date === "") return null;
  if (time === "") return { kind: "date", date };
  const d = new Date(`${date}T${time}`);
  if (Number.isNaN(d.getTime())) return { kind: "date", date };
  return { kind: "utc", iso: d.toISOString() };
}

/** The patch that turns `initial` into `current`; a blank title keeps the old one. */
export function diffPatch(initial: EditorValues, current: EditorValues): TodoPatch {
  const summary = current.summary.trim();
  const dueChanged = current.date !== initial.date || current.time !== initial.time;
  return {
    ...(summary !== "" && summary !== initial.summary ? { summary } : {}),
    ...(current.description === initial.description ? {} : { description: current.description }),
    ...(dueChanged ? { due: inputsToDue(current.date, current.time) } : {}),
    ...(current.priority === initial.priority ? {} : { priority: current.priority }),
  };
}

export function initialValues(todo: Todo, timeZone: string): EditorValues {
  const due = dueToInputs(todo.due, timeZone);
  return {
    summary: todo.summary,
    description: todo.description,
    date: due.date,
    time: due.time,
    priority: priorityToSegment(todo.priority),
  };
}

export function createTodoEditor(opts: EditorOptions): TodoEditor {
  const t = opts.todo;
  const ro = !opts.canWrite;
  const initial = initialValues(t, opts.timeZone);
  let priority = initial.priority;

  const title = h("input", {
    class: "input",
    type: "text",
    value: t.summary,
    maxlength: "1000",
    "aria-label": S.titleField,
    disabled: ro,
    dataset: { field: "title" },
  });
  const notes = h("textarea", {
    class: "textarea",
    rows: "3",
    maxlength: "20000",
    "aria-label": S.notes,
    disabled: ro,
    dataset: { field: "notes" },
  });
  notes.value = t.description;
  const autoGrow = (): void => {
    notes.style.height = "auto";
    notes.style.height = `${String(Math.min(notes.scrollHeight + 2, 240))}px`;
  };
  notes.addEventListener("input", autoGrow);

  const date = h("input", {
    class: "input",
    type: "date",
    value: initial.date,
    "aria-label": S.due,
    disabled: ro,
    dataset: { field: "date" },
  });
  const time = h("input", {
    class: "input",
    type: "time",
    value: initial.time,
    "aria-label": "Due time",
    disabled: ro,
    hidden: initial.time === "",
    dataset: { field: "time" },
  });
  const timeToggle = h(
    "button",
    { class: "link", type: "button", disabled: ro },
    initial.time === "" ? S.addTime : S.removeTime,
  );
  timeToggle.addEventListener("click", () => {
    if (time.hidden === true) {
      time.hidden = false;
      if (time.value === "") time.value = "09:00";
      if (date.value === "") {
        const today = partsInZone(Date.now(), opts.timeZone);
        date.value = `${String(today.year)}-${pad(today.month)}-${pad(today.day)}`;
      }
      timeToggle.textContent = S.removeTime;
      time.focus();
    } else {
      time.hidden = true;
      time.value = "";
      timeToggle.textContent = S.addTime;
    }
  });
  const clearDue = (): void => {
    date.value = "";
    time.value = "";
    time.hidden = true;
    timeToggle.textContent = S.addTime;
  };
  const clearBtn = h("button", { class: "link", type: "button", disabled: ro, onclick: clearDue }, S.clear);

  const segButtons = PRIORITY_OPTIONS.map(([value, label]) =>
    h(
      "button",
      {
        type: "button",
        role: "radio",
        "aria-checked": String(priority === value),
        disabled: ro,
        dataset: { priority: String(value) },
      },
      label,
    ),
  );
  const selectPriority = (value: DraftPriority, selected: HTMLButtonElement): void => {
    priority = value;
    for (const other of segButtons) other.setAttribute("aria-checked", String(other === selected));
  };
  segButtons.forEach((b, i) => {
    const value = PRIORITY_OPTIONS[i]?.[0] ?? 0;
    b.addEventListener("click", () => {
      selectPriority(value, b);
    });
  });
  const seg = h("div", { class: "seg", role: "radiogroup", "aria-label": S.priority }, segButtons);

  const current = (): EditorValues => ({
    summary: title.value,
    description: notes.value,
    date: date.value,
    time: time.hidden === true ? "" : time.value,
    priority,
  });
  const patch = (): TodoPatch => diffPatch(initial, current());

  const save = h("button", { class: "btn btn-cta", type: "submit", disabled: ro }, S.save);
  const cancel = h("button", { class: "btn", type: "button", onclick: opts.onCancel }, S.cancel);
  const del = h("button", { class: "btn btn-danger", type: "button", hidden: ro, onclick: opts.onDelete }, S.delete);
  const onSubmit = (e: Event): void => {
    e.preventDefault();
    if (opts.canWrite) opts.onSave(patch());
  };

  const form = h(
    "form",
    { class: "editor", "aria-label": S.edit, onsubmit: onSubmit },
    h("label", null, h("span", { class: "field-label" }, S.titleField), title),
    h("label", null, h("span", { class: "field-label" }, S.notes), notes),
    h(
      "div",
      null,
      h("span", { class: "field-label" }, S.due),
      h("div", { class: "due-row" }, date, time, timeToggle, clearBtn),
    ),
    h("div", null, h("span", { class: "field-label" }, S.priority), seg),
    h("div", { class: "editor-actions" }, save, cancel, h("span", { class: "spacer" }), del),
  );

  return {
    el: h("li", { class: "editor-item", dataset: { href: t.href, editor: "" } }, form),
    href: t.href,
    focus: () => {
      title.focus();
      title.select();
      autoGrow();
    },
    patch,
  };
}
