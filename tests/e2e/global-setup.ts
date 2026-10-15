import { existsSync } from "node:fs";
import { join } from "node:path";

export default function globalSetup(): void {
  const manifest = join(process.cwd(), "dist-e2e", "manifest.json");
  if (!existsSync(manifest)) {
    throw new Error("dist-e2e/manifest.json is missing; run `bun run build:e2e` first.");
  }
}
