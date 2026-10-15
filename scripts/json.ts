import { readFileSync } from "node:fs";

/** Parses a JSON file as untyped data; read fields with `field`. */
export function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** A field of a parsed JSON object, or undefined. */
export function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? Reflect.get(value, key) : undefined;
}

/** A string field of a parsed JSON object; throws when absent or not a string. */
export function stringField(value: unknown, key: string, what: string): string {
  const v = field(value, key);
  if (typeof v !== "string") throw new Error(`${what}: "${key}" must be a string`);
  return v;
}
