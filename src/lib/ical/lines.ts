/** RFC 5545 content-line handling: unfolding, folding, parsing and TEXT escaping. */

export type Param = [name: string, values: string[]];

export interface Prop {
  /** Upper-cased property name. */
  name: string;
  params: Param[];
  /** Raw value, still TEXT-escaped where applicable. */
  value: string;
}

export interface IcalError extends Error {
  readonly name: "IcalError";
}

export function icalError(message: string): IcalError {
  return Object.assign(new Error(message), { name: "IcalError" as const });
}

export function isIcalError(e: unknown): e is IcalError {
  return e instanceof Error && e.name === "IcalError";
}

export function unfold(src: string): string[] {
  const normalized = src.replaceAll(/\r\n?/gu, "\n");
  return normalized
    .replaceAll(/\n[ \t]/gu, "")
    .split("\n")
    .filter((l) => l !== "");
}

const encoder = new TextEncoder();

/** Folds a line at 75 octets without splitting a UTF-8 sequence. */
export function fold(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = "";
  let size = 0;
  let limit = 75;
  for (const ch of line) {
    const n = encoder.encode(ch).length;
    if (size + n > limit) {
      parts.push(current);
      current = "";
      size = 0;
      // Continuation lines start with one space, which counts toward the 75 octets.
      limit = 74;
    }
    current += ch;
    size += n;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

function needsQuote(v: string): boolean {
  return /[;:,]/u.test(v);
}

export function parseLine(line: string): Prop {
  let i = 0;
  const nameMatch = /^[A-Za-z0-9-]+/u.exec(line);
  if (!nameMatch) throw icalError(`Bad content line: ${line.slice(0, 40)}`);
  const name = nameMatch[0].toUpperCase();
  i = name.length;
  const params: Param[] = [];
  while (line[i] === ";") {
    i++;
    const eq = line.indexOf("=", i);
    if (eq === -1) throw icalError(`Bad parameter in: ${line.slice(0, 40)}`);
    const pname = line.slice(i, eq).toUpperCase();
    i = eq + 1;
    const values: string[] = [];
    for (;;) {
      if (line[i] === '"') {
        const end = line.indexOf('"', i + 1);
        if (end === -1) throw icalError(`Unterminated quoted parameter in: ${line.slice(0, 40)}`);
        values.push(line.slice(i + 1, end));
        i = end + 1;
      } else {
        let j = i;
        while (j < line.length && line[j] !== "," && line[j] !== ";" && line[j] !== ":") j++;
        values.push(line.slice(i, j));
        i = j;
      }
      if (line[i] === ",") {
        i++;
        continue;
      }
      break;
    }
    params.push([pname, values]);
  }
  if (line[i] !== ":") throw icalError(`Missing ':' in: ${line.slice(0, 40)}`);
  return { name, params, value: line.slice(i + 1) };
}

export function serializeLine(p: Prop): string {
  let s = p.name;
  for (const [name, values] of p.params) {
    s += `;${name}=${values.map((v) => (needsQuote(v) ? `"${v}"` : v)).join(",")}`;
  }
  return fold(`${s}:${p.value}`);
}

export function escapeText(s: string): string {
  return s.replaceAll(/[\\;,]/gu, (c) => `\\${c}`).replaceAll(/\r?\n/gu, "\\n");
}

export function unescapeText(s: string): string {
  return s.replaceAll(/\\([\\;,nN])/gu, (_m, c: string) => (c === "n" || c === "N" ? "\n" : c));
}

/** Splits a multi-valued TEXT property (e.g. CATEGORIES) on unescaped commas. */
export function splitTextList(raw: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c === "\\" && i + 1 < raw.length) {
      cur += c + raw[i + 1];
      i++;
    } else if (c === ",") {
      out.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  out.push(cur);
  return out.map((s) => unescapeText(s)).filter((s) => s !== "");
}

export function getParam(p: Prop, name: string): string | undefined {
  return p.params.find(([n]) => n === name)?.[1][0];
}
