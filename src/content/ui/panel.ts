import { groupTodos, isDone } from "../../lib/todos/grouping.ts";
import type { Row, SectionId } from "../../lib/todos/grouping.ts";
import { syncedLabel } from "../../lib/todos/labels.ts";
import { MAX_DRAG_DEPTH, planMove, siblingIndices, withSortOrders } from "../../lib/todos/ordering.ts";
import type { AppEvent } from "../../shared/messages.ts";
import type { AppError } from "../../shared/result.ts";
import { CREDIT, ERROR_TEXT, S } from "../../shared/strings.ts";
import type { TaskList, Todo, TodoPatch, TodoStatus } from "../../shared/types.ts";
import { call } from "../../shared/api.ts";
import { currentList } from "../store.ts";
import type { State, Store } from "../store.ts";
import { clear, h } from "./dom.ts";
import { icon } from "./icons.ts";
import { createRowDrag } from "./row-drag.ts";
import { createListForm, ctaButton, skeleton, stateView } from "./states.ts";
import { createToasts } from "./toast.ts";
import { createTodoEditor } from "./todo-editor.ts";
import type { TodoEditor } from "./todo-editor.ts";
import { renderRow } from "./todo-row.ts";

const TOGGLE_SETTLE_MS = 600;
const POLL_MS = 60_000;
const PENDING_PREFIX = "pending:";

interface Toggling {
  readonly checked: boolean;
  readonly groupStatus: TodoStatus;
}

interface FocusRef {
  readonly href: string;
  readonly key: string;
}

export interface PanelHooks {
  /** Called when the panel becomes visible (our sidebar tab is selected) or hidden. */
  readonly onOpenChange: (open: boolean) => void;
}

export interface Panel {
  readonly el: HTMLElement;
  readonly open: () => void;
  readonly close: () => void;
  readonly handleEvent: (e: AppEvent) => void;
  readonly refresh: (force: boolean) => Promise<void>;
}

const sleep = async (ms: number): Promise<void> => {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
};

const isPending = (t: Todo): boolean => t.href.startsWith(PENDING_PREFIX);

const canWriteIn = (st: State): boolean => {
  const list = currentList(st);
  return list !== undefined && !list.readOnly && !st.offline;
};

const openOptions = (): void => {
  void call("options.open");
};

function link(href: string, label: string): HTMLAnchorElement {
  return h("a", { href, target: "_blank", rel: "noopener noreferrer" }, label);
}

// ---------- views: functions of state and callbacks ----------

function syncStatusView(st: State, onRetry: () => void): HTMLElement {
  if (st.syncing) return h("span", { class: "sync" }, S.syncing);
  if (st.offline) return h("span", { class: "sync err" }, S.offlineShort);
  if (st.error !== undefined && st.error.code !== "CONFLICT") {
    return h(
      "span",
      { class: "sync err", title: ERROR_TEXT[st.error.code] },
      `${S.syncFailed} `,
      h("button", { class: "link", type: "button", onclick: onRetry }, S.retry),
    );
  }
  if (st.fetchedAt !== undefined) {
    return h(
      "span",
      { class: "sync", title: new Date(st.fetchedAt).toLocaleString() },
      syncedLabel(st.fetchedAt, Date.now()),
    );
  }
  return h("span", { class: "sync" });
}

/** Credit on the left; account and sync status on the right (the email truncates first). */
function footerView(st: State, onRetry: () => void): readonly Node[] {
  const credit = h(
    "span",
    { class: "credit", title: `${CREDIT.name} ${CREDIT.by} ${CREDIT.author}` },
    `${CREDIT.name} ${CREDIT.by} `,
    link(CREDIT.authorUrl, CREDIT.author),
  );
  if (st.status === "not-configured" || st.status === "idle") return [credit];
  const account =
    st.username === undefined
      ? []
      : [
          h("span", { class: "user", title: st.username }, st.username),
          h("span", { class: "sep", "aria-hidden": "true" }, "·"),
        ];
  return [credit, ...account, syncStatusView(st, onRetry)];
}

function menuItemView(st: State, l: TaskList, onSelect: (href: string) => void): HTMLElement {
  const current = l.href === st.currentListHref;
  const openCount = current && st.todosLoaded ? st.todos.filter((t) => !isDone(t)).length : undefined;
  return h(
    "button",
    {
      class: "menu-item",
      type: "button",
      role: "menuitemradio",
      "aria-checked": String(current),
      dataset: { href: l.href },
      onclick: () => {
        onSelect(l.href);
      },
    },
    h("span", { class: "dot", style: l.color === undefined ? undefined : `background:${l.color}` }),
    h("span", { class: "name" }, l.name),
    l.readOnly ? icon("lock", 14) : null,
    openCount === undefined ? null : h("span", { class: "count" }, openCount),
  );
}

// ---------- the panel ----------

export function createPanel(store: Store, hooks: PanelHooks): Panel {
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const toasts = createToasts();

  // Panel-local state that is not part of the shared store.
  let editor: TodoEditor | undefined;
  const toggling = new Map<string, Toggling>();
  let tempCounter = 0;
  let pollTimer = 0;
  let loadSeq = 0;
  let creatingList = false;
  let focusOnReady = false;
  let newListOpen = false;
  /** True while sort-order writes from a drop are in flight; loads wait until they finish. */
  let reordering = false;
  let loadAfterReorder = false;
  /** A render skipped the rows while a press on a row was being tracked. */
  let rowsStale = false;

  const switcherDot = h("span", { class: "dot" });
  const switcherName = h("span", { class: "name" });
  const switcherBtn = h(
    "button",
    { class: "btn switcher-btn", type: "button", "aria-haspopup": "menu", "aria-expanded": "false" },
    switcherDot,
    switcherName,
    icon("chevronDown", 16),
  );
  const menu = h("div", { class: "menu", role: "menu", hidden: true, "aria-label": "Lists" });
  const refreshBtn = h(
    "button",
    { class: "icon-btn", type: "button", "aria-label": S.refresh, title: S.refresh },
    icon("refresh"),
  );
  const settingsBtn = h(
    "button",
    {
      class: "icon-btn",
      type: "button",
      "aria-label": S.settings,
      title: S.settings,
      onclick: () => void call("options.open"),
    },
    icon("settings"),
  );
  const quickInput = h("input", {
    class: "input",
    type: "text",
    placeholder: S.addPlaceholder,
    "aria-label": S.addPlaceholder,
    maxlength: "1000",
    autocomplete: "off",
  });
  const quickAdd = h("form", { class: "quick-add" }, icon("plus", 16), quickInput);
  const banner = h("div", { class: "banner", role: "alert", hidden: true });
  const body = h("div", { class: "body" });
  const footer = h("div", { class: "footer" });
  const el = h(
    "div",
    { class: "panel", role: "tabpanel", "aria-label": S.title, tabindex: "-1" },
    h(
      "div",
      { class: "header" },
      h("div", { class: "switcher" }, switcherBtn, menu),
      h("span", { class: "spacer" }),
      refreshBtn,
      settingsBtn,
    ),
    banner,
    quickAdd,
    body,
    footer,
    toasts.el,
  );

  const canWrite = (): boolean => canWriteIn(store.get());

  const isBusy = (t: Todo): boolean => isPending(t) || toggling.has(t.href);

  const setMenu = (open: boolean): void => {
    if (!open) newListOpen = false;
    store.set({ menuOpen: open });
  };

  const closeEditor = (): void => {
    if (editor === undefined) return;
    editor = undefined;
    store.set({ editingHref: undefined });
  };

  // ---------- errors ----------

  const handleError = (err: AppError, toast = true): void => {
    if (err.code === "NOT_CONFIGURED") store.set({ status: "not-configured" });
    else if (err.code === "AUTH") store.set({ status: "auth" });
    else if (err.code === "NETWORK") store.set({ offline: true, error: err });
    else {
      if (toast) toasts.show(ERROR_TEXT[err.code]);
      store.set({ error: err });
    }
  };

  const onWriteError = (err: AppError): void => {
    if (err.code === "CONFLICT") {
      toasts.show(S.conflict);
      void loadTodos(false);
      return;
    }
    handleError(err);
    if (err.code === "NETWORK") toasts.show(ERROR_TEXT.NETWORK);
  };

  // ---------- loading ----------

  async function loadTodos(force: boolean): Promise<void> {
    const listHref = store.get().currentListHref;
    if (listHref === undefined) return;
    if (reordering) {
      loadAfterReorder = true;
      return;
    }
    store.set({ syncing: true });
    const res = await call("todos.get", { listHref, force });
    if (store.get().currentListHref !== listHref) return;
    if (!res.ok) {
      store.set({ syncing: false });
      handleError(res.error, res.error.code !== "NETWORK");
      return;
    }
    // Keep optimistic (not yet saved) rows.
    const temps = store.get().todos.filter(isPending);
    store.set({
      todos: [...res.data.todos, ...temps],
      todosLoaded: true,
      fetchedAt: res.data.fetchedAt,
      syncing: false,
      offline: !navigator.onLine,
      status: "ready",
      error: undefined,
    });
  }

  const loadLists = async (force: boolean, seq = loadSeq): Promise<void> => {
    const res = await call("lists.get", { force });
    if (seq !== loadSeq) return;
    if (!res.ok) {
      if (store.get().status === "loading") store.set({ status: "error" });
      handleError(res.error, false);
      return;
    }
    const lists = res.data;
    const first = lists[0];
    if (first === undefined) {
      store.set({
        lists,
        status: "no-lists",
        todos: [],
        todosLoaded: false,
        offline: false,
        currentListHref: undefined,
      });
      return;
    }
    const st = store.get();
    const preferred = [st.currentListHref, st.prefs.lastListHref].find((href) => lists.some((l) => l.href === href));
    const current = preferred ?? first.href;
    const changed = current !== st.currentListHref;
    store.set({
      lists,
      currentListHref: current,
      status: "ready",
      ...(changed ? { todos: [], todosLoaded: false } : {}),
    });
    await loadTodos(force);
  };

  const load = async (): Promise<void> => {
    loadSeq += 1;
    const seq = loadSeq;
    const st = store.get();
    if (st.status === "idle" || st.status === "not-configured" || st.status === "auth")
      store.set({ status: "loading" });
    const [status, prefs] = await Promise.all([call("status.get"), call("prefs.get")]);
    if (seq !== loadSeq) return;
    if (prefs.ok) store.set({ prefs: prefs.data });
    if (!status.ok) {
      handleError(status.error);
      return;
    }
    if (!status.data.configured) {
      store.set({ status: "not-configured" });
      return;
    }
    if (status.data.username !== undefined) store.set({ username: status.data.username });
    await loadLists(false, seq);
  };

  const refresh = async (force: boolean): Promise<void> => {
    const st = store.get();
    if (st.status === "ready" || st.status === "no-lists" || st.status === "error") {
      if (force) store.set({ offline: false });
      await loadLists(force);
    } else {
      await load();
    }
  };

  const onRetry = (): void => {
    void refresh(true);
  };

  // ---------- lists ----------

  const selectList = (href: string): void => {
    setMenu(false);
    if (href === store.get().currentListHref) return;
    closeEditor();
    store.set({ currentListHref: href, todos: [], todosLoaded: false });
    void call("prefs.set", { lastListHref: href });
    void loadTodos(false);
  };

  const createList = async (name: string): Promise<void> => {
    creatingList = true;
    render();
    const res = await call("lists.create", { name });
    creatingList = false;
    newListOpen = false;
    if (!res.ok) {
      handleError(res.error);
      render();
      return;
    }
    const known = store.get().lists;
    const lists = known.some((l) => l.href === res.data.href) ? known : [...known, res.data];
    void call("prefs.set", { lastListHref: res.data.href });
    store.set({
      lists,
      status: "ready",
      menuOpen: false,
      currentListHref: res.data.href,
      todos: [],
      todosLoaded: false,
    });
    await loadTodos(false);
    quickInput.focus();
  };

  // ---------- to-do mutations ----------

  const replaceTodo = (t: Todo): void => {
    store.set({ todos: store.get().todos.map((x) => (x.href === t.href ? t : x)) });
  };

  const quickCreate = async (): Promise<void> => {
    const summary = quickInput.value.trim();
    const listHref = store.get().currentListHref;
    if (summary === "" || listHref === undefined || !canWrite()) return;
    quickInput.value = "";
    tempCounter += 1;
    const temp: Todo = {
      href: `${PENDING_PREFIX}${String(tempCounter)}`,
      etag: "",
      listHref,
      uid: `pending-${String(tempCounter)}`,
      summary,
      description: "",
      priority: 0,
      status: "NEEDS-ACTION",
      categories: [],
      recurring: false,
      createdAt: new Date().toISOString(),
    };
    store.set({ todos: [...store.get().todos, temp] });
    const res = await call("todo.create", { listHref, draft: { summary } });
    const without = store.get().todos.filter((t) => t.href !== temp.href);
    if (!res.ok) {
      store.set({ todos: without });
      if (quickInput.value === "") quickInput.value = summary;
      handleError(res.error);
      if (res.error.code === "NETWORK") toasts.show(ERROR_TEXT.NETWORK);
      return;
    }
    const created = res.data;
    const exists = without.some((t) => t.href === created.href);
    store.set({ todos: exists ? without.map((t) => (t.href === created.href ? created : t)) : [...without, created] });
  };

  const toggleTodo = async (t: Todo): Promise<void> => {
    if (!canWrite() || t.recurring || toggling.has(t.href)) return;
    const completed = !isDone(t);
    toggling.set(t.href, { checked: completed, groupStatus: t.status });
    render();
    const [res] = await Promise.all([
      call("todo.update", { href: t.href, etag: t.etag, patch: { completed } }),
      sleep(TOGGLE_SETTLE_MS),
    ]);
    toggling.delete(t.href);
    if (res.ok) {
      replaceTodo(res.data);
    } else {
      render();
      onWriteError(res.error);
    }
  };

  const saveEdit = async (t: Todo, patch: TodoPatch): Promise<void> => {
    if (Object.keys(patch).length === 0) {
      closeEditor();
      return;
    }
    const res = await call("todo.update", { href: t.href, etag: t.etag, patch });
    if (res.ok) {
      closeEditor();
      replaceTodo(res.data);
      return;
    }
    if (res.error.code === "CONFLICT") closeEditor();
    onWriteError(res.error);
  };

  const undoDelete = async (token: string): Promise<void> => {
    const u = await call("todo.undoDelete", { undoToken: token });
    if (!u.ok) {
      handleError(u.error);
      return;
    }
    if (!store.get().todos.some((x) => x.href === u.data.href)) store.set({ todos: [...store.get().todos, u.data] });
  };

  const deleteTodo = async (t: Todo): Promise<void> => {
    if (!canWrite()) return;
    if (editor?.href === t.href) closeEditor();
    store.set({ todos: store.get().todos.filter((x) => x.href !== t.href) });
    const res = await call("todo.delete", { href: t.href, etag: t.etag });
    if (!res.ok) {
      store.set({ todos: [...store.get().todos, t] });
      onWriteError(res.error);
      return;
    }
    const token = res.data.undoToken;
    toasts.show(S.deleted, {
      label: S.undo,
      run: () => {
        void undoDelete(token);
      },
    });
  };

  /** Moves a to-do among its siblings by writing X-APPLE-SORT-ORDER, optimistically. */
  const reorder = async (siblings: readonly Todo[], from: number, to: number): Promise<void> => {
    const updates = planMove(siblings, from, to);
    if (updates.length === 0 || reordering || !canWrite() || siblings.some((t) => isBusy(t))) return;
    const before = new Map(siblings.map((t) => [t.href, t]));
    reordering = true;
    store.set({ todos: withSortOrders(store.get().todos, updates) });
    const results = await Promise.all(
      updates.map(async (u) => {
        const t = before.get(u.href);
        return t === undefined
          ? undefined
          : call("todo.update", { href: t.href, etag: t.etag, patch: { sortOrder: u.sortOrder } });
      }),
    );
    reordering = false;
    const saved = new Map<string, Todo>();
    for (const r of results) if (r?.ok === true) saved.set(r.data.href, r.data);
    const failure = results.flatMap((r) => (r === undefined || r.ok ? [] : [r.error]))[0];
    // Saved items take the server's copy; failed ones go back to how they were.
    store.set({ todos: store.get().todos.map((t) => saved.get(t.href) ?? before.get(t.href) ?? t) });
    const reload = loadAfterReorder;
    loadAfterReorder = false;
    if (failure !== undefined) onWriteError(failure);
    else if (reload) void loadTodos(false);
  };

  const drag = createRowDrag({
    scroller: body,
    host: el,
    onDrop: (siblings, from, to) => void reorder(siblings, from, to),
    onEnd: () => {
      // Only when needed: re-rendering after a plain click would take focus from the editor it opened.
      if (rowsStale) render();
    },
  });

  const openEditor = (t: Todo): void => {
    if (isPending(t) || editor?.href === t.href) return;
    closeEditor();
    const opened = createTodoEditor({
      todo: t,
      canWrite: canWrite(),
      timeZone,
      onSave: (patch) => void saveEdit(t, patch),
      onCancel: closeEditor,
      onDelete: () => void deleteTodo(t),
    });
    editor = opened;
    store.set({ editingHref: t.href });
    opened.focus();
  };

  // ---------- focus ----------

  const activeElementIn = (): Element | null => {
    const root = el.getRootNode();
    return root instanceof ShadowRoot || root instanceof Document ? root.activeElement : null;
  };

  const focusDefault = (): void => {
    if (quickAdd.hidden !== true && !quickInput.disabled) quickInput.focus();
    else (body.querySelector<HTMLElement>("button, input") ?? el).focus();
  };

  /** After a render, moves focus into the content once it is ready, if focus is still on the shell. */
  const maybeFocusContent = (): void => {
    const st = store.get();
    if (!focusOnReady || !st.open) return;
    if (st.status === "idle" || st.status === "loading" || (st.status === "ready" && !st.todosLoaded)) return;
    focusOnReady = false;
    const active = activeElementIn();
    if (active === null || active === el) requestAnimationFrame(focusDefault);
  };

  const captureFocus = (): FocusRef | undefined => {
    const active = activeElementIn();
    if (!(active instanceof HTMLElement) || !body.contains(active)) return undefined;
    const row = active.closest<HTMLElement>("[data-href]");
    const key = active.dataset["focus"];
    const href = row?.dataset["href"];
    if (row === null || key === undefined || href === undefined || row.dataset["editor"] !== undefined)
      return undefined;
    return { href, key };
  };

  const restoreFocus = (f: FocusRef | undefined): void => {
    if (f === undefined) return;
    const row = [...body.querySelectorAll<HTMLElement>("li.row")].find((r) => r.dataset["href"] === f.href);
    row?.querySelector<HTMLElement>(`[data-focus='${f.key}']`)?.focus();
  };

  // ---------- rendering ----------

  const renderMenu = (): void => {
    const st = store.get();
    menu.hidden = !st.menuOpen;
    if (!st.menuOpen) return;
    clear(menu);
    menu.append(
      ...st.lists.map((l) => menuItemView(st, l, selectList)),
      h("div", { class: "menu-sep", role: "separator" }),
    );
    if (newListOpen) {
      const form = createListForm((name) => void createList(name), creatingList);
      form.style.display = "flex";
      form.style.gap = "6px";
      form.style.padding = "4px";
      menu.append(form);
      requestAnimationFrame(() => form.querySelector("input")?.select());
      return;
    }
    const openNewList = (e: Event): void => {
      e.stopPropagation();
      newListOpen = true;
      renderMenu();
    };
    menu.append(
      h(
        "button",
        { class: "menu-item", type: "button", role: "menuitem", onclick: openNewList },
        icon("plus", 16),
        h("span", { class: "name" }, S.newList),
      ),
    );
  };

  const sectionView = (
    id: SectionId,
    rows: readonly Row[],
    count: number,
    writable: boolean,
    now: number,
  ): HTMLElement => {
    const st = store.get();
    const isCompleted = id === "completed";
    const expanded = !isCompleted || st.prefs.showCompleted;
    const headerId = `fmt-sec-${id}`;
    const label = isCompleted ? `${S.sections.completed} (${String(count)})` : S.sections[id];
    const toggleCompleted = (): void => {
      const showCompleted = !st.prefs.showCompleted;
      store.set({ prefs: { ...st.prefs, showCompleted } });
      void call("prefs.set", { showCompleted });
    };
    const header = isCompleted
      ? h(
          "h3",
          { class: "section-header", id: headerId },
          h(
            "button",
            { class: "section-toggle", type: "button", "aria-expanded": String(expanded), onclick: toggleCompleted },
            icon("chevronDown", 14),
            label,
          ),
        )
      : h("h3", { class: "section-header", id: headerId }, label);
    const visible = expanded ? (isCompleted ? rows.slice(0, st.completedLimit) : rows) : [];
    const sortable = writable && !isCompleted && !reordering;
    const canDrag = (i: number): boolean => {
      const sibs = siblingIndices(visible, i);
      return sibs.length > 1 && sibs.every((k) => visible[k] !== undefined && !isBusy(visible[k].todo));
    };
    const items = visible.map((r, i) => {
      if (editor?.href === r.todo.href) return editor.el;
      const tg = toggling.get(r.todo.href);
      const draggable = sortable && r.depth <= MAX_DRAG_DEPTH && canDrag(i);
      return renderRow(r.todo, {
        now,
        timeZone,
        canWrite: writable,
        depth: r.depth,
        checked: tg === undefined ? isDone(r.todo) : tg.checked,
        pending: isPending(r.todo) || tg !== undefined,
        onToggle: (t) => void toggleTodo(t),
        onEdit: openEditor,
        onDelete: (t) => void deleteTodo(t),
        onDragStart: draggable
          ? (e, row) => {
              drag.start(e, row, visible, i);
            }
          : undefined,
      });
    });
    const ul = h("ul", { class: "rows", role: "list", "aria-labelledby": headerId }, items);
    const showMore =
      expanded && isCompleted && rows.length > st.completedLimit
        ? h(
            "button",
            {
              class: "btn show-more",
              type: "button",
              onclick: () => {
                store.set({ completedLimit: st.completedLimit + 100 });
              },
            },
            S.showMore,
          )
        : null;
    return h("section", { class: "section", dataset: { section: id } }, header, ul, showMore);
  };

  const bodyView = (st: State): readonly Node[] => {
    if (st.status === "not-configured")
      return [stateView("calendar", S.notConfigured, ctaButton(S.setUp, openOptions))];
    if (st.status === "auth") return [stateView("lock", S.authFailed, ctaButton(S.updateCredentials, openOptions))];
    if (st.status === "no-lists") {
      return [
        stateView(
          "todo",
          S.noLists,
          h("strong", null, S.createList),
          createListForm((name) => void createList(name), creatingList),
        ),
      ];
    }
    if (st.status === "error" && !st.todosLoaded) {
      const msg = st.error === undefined ? ERROR_TEXT.SERVER : ERROR_TEXT[st.error.code];
      return [stateView("warning", msg, ctaButton(S.retry, onRetry))];
    }
    if (!st.todosLoaded) return [skeleton()];
    const now = Date.now();
    const forGrouping = st.todos.map((t) => {
      const tg = toggling.get(t.href);
      return tg === undefined ? t : { ...t, status: tg.groupStatus };
    });
    const sections = groupTodos(forGrouping, now, timeZone);
    if (sections.every((s) => s.count === 0)) return [stateView("check", S.emptyList)];
    // Drop an editor whose to-do vanished (no store update while rendering).
    if (editor !== undefined && !st.todos.some((t) => t.href === editor?.href)) editor = undefined;
    const writable = canWriteIn(st);
    return sections.filter((s) => s.count > 0).map((s) => sectionView(s.id, s.rows, s.count, writable, now));
  };

  function render(): void {
    const st = store.get();
    const list = currentList(st);
    const ready = st.status === "ready" && list !== undefined;
    switcherBtn.hidden = !ready && st.status !== "no-lists";
    switcherName.textContent = list?.name ?? S.title;
    switcherDot.style.background = list?.color ?? "";
    switcherBtn.setAttribute("aria-expanded", String(st.menuOpen));
    renderMenu();

    refreshBtn.classList.toggle("spin", st.syncing);
    refreshBtn.disabled = st.status === "not-configured";
    quickAdd.hidden = !ready || list.readOnly;
    quickInput.disabled = !canWriteIn(st);

    banner.hidden = !st.offline;
    banner.replaceChildren(
      ...(st.offline
        ? [
            icon("warning", 16),
            h("span", { class: "msg" }, S.offline),
            h("button", { class: "btn", type: "button", onclick: onRetry }, S.retry),
          ]
        : []),
    );

    // A press on a row keeps references to the rows it may move; its end renders if this skipped them.
    rowsStale = drag.active();
    if (!rowsStale) {
      const focus = captureFocus();
      body.replaceChildren(...bodyView(st));
      restoreFocus(focus);
    }
    footer.replaceChildren(...footerView(st, onRetry));
    maybeFocusContent();
  }

  const stopPolling = (): void => {
    window.clearInterval(pollTimer);
  };

  const startPolling = (): void => {
    stopPolling();
    pollTimer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh(false);
    }, POLL_MS);
  };

  // ---------- wiring ----------

  switcherBtn.addEventListener("click", () => {
    setMenu(!store.get().menuOpen);
  });
  refreshBtn.addEventListener("click", onRetry);
  quickAdd.addEventListener("submit", (e) => {
    e.preventDefault();
    void quickCreate();
  });
  /** Esc dismisses the list menu or the editor (standard dismiss, no other key handling). */
  el.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (store.get().menuOpen) {
      e.preventDefault();
      setMenu(false);
      switcherBtn.focus();
    } else if (editor !== undefined) {
      e.preventDefault();
      closeEditor();
    }
  });
  el.addEventListener("click", (e) => {
    if (store.get().menuOpen && !e.composedPath().some((n) => n === menu || n === switcherBtn)) setMenu(false);
  });
  store.subscribe(render);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && store.get().open) void refresh(false);
  });
  window.addEventListener("online", () => {
    if (store.get().open) void refresh(true);
  });
  window.addEventListener("offline", () => {
    store.set({ offline: true });
  });
  render();

  return {
    el,
    refresh,
    open: () => {
      if (store.get().open) return;
      store.set({ open: true });
      hooks.onOpenChange(true);
      startPolling();
      focusOnReady = true;
      requestAnimationFrame(() => {
        el.focus();
      });
      void load();
    },
    close: () => {
      if (!store.get().open) return;
      drag.cancel();
      closeEditor();
      store.set({ open: false, menuOpen: false });
      stopPolling();
      hooks.onOpenChange(false);
    },
    handleEvent: (e) => {
      const st = store.get();
      switch (e.type) {
        case "auth.changed":
          store.set({
            todos: [],
            todosLoaded: false,
            lists: [],
            status: "idle",
            currentListHref: undefined,
            username: undefined,
          });
          if (st.open) void load();
          return;
        case "lists.changed":
          if (st.open) void loadLists(false);
          return;
        case "todos.changed":
          if (st.open && e.listHref === st.currentListHref) void loadTodos(false);
          return;
        case "prefs.changed":
          store.set({ prefs: e.prefs });
      }
    },
  };
}
