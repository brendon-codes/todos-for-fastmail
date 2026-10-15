export type BuildMode = "prod" | "dev" | "e2e";

/**
 * Public key only (private key discarded); pins the extension ID to EXTENSION_ID in every build, so an unpacked
 * install keeps its ID (and its settings) whichever build lands in its folder. Only the Chrome Web Store zip drops
 * it (see `storeManifest`).
 */
export const MANIFEST_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEArzK3HqJ7y9jMaJke5d9siE6U0OqBSWqnQrvGmbYk6mGz+8S6xQFn/dNy1fk2udgSSPtyEo6DeHMfqf57a8IOd9O2cnVSm2okCsDIF2TgesqufK5d/jh3nUmEybZe6jqjAYmp7KwrchOoIQ7yuzSRVUvmy3jsxRtGYsQuDLvE69HM9B1Ue08rMEmmwg3pte4hef5lfu6cE3lUup0HSTGLPorxe1DK5MZPFcqnfXx3oap9owASc8lCulDrb/hR6in80nBwAryA6tc+wIwUsIuoEPll+fedUGOTRs1HL4jwFLpp1Pd95ezIKwArhg4SSfgvDXKme3E6jlF/d2XOkGk2JwIDAQAB";

export const EXTENSION_ID = "bdmmbmobpcahdmmbkkbofaiamjjlhfpa";

export const PERMISSIONS: chrome.runtime.ManifestPermission[] = ["storage"];
/** CardDAV and Files are only contacted to confirm an app password has no access there. */
export const HOST_PERMISSIONS = [
  "https://caldav.fastmail.com/*",
  "https://carddav.fastmail.com/*",
  "https://myfiles.fastmail.com/*",
];

export function createManifest(mode: BuildMode, version: string): chrome.runtime.ManifestV3 {
  const icons = {
    "16": "icons/icon-16.png",
    "32": "icons/icon-32.png",
    "48": "icons/icon-48.png",
    "128": "icons/icon-128.png",
  };
  return {
    manifest_version: 3,
    name: mode === "prod" ? "To Dos for Fastmail" : `To Dos for Fastmail (${mode})`,
    short_name: "Fastmail To Dos",
    version,
    description:
      "Manage your Fastmail (CalDAV) to-dos inside the Fastmail web app. Unofficial, not affiliated with Fastmail.",
    minimum_chrome_version: "120",
    key: MANIFEST_KEY,
    icons,
    action: {
      default_title: "To Dos for Fastmail",
      default_icon: { "16": icons["16"], "32": icons["32"] },
    },
    background: { service_worker: "background.js", type: "module" },
    content_scripts: [
      {
        matches: ["https://app.fastmail.com/*"],
        js: ["content.js"],
        run_at: "document_idle",
        all_frames: false,
      },
    ],
    options_ui: { page: "options.html", open_in_tab: true },
    permissions: [...PERMISSIONS],
    host_permissions: [...HOST_PERMISSIONS],
  };
}

/** The Chrome Web Store copy of a built manifest: every field except `key`, which the store rejects (it assigns the ID). */
export function storeManifest(manifest: object): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(manifest).filter(([k]) => k !== "key"));
}
