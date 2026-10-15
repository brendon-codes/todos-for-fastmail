import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "../..");

function tsFiles(dir: string): readonly string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return tsFiles(p);
    return p.endsWith(".ts") ? [p] : [];
  });
}

/** Files that break a rule; the test reports their paths. */
function offenders(dirs: readonly string[], bad: RegExp): readonly string[] {
  return dirs
    .flatMap((d) => tsFiles(join(ROOT, d)))
    .filter((f) => bad.test(readFileSync(f, "utf8")))
    .map((f) => f.slice(ROOT.length + 1));
}

describe("source guards", () => {
  test("content UI never assigns innerHTML/outerHTML or uses insertAdjacentHTML", () => {
    expect(offenders(["src/content"], /\b(?:innerHTML|outerHTML)\s*=|insertAdjacentHTML\s*\(/u)).toEqual([]);
  });

  test("functional style: no classes and no `this` (see AGENTS.md)", () => {
    const dirs = ["src", "scripts", "tests/mock-caldav", "tests/e2e"];
    expect(offenders(dirs, /^\s*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s/mu)).toEqual([]);
    expect(offenders(dirs, /\bthis\s*[.[]/u)).toEqual([]);
  });
});
