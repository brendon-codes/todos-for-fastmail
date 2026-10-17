export type DateValue =
  | { readonly kind: "date"; readonly date: string /* YYYY-MM-DD */ }
  | { readonly kind: "utc"; readonly iso: string /* instant, ISO 8601 with Z */ }
  | { readonly kind: "floating"; readonly local: string /* YYYY-MM-DDTHH:mm:ss */ }
  | {
      readonly kind: "zoned";
      readonly local: string /* YYYY-MM-DDTHH:mm:ss */;
      readonly tzid: string;
      readonly iso?: string /* resolved via Intl when tzid is an IANA zone */;
    };

export type TodoStatus = "NEEDS-ACTION" | "IN-PROCESS" | "COMPLETED" | "CANCELLED";

export interface Todo {
  readonly href: string;
  readonly etag: string;
  readonly listHref: string;
  readonly uid: string;
  readonly summary: string;
  readonly description: string;
  readonly due?: DateValue;
  readonly start?: DateValue;
  /** 0 = undefined, 1 highest .. 9 lowest (RFC 5545). */
  readonly priority: number;
  readonly status: TodoStatus;
  readonly completedAt?: string;
  readonly percent?: number;
  readonly createdAt?: string;
  readonly modifiedAt?: string;
  readonly categories: readonly string[];
  /** RELATED-TO with RELTYPE=PARENT (the default RELTYPE). */
  readonly parentUid?: string;
  readonly recurring: boolean;
  /** X-APPLE-SORT-ORDER */
  readonly sortOrder?: number;
}

export type DraftPriority = 0 | 1 | 5 | 9;

export interface TodoDraft {
  readonly summary: string;
  readonly description?: string;
  readonly due?: DateValue | null;
  readonly priority?: DraftPriority;
}

export interface TodoPatch {
  readonly summary?: string;
  readonly description?: string;
  readonly due?: DateValue | null;
  readonly priority?: DraftPriority;
  readonly completed?: boolean;
  /** X-APPLE-SORT-ORDER, an integer; lower sorts first. */
  readonly sortOrder?: number;
}

export interface TaskList {
  readonly href: string;
  readonly name: string;
  readonly color?: string;
  readonly order?: number;
  readonly readOnly: boolean;
  readonly ctag?: string;
  readonly syncToken?: string;
}

export interface Prefs {
  readonly lastListHref?: string;
  readonly showCompleted: boolean;
}

export const DEFAULT_PREFS: Prefs = { showCompleted: false };

export interface Credentials {
  readonly username: string;
  readonly password: string;
}
