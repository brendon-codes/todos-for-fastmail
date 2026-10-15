import { S } from "../../shared/strings.ts";
import { h } from "./dom.ts";
import { icon } from "./icons.ts";
import type { IconName } from "./icons.ts";

export function stateView(iconName: IconName, text: string, ...extra: Node[]): HTMLElement {
  return h("div", { class: "state", dataset: { state: iconName } }, icon(iconName, 32), h("p", null, text), ...extra);
}

export function ctaButton(label: string, onclick: () => void): HTMLButtonElement {
  return h("button", { class: "btn btn-cta", type: "button", onclick }, label);
}

export function skeleton(): HTMLElement {
  const widths = [72, 54, 64];
  return h(
    "div",
    { class: "skeletons", "aria-busy": "true", "aria-label": "Loading" },
    widths.map((w) =>
      h("div", { class: "skeleton" }, h("div", { class: "c" }), h("div", { class: "b", style: `width:${w}%` })),
    ),
  );
}

export function createListForm(onCreate: (name: string) => void, busy: boolean): HTMLFormElement {
  const input = h("input", {
    class: "input",
    type: "text",
    value: S.defaultListName,
    maxlength: "200",
    "aria-label": S.listName,
    disabled: busy,
  });
  const form = h(
    "form",
    {
      class: "create-list",
      onsubmit: (e: Event) => {
        e.preventDefault();
        const name = input.value.trim();
        if (name) onCreate(name);
      },
    },
    input,
    h("button", { class: "btn btn-cta", type: "submit", disabled: busy }, S.create),
  );
  return form;
}
