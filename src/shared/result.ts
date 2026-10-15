export type ErrorCode =
  | "AUTH"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "SERVER"
  | "NETWORK"
  | "PROTOCOL"
  | "NOT_CONFIGURED"
  | "INVALID"
  | "SCOPE"
  | "READONLY";

/** Serializable error, as sent between the service worker and the UI. */
export interface AppError {
  readonly code: ErrorCode;
  readonly message: string;
  readonly status?: number;
}

export type Result<T> = { readonly ok: true; readonly data: T } | { readonly ok: false; readonly error: AppError };

/** A thrown application error: a plain `Error` carrying an `ErrorCode`. */
export interface AppFailure extends Error {
  readonly name: "AppFailure";
  readonly code: ErrorCode;
  readonly status?: number;
}

export function appFailure(code: ErrorCode, message: string, status?: number): AppFailure {
  return Object.assign(new Error(message), {
    name: "AppFailure" as const,
    code,
    ...(status === undefined ? {} : { status }),
  });
}

export function isAppFailure(e: unknown): e is AppFailure {
  return e instanceof Error && e.name === "AppFailure" && "code" in e;
}

export function ok<T>(data: T): Result<T> {
  return { ok: true, data };
}

export function fail<T = never>(code: ErrorCode, message: string, status?: number): Result<T> {
  return { ok: false, error: { code, message, ...(status === undefined ? {} : { status }) } };
}

export function toAppError(e: unknown): AppError {
  if (isAppFailure(e)) {
    return { code: e.code, message: e.message, ...(e.status === undefined ? {} : { status: e.status }) };
  }
  return { code: "PROTOCOL", message: e instanceof Error ? e.message : String(e) };
}

export function errorCodeForStatus(status: number): ErrorCode {
  if (status === 401) return "AUTH";
  if (status === 403) return "FORBIDDEN";
  if (status === 404) return "NOT_FOUND";
  if (status === 412) return "CONFLICT";
  if (status >= 500) return "SERVER";
  return "PROTOCOL";
}
