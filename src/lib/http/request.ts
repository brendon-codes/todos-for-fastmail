import { appFailure, errorCodeForStatus, isAppFailure } from "../../shared/result.ts";

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export interface HttpRequest {
  readonly method: string;
  readonly url: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  /** Statuses (besides 2xx) that should be returned instead of thrown. */
  readonly allow?: readonly number[];
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: Headers;
  readonly body: string;
}

export interface HttpOptions {
  readonly fetch: FetchLike;
  readonly timeoutMs?: number;
  /** Delays between retries for idempotent reads; writes are never retried. */
  readonly retryDelaysMs?: readonly number[];
  readonly sleep?: (ms: number) => Promise<void>;
}

const READ_METHODS: ReadonlySet<string> = new Set(["GET", "PROPFIND", "REPORT", "HEAD", "OPTIONS"]);

export const DEFAULT_TIMEOUT_MS = 15_000;
export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [500, 1500];

const defaultSleep = async (ms: number): Promise<void> => {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
};

async function fetchOrFail(req: HttpRequest, opts: HttpOptions): Promise<Response> {
  try {
    return await opts.fetch(req.url, {
      method: req.method,
      headers: { ...req.headers },
      credentials: "omit",
      cache: "no-store",
      redirect: "follow",
      signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      ...(req.body === undefined ? {} : { body: req.body }),
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    throw appFailure("NETWORK", `Network error: ${msg}`);
  }
}

async function once(req: HttpRequest, opts: HttpOptions): Promise<HttpResponse> {
  const res = await fetchOrFail(req, opts);
  const body = await res.text().catch(() => "");
  if ((res.status >= 200 && res.status < 300) || req.allow?.includes(res.status) === true) {
    return { status: res.status, headers: res.headers, body };
  }
  throw appFailure(errorCodeForStatus(res.status), `${req.method} failed with HTTP ${String(res.status)}`, res.status);
}

const isRetryable = (e: unknown): boolean => isAppFailure(e) && (e.code === "NETWORK" || e.code === "SERVER");

export async function request(req: HttpRequest, opts: HttpOptions): Promise<HttpResponse> {
  const delays = READ_METHODS.has(req.method) ? (opts.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS) : [];
  const sleep = opts.sleep ?? defaultSleep;
  const attempt = async (n: number): Promise<HttpResponse> => {
    try {
      return await once(req, opts);
    } catch (error) {
      const delay = delays[n];
      if (!isRetryable(error) || delay === undefined) throw error;
      await sleep(delay);
      return attempt(n + 1);
    }
  };
  return attempt(0);
}
