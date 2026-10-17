/** Hand-authored 20x20 stroke icons (stroke 1.5, currentColor), built with DOM APIs only. */

const SVG_NS = "http://www.w3.org/2000/svg";

const PATHS = {
  plus: ["M10 4.5v11", "M4.5 10h11"],
  check: ["M5 10.5l3.2 3L15 6.5"],
  refresh: ["M15.5 8A6 6 0 0 0 4.6 6.6", "M4.5 12a6 6 0 0 0 10.9 1.4", "M4.5 3.5v3.2h3.2", "M15.5 16.5v-3.2h-3.2"],
  settings: [
    "M10 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z",
    "M16.2 11.6l1.3 1-1.6 2.8-1.6-.6a6 6 0 0 1-1.6.9l-.3 1.8H9.2l-.3-1.8a6 6 0 0 1-1.6-.9l-1.6.6-1.6-2.8 1.3-1a6 6 0 0 1 0-1.8l-1.3-1 1.6-2.8 1.6.6a6 6 0 0 1 1.6-.9l.3-1.8h3.2l.3 1.8a6 6 0 0 1 1.6.9l1.6-.6 1.6 2.8-1.3 1a6 6 0 0 1 0 1.8z",
  ],
  close: ["M5.5 5.5l9 9", "M14.5 5.5l-9 9"],
  chevronDown: ["M6 8l4 4 4-4"],
  flag: ["M5.5 17V3.5", "M5.5 4h9l-2 3.5 2 3.5h-9"],
  notes: ["M5 6h10", "M5 10h10", "M5 14h6"],
  repeat: ["M4 9V8a3 3 0 0 1 3-3h9", "M13.5 2.5L16 5l-2.5 2.5", "M16 11v1a3 3 0 0 1-3 3H4", "M6.5 17.5L4 15l2.5-2.5"],
  lock: ["M6 9V7a4 4 0 0 1 8 0v2", "M5 9h10v8H5z"],
  edit: ["M12.5 4.5l3 3L8 15H5v-3z", "M11 6l3 3"],
  trash: ["M4.5 6h11", "M8 6V4.5h4V6", "M6 6l.7 10h6.6L14 6", "M8.5 9v4.5", "M11.5 9v4.5"],
  todo: ["M3.5 5.5l1.5 1.5 2.5-3", "M3.5 12l1.5 1.5 2.5-3", "M10 5.5h6.5", "M10 12h6.5", "M10 16h4"],
  warning: ["M10 3.5l7 12.5H3z", "M10 8.5v3.5", "M10 14.2v.1"],
  grip: ["M7.5 5.5v.01", "M12.5 5.5v.01", "M7.5 10v.01", "M12.5 10v.01", "M7.5 14.5v.01", "M12.5 14.5v.01"],
  calendar: ["M4 5.5h12v11H4z", "M4 8.5h12", "M7 3.5v3", "M13 3.5v3"],
} as const;

export type IconName = keyof typeof PATHS;

export function icon(name: IconName, size = 20): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.classList.add("icon", `icon-${name}`);
  for (const d of PATHS[name]) {
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", d);
    svg.append(p);
  }
  return svg;
}
