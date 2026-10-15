/**
 * Builds the extension into dist/ (prod, dev) or dist-e2e/ (e2e).
 * Usage: bun scripts/build.ts --mode=prod|dev|e2e [--watch]
 */
import { copyFileSync, mkdirSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createManifest, HOST_PERMISSIONS, MANIFEST_KEY, PERMISSIONS } from "../src/manifest.ts";
import type { BuildMode } from "../src/manifest.ts";
import { field, readJson, stringField } from "./json.ts";

const ROOT = join(import.meta.dir, "..");
const CALDAV_ORIGIN = "https://caldav.fastmail.com";

const args = process.argv.slice(2);
const modeArg = args.find((a) => a.startsWith("--mode="))?.slice(7) ?? "prod";
if (modeArg !== "prod" && modeArg !== "dev" && modeArg !== "e2e") {
  throw new Error(`Unknown mode ${modeArg}`);
}
const mode: BuildMode = modeArg;
const watchMode = args.includes("--watch");
const OUT = join(ROOT, mode === "e2e" ? "dist-e2e" : "dist");

const version = stringField(readJson(join(ROOT, "package.json")), "version", "package.json");

const URL_ALLOW = [
  /^https:\/\/app\.fastmail\.com(\/|$)/u,
  /^https:\/\/caldav\.fastmail\.com(\/|$)/u,
  /^https:\/\/carddav\.fastmail\.com\/dav\/addressbooks\/$/u,
  /^https:\/\/myfiles\.fastmail\.com\/$/u,
  /^https:\/\/www\.fastmail\.help\//u,
  /^https:\/\/aphex\.io\/\?f=tdff$/u,
  /^http:\/\/www\.w3\.org\/(XML\/1998\/namespace|2000\/(svg|xmlns\/))/u,
  /^http:\/\/calendarserver\.org\/ns\/$/u,
  /^http:\/\/apple\.com\/ns\/ical\/$/u,
];

interface BuildError extends Error {
  readonly name: "BuildError";
}

const isBuildError = (e: unknown): e is BuildError => e instanceof Error && e.name === "BuildError";

function fail(msg: string): never {
  throw Object.assign(new Error(msg), { name: "BuildError" as const });
}

const describe = (e: unknown): unknown => (isBuildError(e) ? `Build failed: ${e.message}` : e);

async function bundle(entry: string, outName: string, format: "esm" | "iife"): Promise<void> {
  const res = await Bun.build({
    entrypoints: [join(ROOT, entry)],
    target: "browser",
    format,
    splitting: false,
    minify: mode === "prod",
    sourcemap: mode === "prod" ? "none" : "linked",
    naming: outName,
    outdir: OUT,
    define: {
      __CALDAV_ORIGIN__: JSON.stringify(CALDAV_ORIGIN),
      __VERSION__: JSON.stringify(version),
      __MODE__: JSON.stringify(mode),
    },
  });
  if (!res.success) {
    for (const log of res.logs) console.error(log);
    fail(`Bundling ${entry} failed`);
  }
}

function assertOutput(): void {
  const manifest = readJson(join(OUT, "manifest.json"));
  if (JSON.stringify(field(manifest, "permissions")) !== JSON.stringify(PERMISSIONS)) fail("Unexpected permissions");
  if (JSON.stringify(field(manifest, "host_permissions")) !== JSON.stringify(HOST_PERMISSIONS)) {
    fail("Unexpected host_permissions");
  }
  if (field(manifest, "key") !== MANIFEST_KEY)
    fail("Manifest must contain MANIFEST_KEY so the extension ID stays fixed");
  const content = readFileSync(join(OUT, "content.js"), "utf8");
  if (/^\s*(import|export)\b/mu.test(content)) fail("content.js must not contain top-level import/export");
  for (const file of ["background.js", "content.js", "options.js"]) {
    const code = readFileSync(join(OUT, file), "utf8");
    if (/\beval\s*\(|new\s+Function\s*\(/u.test(code)) fail(`${file} uses eval/new Function`);
    for (const m of code.matchAll(/https?:\/\/[^\s"'`)<>\\]+/gu)) {
      const url = m[0];
      if (!URL_ALLOW.some((re) => re.test(url))) fail(`${file} references unexpected URL ${url}`);
    }
  }
}

async function build(): Promise<void> {
  const started = performance.now();
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(join(OUT, "icons"), { recursive: true });
  await bundle("src/background/index.ts", "background.js", "esm");
  await bundle("src/content/index.ts", "content.js", "iife");
  await bundle("src/options/options.ts", "options.js", "esm");
  copyFileSync(join(ROOT, "src/options/options.html"), join(OUT, "options.html"));
  writeFileSync(
    join(OUT, "options.css"),
    `${readFileSync(join(ROOT, "src/content/ui/tokens.css"), "utf8")}\n${readFileSync(join(ROOT, "src/options/options.css"), "utf8")}`,
  );
  for (const size of ["16", "32", "48", "128"]) {
    copyFileSync(join(ROOT, `src/assets/icon-${size}.png`), join(OUT, `icons/icon-${size}.png`));
  }
  writeFileSync(join(OUT, "manifest.json"), `${JSON.stringify(createManifest(mode, version), null, 2)}\n`);
  assertOutput();
  console.log(`Built ${mode} -> ${OUT} in ${String(Math.round(performance.now() - started))} ms`);
}

try {
  await build();
} catch (error) {
  console.error(describe(error));
  if (!watchMode) process.exit(1);
}

const rebuild = async (): Promise<void> => {
  try {
    await build();
    console.log("Reload the extension in chrome://extensions, then reload Fastmail tabs.");
  } catch (error) {
    console.error(describe(error));
  }
};

if (watchMode) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(join(ROOT, "src"), { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      void rebuild();
    }, 100);
  });
  console.log("Watching src/ ...");
}
