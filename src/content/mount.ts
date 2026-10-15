import panelCss from "./ui/panel.css" with { type: "text" };
import tokensCss from "./ui/tokens.css" with { type: "text" };

export interface Mounted {
  readonly host: HTMLElement;
  readonly root: ShadowRoot;
  readonly container: HTMLElement;
  readonly destroy: () => void;
}

const HOST_ID = "fmt-root";
const ISOLATED_EVENTS = ["keydown", "keyup", "keypress", "input", "paste", "copy", "cut"] as const;

/** A constructable stylesheet, or a <style> element where adoptedStyleSheets is unavailable. */
function stylesFor(css: string): CSSStyleSheet | HTMLStyleElement {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    return sheet;
  } catch {
    const style = document.createElement("style");
    style.textContent = css;
    return style;
  }
}

/** Creates the shadow host; the sidebar tab controller decides where it is attached. */
export function mount(): Mounted {
  document.querySelector(`#${HOST_ID}`)?.remove();
  const host = document.createElement("div");
  host.id = HOST_ID;
  host.setAttribute("style", "all: initial; display: block; position: relative; height: 100%; min-height: 0;");
  // E2E builds use an open root so Playwright can pierce it; production stays closed.
  const root = host.attachShadow({ mode: __MODE__ === "e2e" ? "open" : "closed" });
  const styles = stylesFor(`${tokensCss}\n${panelCss}`);
  if (styles instanceof CSSStyleSheet) root.adoptedStyleSheets = [styles];
  else root.append(styles);

  // Keep typing inside the panel from reaching Fastmail's global shortcuts.
  for (const type of ISOLATED_EVENTS) {
    root.addEventListener(type, (e) => {
      e.stopPropagation();
    });
  }

  const container = document.createElement("div");
  container.className = "root";
  root.append(container);

  return {
    host,
    root,
    container,
    destroy() {
      host.remove();
    },
  };
}
