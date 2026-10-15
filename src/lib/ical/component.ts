import { icalError, parseLine, serializeLine, unfold } from "./lines.ts";
import type { Prop } from "./lines.ts";

export interface Component {
  readonly name: string;
  readonly props: readonly Prop[];
  readonly children: readonly Component[];
}

/** Mutable form used only while parsing; never escapes `parseIcs`. */
interface Building {
  readonly name: string;
  readonly props: Prop[];
  readonly children: Building[];
}

export function parseIcs(src: string): Component {
  const stack: Building[] = [];
  const roots: Building[] = [];
  for (const line of unfold(src)) {
    const p = parseLine(line);
    if (p.name === "BEGIN") {
      const c: Building = { name: p.value.toUpperCase(), props: [], children: [] };
      const parent = stack.at(-1);
      if (parent) parent.children.push(c);
      else if (roots.length > 0) throw icalError("Multiple root components");
      stack.push(c);
    } else if (p.name === "END") {
      const c = stack.pop();
      if (c?.name !== p.value.toUpperCase()) throw icalError(`Mismatched END:${p.value}`);
      if (stack.length === 0) roots.push(c);
    } else {
      const top = stack.at(-1);
      if (!top) throw icalError(`Property outside component: ${p.name}`);
      top.props.push(p);
    }
  }
  const open = stack.at(-1);
  if (open) throw icalError(`Unclosed component ${open.name}`);
  const [root] = roots;
  if (!root) throw icalError("Empty iCalendar data");
  return root;
}

function serializeLines(c: Component): readonly string[] {
  return [`BEGIN:${c.name}`, ...c.props.map(serializeLine), ...c.children.flatMap(serializeLines), `END:${c.name}`];
}

export function serializeIcs(c: Component): string {
  return `${serializeLines(c).join("\r\n")}\r\n`;
}

export function getProp(c: Component, name: string): Prop | undefined {
  return c.props.find((p) => p.name === name);
}

export function getProps(c: Component, name: string): readonly Prop[] {
  return c.props.filter((p) => p.name === name);
}

/** A copy of the component without any prop of this name. */
export function removeProps(c: Component, name: string): Component {
  return { ...c, props: c.props.filter((p) => p.name !== name) };
}

/** A copy with the first prop of this name replaced (keeping its position) and duplicates dropped, or the prop appended. */
export function setProp(c: Component, prop: Prop): Component {
  const i = c.props.findIndex((p) => p.name === prop.name);
  if (i === -1) return { ...c, props: [...c.props, prop] };
  return {
    ...c,
    props: c.props.flatMap((p, j) => {
      if (j === i) return [prop];
      return p.name === prop.name ? [] : [p];
    }),
  };
}

/** A copy with `fn` applied to the first child for which `match` is true. */
export function updateChild(
  c: Component,
  match: (child: Component) => boolean,
  fn: (child: Component) => Component,
): Component {
  const i = c.children.findIndex(match);
  if (i === -1) return c;
  return { ...c, children: c.children.map((ch, j) => (j === i ? fn(ch) : ch)) };
}
