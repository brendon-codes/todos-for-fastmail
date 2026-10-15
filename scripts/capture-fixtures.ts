/**
 * Captures sanitized, read-only CalDAV responses from the real Fastmail server as test fixtures
 * (plan step P0.6). User-run only:
 *
 *   bun scripts/capture-fixtures.ts
 *
 * Reads FASTMAIL_USER and FASTMAIL_APP_PASS from the environment (Bun loads a local `.env`).
 * Sends only PROPFIND and REPORT requests. Writes tests/fixtures/caldav/real-*.xml and
 * tests/fixtures/ics/real-*.ics, and never prints the password, hrefs, names or to-do text.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COLLECTIONS_BODY, CTAG_BODY, HOME_BODY, PRINCIPAL_BODY, TODO_QUERY_BODY } from "../src/lib/caldav/bodies.ts";
import { createCalDavClient } from "../src/lib/caldav/client.ts";
import { parseMultiStatus } from "../src/lib/caldav/multistatus.ts";
import type { FetchLike } from "../src/lib/http/request.ts";
import { isAppFailure } from "../src/shared/result.ts";
import type { TaskList } from "../src/shared/types.ts";
import { createFixtureSanitizer, extractCalendarData } from "./fixture-sanitize.ts";

const ORIGIN = "https://caldav.fastmail.com";
const ROOT = join(import.meta.dir, "..");
const XML_DIR = join(ROOT, "tests/fixtures/caldav");
const ICS_DIR = join(ROOT, "tests/fixtures/ics");
const MAX_ICS_FILES = 10;
const READ_ONLY_METHODS: ReadonlySet<string> = new Set(["PROPFIND", "REPORT"]);

type Step = "principal" | "home" | "collections" | "ctag" | "todos";

const STEP_BY_BODY: ReadonlyMap<string, Step> = new Map([
  [PRINCIPAL_BODY, "principal"],
  [HOME_BODY, "home"],
  [COLLECTIONS_BODY, "collections"],
  [CTAG_BODY, "ctag"],
  [TODO_QUERY_BODY, "todos"],
]);

interface Capture {
  readonly step: Step;
  readonly method: string;
  readonly depth: string;
  readonly url: string;
  readonly status: number;
  readonly body: string;
}

interface Discovered {
  readonly lists: readonly TaskList[];
  readonly eventOnlyCount: number;
  readonly chosen: TaskList | undefined;
  readonly todoCount: number;
}

function exit(message: string): never {
  console.error(message);
  process.exit(1);
}

function failureMessage(e: unknown): string {
  if (!isAppFailure(e)) return `Capture failed: ${e instanceof Error ? e.name : "unknown error"}`;
  if (e.code === "AUTH")
    return "Fastmail refused the credentials (HTTP 401). Check FASTMAIL_USER and the app password.";
  return `CalDAV request failed: ${e.code}${e.status === undefined ? "" : ` (HTTP ${String(e.status)})`}`;
}

const username = process.env["FASTMAIL_USER"] ?? "";
const password = process.env["FASTMAIL_APP_PASS"] ?? "";
if (username === "" || password === "")
  exit("Set FASTMAIL_USER and FASTMAIL_APP_PASS (for example in the gitignored .env).");

const captures: Capture[] = [];

/** Real fetch that refuses anything but reads on the CalDAV origin and records each response. */
const recordingFetch: FetchLike = async (input, init) => {
  const method = (init.method ?? "GET").toUpperCase();
  if (!READ_ONLY_METHODS.has(method) || new URL(input).origin !== ORIGIN) {
    throw new Error(`capture-fixtures is read-only; refused ${method}`);
  }
  const step = STEP_BY_BODY.get(typeof init.body === "string" ? init.body : "");
  if (step === undefined) throw new Error("capture-fixtures: unexpected request body");
  const res = await fetch(input, init);
  const depth = new Headers(init.headers).get("Depth") ?? "";
  captures.push({ step, method, depth, url: input, status: res.status, body: await res.clone().text() });
  return res;
};

function latest(step: Step, url?: string): Capture {
  const found = captures.findLast((c) => c.step === step && (url === undefined || c.url === url));
  return found ?? exit(`No ${step} response was captured.`);
}

const client = createCalDavClient({ origin: ORIGIN, username, password, fetch: recordingFetch });

async function discover(): Promise<Discovered> {
  const { home } = await client.discover();
  const { lists, eventOnlyCount } = await client.listCollections(home);
  // The first list that has to-dos (in display order) gives the most useful fixtures.
  for (const list of lists) {
    const todos = await client.queryTodos(list.href);
    if (todos.length > 0) {
      await client.getCtag(list.href);
      return { lists, eventOnlyCount, chosen: list, todoCount: todos.length };
    }
  }
  const [first] = lists;
  if (first !== undefined) await client.getCtag(first.href);
  return { lists, eventOnlyCount, chosen: first, todoCount: 0 };
}

const { lists, eventOnlyCount, chosen, todoCount } = await discover().catch((e: unknown) => exit(failureMessage(e)));

const listUrl = chosen === undefined ? undefined : new URL(chosen.href, ORIGIN).toString();
const steps: readonly Capture[] = [
  latest("principal"),
  latest("home"),
  latest("collections"),
  ...(listUrl === undefined ? [] : [latest("ctag", listUrl), latest("todos", listUrl)]),
];

const sanitizer = createFixtureSanitizer(username, password);
const xmlFiles = steps.map((c): readonly [string, string] => [
  join(XML_DIR, `real-${c.step}.xml`),
  sanitizer.xml(c.body),
]);
const todosXml = xmlFiles.find(([path]) => path.endsWith("real-todos.xml"))?.[1];
const icsFiles = (todosXml === undefined ? [] : extractCalendarData(todosXml).slice(0, MAX_ICS_FILES)).map(
  (ics, i): readonly [string, string] => [join(ICS_DIR, `real-todo-${String(i + 1)}.ics`), ics],
);
const files = [...xmlFiles, ...icsFiles];

const leaks = new Set(files.flatMap(([, content]) => sanitizer.leaks(content)));
if (leaks.size > 0) {
  exit(
    `Not writing fixtures: sanitized output still contains: ${[...leaks].join(", ")}. ` +
      "Report these categories (not the values) so the sanitizer can be extended.",
  );
}

for (const dir of [XML_DIR, ICS_DIR]) {
  mkdirSync(dir, { recursive: true });
  for (const name of readdirSync(dir).filter((n) => n.startsWith("real-"))) rmSync(join(dir, name));
}
for (const [path, content] of files) writeFileSync(path, content);

const sample = todosXml ?? "";
const yesNo = (b: boolean): string => (b ? "yes" : "no");
const encoding = /<!\[CDATA\[/u.test(sample) ? "CDATA" : /&#(?:13|x0*d);/iu.test(sample) ? "&#13; entities" : "text";
const facts: ReadonlyArray<readonly [string, string]> = [
  ["to-do lists", String(lists.length)],
  ["event-only calendars", String(eventOnlyCount)],
  ["to-dos in the captured list", String(todoCount)],
  ["hrefs encode @ as %40", yesNo(/%40/iu.test(latest("collections").body))],
  ["calendar-data encoding", encoding],
  ["list has getctag", yesNo(chosen?.ctag !== undefined)],
  ["list has sync-token", yesNo(chosen?.syncToken !== undefined)],
  ["list has calendar-color", yesNo(chosen?.color !== undefined)],
  ["list has calendar-order", yesNo(chosen?.order !== undefined)],
  ["list is read-only", yesNo(chosen?.readOnly === true)],
];

console.log(`Captured read-only responses from ${ORIGIN}:`);
for (const c of steps) {
  const count = parseMultiStatus(c.body).length;
  console.log(
    `  ${c.step.padEnd(12)} ${c.method.padEnd(8)} Depth ${c.depth}  HTTP ${String(c.status)}  ` +
      `${String(count)} response${count === 1 ? "" : "s"}, ${String(c.body.length)} bytes`,
  );
}
for (const [k, v] of facts) console.log(`  ${k}: ${v}`);
console.log(`Wrote ${String(xmlFiles.length)} XML and ${String(icsFiles.length)} ICS fixtures:`);
for (const [path] of files) console.log(`  ${path.slice(ROOT.length + 1)}`);
console.log("Review them with `git diff --stat tests/fixtures` before committing.");
