import { h } from "./dom.ts";

export interface ToastAction {
  readonly label: string;
  readonly run: () => void;
}

export interface Toasts {
  readonly el: HTMLElement;
  /** Shows a toast (at most three at once) and returns a function that dismisses it. */
  readonly show: (message: string, action?: ToastAction, timeoutMs?: number) => () => void;
  readonly clear: () => void;
}

const MAX_TOASTS = 3;

export function createToasts(): Toasts {
  const el = h("div", { class: "toasts", "aria-live": "polite", role: "status" });
  return {
    el,
    show: (message, action, timeoutMs = 5000) => {
      const toast = h("div", { class: "toast" }, h("span", { class: "msg" }, message));
      const dismiss = (): void => {
        window.clearTimeout(timer);
        toast.remove();
      };
      if (action) {
        const run = (): void => {
          dismiss();
          action.run();
        };
        toast.append(h("button", { class: "btn", type: "button", onclick: run }, action.label));
      }
      while (el.childElementCount >= MAX_TOASTS) el.firstElementChild?.remove();
      el.append(toast);
      const timer = window.setTimeout(dismiss, timeoutMs);
      return dismiss;
    },
    clear: () => {
      el.replaceChildren();
    },
  };
}
