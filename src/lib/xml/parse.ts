/**
 * Minimal namespace-aware XML parser for WebDAV multistatus responses.
 * Runs in MV3 service workers (no DOMParser) and in bun test.
 */

export interface XmlAttr {
  ns: string;
  local: string;
  value: string;
}

export interface XmlElement {
  ns: string;
  local: string;
  attrs: XmlAttr[];
  children: XmlElement[];
  /** Concatenated direct text and CDATA content (untrimmed). */
  text: string;
}

export interface XmlError extends Error {
  readonly name: "XmlError";
  readonly offset: number;
}

export function xmlError(message: string, offset: number): XmlError {
  return Object.assign(new Error(`${message} at offset ${String(offset)}`), { name: "XmlError" as const, offset });
}

export function isXmlError(e: unknown): e is XmlError {
  return e instanceof Error && e.name === "XmlError";
}

const XML_NS = "http://www.w3.org/XML/1998/namespace";
const XMLNS_NS = "http://www.w3.org/2000/xmlns/";
const NAME_RE = /[^\s/>=]+/uy;

const ENTITIES: Record<string, string> = {
  lt: "<",
  gt: ">",
  amp: "&",
  quot: '"',
  apos: "'",
};

export function decodeEntities(s: string, offset = 0): string {
  if (!s.includes("&")) return s;
  return s.replaceAll(/&([^;\s&]*);?/gu, (m, name: string, idx: number) => {
    if (!m.endsWith(";")) throw xmlError(`Unterminated entity "${m}"`, offset + idx);
    if (name.startsWith("#x") || name.startsWith("#X")) {
      const cp = Number.parseInt(name.slice(2), 16);
      if (!Number.isFinite(cp) || !/^[0-9a-f]+$/iu.test(name.slice(2))) {
        throw xmlError(`Bad character reference "${m}"`, offset + idx);
      }
      return String.fromCodePoint(cp);
    }
    if (name.startsWith("#")) {
      if (!/^[0-9]+$/u.test(name.slice(1))) {
        throw xmlError(`Bad character reference "${m}"`, offset + idx);
      }
      return String.fromCodePoint(Number(name.slice(1)));
    }
    const v = ENTITIES[name];
    if (v === undefined) throw xmlError(`Unknown entity "${m}"`, offset + idx);
    return v;
  });
}

interface RawElement {
  qname: string;
  rawAttrs: Array<[string, string]>;
  scope: Map<string, string>;
  el: XmlElement;
}

function splitQName(qname: string): [string, string] {
  const i = qname.indexOf(":");
  return i === -1 ? ["", qname] : [qname.slice(0, i), qname.slice(i + 1)];
}

export function parseXml(src: string): XmlElement {
  let pos = 0;
  const len = src.length;
  const stack: RawElement[] = [];
  let root: XmlElement | undefined;
  const rootScope = new Map<string, string>([
    ["", ""],
    ["xml", XML_NS],
    ["xmlns", XMLNS_NS],
  ]);

  const expect = (s: string): void => {
    if (!src.startsWith(s, pos)) throw xmlError(`Expected "${s}"`, pos);
    pos += s.length;
  };

  const skipUntil = (end: string, what: string): string => {
    const i = src.indexOf(end, pos);
    if (i === -1) throw xmlError(`Unterminated ${what}`, pos);
    const out = src.slice(pos, i);
    pos = i + end.length;
    return out;
  };

  const skipWs = (): void => {
    while (pos < len && /\s/u.test(src.charAt(pos))) pos++;
  };

  const readName = (): string => {
    NAME_RE.lastIndex = pos;
    const m = NAME_RE.exec(src);
    if (!m) throw xmlError("Expected name", pos);
    pos += m[0].length;
    return m[0];
  };

  const appendText = (t: string): void => {
    const top = stack.at(-1);
    if (top) {
      top.el.text += t;
    } else if (t.trim() !== "") {
      throw xmlError("Text outside root element", pos);
    }
  };

  while (pos < len) {
    if (src[pos] !== "<") {
      const next = src.indexOf("<", pos);
      const end = next === -1 ? len : next;
      const start = pos;
      appendText(decodeEntities(src.slice(pos, end), start));
      pos = end;
      continue;
    }
    if (src.startsWith("<?", pos)) {
      pos += 2;
      skipUntil("?>", "processing instruction");
      continue;
    }
    if (src.startsWith("<!--", pos)) {
      pos += 4;
      skipUntil("-->", "comment");
      continue;
    }
    if (src.startsWith("<![CDATA[", pos)) {
      pos += 9;
      const start = pos;
      const t = skipUntil("]]>", "CDATA section");
      if (stack.length === 0) throw xmlError("CDATA outside root element", start);
      appendText(t);
      continue;
    }
    if (src.startsWith("<!DOCTYPE", pos) || src.startsWith("<!doctype", pos)) {
      // Skip, including an optional internal subset.
      let depth = 0;
      while (pos < len) {
        const c = src[pos++];
        if (c === "[") depth++;
        else if (c === "]") depth--;
        else if (c === ">" && depth <= 0) break;
      }
      continue;
    }
    if (src.startsWith("</", pos)) {
      const start = pos;
      pos += 2;
      const name = readName();
      skipWs();
      expect(">");
      const top = stack.pop();
      if (!top || top.qname !== name) {
        throw xmlError(`Mismatched closing tag </${name}>`, start);
      }
      if (stack.length === 0) root = top.el;
      continue;
    }

    // Start tag.
    const start = pos;
    pos += 1;
    if (stack.length === 0 && root) throw xmlError("Multiple root elements", start);
    const qname = readName();
    const rawAttrs: Array<[string, string]> = [];
    let selfClosing = false;
    for (;;) {
      skipWs();
      if (pos >= len) throw xmlError("Unterminated start tag", start);
      if (src.startsWith("/>", pos)) {
        pos += 2;
        selfClosing = true;
        break;
      }
      if (src[pos] === ">") {
        pos += 1;
        break;
      }
      const aname = readName();
      skipWs();
      expect("=");
      skipWs();
      const q = src[pos];
      if (q !== '"' && q !== "'") throw xmlError("Expected quoted attribute value", pos);
      pos += 1;
      const vstart = pos;
      const raw = skipUntil(q, "attribute value");
      if (raw.includes("<")) throw xmlError("'<' in attribute value", vstart);
      rawAttrs.push([aname, decodeEntities(raw, vstart)]);
    }

    const parentScope = stack.at(-1)?.scope ?? rootScope;
    let scope = parentScope;
    for (const [n, v] of rawAttrs) {
      if (n === "xmlns" || n.startsWith("xmlns:")) {
        if (scope === parentScope) scope = new Map(parentScope);
        scope.set(n === "xmlns" ? "" : n.slice(6), v);
      }
    }

    const [prefix, local] = splitQName(qname);
    const ns = scope.get(prefix);
    if (ns === undefined) throw xmlError(`Unbound namespace prefix "${prefix}"`, start);
    const attrs: XmlAttr[] = [];
    for (const [n, v] of rawAttrs) {
      if (n === "xmlns" || n.startsWith("xmlns:")) continue;
      const [ap, al] = splitQName(n);
      // Unprefixed attributes are in no namespace.
      const ans = ap === "" ? "" : scope.get(ap);
      if (ans === undefined) throw xmlError(`Unbound namespace prefix "${ap}"`, start);
      attrs.push({ ns: ans, local: al, value: v });
    }
    const el: XmlElement = { ns, local, attrs, children: [], text: "" };
    stack.at(-1)?.el.children.push(el);
    if (selfClosing) {
      if (stack.length === 0) root = el;
    } else {
      stack.push({ qname, rawAttrs, scope, el });
    }
  }

  if (stack.length > 0) throw xmlError(`Unclosed element <${stack.at(-1)?.qname}>`, pos);
  if (!root) throw xmlError("No root element", pos);
  return root;
}

export function child(el: XmlElement | undefined, ns: string, local: string): XmlElement | undefined {
  return el?.children.find((c) => c.ns === ns && c.local === local);
}

export function children(el: XmlElement | undefined, ns: string, local: string): XmlElement[] {
  return el ? el.children.filter((c) => c.ns === ns && c.local === local) : [];
}

export function text(el: XmlElement | undefined): string {
  return el ? el.text.trim() : "";
}

export function attr(el: XmlElement, local: string, ns = ""): string | undefined {
  return el.attrs.find((a) => a.ns === ns && a.local === local)?.value;
}
