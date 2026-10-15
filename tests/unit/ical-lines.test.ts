import { describe, expect, test } from "bun:test";
import { getProp, parseIcs, removeProps, serializeIcs, setProp } from "../../src/lib/ical/component.ts";
import {
  escapeText,
  fold,
  getParam,
  isIcalError,
  parseLine,
  serializeLine,
  splitTextList,
  unescapeText,
  unfold,
} from "../../src/lib/ical/lines.ts";

const octets = (s: string): number => new TextEncoder().encode(s).length;

describe("unfold", () => {
  test("joins CRLF and LF continuations with space or tab", () => {
    expect(unfold("A:one\r\n two\r\nB:x\n\tyz\nC:z\r\n")).toEqual(["A:onetwo", "B:xyz", "C:z"]);
  });
});

describe("fold", () => {
  test("leaves short lines alone", () => {
    expect(fold("SUMMARY:short")).toBe("SUMMARY:short");
  });

  test("folds at 75 octets with continuation space", () => {
    const line = `DESCRIPTION:${"x".repeat(200)}`;
    const parts = fold(line).split("\r\n");
    expect(parts.length).toBeGreaterThan(2);
    for (const p of parts) expect(octets(p)).toBeLessThanOrEqual(75);
    expect(parts.slice(1).every((p) => p.startsWith(" "))).toBe(true);
    expect(unfold(fold(line))).toEqual([line]);
  });

  test("never splits multibyte sequences", () => {
    const line = `SUMMARY:${"\u00E4\u20AC\u{1D11E}".repeat(40)}`;
    const folded = fold(line);
    for (const p of folded.split("\r\n")) {
      expect(octets(p)).toBeLessThanOrEqual(75);
      expect(p.includes("\uFFFD")).toBe(false);
    }
    expect(unfold(folded)).toEqual([line]);
  });
});

describe("content lines", () => {
  test("parses params with quoted values containing ':' and ';'", () => {
    const p = parseLine(`ATTENDEE;CN="Doe; John";X-URL="http://x:1";ROLE=REQ,OPT:mailto:j@x.test`);
    expect(p.name).toBe("ATTENDEE");
    expect(p.params).toEqual([
      ["CN", ["Doe; John"]],
      ["X-URL", ["http://x:1"]],
      ["ROLE", ["REQ", "OPT"]],
    ]);
    expect(p.value).toBe("mailto:j@x.test");
    expect(getParam(p, "CN")).toBe("Doe; John");
    expect(serializeLine(p)).toBe(`ATTENDEE;CN="Doe; John";X-URL="http://x:1";ROLE=REQ,OPT:mailto:j@x.test`);
  });

  test("upper-cases names", () => {
    expect(parseLine("summary;value=TEXT:x").name).toBe("SUMMARY");
  });

  test.each(["", ":novalue", "NAME", "NAME;P:x", 'NAME;P="unterminated:x'])("rejects %p", (l) => {
    let thrown: unknown;
    try {
      parseLine(l);
    } catch (e) {
      thrown = e;
    }
    expect(isIcalError(thrown)).toBe(true);
  });
});

describe("TEXT escaping", () => {
  test("round-trips special characters", () => {
    const s = "a\\b;c,d\ne";
    expect(escapeText(s)).toBe("a\\\\b\\;c\\,d\\ne");
    expect(unescapeText(escapeText(s))).toBe(s);
    expect(unescapeText("x\\Ny")).toBe("x\ny");
  });

  test("splits lists on unescaped commas only", () => {
    expect(splitTextList("a,b\\,c,,d")).toEqual(["a", "b,c", "d"]);
  });
});

describe("components", () => {
  test("parses and serializes nested components", () => {
    const src = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VTODO\r\nUID:1\r\nEND:VTODO\r\nEND:VCALENDAR\r\n";
    const c = parseIcs(src);
    expect(c.children[0]?.name).toBe("VTODO");
    expect(serializeIcs(c)).toBe(src);
  });

  test.each([
    ["UID:1\r\n", "outside"],
    ["BEGIN:A\r\nEND:B\r\n", "Mismatched"],
    ["BEGIN:A\r\n", "Unclosed"],
    ["", "Empty"],
    ["BEGIN:A\r\nEND:A\r\nBEGIN:B\r\nEND:B\r\n", "Multiple"],
  ])("rejects %p", (src, msg) => {
    expect(() => parseIcs(src)).toThrow(msg);
  });

  test("setProp/removeProps return new components and leave the input untouched", () => {
    const c = parseIcs("BEGIN:X\r\nA:1\r\nB:1\r\nA:2\r\nC:1\r\nEND:X\r\n");
    const before = structuredClone(c);
    const replaced = setProp(c, { name: "A", params: [], value: "9" });
    expect(replaced.props.map((p) => `${p.name}:${p.value}`)).toEqual(["A:9", "B:1", "C:1"]);
    expect(setProp(replaced, { name: "D", params: [], value: "1" }).props.at(-1)?.name).toBe("D");
    expect(getProp(removeProps(replaced, "B"), "B")).toBeUndefined();
    expect(c).toEqual(before);
  });
});
