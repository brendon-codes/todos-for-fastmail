/**
 * Zips dist/ into artifacts/ using the system `zip`:
 * - fastmail-todo-v<version>.zip: dist/ as built, with the manifest `key` (unpacked installs, GitHub releases).
 * - fastmail-todo-v<version>-store.zip: the same files with `key` removed from manifest.json (Chrome Web Store upload).
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MANIFEST_KEY, storeManifest } from "../src/manifest.ts";
import { field, readJson, stringField } from "./json.ts";

const ROOT = join(import.meta.dir, "..");
const DIST = join(ROOT, "dist");
const version = stringField(readJson(join(ROOT, "package.json")), "version", "package.json");

if (!existsSync(join(DIST, "manifest.json"))) {
  console.error("dist/manifest.json is missing; run `bun run build` first.");
  process.exit(1);
}
const manifest = readJson(join(DIST, "manifest.json"));
if (
  typeof manifest !== "object" ||
  manifest === null ||
  stringField(manifest, "version", "manifest.json") !== version ||
  stringField(manifest, "name", "manifest.json") !== "To Dos for Fastmail" ||
  field(manifest, "key") !== MANIFEST_KEY
) {
  console.error("dist/ is not a production build of the current version; run `bun run build`.");
  process.exit(1);
}

const outDir = join(ROOT, "artifacts");
mkdirSync(outDir, { recursive: true });

function zipDir(dir: string, out: string): void {
  rmSync(out, { force: true });
  const proc = Bun.spawnSync(["zip", "-r", "-X", "-q", out, ".", "-x", "*.map"], {
    cwd: dir,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (proc.exitCode !== 0) process.exit(proc.exitCode);
  console.log(out);
}

zipDir(DIST, join(outDir, `fastmail-todo-v${version}.zip`));

const staging = mkdtempSync(join(tmpdir(), "fastmail-todo-store-"));
try {
  cpSync(DIST, staging, { recursive: true });
  writeFileSync(join(staging, "manifest.json"), `${JSON.stringify(storeManifest(manifest), null, 2)}\n`);
  zipDir(staging, join(outDir, `fastmail-todo-v${version}-store.zip`));
} finally {
  rmSync(staging, { recursive: true, force: true });
}
