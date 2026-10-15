import type { Credentials } from "../shared/types.ts";
import { isRecord } from "./storage.ts";
import type { KV } from "./storage.ts";

const KEY = "creds";

const isCredentials = (v: unknown): v is Credentials =>
  isRecord(v) && typeof v["username"] === "string" && typeof v["password"] === "string";

export async function getCredentials(local: KV): Promise<Credentials | undefined> {
  const c = await local.get(KEY);
  return isCredentials(c) ? { username: c.username, password: c.password } : undefined;
}

export async function setCredentials(local: KV, creds: Credentials): Promise<void> {
  await local.set(KEY, { username: creds.username, password: creds.password });
}

export async function clearCredentials(local: KV): Promise<void> {
  await local.remove(KEY);
}
