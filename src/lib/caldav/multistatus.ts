import { appFailure } from "../../shared/result.ts";
import { child, children, isXmlError, parseXml, text } from "../xml/parse.ts";
import type { XmlElement } from "../xml/parse.ts";
import { NS_DAV } from "./bodies.ts";

export interface PropStat {
  status: number;
  props: XmlElement[];
}

export interface MultiStatusResponse {
  href: string;
  status?: number;
  propstats: PropStat[];
}

export function parseStatusLine(s: string): number {
  const m = /^HTTP\/\d(?:\.\d)?\s+(\d{3})/u.exec(s.trim());
  return m ? Number(m[1]) : 0;
}

export function parseMultiStatus(body: string): MultiStatusResponse[] {
  let root: XmlElement;
  try {
    root = parseXml(body);
  } catch (e) {
    if (isXmlError(e)) throw appFailure("PROTOCOL", `Bad XML: ${e.message}`);
    throw e;
  }
  if (root.ns !== NS_DAV || root.local !== "multistatus") {
    throw appFailure("PROTOCOL", `Expected DAV:multistatus, got ${root.local}`);
  }
  return children(root, NS_DAV, "response").map((r) => {
    const out: MultiStatusResponse = {
      href: text(child(r, NS_DAV, "href")),
      propstats: children(r, NS_DAV, "propstat").map((ps) => ({
        status: parseStatusLine(text(child(ps, NS_DAV, "status"))),
        props: child(ps, NS_DAV, "prop")?.children ?? [],
      })),
    };
    const st = child(r, NS_DAV, "status");
    if (st) out.status = parseStatusLine(text(st));
    return out;
  });
}

/** Props from 200 propstats only. */
export function okProps(r: MultiStatusResponse): XmlElement[] {
  return r.propstats.filter((p) => p.status >= 200 && p.status < 300).flatMap((p) => p.props);
}

export function findProp(r: MultiStatusResponse, ns: string, local: string): XmlElement | undefined {
  return okProps(r).find((p) => p.ns === ns && p.local === local);
}
