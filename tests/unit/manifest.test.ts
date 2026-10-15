import { describe, expect, test } from "bun:test";
import { createManifest, MANIFEST_KEY, storeManifest } from "../../src/manifest.ts";

describe("createManifest", () => {
  test("every mode keeps the key that pins the extension ID", () => {
    expect(createManifest("prod", "1.2.3").key).toBe(MANIFEST_KEY);
    expect(createManifest("dev", "1.2.3").key).toBe(MANIFEST_KEY);
    expect(createManifest("e2e", "1.2.3").key).toBe(MANIFEST_KEY);
  });

  test("names the build by mode", () => {
    const manifest = createManifest("prod", "1.2.3");
    expect(manifest.name).toBe("To Dos for Fastmail");
    expect(manifest.version).toBe("1.2.3");
    expect(createManifest("e2e", "1.2.3").name).toBe("To Dos for Fastmail (e2e)");
  });
});

describe("storeManifest", () => {
  test("drops only the key, so the Chrome Web Store accepts the package", () => {
    const manifest = createManifest("prod", "1.2.3");
    const store = storeManifest(manifest);
    expect("key" in store).toBe(false);
    expect(store).toEqual(Object.fromEntries(Object.entries(manifest).filter(([k]) => k !== "key")));
    expect(manifest.key).toBe(MANIFEST_KEY);
  });
});
