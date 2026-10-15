import { parseTodoResource } from "../lib/ical/vtodo.ts";
import type { Todo } from "../shared/types.ts";
import { isRecord } from "./storage.ts";
import type { KV } from "./storage.ts";

export interface CachedItem {
  readonly etag: string;
  readonly ics: string;
  readonly todo: Todo;
}

/** Immutable snapshot of one list. Update it with the helpers below, then store the result. */
export interface ListCache {
  readonly ctag?: string;
  readonly syncToken?: string;
  readonly fetchedAt: number;
  readonly items: ReadonlyMap<string, CachedItem>;
}

export interface FoundItem {
  readonly listHref: string;
  readonly item: CachedItem;
}

export interface TodoCache {
  readonly get: (listHref: string) => Promise<ListCache | undefined>;
  readonly set: (listHref: string, lc: ListCache) => Promise<void>;
  /** The cached list (already loaded in memory) that holds an href. */
  readonly findItem: (href: string) => FoundItem | undefined;
  readonly clear: () => Promise<void>;
}

interface StoredItem {
  readonly href: string;
  readonly etag: string;
  readonly ics: string;
}

interface StoredList {
  readonly ctag?: string;
  readonly syncToken?: string;
  readonly fetchedAt: number;
  readonly items: readonly StoredItem[];
}

const PREFIX = "cache:";

const isStoredItem = (v: unknown): v is StoredItem =>
  isRecord(v) && typeof v["href"] === "string" && typeof v["etag"] === "string" && typeof v["ics"] === "string";

const isStoredList = (v: unknown): v is StoredList =>
  isRecord(v) &&
  typeof v["fetchedAt"] === "number" &&
  Array.isArray(v["items"]) &&
  v["items"].every(isStoredItem) &&
  (v["ctag"] === undefined || typeof v["ctag"] === "string") &&
  (v["syncToken"] === undefined || typeof v["syncToken"] === "string");

export const emptyListCache: ListCache = { fetchedAt: 0, items: new Map() };

export function withItem(lc: ListCache, href: string, item: CachedItem): ListCache {
  return { ...lc, items: new Map([...lc.items, [href, item]]) };
}

export function withoutItem(lc: ListCache, href: string): ListCache {
  return { ...lc, items: new Map([...lc.items].filter(([h]) => h !== href)) };
}

/** Drops the change tags so the next freshness check refetches the list. */
export function withoutTags(lc: ListCache): ListCache {
  return { fetchedAt: lc.fetchedAt, items: lc.items };
}

export function refreshed(lc: ListCache, now: number): ListCache {
  return { ...lc, fetchedAt: now };
}

export function etagSignature(items: ReadonlyMap<string, CachedItem>): string {
  return [...items]
    .map(([href, it]) => `${href} ${it.etag}`)
    .toSorted()
    .join("\n");
}

function revive(listHref: string, stored: StoredList): ListCache {
  const items = stored.items.flatMap((it): Array<[string, CachedItem]> => {
    try {
      const todo = parseTodoResource(it.ics, { href: it.href, etag: it.etag, listHref });
      return todo ? [[it.href, { etag: it.etag, ics: it.ics, todo }]] : [];
    } catch {
      // Ignore unparsable cached entries; the next fetch replaces them.
      return [];
    }
  });
  return {
    fetchedAt: stored.fetchedAt,
    items: new Map(items),
    ...(stored.ctag === undefined ? {} : { ctag: stored.ctag }),
    ...(stored.syncToken === undefined ? {} : { syncToken: stored.syncToken }),
  };
}

function toStored(lc: ListCache): StoredList {
  return {
    fetchedAt: lc.fetchedAt,
    items: [...lc.items].map(([href, it]) => ({ href, etag: it.etag, ics: it.ics })),
    ...(lc.ctag === undefined ? {} : { ctag: lc.ctag }),
    ...(lc.syncToken === undefined ? {} : { syncToken: lc.syncToken }),
  };
}

/** Per-list in-memory cache mirrored to chrome.storage.session so SW restarts stay warm. */
export function createTodoCache(session: KV): TodoCache {
  const lists = new Map<string, ListCache>();

  const set = async (listHref: string, lc: ListCache): Promise<void> => {
    lists.set(listHref, lc);
    try {
      await session.set(PREFIX + listHref, toStored(lc));
    } catch (error) {
      // Session storage quota is best-effort; the memory cache still works.
      console.warn("cache persist failed", error);
    }
  };

  return {
    get: async (listHref) => {
      const mem = lists.get(listHref);
      if (mem) return mem;
      const stored = await session.get(PREFIX + listHref);
      if (!isStoredList(stored)) return undefined;
      const lc = revive(listHref, stored);
      lists.set(listHref, lc);
      return lc;
    },
    set,
    findItem: (href) => {
      for (const [listHref, lc] of lists) {
        const item = lc.items.get(href);
        if (item) return { listHref, item };
      }
      return undefined;
    },
    clear: async () => {
      const keys = [...lists.keys()];
      lists.clear();
      await Promise.all(keys.map(async (k) => session.remove(PREFIX + k)));
    },
  };
}
