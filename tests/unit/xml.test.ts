import { describe, expect, test } from "bun:test";
import { escapeXml } from "../../src/lib/xml/escape.ts";
import { attr, child, children, decodeEntities, isXmlError, parseXml, text } from "../../src/lib/xml/parse.ts";

describe("parseXml", () => {
  test("resolves default and prefixed namespaces", () => {
    const root = parseXml(
      `<?xml version="1.0"?><!-- c --><multistatus xmlns="DAV:" xmlns:C="urn:x"><response><C:item a="1" C:b="2"/></response></multistatus>`,
    );
    expect(root.ns).toBe("DAV:");
    expect(root.local).toBe("multistatus");
    const item = child(child(root, "DAV:", "response"), "urn:x", "item");
    expect(item).toBeDefined();
    expect(item && attr(item, "a")).toBe("1");
    expect(item && attr(item, "b", "urn:x")).toBe("2");
    expect(item && attr(item, "b")).toBeUndefined();
  });

  test("handles prefix redeclaration in nested scope", () => {
    const root = parseXml(`<p:a xmlns:p="urn:one"><p:b xmlns:p="urn:two"><p:c/></p:b><p:d/></p:a>`);
    const b = root.children[0];
    expect(b?.ns).toBe("urn:two");
    expect(b?.children[0]?.ns).toBe("urn:two");
    expect(root.children[1]?.ns).toBe("urn:one");
  });

  test("decodes entities, char refs and CDATA", () => {
    const root = parseXml(`<a>x &amp; y &lt;z&gt; &#65;&#x42; &quot;&apos;<![CDATA[<raw & stuff>]]></a>`);
    expect(root.text).toBe(`x & y <z> AB "'<raw & stuff>`);
  });

  test("keeps whitespace in text and trims via text()", () => {
    const root = parseXml(`<a>\n  hello \n</a>`);
    expect(root.text).toBe("\n  hello \n");
    expect(text(root)).toBe("hello");
    expect(text(undefined)).toBe("");
  });

  test("skips DOCTYPE with internal subset and PIs", () => {
    const root = parseXml(`<!DOCTYPE a [<!ENTITY x "y">]><?pi data?><a><?inner?>t</a>`);
    expect(root.text).toBe("t");
  });

  test("children() filters by namespace", () => {
    const root = parseXml(`<a xmlns="urn:a" xmlns:b="urn:b"><x/><b:x/><x/></a>`);
    expect(children(root, "urn:a", "x")).toHaveLength(2);
    expect(children(undefined, "urn:a", "x")).toEqual([]);
  });

  test.each([
    ["<a>", "Unclosed"],
    ["<a></b>", "Mismatched"],
    ["<a/><b/>", "Multiple root"],
    ["<p:a/>", "Unbound"],
    ["<a q=1/>", "quoted"],
    ["<a>&bogus;</a>", "Unknown entity"],
    ["<a>&amp</a>", "Unterminated entity"],
    ["<a>&#xZZ;</a>", "Bad character"],
    ["<a>&#12a;</a>", "Bad character"],
    ["text<a/>", "outside root"],
    ["", "No root"],
    ["<a><!-- x </a>", "Unterminated comment"],
    ["<a x='<'/>", "'<'"],
    ["<a", "Unterminated start tag"],
    ["<a p:x='1' xmlns:q='u'/>", "Unbound"],
    ["<![CDATA[x]]><a/>", "CDATA outside"],
  ])("rejects malformed %p", (src, msg) => {
    expect(() => parseXml(src)).toThrow(/at offset \d+$/u);
    expect(() => parseXml(src)).toThrow(msg);
  });

  test("XmlError carries an offset", () => {
    try {
      parseXml("<a></b>");
      throw new Error("unreachable");
    } catch (e) {
      expect(isXmlError(e)).toBe(true);
      expect(isXmlError(e) ? e.offset : -1).toBe(3);
    }
  });

  test("decodeEntities is a no-op without '&'", () => {
    expect(decodeEntities("plain")).toBe("plain");
  });
});

describe("escapeXml", () => {
  test("escapes the five predefined entities", () => {
    expect(escapeXml(`<a href="x">'&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;");
  });
});
