/** Minimal async key-value interface over chrome.storage areas (injectable for tests). Values are untyped; validate on read. */
export interface KV {
  readonly get: (key: string) => Promise<unknown>;
  readonly set: (key: string, value: unknown) => Promise<void>;
  readonly remove: (key: string) => Promise<void>;
}

/** The parts of chrome.storage.StorageArea this module uses. */
export interface StorageAreaLike {
  readonly get: (key: string) => Promise<Record<string, unknown>>;
  readonly set: (items: Record<string, unknown>) => Promise<void>;
  readonly remove: (key: string) => Promise<void>;
}

export function chromeKV(area: StorageAreaLike): KV {
  return {
    get: async (key) => {
      const r = await area.get(key);
      return r[key];
    },
    set: async (key, value) => {
      await area.set({ [key]: value });
    },
    remove: async (key) => {
      await area.remove(key);
    },
  };
}

export interface MemoryKV extends KV {
  readonly data: Map<string, unknown>;
}

export function memoryKV(): MemoryKV {
  const data = new Map<string, unknown>();
  return {
    data,
    get: (key) => Promise.resolve(structuredClone(data.get(key))),
    set: (key, value) => {
      data.set(key, structuredClone(value));
      return Promise.resolve();
    },
    remove: (key) => {
      data.delete(key);
      return Promise.resolve();
    },
  };
}

export function isRecord(v: unknown): v is Readonly<Record<string, unknown>> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
