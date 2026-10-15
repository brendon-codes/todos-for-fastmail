type Child = Node | string | number | false | null | undefined;
type Handler = (e: Event) => void;
type AttrValue = string | number | boolean | null | undefined;

/** Attributes (`true` = empty attribute, `false`/`null`/`undefined` = omitted), `on*` listeners and `dataset`. */
export interface Props {
  readonly [key: string]: AttrValue | Handler | Readonly<Record<string, string>>;
}

/** Tiny DOM builder. Strings and numbers become text nodes. Never uses innerHTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props?: Props | null,
  ...children: ReadonlyArray<Child | readonly Child[]>
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (typeof v === "function") {
      if (key.startsWith("on")) el.addEventListener(key.slice(2).toLowerCase(), v);
    } else if (typeof v === "object") {
      if (key === "dataset") for (const [dk, dv] of Object.entries(v)) el.dataset[dk] = dv;
    } else if (key === "value" && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
      el.value = String(v);
    } else if (key === "checked" && el instanceof HTMLInputElement) {
      el.checked = v === true;
    } else {
      el.setAttribute(key, v === true ? "" : String(v));
    }
  }
  append(el, children);
  return el;
}

export function append(el: ParentNode, children: ReadonlyArray<Child | readonly Child[]>): void {
  const nodes = children
    .flat()
    .filter((c): c is Node | string | number => c !== null && c !== undefined && c !== false)
    .map((c) => (typeof c === "number" ? String(c) : c));
  el.append(...nodes);
}

export function clear(el: ParentNode): void {
  el.replaceChildren();
}
