import { PROTOCOL_VERSION } from "./messages.ts";
import type { RequestMap, RequestType, ResponseFor } from "./messages.ts";
import { fail } from "./result.ts";

const isResultLike = (v: unknown): v is { readonly ok: boolean } =>
  typeof v === "object" && v !== null && "ok" in v && typeof v.ok === "boolean";

/**
 * Typed request to the service worker, for the content script and the options page.
 * Never throws; failures come back as Result errors.
 */
export async function call<T extends RequestType>(
  type: T,
  ...args: RequestMap[T]["payload"] extends undefined ? [] : [payload: RequestMap[T]["payload"]]
): Promise<ResponseFor<T>> {
  try {
    const res: unknown = await chrome.runtime.sendMessage({ v: PROTOCOL_VERSION, type, payload: args[0] });
    // Trust boundary: our own service worker's router answers request type T with ResponseFor<T>.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    if (isResultLike(res)) return res as ResponseFor<T>;
    return fail("PROTOCOL", "No response from extension");
  } catch (error) {
    // Happens when the extension was reloaded and this content script is orphaned.
    return fail("NETWORK", error instanceof Error ? error.message : "Extension unavailable");
  }
}
