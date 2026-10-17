# PLAN: "To-dos for Fastmail" Chrome extension (MV3, frontend-only)

Source prompt: `.plans/initial/PROMPT.md`. Plan date: 2026-10-15. Status: P1-P6 implemented on 2026-10-15 (see section 19 log); P0.5/P0.6 USER steps pending.

## 0. Hard constraints (from prompt + user global rules)

- Chrome/Chromium MV3 extension. Active only on `https://app.fastmail.com/*`. Show/add/edit/delete Fastmail to-dos. UI must look native to Fastmail.
- No backend. Local install only (Load unpacked); ship install instructions in README.
- Bun + TypeScript + oxfmt + oxlint. GitHub Actions CI. E2E tests.
- Deps: latest stable, exact-pinned (no `^`/`~`), minimal, popular only. Runtime deps target: **zero**.
- User rules: no emoji in code. Run `oxlint`, `oxfmt`, `vitest`, `vite` as **global** commands, never via `npx`/`bunx`/`node_modules/.bin`. Git worktrees go under `<repo-root>/.worktrees/<name>`.
- Agents must never type real Fastmail passwords or app passwords. Any step needing real credentials is done by the user (see Phase 0).

## 1. Findings that drive the architecture (verified 2026-10-15)

| # | Finding | Evidence |
|---|---|---|
| F1 | Fastmail web UI has **no native to-do feature**. The server stores tasks as CalDAV **VTODO** ("Our backend server does support VTODO and VJOURNAL"), which Fastmail says is not thoroughly tested and has no frontend support. "Fastmail to-dos" = VTODO resources in VTODO-capable calendar collections. This extension provides the missing UI. | fastmail.help article 1500000279841 (Troubleshooting calendar issues) |
| F2 | Fastmail public JMAP covers mail, contacts, masked email, vacation. **No calendar/task JMAP capability.** Calendars only via CalDAV. | https://www.fastmail.com/dev/ |
| F3 | CalDAV server `https://caldav.fastmail.com`. `/.well-known/caldav` 301s to `/dav/calendars`. Principal `/dav/principals/user/<login-email>/`. Home `/dav/calendars/user/<login-email>/`. Auth: `WWW-Authenticate: Basic realm="caldav.fastmail.com", Bearer`. Needs an **app password** with Calendars (CalDAV) access. | curl probe; Fastmail Mac setup guide |
| F4 | caldav.fastmail.com sends **no CORS headers** (OPTIONS preflight returns 401). Content scripts are bound by the page origin's CORS, so every CalDAV call must run in the **extension service worker**, which bypasses CORS for hosts in `host_permissions`. | curl probe; developer.chrome.com network-requests doc |
| F5 | Calendars created in the Fastmail web UI are event-only by default. A to-do list needs `MKCALENDAR` with `supported-calendar-component-set` = VTODO. | emaildiscussions thread; aapelivuorinen.com 2022 post |
| F6 | `DOMParser` is not available in MV3 service workers. | Chrome offscreen DOM_PARSER sample |
| F7 | Fastmail theming: `<html class="t-light">` or `t-dark` (plus optional `t-outlinebtn`). About 245 CSS custom properties defined on `:root.t-light` and `:root.t-dark`. Custom properties **inherit into shadow DOM**, so the extension UI can use them directly and follow Fastmail's theme live. Framework is Overture (`v-` class prefix, e.g. `v-Button`, `v-TextInput-input`). | Live inspection of the app.fastmail.com login page |
| F8 | Fastmail page CSP: `style-src 'self' 'unsafe-inline'`; `frame-src` does not include `chrome-extension:`. Use shadow DOM in the page, not an iframe of an extension page. | Response headers of app.fastmail.com |
| F9 | Playwright: extensions load only in a persistent context. `channel: 'chromium'` supports headless. `context.route` sees service worker requests (`request.serviceWorker()` is set). Interception of **extension** SW fetches must be confirmed by spike S1. | Playwright docs (chrome-extensions, service-workers) |
| F10 | Bun.build `format: "iife"` is experimental. Content scripts cannot be ES modules. | Bun 1.4.2 docs |
| F11 | TS 7.0.2 is the native compiler (`tsc` bin, Go). `types` defaults to `[]`, so list them explicitly. Removed options: `baseUrl`, `moduleResolution: node10/classic`, `esModuleInterop:false`, target ES5. | TS v7.0.2 source/baselines |

## 2. Decisions (D) and rejected alternatives

- D1 **Data source = CalDAV VTODO with an app password** (Basic auth), stored only in the extension. Rejected: JMAP (F2, no capability); reusing the web session's bearer token (undocumented, fragile, would require scraping page secrets); OAuth (needs manual client registration with Fastmail, and the extension is not distributed); any backend (forbidden).
- D2 **The service worker owns all CalDAV/iCal logic and credentials.** The content script is UI only and talks to it through typed messages. The password never reaches content scripts or the page.
- D3 **Hand-written minimal namespace-aware XML parser** (WebDAV multistatus subset) in `src/lib/xml`. It runs in the SW (F6) and in `bun test` without DOM shims. No `fast-xml-parser`, no `happy-dom`, no offscreen document.
- D4 **Hand-written iCalendar (RFC 5545) lexer/serializer** with a lossless property-list model. Unknown props, params and child components (VALARM, VTIMEZONE, X-APPLE-*, X-MOZ-*) round-trip unchanged. No `ical.js`.
- D5 **UI = vanilla TS + tiny `h()` DOM helper**, rendered into a **shadow root** inside the Fastmail page: a right-side drawer plus a launcher. No framework. Styles go in via `adoptedStyleSheets` from CSS imported as text. Rejected: `chrome.sidePanel` (cannot inherit Fastmail tokens, less native look; possible future option); an iframe (F8).
- D6 **Theme = Fastmail CSS variables with fallbacks.** Use `var(--ui-page-color-bg, <light fallback>)`. When the html class has `t-dark` and the variables are missing, switch the fallback set via `:host([data-theme=dark])`.
- D7 **Launcher.** Inject a "To-dos" item into Fastmail's left navigation if the selector registry finds an anchor (Phase 0 discovery). Otherwise show a floating button. Other entry points: the toolbar action click and a `chrome.commands` shortcut (`Alt+Shift+T`).
- D8 **Credentials UI lives on the extension options page** (trusted context), not in the page. The panel shows a "Set up" CTA that opens it.
- D9 **CalDAV origin is a build-time constant** `__CALDAV_ORIGIN__` = `https://caldav.fastmail.com`. There is no user-editable server URL.
- D10 **Writes are optimistic with ETag concurrency.** Create: `If-None-Match: *`. Update/delete: `If-Match`. On 412: reload and toast. Delete uses a 5 s deferred commit with Undo, owned by the SW. If the SW dies, the delete is lost and the item reappears on refresh (safe failure).
- D11 **Recurring to-dos (RRULE)** are shown with a repeat icon. Their fields are editable, but the complete checkbox is disabled (tooltip: "Recurring to-dos can't be completed here yet"). Proper occurrence handling is v2.
- D12 **Tool binaries.** `oxlint`/`oxfmt` are **not** devDependencies (user rule: global only). Pinned versions live in README and in CI env, and CI installs them globally with `bun add -g`. `typescript`, `@playwright/test` and type packages are devDependencies.
- D13 **Playwright runs on Node** (official runtime). `bun run test:e2e` runs `playwright test`, and Bun honors the bin's node shebang. Unit tests use `bun test`.
- D14 **Stable extension ID.** The manifest gets a `key` (public key only, generated once, private key discarded). The ID then survives re-loading from another folder, so stored credentials persist. E2E can rely on a fixed ID.
- D15 **Name.** "To-dos for Fastmail" plus the note "Unofficial; not affiliated with Fastmail" in README, options page and manifest description.

## 3. Pinned versions (checked 2026-10-15; re-check with `npm view <pkg> version` at Phase 1)

| Tool/pkg | Version | Where |
|---|---|---|
| bun | 1.4.3 | `package.json` `"packageManager": "bun@1.4.3"` (setup-bun reads it) |
| typescript | 7.0.2 | devDep |
| @playwright/test | 1.64.1 | devDep |
| @types/chrome | 0.3.5 | devDep |
| @types/bun | 1.4.3 | devDep |
| oxlint | 1.88.0 | global (user's local is 1.87.0; README asks to upgrade) |
| oxfmt | 0.73.0 | global (user's local is 0.72.0) |
| Node (Playwright runner) | 24 LTS | CI `actions/setup-node` |
| actions/checkout | v7.0.1 `3d3c42e5aac5ba805825da76410c181273ba90b1` | CI |
| oven-sh/setup-bun | v2.2.0 `0c5077e51419868618aeaa5fe8019c62421857d6` | CI |
| actions/setup-node | v7.1.0 `949feb2413d6458794dcd2491c4babbbce0c15c1` | CI |
| actions/upload-artifact | v7.0.2 `cf430e030ddbb5b0abf93d22962f4752f3646cd9` | CI |
| actions/cache | v6.1.0 `55cc8345863c7cc4c66a329aec7e433d2d1c52a9` | CI (Playwright browser cache) |

Runtime dependencies: none. Total devDeps: 4.

## 4. Architecture

```
app.fastmail.com tab                          Extension
+----------------------------------+          +-------------------------------------------+
| page (Fastmail SPA, Overture)    |          | background.js (MV3 SW, ESM)               |
|  :root.t-light/.t-dark CSS vars  |          |  router (validate msg + sender)           |
|  +----------------------------+  |  msgs    |  credentials (storage.local, TRUSTED_CTX) |
|  | content.js (isolated, IIFE)|<-+--------->|  caldav client --fetch--> caldav.fastmail |
|  |  shadow root #fmt-root     |  |  port    |  ical (parse/serialize VTODO)             |
|  |  launcher + drawer UI      |<-+----------|  cache (memory + storage.session)         |
|  +----------------------------+  |  events  |  ports (broadcast changes to all tabs)    |
+----------------------------------+          |  deferred deletes (5 s undo)              |
                                              +-------------------------------------------+
options.html (extension page): credentials test/save/clear, prefs  --msgs-->  background
toolbar action click / command "toggle-panel" --> background --> port msg to active tab
```

Contexts:
- `background.js`: all listeners registered synchronously at top level (MV3 requirement). Holds no state that cannot be rebuilt (memory cache backed by `chrome.storage.session`).
- `content.js`: injected at `document_idle` on `https://app.fastmail.com/*`. Does nothing on `/login` paths. Mounts lazily: host and launcher at once, panel DOM built on first open.
- `options.html/js`: credentials and preferences.

## 5. Repository layout (target)

```
.github/workflows/ci.yml
.gitignore                      dist/ node_modules/ playwright-report/ test-results/ coverage/ *.zip .worktrees/
.oxlintrc.json  .oxfmtrc.json  bunfig.toml  package.json  bun.lock  tsconfig.json  tests/tsconfig.json
playwright.config.ts  README.md  LICENSE (ask user; default MIT)
scripts/build.ts                Bun.build x3 + copy static + write manifest + post-build asserts; --mode=prod|dev|e2e, --watch
scripts/package.ts              zip dist/ -> artifacts/fastmail-todo-v<version>.zip (uses system `zip`; CI ubuntu has it)
scripts/render-icons.ts         Playwright: src/assets/icon.svg -> icon-{16,32,48,128}.png (run manually, commit PNGs)
scripts/capture-fixtures.ts     USER-RUN ONLY: env FASTMAIL_USER/FASTMAIL_APP_PASSWORD -> sanitized XML/ICS fixtures
src/env.d.ts                    declare module "*.css" (text); declare const __CALDAV_ORIGIN__, __VERSION__, __MODE__
src/manifest.ts                 typed chrome.runtime.ManifestV3 factory(mode, version)
src/shared/types.ts             TaskList, Todo, DateValue, TodoDraft, TodoPatch, Prefs
src/shared/messages.ts          Request/Response/Event unions + type guards (hand-written, no zod)
src/shared/result.ts            Result<T> = {ok:true,data:T} | {ok:false,error:AppError}; AppError codes
src/shared/strings.ts           all UI strings (en only)
src/lib/xml/parse.ts            XML -> XmlElement {ns,local,attrs,children,text}; entities, CDATA, comments, PI, xmlns scoping
src/lib/xml/escape.ts
src/lib/http/basic-auth.ts      UTF-8 safe base64 of "user:pass"
src/lib/http/request.ts         fetch wrapper: timeout 15 s (AbortSignal.timeout), credentials:'omit', cache:'no-store', error mapping
src/lib/caldav/bodies.ts        XML request bodies (section 8)
src/lib/caldav/multistatus.ts   parse 207 -> [{href, propstats:[{status, props}]}]
src/lib/caldav/client.ts        discover(), listCollections(), getCtag(), queryTodos(), getResource(), put(), del(), mkcalendar()
src/lib/ical/lines.ts           unfold, fold(75 octets, UTF-8 safe), content-line parse/serialize, TEXT escape/unescape
src/lib/ical/component.ts       Component {name, props: Prop[], children: Component[]}; parseIcs(), serializeIcs()
src/lib/ical/datetime.ts        DATE / DATE-TIME (Z, floating, TZID via Intl) <-> DateValue; formatUtc()
src/lib/ical/vtodo.ts           componentToTodo(), createTodoIcs(draft), applyTodoPatch(ics, patch, now)
src/lib/todos/grouping.ts       group+sort (pure; args: todos, now, timeZone)
src/lib/todos/labels.ts         due labels "Today", "Tomorrow", weekday, date (pure; Intl; injected now/locale/tz)
src/background/index.ts         SW entry: setAccessLevel, onInstalled, onMessage, onConnect, action.onClicked, commands.onCommand
src/background/router.ts        dispatch table; sender checks; payload guards; href validation
src/background/credentials.ts   get/set/clear/test
src/background/cache.ts         per-list {ctag, fetchedAt, items: Map<href,{etag, ics, todo}>}; storage.session mirror
src/background/todos-service.ts list/create/update/delete/undo; conflict handling; broadcasts
src/background/ports.ts         Set<Port>; broadcast(event)
src/content/index.ts            entry: path guard, mount, SPA observers, port connect/reconnect
src/content/mount.ts            host <div id="fmt-root"> on documentElement; attachShadow({mode:'closed'}); adoptedStyleSheets; event isolation
src/content/fastmail-dom.ts     selector registry for nav anchor + theme detection (single place for Fastmail DOM coupling)
src/content/launcher.ts         nav item (cloned sibling classes) or floating button
src/content/api.ts              typed sendMessage wrapper -> Result<T>
src/content/store.ts            tiny observable store {status, lists, currentListId, todos, ui}
src/content/ui/dom.ts           h(tag, props, ...children); never innerHTML for data
src/content/ui/icons.ts         inline SVG strings (hand-authored, stroke 1.5, currentColor)
src/content/ui/{panel,header,list-switcher,quick-add,section,todo-row,todo-editor,toast,empty-state,skeleton}.ts
src/content/ui/tokens.css       fallback tokens (section 11.1); :host([data-theme=dark]) overrides
src/content/ui/panel.css        component styles
src/options/options.html  options.ts  options.css (imports tokens.css; prefers-color-scheme for theme)
src/assets/icon.svg  icon-16.png icon-32.png icon-48.png icon-128.png
tests/unit/*.test.ts
tests/fixtures/caldav/*.xml  tests/fixtures/ics/*.ics  tests/fixtures/credentials.ts (fake test values only)
tests/mock-caldav/mock.ts       pure in-memory CalDAV: handle({method,url,headers,body}) -> {status,headers,body}; no Bun/Node-only APIs
tests/e2e/fixtures.ts           Playwright fixtures (context w/ extension, routes, mock, sw, seeded creds)
tests/e2e/fastmail-shell.html   fake Fastmail shell: html.t-light, captured :root.t-light/.t-dark vars, nav skeleton, global 'c' shortcut spy
tests/e2e/*.spec.ts
```

## 6. Config files (content specs)

`package.json`:
```json
{
  "name": "fastmail-todo", "version": "0.1.0", "private": true, "type": "module",
  "packageManager": "bun@1.4.3",
  "scripts": {
    "build": "bun scripts/build.ts --mode=prod",
    "build:dev": "bun scripts/build.ts --mode=dev",
    "dev": "bun scripts/build.ts --mode=dev --watch",
    "build:e2e": "bun scripts/build.ts --mode=e2e",
    "typecheck": "tsc -p tsconfig.json && tsc -p tests/tsconfig.json",
    "lint": "oxlint --deny-warnings",
    "format": "oxfmt",
    "format:check": "oxfmt --check",
    "test": "bun test",
    "test:e2e": "playwright test",
    "e2e:install": "playwright install --with-deps chromium",
    "package": "bun scripts/package.ts",
    "check": "bun run format:check && bun run lint && bun run typecheck && bun run test && bun run build"
  },
  "devDependencies": { "typescript": "7.0.2", "@playwright/test": "1.64.1", "@types/chrome": "0.3.5", "@types/bun": "1.4.3" }
}
```
`bunfig.toml`: `[install] exact = true`; `[test] root = "tests/unit"`, `coverageThreshold = { lines = 0.9, functions = 0.9 }`, `coverageSkipTestFiles = true`.

`tsconfig.json` (src + scripts excluded from bun types): `target ES2023`, `lib ["ES2023","DOM","DOM.Iterable"]`, `module "preserve"`, `moduleResolution "bundler"`, `types ["chrome"]`, `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitOverride`, `verbatimModuleSyntax`, `isolatedModules`, `noEmit`, `allowImportingTsExtensions`, `include ["src"]`.
`tests/tsconfig.json`: extends root, `types ["bun","chrome"]`, `include ["../tests","../scripts","../playwright.config.ts"]`.

`.oxlintrc.json`: plugins `typescript, unicorn, oxc, import, promise`; categories `correctness: error, suspicious: error, perf: warn`; env `browser, es2024`; globals `chrome: readonly`; rules: `eqeqeq: error`, `no-console: [warn,{allow:[warn,error]}]`, `typescript/no-explicit-any: error`, `typescript/consistent-type-imports: error`, `import/no-cycle: error`, `no-unused-vars: error`, `no-restricted-syntax` banning `innerHTML` and `outerHTML` assignment and `insertAdjacentHTML` in `src/content/**` (fall back to code review if the rule is unsupported). Override for `tests/**` and `scripts/**`: `no-console: off`. ignorePatterns: `dist, artifacts, playwright-report, test-results, coverage`.
`.oxfmtrc.json`: create with `oxfmt --init`, then set `printWidth: 100`. oxfmt honors `.gitignore`.

## 7. Manifest (generated by `src/manifest.ts`)

```jsonc
{
  "manifest_version": 3,
  "name": "To-dos for Fastmail",
  "short_name": "Fastmail To-dos",
  "version": "<package.json version>",
  "description": "Manage your Fastmail (CalDAV) to-dos inside the Fastmail web app. Unofficial; not affiliated with Fastmail.",
  "minimum_chrome_version": "120",
  "key": "<base64 DER public key>",            // D14; openssl genrsa 2048 | openssl rsa -pubout -outform DER | base64 -w0
  "icons": {"16":"icons/icon-16.png","32":"icons/icon-32.png","48":"icons/icon-48.png","128":"icons/icon-128.png"},
  "action": {"default_title": "To-dos for Fastmail", "default_icon": {"16":"icons/icon-16.png","32":"icons/icon-32.png"}},
  "background": {"service_worker": "background.js", "type": "module"},
  "content_scripts": [{"matches": ["https://app.fastmail.com/*"], "js": ["content.js"], "run_at": "document_idle", "all_frames": false}],
  "options_ui": {"page": "options.html", "open_in_tab": true},
  "permissions": ["storage"],
  "host_permissions": ["https://caldav.fastmail.com/*"],   // e2e fallback mode only: add "http://127.0.0.1/*"
  "commands": {"toggle-panel": {"suggested_key": {"default": "Alt+Shift+T"}, "description": "Show or hide To-dos"}}
}
```
No `tabs`, `scripting`, `activeTab` or `web_accessible_resources`. Toolbar click: `chrome.tabs.sendMessage(tab.id, {type:'panel.toggle'})`. If that rejects (not a Fastmail tab, or no content script yet), call `chrome.tabs.create({url:'https://app.fastmail.com/'})`. A command does the same for the active tab (`chrome.tabs.query({active:true,currentWindow:true})` needs no permission to get the id).

Post-build asserts in `scripts/build.ts`: manifest permissions exactly as above (prod); `content.js` has no top-level `import`/`export`; the only absolute URLs in the bundles are `app.fastmail.com`, `caldav.fastmail.com`, the W3C/IETF/Apple/CalendarServer XML namespace URIs and the Fastmail help/settings URLs (allowlist regex); no `eval`/`new Function`.

Build: three `Bun.build` calls with `target:"browser"`, `minify` (prod), `sourcemap:"linked"` (dev/e2e), `define {__CALDAV_ORIGIN__, __VERSION__, __MODE__}`:
- `src/background/index.ts` -> `dist/background.js`, `format:"esm"`, `splitting:false`
- `src/content/index.ts` -> `dist/content.js`, `format:"iife"` (F10; fall back to esm with no exports if iife misbehaves; the assert catches it)
- `src/options/options.ts` -> `dist/options.js`, `format:"esm"`; copy `options.html`, icons -> `dist/icons/`
- `--watch`: `fs.watch("src",{recursive:true})` debounce 100 ms, then rebuild and print "reload extension".

## 8. CalDAV layer (`src/lib/caldav`)

Namespaces: `d=DAV:`, `c=urn:ietf:params:xml:ns:caldav`, `cs=http://calendarserver.org/ns/`, `a=http://apple.com/ns/ical/`.
Every request: `Authorization: Basic <b64(user:pass)>`, `credentials:'omit'`, `cache:'no-store'`, `Content-Type: application/xml; charset=utf-8` (XML) or `text/calendar; charset=utf-8` (ICS), 15 s timeout. Resolve every href with `new URL(href, __CALDAV_ORIGIN__)`. Reject an href whose origin differs or whose path is not under the discovered home.

1. Discover principal: `PROPFIND {O}/dav/calendars/` `Depth: 0`
   `<d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>`
   Fallback if missing: `/dav/principals/user/<username>/`.
2. Calendar home: `PROPFIND <principal>` `Depth: 0`
   `<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><c:calendar-home-set/></d:prop></d:propfind>`
3. Collections: `PROPFIND <home>` `Depth: 1`
   `<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:cs="http://calendarserver.org/ns/" xmlns:a="http://apple.com/ns/ical/"><d:prop><d:resourcetype/><d:displayname/><c:supported-calendar-component-set/><cs:getctag/><d:sync-token/><a:calendar-color/><a:calendar-order/><d:current-user-privilege-set/></d:prop></d:propfind>`
   Keep a collection when `resourcetype` has `c:calendar` and the component set contains `VTODO`. A missing set means all components are allowed (RFC 4791), so keep it. Skip `c:schedule-inbox` and `c:schedule-outbox`. Set `readOnly = !privileges.includes(write|write-content|bind|all)`. Sort by `calendar-order`, then name. Color: strip `#RRGGBBAA` to `#RRGGBB`. Also report `eventOnlyCount` for the options page.
4. Change check: `PROPFIND <list>` `Depth: 0` for `cs:getctag` and `d:sync-token`. If unchanged, skip the refetch. (v2: RFC 6578 `sync-collection` for deltas.)
5. Query: `REPORT <list>` `Depth: 1`
   `<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop><d:getetag/><c:calendar-data/></d:prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VTODO"/></c:comp-filter></c:filter></c:calendar-query>`
6. Create: `PUT <list><uid>.ics` with `If-None-Match: *`. Expect 201/204. Read `ETag`. If the header is absent, `GET` the resource to get both ETag and body.
7. Update: `PUT <href>` with `If-Match: <etag>`. 412 -> `CONFLICT`.
8. Delete: `DELETE <href>` with `If-Match: <etag>`. 404 counts as success.
9. New list: `MKCALENDAR <home><uuid>/`
   `<c:mkcalendar xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:a="http://apple.com/ns/ical/"><d:set><d:prop><d:displayname>{escaped}</d:displayname><c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set><a:calendar-color>#0067b9</a:calendar-color></d:prop></d:set></c:mkcalendar>`
   Expect 201.

Error map (`AppError.code`): 401 -> `AUTH`; 403 -> `FORBIDDEN`; 404 -> `NOT_FOUND`; 412 -> `CONFLICT`; 5xx -> `SERVER`; fetch TypeError or timeout -> `NETWORK`; parse failure -> `PROTOCOL`; no creds -> `NOT_CONFIGURED`; bad message -> `INVALID`. Retry GET/PROPFIND/REPORT twice (backoff 500 ms, then 1500 ms) on `NETWORK`/`SERVER`. Never auto-retry writes.

XML parser scope (D3): XML decl, comments, PIs, DOCTYPE skipped; elements; attributes; `xmlns`/`xmlns:p` scoping with redeclaration; self-closing; predefined entities plus `&#N;`/`&#xH;`; CDATA; whitespace kept in text and trimmed by the reader. Throw `XmlError` with an offset on malformed input. Query helpers: `child(el, ns, local)`, `children(...)`, `text(el)`.

## 9. iCalendar / VTODO layer (`src/lib/ical`)

Model: lossless `Component {name, props: Prop[], children: Component[]}`, `Prop {name (upper), params: [name,value[]][], value (raw, still escaped)}`. Serialize emits CRLF, folds at 75 octets without splitting UTF-8 sequences (continuation lines start with one space), and preserves prop order.

`Todo` (shared/types.ts):
```ts
type DateValue = { kind: "date"; date: string /* YYYY-MM-DD */ }
  | { kind: "utc"; iso: string /* instant */ }
  | { kind: "floating"; local: string /* YYYY-MM-DDTHH:mm:ss */ }
  | { kind: "zoned"; local: string; tzid: string; iso?: string /* resolved via Intl if tzid is IANA */ };
interface Todo { href: string; etag: string; listHref: string; uid: string; summary: string; description: string;
  due?: DateValue; start?: DateValue; priority: number /*0-9*/; status: "NEEDS-ACTION"|"IN-PROCESS"|"COMPLETED"|"CANCELLED";
  completedAt?: string; percent?: number; createdAt?: string; modifiedAt?: string; categories: string[];
  parentUid?: string /* RELATED-TO with RELTYPE=PARENT (the default) */; recurring: boolean; sortOrder?: number /* X-APPLE-SORT-ORDER */; }
interface TodoDraft { summary: string; description?: string; due?: DateValue | null; priority?: 0|1|5|9; }
type TodoPatch = Partial<TodoDraft> & { completed?: boolean };
```
Read rules:
- Resource = VCALENDAR with one or more VTODO. The master is the VTODO without RECURRENCE-ID. Overrides are kept, not shown.
- `recurring = has RRULE|RDATE`.
- Missing STATUS: completed if a COMPLETED prop exists or PERCENT-COMPLETE=100, else NEEDS-ACTION.
- Priority display: 1-4 High, 5 Medium, 6-9 Low, 0 none.
- TZID that is not a valid IANA zone (Intl throws): treat as floating.
- Missing SUMMARY: show "(No title)".

Write rules:
- Create template (`PRODID:-//fastmail-todo//To-dos for Fastmail <version>//EN`, `VERSION:2.0`, `CALSCALE:GREGORIAN`). VTODO with `UID` (crypto.randomUUID()), `DTSTAMP`, `CREATED`, `LAST-MODIFIED` (UTC `YYYYMMDDTHHMMSSZ`), `SUMMARY`, `STATUS:NEEDS-ACTION`, plus optional `DESCRIPTION`, `DUE`, `PRIORITY`. Resource name `<uid>.ics`.
- Due: date-only -> `DUE;VALUE=DATE:YYYYMMDD`. With time -> UTC `DUE:YYYYMMDDTHHMMSSZ` (no VTIMEZONE needed). Setting DUE removes `DURATION` (mutually exclusive). Validate DUE >= DTSTART if DTSTART exists.
- Patch touches only the affected props. Always refresh `DTSTAMP` and `LAST-MODIFIED`. Increment `SEQUENCE` only if it already exists.
- Complete: `STATUS:COMPLETED`, `COMPLETED:<now Z>`, `PERCENT-COMPLETE:100`. Uncomplete: `STATUS:NEEDS-ACTION`, remove `COMPLETED` and `PERCENT-COMPLETE`.
- Empty description removes `DESCRIPTION`. `null` due removes `DUE`. Priority 0 removes `PRIORITY`.
- Unknown props, params, VALARM, VTIMEZONE and overrides stay byte-identical modulo re-folding. Round-trip test: parse(serialize(parse(x))) deep-equals parse(x).

## 10. Background service worker

Message protocol (`src/shared/messages.ts`). Envelope is `{v:1, type, payload}`; every response is `Result<T>`.

| type | from | payload | data |
|---|---|---|---|
| `status.get` | content, options | - | `{configured, username?, lastErrorCode?}` |
| `lists.get` | content | `{force?}` | `TaskList[]` |
| `lists.create` | content | `{name}` | `TaskList` |
| `todos.get` | content | `{listHref, force?}` | `{todos: Todo[], fetchedAt}` |
| `todo.create` | content | `{listHref, draft}` | `Todo` |
| `todo.update` | content | `{href, etag, patch}` | `Todo` (on CONFLICT: error plus refreshed list broadcast) |
| `todo.delete` | content | `{href, etag}` | `{undoToken}` (commits after 5000 ms) |
| `todo.undoDelete` | content | `{undoToken}` | `Todo` restored from cache |
| `prefs.get` / `prefs.set` | content, options | `Partial<Prefs>` | `Prefs` |
| `options.open` | content | - | - |
| `creds.test` | options only | `{username, password}` | `{todoLists, eventOnlyCalendars}` (not persisted) |
| `creds.save` | options only | `{username, password}` | runs test first, then saves |
| `creds.clear` | options only | - | clears creds and cache, broadcasts `auth.changed` |

Port `fmt-events` (content connects, reconnects on disconnect with backoff 1/2/5 s). Events: `panel.toggle`, `todos.changed {listHref}`, `lists.changed`, `auth.changed`, `prefs.changed`.

Router security:
- Reject unless `sender.id === chrome.runtime.id`.
- Content-originated messages require `sender.origin === "https://app.fastmail.com"`.
- `creds.*` require `sender.url` to start with `chrome.runtime.getURL("options.html")`.
- Validate the payload shape with guards: string lengths (summary <= 1000, description <= 20000, name <= 200), enums.
- Every href must resolve to `__CALDAV_ORIGIN__`, sit under the home path and contain no `..` segments.

Storage:
- `chrome.storage.local`: `{creds:{username,password}, prefs}`. At SW start call `chrome.storage.local.setAccessLevel({accessLevel:'TRUSTED_CONTEXTS'})` (feature-detect; verify in spike S3) so content scripts cannot read it.
- `chrome.storage.session`: cache mirror.
- `Prefs = {lastListHref?, showCompleted: false, launcher: 'auto'|'floating'|'none'}`.
- The content script never touches `chrome.storage`; all access goes through messages.

Cache and freshness:
- `todos.get` returns the cache if `fetchedAt` is under 15 s old and not `force`.
- Otherwise check the ctag. If changed or missing, run REPORT, replace the list cache, and broadcast `todos.changed` when the set of etags differs.
- Content triggers a refresh on panel open, on `visibilitychange` to visible while the panel is open, on the refresh button, and on a 60 s interval while the panel is open and the tab is visible.

## 11. Content script and UI

### 11.1 Fastmail tokens (fallbacks = captured values; light | dark)
```
--theme-color-accent-100        #0067b9 | #69b3e7     --ui-page-color-fg              #1b1e20 | #d6d8da
--theme-color-accent-10         #e6f0f8 | #2b3c48     --ui-page-color-fg-subtle       #5b646c | #999ea3
--ui-page-color-bg              #fff    | #1b1e20     --ui-page-color-fg-vsubtle      #848b91 | #848b91
--ui-page-color-bg-backdrop     #f4f5f5 | #121416     --ui-page-color-fg-action       #0067b9 | #69b3e7
--ui-page-color-bg-hover        #f4f5f5 | #2d3236     --ui-page-color-fg-inverse      #f4f5f5 | #1b1e20
--ui-page-color-bg-active       #eaebec | #373c41     --ui-page-color-border          #c1c5c8 | #47515a
--ui-page-color-bg-selected     #e6f0f8 | #2b3c48     --ui-page-color-border-medium   #d6d8da | #373c41
--ui-page-color-border-subtle   #e9ebee | #2d3236     --ui-page-shadow  0 2px 10px rgba(0,0,0,.1),0 1px 20px rgba(0,0,0,.1) | 0 3px 12px rgba(0,0,0,.7)
--ui-button-cta-color-bg        #0067b9 | #69b3e7     --ui-button-cta-color-bg-hover  #0360aa | #71b7e8
--ui-button-cta-color-fg        #f4f5f5 | #1b1e20     --ui-button-subtle-color-fg     #47515a | #adb1b5
--ui-button-subtle-color-fg-hover #2d3236 | #c1c5c8   --ui-button-subtle-color-bg-hover rgba(51,62,72,.05) | hsla(210,5%,92%,.1)
--ui-button-subtle-color-bg-active rgba(51,62,72,.1) | hsla(210,5%,92%,.15)
--ui-button-danger-color-fg     #b9031f | #e39aa5     --ui-input-color-bg             #fff    | #1b1e20
--ui-input-color-border         #c1c5c8 | #5b646c     --ui-input-color-border-hover   #848b91 | #848b91
--ui-input-focused-color-border #0067b9 | #0067b9     --ui-input-focused-color-outline #69b3e7 | #a5d1f0
--ui-input-activated-color-bg   #0067b9 | #69b3e7     --ui-input-activated-color-fg   #fff    | #1b1e20
--ui-critical-color-fg          #b9031f | #dc818f     --ui-critical-color-bg          #fbf2f4 | #3b1017
--ui-success-color-fg           #147b33 | #8abd99     --ui-warning-color-fg           #ffc107 | #ffe083
--ui-warning-color-fg-strong    #6a311c | #ffecb4     --ui-informative-color-fg       #0067b9 | #b4d9f3
--ui-informative-color-bg       #f2f7fb | #0f273b     --ui-icon-color-stroke          #333e48 | #fff
font: 14px/20px "Proxima Nova", system-ui, "Segoe UI", Roboto, Ubuntu, Cantarell, "Noto Sans", -apple-system, Arial, sans-serif
controls: button h32 r6 pad 0 12px; input h32 r6 pad 5px 8px; focus = border focused-color-border + 2px outline focused-color-outline
```
Define internal aliases in `tokens.css`: `--fmt-bg: var(--ui-page-color-bg, #fff)` and so on. Components use only `--fmt-*`. `:host([data-theme=dark])` swaps the fallbacks. `fastmail-dom.ts` watches `<html class>` with a MutationObserver and sets `data-theme`. Re-capture the full token set in Phase 0 if Fastmail changed it.

### 11.2 Mount and isolation
- Host `<div id="fmt-root">` appended to `document.documentElement` with `all: initial; position: fixed; z-index: 2147483000; inset: auto`.
- Use `attachShadow({mode:'closed'})`. A MutationObserver re-appends the host if Fastmail removes it.
- **Keyboard isolation (critical):** Fastmail has global single-key shortcuts. Shadow retargeting makes `event.target` the host at document level, so Fastmail may not see "typing in input". Add bubble-phase listeners on the shadow root for `keydown`, `keyup`, `keypress`, `input`, `paste`, `copy`, `cut` that call `stopPropagation()`. E2E checks this with a fixture document-level spy. Phase 0 manually checks `c`, `/`, `?`, `j`, `k` in the real app. If Fastmail uses window capture listeners, document it and mitigate (for example, blur handling) after discovery.
- SPA: Fastmail changes routes with History API. Re-run the launcher anchor search on DOM mutations (rAF-debounced, observer scoped to `body`, childList+subtree, disconnect while the panel is animating). Unmount if the path becomes `/login`.

### 11.3 Launcher (D7)
- `fastmail-dom.ts` exports `findNavAnchor(): {container, templateItem} | null` (selectors filled in Phase 0).
- When found, insert a sibling item: clone the template's classes, our icon and the label "To-dos". The click handler calls `preventDefault` and `stopPropagation`, then toggles the panel. Mark it with `data-fmt-launcher`.
- Otherwise show a floating 44px round button bottom-right (inset 20px plus safe-area): CTA colors, `--fmt-shadow`, `aria-label="To-dos"`, tooltip, hidden while the panel is open.
- Pref `launcher: 'auto'|'floating'|'none'`.

### 11.4 Panel (drawer)
- Fixed right, top 0, bottom 0, width 380px (100vw below 720px). Background `--fmt-bg`, 1px left border `--fmt-border-subtle`, shadow `--fmt-shadow`. Slide in with transform over 160ms ease-out (none under `prefers-reduced-motion`). `role="complementary"` `aria-label="To-dos"`. Focus moves to quick-add on open and returns to the launcher on close.
- **Header (48px):**
  - Title "To-dos" (16px semibold).
  - List switcher button: color dot, name, chevron. Opens a popover menu (`role=menu`) with lists (color dot, name, open count, lock icon if read-only) and "New list...".
  - Icon buttons (subtle, 32px): Refresh (spins while loading), Settings (opens options), Close.
- **Quick add:** input "Add a to-do" with a leading + icon. Enter creates with summary only. While a create is pending the input clears at once (optimistic); a failure restores the text and shows a toast. Hidden for read-only lists.
- **Body:** scrollable sections, in order: Overdue, Today, Upcoming, No due date, Completed (n).
  - Section header: 12px semibold, fg-subtle.
  - Completed is collapsed by default (pref `showCompleted`). It sorts by `completedAt` desc and caps at 100 with "Show more".
  - Sort inside other sections: X-APPLE-SORT-ORDER asc first (to-dos without one come after those with one), then due asc (date-only counts as end of day for ordering), then priority (1 first, 0 last), then createdAt asc. See the 2026-10-16 entry in section 19.
  - Children (`parentUid` within the same list) render indented 24px under their parent. Orphans render top-level.
- **Row** (min 40px, padding 8px 12px):
  - Round checkbox 18px (`role=checkbox`, `aria-checked`). Border fg-vsubtle; checked = accent fill with a white check.
  - Title (single line, ellipsis; strike-through and fg-subtle when completed).
  - Meta line 12px fg-subtle: due label (critical color when overdue), priority flag icon (High critical, Medium warning-strong, Low informative), notes icon if description, repeat icon if recurring.
  - Hover/focus: bg-hover. Trailing icon buttons Edit and Delete appear (always visible on focus-within and touch).
  - Toggling complete animates the check, waits 600 ms, then the row moves sections.
- **Editor** (inline expand in place of the row, one at a time):
  - Title input; Notes textarea (auto-grow, max 240px).
  - Due: `<input type=date>`, optional `<input type=time>` ("Add time" link), Clear.
  - Priority segmented control: None, Low, Medium, High.
  - Buttons: Save (CTA, Ctrl/Cmd+Enter), Cancel (subtle, Esc), Delete (danger subtle).
  - Read-only lists show the fields disabled.
- **Footer (32px):** username, then the sync state: "Synced <relative time>" / "Syncing..." / "Offline" / error with "Retry".
- **Toasts:** bottom of the panel, inverse colors (`--fmt-fg` bg, `--fmt-fg-inverse` text), radius 6, optional action. Messages include "To-do deleted · Undo" (5 s) and "This to-do changed elsewhere. Reloaded." `aria-live="polite"`.
- **States:**
  - `NOT_CONFIGURED`: icon, the text "Connect your Fastmail account with an app password to manage to-dos.", CTA "Set up".
  - `AUTH`: "Fastmail rejected the app password." plus CTA "Update credentials".
  - No VTODO lists: "You don't have a to-do list yet. Fastmail calendars are event-only by default." plus CTA "Create a to-do list" (name input, default "To-dos").
  - Empty list: "Nothing to do." Loading: 3 skeleton rows. `NETWORK`: banner with Retry, cached data still shown, and writes disabled while offline (`navigator.onLine` plus the last error).
- **Keyboard (focus inside panel):**
  - Up/Down move between rows; Space toggles complete; Enter opens the editor.
  - Delete/Backspace on a row deletes with undo.
  - Esc closes the editor, or the panel if no editor is open.
  - `chrome.commands` `Alt+Shift+T` toggles from anywhere in the tab.
- **Security:** build all data with `textContent` and attributes only. No innerHTML with server data. Descriptions render as plain text with `white-space: pre-wrap` (linkify is v2).

## 12. Options page

- Layout: centered card, max-width 560px, Fastmail tokens (fallback set; `prefers-color-scheme` picks light/dark), same control specs.
- Sections:
  1. **Connect**: help steps (Fastmail Settings -> Privacy & Security -> Integrations -> New app password -> access "Calendars (CalDAV)" only -> copy). Link to the Fastmail settings page; verify the exact URL in Phase 0, else link the help article. Fields: Fastmail username (login email), App password (`type=password`, `autocomplete=off`, show/hide toggle). Buttons: Test connection, Save (tests first), Disconnect (danger, confirm).
  2. **Result**: "Connected as X. N to-do lists, M event-only calendars." or the mapped error.
  3. **Preferences**: launcher placement, show completed by default.
  4. **Shortcut**: current binding via `chrome.commands.getAll()` and a button that calls `chrome.tabs.create({url:'chrome://extensions/shortcuts'})`.
  5. **About**: version, the unofficial disclaimer, privacy text ("Credentials are stored only in this browser profile and sent only to caldav.fastmail.com.").

## 13. Testing

### 13.1 Unit (`bun test`, `tests/unit`, coverage >= 90% lines/functions on loaded files)
- `xml.test.ts`: namespaces (default, prefixed, redeclared, unprefixed attrs), entities, CDATA, self-closing, malformed -> XmlError.
- `multistatus.test.ts`: fixtures for principal, home (event-only calendar, VTODO list, VTODO+VEVENT calendar, no component set, inbox/outbox, read-only shared), calendar-query with calendar-data (entity-escaped CRs), propstat 404 mix.
- `ical-lines.test.ts`: unfold CRLF/LF plus space/tab, fold at 75 octets with multibyte boundaries, TEXT escapes (`\\ \; \, \n \N`), quoted params with `:`/`;`.
- `vtodo.test.ts`: mapping for every STATUS/PRIORITY/DUE variant (DATE, Z, floating, IANA TZID, bogus TZID); create; each patch rule in section 9; round-trip with fixtures from Apple Reminders (X-APPLE-SORT-ORDER, VALARM), Thunderbird (X-MOZ-*, VTIMEZONE), tasks.org (RELATED-TO, CATEGORIES), recurring with overrides.
- `caldav-client.test.ts`: against `tests/mock-caldav/mock.ts` via an injected `fetch`. Covers discovery, list filter, query, create (If-None-Match), update (If-Match; 412 -> CONFLICT), delete (404 ok), MKCALENDAR, 401 -> AUTH, timeout -> NETWORK, GET retry, PUT without ETag -> follow-up GET.
- `router.test.ts`: guards reject malformed payloads. Sender rules (content cannot call `creds.*`; foreign origin rejected). Href validation (other origin, `..`, outside home).
- `grouping.test.ts` / `labels.test.ts`: pure functions with injected `now`, `timeZone`, `locale`. Cover UTC, `America/Los_Angeles` and `Pacific/Auckland` around midnight and DST.
- `basic-auth.test.ts`: non-ASCII credentials.
- `mock-caldav.test.ts`: the mock itself honors preconditions (412 on stale If-Match / existing If-None-Match).

### 13.2 Mock CalDAV (`tests/mock-caldav/mock.ts`)
- Pure TS using only web-standard types, so the same module runs in Bun unit tests and Playwright on Node.
- In-memory store `{collections: Map<href,{props, resources: Map<name,{ics, etag}>}>}`; etag = hash counter.
- Supports PROPFIND (depth 0/1 for the props in section 8), REPORT calendar-query (VTODO filter), GET, PUT (preconditions), DELETE, MKCALENDAR.
- Basic auth with `tests/fixtures/credentials.ts`: fake `e2e@example.test` / `e2e-test-app-password`.
- Test controls: `seed()`, `mutateExternally()`, `failNext(status | 'network')`, `requests[]` log.

### 13.3 E2E (Playwright 1.64.1, `tests/e2e`, runs the built `dist/`)
- `playwright.config.ts`: `testDir tests/e2e`, `fullyParallel false`, `workers 1` (raise after it proves stable), `retries: CI ? 2 : 0`, `reporter [['list'],['html',{open:'never'}]]`, `use: {trace:'retain-on-failure', screenshot:'only-on-failure'}`. `globalSetup` fails fast if `dist/manifest.json` is missing ("run bun run build").
- Fixtures (`fixtures.ts`):
  - `context`: `chromium.launchPersistentContext(tmpDir, {channel:'chromium', args:['--disable-extensions-except=dist','--load-extension=dist']})`.
  - `sw` (wait for `serviceworker`); `extensionId` (from the SW url; equals the fixed id from D14).
  - `mock` (fresh MockCalDav per test).
  - Routes, registered so later ones win:
    1. Catch-all `**/*`: abort and record an unexpected URL (afterEach asserts none).
    2. `https://app.fastmail.com/**`: serve `fastmail-shell.html` for documents (it inlines its CSS), 404 for others.
    3. `https://caldav.fastmail.com/**`: `mock.handle`.
  - `seedCreds()`: `sw.evaluate(() => chrome.storage.local.set({creds:{...}}))`.
  - `fastmail`: page at `https://app.fastmail.com/mail/Inbox/`.
- **Spike S1 (first E2E task):** confirm that `context.route` intercepts fetches from the **extension** service worker. If it does not, switch to the fallback: `build:e2e` sets `__CALDAV_ORIGIN__=http://127.0.0.1:43123` and adds that host permission; Playwright `webServer` runs `bun tests/mock-caldav/serve.ts` (Bun.serve wrapping the same handler); tests reach the mock through an HTTP control endpoint. Record the outcome in README > Development.
- Specs:
  - `mount.spec.ts`:
    - Host mounts on app pages, not on `/login/`, and not on another routed origin (`https://example.test/` fixture).
    - Survives `history.pushState` route changes.
    - Nav launcher appears when the shell has the nav anchor; floating fallback when the shell variant lacks it; `launcher:'none'` hides both.
  - `setup.spec.ts`:
    - Unconfigured panel shows the Set up CTA, which opens `options.html` (new page event).
    - Wrong password -> error. Correct -> "Connected... 1 to-do list". Save -> panel loads lists.
    - Disconnect -> panel returns to NOT_CONFIGURED via the `auth.changed` event.
  - `lists.spec.ts`:
    - Only event-only calendars -> empty state -> create list -> MKCALENDAR body has a VTODO component set -> list selected.
    - Switching lists; the last list is remembered after reload.
    - A read-only list hides quick-add and disables the editor.
  - `todos.spec.ts`:
    - Seeded items render in the right sections and order with correct labels; the clock comes from the fixture's fixed `now` passed via prefs/test hook, or seed dates are computed relative to the real now.
    - Add via Enter -> mock got PUT with `If-None-Match: *` and valid ICS.
    - Edit title, notes, due (date, then date+time), priority -> PUT `If-Match`, and the stored ICS matches the section 9 rules with X-props/VALARM preserved.
    - Complete/uncomplete. Delete then Undo sends no DELETE. Delete and wait over 5 s sends DELETE.
    - Summary `<img src=x onerror=alert(1)>` renders literally with no `img` in the shadow tree.
    - Recurring item's checkbox is disabled.
  - `sync.spec.ts`:
    - `mutateExternally` + refresh button -> UI updates.
    - Stale etag -> 412 -> toast plus reloaded value.
    - `failNext('network')` -> offline banner -> Retry recovers.
    - Two tabs: a change in tab A appears in tab B via the port broadcast.
    - `failNext(401)` -> AUTH state.
  - `theme.spec.ts`: computed `background-color` of the panel equals the light token, then toggle `html.t-dark` -> equals the dark token without reload; the options page honors `colorScheme:'dark'` emulation.
  - `keyboard.spec.ts`: typing `c/?jk` in quick-add does not trigger the shell's document keydown spy; Esc closes the editor, then the panel; arrow navigation; Space toggles.
- Do not use `page.clock`. It patches the main world only and the content script timers live in the isolated world. Trigger refreshes explicitly instead.
- Visual snapshots are optional, Linux-only and not in v1 CI.

## 14. CI (`.github/workflows/ci.yml`)

```yaml
name: CI
on: { push: { branches: [main], tags: ["v*.*.*"] }, pull_request: {} }
permissions: { contents: read }
concurrency: { group: "ci-${{ github.ref }}", cancel-in-progress: true }
env: { OXLINT_VERSION: "1.88.0", OXFMT_VERSION: "0.73.0" }
jobs:
  check:   # ubuntu-24.04, timeout 10
    steps: checkout@<sha> -> setup-bun@<sha> (reads packageManager) -> bun install --frozen-lockfile
      -> bun add -g oxlint@$OXLINT_VERSION oxfmt@$OXFMT_VERSION -> bun run format:check -> bun run lint
      -> bun run typecheck -> bun test --coverage -> bun run build
      -> upload-artifact@<sha> name=fastmail-todo-dist path=dist/ if-no-files-found=error
  e2e:     # needs check; ubuntu-24.04, timeout 20
    steps: checkout -> setup-bun -> setup-node@<sha> node-version 24 -> bun install --frozen-lockfile
      -> cache ~/.cache/ms-playwright key playwright-${{ runner.os }}-1.64.1
      -> bun run e2e:install -> bun run build -> bun run test:e2e
      -> if: failure() upload-artifact playwright-report/ + test-results/
  release: # if startsWith(github.ref,'refs/tags/v'); needs [check,e2e]; permissions contents: write
    steps: checkout -> setup-bun -> bun install --frozen-lockfile -> assert "v$(jq -r .version package.json)" == $GITHUB_REF_NAME
      -> bun run build -> bun run package
      -> gh release create "$GITHUB_REF_NAME" artifacts/fastmail-todo-$GITHUB_REF_NAME.zip --generate-notes (GH_TOKEN: github.token)
```
Pin every action by full SHA with a `# vX.Y.Z` comment (section 3). No third-party release action.

## 15. README (must contain)

1. What it is: unofficial; uses Fastmail CalDAV VTODO (F1). Interoperates with Apple Reminders, Thunderbird, tasks.org and 2Do on the same lists.
2. Requirements: Fastmail account; Chrome/Chromium/Edge/Brave >= 120.
3. **Install (local, unpacked)**:
   - a) Prebuilt: download `fastmail-todo-vX.Y.Z.zip` from GitHub Releases (or the `fastmail-todo-dist` artifact of a CI run) and unzip it to a permanent folder.
   - b) From source: install Bun 1.4.3, then `bun install`, then `bun run build`, which produces `dist/`.
   - Then: open `chrome://extensions` -> enable **Developer mode** (top-right) -> **Load unpacked** -> select the folder that contains `manifest.json`.
   - Optionally pin the icon from the puzzle menu.
   - **Reload any open Fastmail tabs**; content scripts inject only on page load.
4. **Create an app password**: Fastmail Settings -> Privacy & Security -> Integrations (Manage app passwords and access) -> New app password -> name "To-dos for Fastmail" -> access **Calendars (CalDAV)** only -> copy. Fastmail shows it once.
5. **Connect**: right-click the toolbar icon -> Options (or panel "Set up"), enter the login email and app password, then Test, then Save.
6. **Use**: "To-dos" in the Fastmail sidebar, the floating button, the toolbar icon, or Alt+Shift+T (change it at `chrome://extensions/shortcuts`). First run: "Create a to-do list" (Fastmail calendars are event-only).
7. **Update**: `git pull && bun run build` (or unzip the new release over the same folder) -> `chrome://extensions` -> reload icon on the card -> reload Fastmail tabs. The fixed `key` keeps the ID and saved settings.
8. **Uninstall**: remove the extension, then revoke the app password in Fastmail.
9. Privacy and security: storage location, network destinations (only caldav.fastmail.com), no telemetry.
10. Troubleshooting: 401 (wrong password or missing Calendars scope); no lists (create one); launcher missing (reload tab; set launcher to floating); "Errors" button on the extension card; service worker console via the "service worker" link.
11. Limitations (section 18).
12. Development: prerequisites (Bun 1.4.3, global `oxlint@1.88.0`, `oxfmt@0.73.0` via `bun add -g ...`), scripts table, `bun run dev` + manual reload, test commands, the S1 outcome, CI description, release by tagging `vX.Y.Z` (bump `package.json` first).

## 16. Phases (each ends with `bun run check` green; E2E green from P5)

- **P0 Discovery and spikes** (agent + user; read-only on real account)
  - P0.1 `git init`; ask the user for the GitHub repo name/visibility and the license. Branch `main`.
  - P0.2 Spike S1: Playwright routing of extension SW fetches (throwaway minimal extension in the scratch dir). Decide primary vs fallback E2E networking.
  - P0.3 Spike S3: `chrome.storage.local.setAccessLevel('TRUSTED_CONTEXTS')` works and content scripts get an error on read.
  - P0.4 Spike S4: Bun `format:"iife"` output loads as a content script.
  - P0.5 USER (agent prepares, user runs):
    - The user logs in to Fastmail. The agent never enters credentials.
    - With the user's consent, the agent inspects the logged-in DOM read-only (Claude in Chrome or the built-in browser where the user is signed in). It records the nav anchor selectors and a sanitized nav HTML snapshot (no names/emails/subjects) for `fastmail-shell.html`, the settings URL for app passwords, and full `:root.t-light`/`.t-dark` token values. It checks which global keyboard shortcuts exist and whether Fastmail listens in capture phase (`getEventListeners` is unavailable; test empirically).
  - P0.6 USER: create an app password (Calendars only) and run `FASTMAIL_USER=.. FASTMAIL_APP_PASS=.. bun scripts/capture-fixtures.ts` (see the section 19 log). The script redacts the username to `user@example.test` and displaynames to `List N`, and stores the XML/ICS under `tests/fixtures/caldav/real-*`. Confirm: discovery paths, PUT returns an ETag or not, MKCALENDAR VTODO works, and whether a VTODO-only collection appears in Fastmail's Calendar UI (note it in README).
  - Exit: decisions S1/S3/S4 recorded in this plan's section 19 log; fixtures committed.
- **P1 Scaffold**: package.json, bunfig, tsconfigs, oxlint/oxfmt configs, .gitignore, `scripts/build.ts` (manifest, three bundles, asserts, watch), placeholder content/background/options, icons (`render-icons.ts`), manifest `key`, CI `check` job. Exit: `bun run check` passes; loading `dist/` in Chrome shows the extension with no errors.
- **P2 Core libs**: xml, http, ical, vtodo, caldav client, mock-caldav, all unit tests. Exit: coverage >= 90% on `src/lib`.
- **P3 Background**: router, credentials, cache, todos-service, ports, deferred delete, action/command handlers, options page (connect, prefs). Exit: unit tests for router; manual connect against mock via E2E harness or real account (user).
- **P4 Content UI**: mount, isolation, theme sync, launcher (nav + floating), panel, all states, editor, toasts, keyboard, a11y labels. Exit: manual check in the real Fastmail (user) in light and dark; no console errors; no Fastmail shortcut leakage.
- **P5 E2E + CI e2e job**: fixtures, shell, all specs in 13.3, CI `e2e` job. Exit: CI green twice in a row (flake check).
- **P6 Docs and release**: README (section 15), release job, tag `v0.1.0` (ask the user before pushing tags or creating a GitHub release).

## 17. Acceptance criteria (v1)

- [ ] Content script runs only on `https://app.fastmail.com/*` and stays idle on `/login`. Permissions are exactly `storage` plus host `caldav.fastmail.com`.
- [ ] List, create, edit (title, notes, due date/time, priority), complete/uncomplete and delete (with undo) to-dos. Create a to-do list. Switch lists.
- [ ] Edits made in another CalDAV client appear after refresh, focus or poll. Conflicts never overwrite silently.
- [ ] UI follows Fastmail light/dark live, uses Fastmail fonts and control metrics, and is keyboard operable. Typing in the panel never triggers Fastmail shortcuts.
- [ ] The app password never leaves the SW/options context except as an Authorization header to caldav.fastmail.com.
- [ ] Unknown iCal data preserved on edit (fixture round-trip tests).
- [ ] `bun run check` and `bun run test:e2e` pass locally and in CI. A release zip is produced on tag.
- [ ] README install steps let a new user install the unpacked extension and connect in 5 minutes or less.

## 18. Out of scope for v1 (candidates for v2)

Completing recurring to-dos (RRULE occurrence logic); creating subtasks; moving to-dos between lists; manual drag ordering (X-APPLE-SORT-ORDER write; done 2026-10-16, see section 19); rename/delete lists; categories/tags UI; search/filter; reminders (VALARM editing); natural-language dates; toolbar badge with overdue count (needs `alarms`); RFC 6578 sync-collection deltas; offline write queue; linkified notes; Firefox/Safari; Chrome Web Store packaging; i18n.

## 19. Risks, open questions, decision log

| Risk / question | Mitigation |
|---|---|
| Fastmail VTODO support "not thoroughly tested" (F1) | P0.6 real-server fixtures; ETag preconditions; conservative writes; never touch event-only calendars |
| Fastmail DOM/classes change (nav launcher) | All selectors in `fastmail-dom.ts`; floating fallback; `launcher` pref |
| Fastmail CSS variable names change | Every `var()` has a fallback; dark detection via html class |
| Fastmail shortcuts fire while typing in panel | Event isolation (11.2); E2E spy; P0.5 manual check |
| Playwright cannot route extension SW requests | Fallback E2E networking (13.3 S1) |
| VTODO-only list shows up as an empty calendar in Fastmail Calendar | Document in README after P0.6 |
| App password stored unencrypted in the profile | `TRUSTED_CONTEXTS`; Calendars-only scope; revocable; documented |
| Recurring to-do semantics | D11: completion disabled in v1 |
| Open: GitHub repo name/visibility, license, extension name OK? | Ask the user in P0.1 |

Decision log (2026-10-15, implementation run):
- S1 = PASS. `context.route` intercepts extension SW fetches (`request.serviceWorker()` set) with `channel: "chromium"` headless. Primary E2E networking used; no 127.0.0.1 fallback.
- S1 side finding: a catch-all `context.route("**/*")` also intercepts `chrome-extension://` page loads; the fixture calls `route.continue()` for non-http(s) URLs.
- S3 = PASS. `chrome.storage.local.setAccessLevel({accessLevel:"TRUSTED_CONTEXTS"})` makes content-script reads reject with "Access to storage is not allowed from this context."
- S4 = PASS. Bun `format:"iife"` bundles (incl. `with {type:"text"}` CSS imports) load as content scripts.
- Closed shadow root cannot be pierced by Playwright: `build:e2e` (outputs `dist-e2e/`) uses `mode:"open"`; prod stays closed. CI e2e job builds with `build:e2e`.
- `no-restricted-syntax` is not supported by oxlint 1.87; innerHTML ban enforced by a unit test (`tests/unit/todos-service.test.ts` "source guards").
- Extension ID (from manifest key) = bdmmbmobpcahdmmbkkbofaiamjjlhfpa, in every build (see the Chrome Web Store entries below).
- App-password path (fastmail.help 360058752854): Settings > Privacy & Security > Connected apps & API tokens > Manage app passwords and access > New app password. No deep settings URL is linked (unverified); options page links the help article.
- License and repo: see the repo/license entry below.
- 2026-10-15 user review (supersedes D5, D7, D15, sections 11.3/11.4 and the commands/launcher parts of 7, 10, 12):
  - UI is a "To Dos" tab in Fastmail's contextual sidebar (`div.v-ContextualSidebar`, tabs in `.v-PushSelect[role=tablist]`), not a drawer. No floating/rail launcher. Toolbar icon opens the sidebar (`svg.i-showsidebar` button) and selects the tab.
  - Fastmail's tab bar is stateful; editing its classes desynced it. Our tab lives in its own `.v-PushSelect[data-fmt-tabs]` after Fastmail's (styled by Fastmail CSS, `data-text` for the bold selected label). While active, a light-DOM stylesheet hides Fastmail's indicator/content and un-styles its selected tab; Fastmail's DOM is never modified.
  - Name is "To Dos" (extension: "To Dos for Fastmail"). Disclaimer: "Unofficial, not affiliated with Fastmail."
  - No keyboard shortcuts (no `chrome.commands`, no row hotkeys); Enter submits forms, Esc dismisses editor/menu. Options page holds only the connection; `Prefs` keeps only remembered UI state (`lastListHref`, `showCompleted`).
- 2026-10-15 app-password checks on test/save (src/lib/caldav/scope.ts): refuse if carddav.fastmail.com or myfiles.fastmail.com accept the password (adds both host permissions; JMAP is Bearer-only so mail is inferred via contacts); refuse read-only via a PUT with a never-matching If-Match (412 = writable, 401/403 = read-only) plus DAV privilege sets. Footer: credit "To Dos for Fastmail by Aphex Creations" (repo and aphex.io links) left, account and sync status right. Agent notes in AGENTS.md (CLAUDE.md symlink).
- 2026-10-15 repo moved to github.com/aphexcreations/fastmail-todo (private). License: proprietary, not MIT (LICENSE removed, package.json "UNLICENSED"). Footer credit: "To Dos for Fastmail" is plain text; only "Aphex Creations" links (https://aphex.io/?f=tdff).
- 2026-10-15 strictness and style: all strict tsconfig options (tsconfig.base.json; per-folder configs for src/tests/scripts); type-aware oxlint (oxlint-tsgolint, global) with correctness/suspicious/pedantic/perf as errors plus typescript-eslint strict rules; oxfmt printWidth 120; lefthook (global) pre-commit format/lint/typecheck and pre-push `bun run check`. All TypeScript refactored to a functional style: factory functions instead of classes, no `this`, readonly data, pure helpers, injected effects (enforced by tests/unit/source-guards.test.ts). Playwright config moved to tests/playwright.config.ts.
- 2026-10-15 P0.6 capture script written (`scripts/capture-fixtures.ts`, sanitizer in `scripts/fixture-sanitize.ts`). Changes from the P0.6 text: env var is `FASTMAIL_APP_PASS` (matches the local `.env`); the script is read-only (PROPFIND/REPORT only, enforced by its fetch wrapper), so it does not answer "PUT returns an ETag" or "MKCALENDAR VTODO works" (the extension already exercises both against the real account). It queries the first list with to-dos, maps collection path segments to `collection-N` and other email-like strings (including UIDs) to `other-N@example.test`, redacts non-allowlisted iCalendar properties/parameters, and fails closed if a known secret survives. `tests/unit/real-fixtures.test.ts` replays the fixtures through `createCalDavClient` and skips when they are absent.
- 2026-10-15 Chrome Web Store (supersedes "Chrome Web Store packaging" in section 18): prepare a store listing. Prod manifests omit `key` (the store rejects it and assigns the ID); `scripts/build.ts` fails a prod build that has one, and `tests/unit/manifest.test.ts` covers it. Dev and e2e keep `MANIFEST_KEY`, so the E2E `EXTENSION_ID` check is unchanged. Unpacked prod installs now get a folder-derived ID, and moving from an unpacked install to the store install means connecting again. Listing text, permission justifications, data-usage answers and checklist are in `store/listing.md`; the privacy policy draft is `store/privacy-policy.md` (needs a contact and a public URL). First upload is manual through the Developer Dashboard; a CI publish job (Chrome Web Store API v2 with a service account; v1 is deprecated) waits until after it. Store item ID and public key: TBD after the first upload.
- 2026-10-15 store `key` moved from the build to packaging (supersedes the `key` part of the entry above): dropping `key` from prod builds made `dist/` change ID whenever prod and dev builds alternated there (`bun run check` and the pre-push hook build prod), so Chromium dropped the unpacked install on restart. Every build now keeps `MANIFEST_KEY` and `scripts/build.ts` fails without it; `bun run package` writes the plain zip (with `key`, for unpacked installs and GitHub releases) and `fastmail-todo-v<version>-store.zip` (manifest via `storeManifest`, no `key`) for the store. Unpacked installs keep bdmmbmobpcahdmmbkkbofaiamjjlhfpa; moving to the store install still means connecting again.
- 2026-10-16 drag to reorder (supersedes "manual drag ordering" in section 18 and the sort rule in 11.4): rows get a grip handle (left of the checkbox, shown on hover) and are dragged with pointer events, not HTML5 drag and drop, so Fastmail's own drag and drop handlers never see the drag. A row moves only among its siblings: same section, same parent, depth <= 2 (deeper depths are capped and can't tell parents apart); its subtasks move with it. Not in Completed, read-only lists, offline, or while a sibling is saving. The order is stored in `X-APPLE-SORT-ORDER` (integer, lower first; Apple Reminders and Tasks.org write it too), sent as `sortOrder` in a `todo.update` patch. `planMove` (`src/lib/todos/ordering.ts`) writes only the moved item when its new neighbours leave an integer gap, otherwise renumbers the siblings in steps of 1000 and writes only the ones that change; writes run in parallel, the UI updates optimistically, loads wait until the writes finish, and failed writes revert. Sorting inside open sections puts to-dos with a sort order first (by it), then the rest by the old due/priority/created rule, so lists nobody reordered look as before; lists from Apple Reminders now follow Reminders' manual order.
- 2026-10-16 drag by the whole row (amends the drag entry above): any part of a row except its buttons (checkbox, edit, delete) starts a drag; the grip stays as a hover hint. A press becomes a drag after 6px of vertical travel; shorter presses stay clicks (title opens the editor), so pointer capture is taken only when the drag starts, and the click that follows a drag is swallowed. On touch, the row still scrolls the list (pointercancel ends the press); the grip keeps `touch-action: none` for touch drags. Rows sit 16px from the edge (was 12px), aligned with section headers and quick add, leaving room for the grip.
- PENDING USER (P0.5/P0.6): full token re-capture, global-shortcut capture-phase check, run `bun scripts/capture-fixtures.ts` and commit the reviewed fixtures, PUT returns ETag = ?, VTODO list visible in Fastmail Calendar = ?

## 20. Agent conventions

- Read this plan fully before starting a phase. Update section 19 when a decision changes. Keep the plan the source of truth.
- Exact versions only (`bun add -E` / bunfig `exact = true`). Run `bun install --frozen-lockfile` in CI. Never add a runtime dependency. Ask the user before any new devDependency.
- Run `oxlint`/`oxfmt` as global commands (or through `bun run lint|format`, which call the global binary since they are not devDeps). Never use npx/bunx.
- No emoji anywhere in code. No `innerHTML` with data. No `any`. No `console.log` in `src` (warn/error allowed).
- Keep Fastmail DOM coupling inside `src/content/fastmail-dom.ts` only. Keep CalDAV/ICS logic out of `src/content`.
- Unit-test pure modules with injected `now`/`timeZone`/`fetch`. No real network in any test. E2E aborts every unrouted request.
- Never enter real credentials. Steps needing the user's Fastmail session or app password are marked USER and wait for them.
- Commit per phase on `main`, or use a worktree at `<repo-root>/.worktrees/<name>` for parallel work. Do not push or tag without the user's OK.

## Sources

- Fastmail API docs: https://www.fastmail.com/dev/
- Fastmail VTODO support statement: https://www.fastmail.help/hc/en-us/articles/1500000279841-Troubleshooting-calendar-issues
- Fastmail CalDAV manual setup (principal path): https://www.fastmail.help/hc/en-us/articles/360058752934
- VTODO-only calendar via CalDAV: https://www.aapelivuorinen.com/blog/2022/01/26/fastmail-tasks/ ; https://www.emaildiscussions.com/showthread.php?t=77407
- Chrome extension network requests (CORS): https://developer.chrome.com/docs/extensions/develop/concepts/network-requests
- chrome.storage access levels: https://developer.chrome.com/docs/extensions/reference/api/storage
- Playwright Chrome extensions / service workers: https://playwright.dev/docs/chrome-extensions ; https://playwright.dev/docs/service-workers
- Bun bundler (format, text imports): https://bun.com/docs/bundler
- setup-bun version resolution: https://github.com/oven-sh/setup-bun
- RFC 5545 (iCalendar), RFC 4791 (CalDAV), RFC 4918 (WebDAV), RFC 6578 (sync), RFC 9253 (iCal relationships)
