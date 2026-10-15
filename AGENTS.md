# AGENTS.md

Instructions for coding agents working on **To Dos for Fastmail**, a Chrome MV3 extension that adds
a "To Dos" tab to Fastmail's sidebar, backed by Fastmail CalDAV (VTODO). Frontend only: there is no
backend. `README.md` is for users; `.plans/initial/PLAN.md` holds the original design, and its
section 19 decision log records every later change of direction. Update that log when a decision
changes.

## Commands

| Task                             | Command                                                                                                 |
| -------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Everything CI's `check` job runs | `bun run check` (format check, type-aware lint, typecheck, `bun test --coverage`, prod build)           |
| Unit tests                       | `bun test` (add `--coverage` to apply the per-file 90% threshold, as CI does)                           |
| E2E tests                        | `bun run build:e2e && bun run test:e2e` (config `tests/playwright.config.ts`; runs against `dist-e2e/`) |
| Build to load in Chrome          | `bun run build` (outputs `dist/`)                                                                       |
| Format                           | `bun run format`                                                                                        |
| Git hooks (once per clone)       | `lefthook install` (pre-commit: format, lint and typecheck; pre-push: `bun run check`)                  |

- `oxlint`, `oxlint-tsgolint` (type-aware lint backend), `oxfmt` and `lefthook` are **global**
  commands and deliberately not devDependencies. Never run them, or `vitest`/`vite`, through
  `npx`, `bunx` or `node_modules/.bin`. CI pins their versions in `.github/workflows/ci.yml`;
  install the same versions locally (see README > Development).
- Dependencies: exact versions only (`bunfig.toml` sets `exact = true`), no runtime
  dependencies, and ask before adding a devDependency.

## Strictness

- **TypeScript:** every strict option is on (`tsconfig.base.json`): `strict`,
  `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noImplicitReturns`,
  `noUnusedLocals`/`Parameters`, `noPropertyAccessFromIndexSignature`, `erasableSyntaxOnly` and
  more. `src/`, `tests/` and `scripts/` each have a tsconfig extending it.
- **oxlint** (`.oxlintrc.json`): type-aware (`--type-aware`), with the correctness, suspicious,
  pedantic and perf categories as errors, plus typescript-eslint's strict set (no `any`, no
  unsafe assertions/calls/returns, no floating promises, strict boolean expressions, exhaustive
  switches, and so on). The few rules turned off are size limits, the deep-readonly-parameter
  rule, rules redundant with the compiler, and rules impossible in this runtime (top-level await
  in service workers). Don't turn rules off to make code pass; fix the code.
- No type assertions (`as`) except at a documented trust boundary, with a disable comment that
  says why (the only one in `src/` is `src/shared/api.ts`). Narrow `unknown` with type guards.
- Line width 120 (`.oxfmtrc.json`).

## TypeScript style: functional

All TypeScript follows a functional programming style:

- **No classes and no `this`.** Model stateful pieces as factory functions (`createX(deps)`)
  that return a plain object of functions, with state held in closures. Errors are plain
  `Error`s built by factory functions with a type guard (`appFailure` / `isAppFailure`), not
  subclasses. A unit test (`tests/unit/source-guards.test.ts`) enforces this.
- **Immutable data.** Shared types use `readonly` fields and `readonly` arrays. Produce new
  values instead of editing old ones (`{ ...x, field }`, `map`, `filter`, `reduce`,
  `toSorted`), and add optional fields with conditional spreads
  (`...(v === undefined ? {} : { v })`).
- **Pure functions first.** Keep logic in pure, exported, unit-tested functions (parsers,
  grouping, labels, patch building, views from state). Keep side effects (DOM, `chrome.*`,
  `fetch`, timers, storage) at the edges and inject them as dependencies (`fetch`, `now`, `uuid`,
  `schedule`).
- **Local mutation is fine when it doesn't escape** a function, such as a parser's cursor or a
  builder array. State that must persist across calls (the service worker's session, the
  panel's UI state, the mock server's storage) lives in closure variables, and is replaced
  rather than edited where practical.
- Prefer expressions over statements, early returns over nested branches, and `const` over
  `let`.

## Code rules

- No emoji anywhere in code. No `any`. No `console.log` in `src/` (`warn`/`error` are fine).
- Never assign `innerHTML`/`outerHTML` or call `insertAdjacentHTML` in `src/content`. Build DOM
  with `h()` from `src/content/ui/dom.ts`. A unit test enforces this, because oxlint lacks
  `no-restricted-syntax`.
- Keep CalDAV and iCalendar logic out of `src/content`: the service worker owns credentials and
  all network access. The content script talks to it through the typed messages in
  `src/shared/messages.ts`.
- All Fastmail DOM knowledge lives in `src/content/fastmail-dom.ts` and
  `src/content/sidebar-tab.ts`.
- New absolute URLs in bundles must be added to `URL_ALLOW` in `scripts/build.ts`; the build
  fails otherwise. Host permissions are asserted against `src/manifest.ts`.
- User-facing name: "To Dos" / "To Dos for Fastmail". Disclaimer: "Unofficial, not affiliated
  with Fastmail."
- Keep configuration to the essentials: the Options page only holds the Fastmail connection. No
  keyboard shortcuts.

## Fastmail facts (verified against the live app, 2026-10-15)

- **No to-do UI or API in Fastmail.** To-dos are CalDAV VTODOs at `https://caldav.fastmail.com`,
  reached with an app password using Basic auth. JMAP (`api.fastmail.com`) accepts only Bearer
  tokens, not app passwords.
- **No CORS on CalDAV**, so every CalDAV request runs in the service worker, under
  `host_permissions`.
- **Calendars made in Fastmail's UI are event-only.** A to-do list needs `MKCALENDAR` with a
  VTODO `supported-calendar-component-set`.
- **Theme:** `<html class="t-dark|t-light">` plus about 245 CSS custom properties, which
  inherit into our shadow root. Always give `var()` fallbacks (`src/content/ui/tokens.css`).
- **Sidebar:** `div.v-ContextualSidebar > div.v-Toolbar > div.v-PushSelect[role=tablist]`, with
  options `label.v-PushSelect-option` (`.is-selected`), a `span.v-PushSelect-indicator` (its 2px
  bar is `::after`), and the content in `> div.u-flex-auto`. The "Show sidebar" button is the
  one containing `svg.i-showsidebar`.
- **Never modify Fastmail's tab bar.** Its framework (Overture) keeps its own state; editing its
  classes or indicator desynchronised it (wrong tab highlighted, our tab re-selected). Our tab
  lives in its own sibling `.v-PushSelect[data-fmt-tabs]`, and a page stylesheet (keyed on
  `[data-fmt-active]`) overrides the visuals while it is active.
- **Selected tab labels** are drawn from `span.v-PushSelect-text[data-text]`; the real text is
  hidden. Without `data-text` the label disappears when selected.
- **App-password checks** (`src/lib/caldav/scope.ts`):
  - Calendars-only: the password must be refused (401/403) by `carddav.fastmail.com` and
    `myfiles.fastmail.com`. Mail access can't be tested from a browser, but "Mail, Contacts &
    Calendars" includes contacts, so it is caught.
  - Writable: a PUT with a never-matching `If-Match` must return 412; 401/403 means read-only.
    Confirmed 2026-10-15 with a real writable Calendars-only password: CardDAV and Files refuse
    it and the write check passes. Not yet confirmed with a real read-only password (whether
    Fastmail checks permission before the precondition).

## Testing notes

- **Mock CalDAV server:** `createMockCalDav()` in `tests/mock-caldav/mock.ts` is shared by unit
  tests (through `mock.fetch`) and E2E tests (through Playwright routes). Keep it to web-standard
  APIs only. Change its simulation with `mock.configure({ readOnlyPassword, omitPutEtag,
  delayMs })` and `mock.extraAccess`.
- **E2E fake Fastmail:** `tests/e2e/fastmail-shell.html` copies Fastmail's real sidebar markup
  and `.v-PushSelect` CSS. If Fastmail changes, re-capture these from the live app and update
  the shell. Every unrouted request fails the test.
- **Playwright catch-all routes** also intercept `chrome-extension://` page loads; the fixture
  passes non-http(s) URLs through with `route.continue()`.
- **Shadow root:** closed in production, open in the `e2e` build (`__MODE__`), so Playwright can
  reach it.
- **Bun coverage** applies `coverageThreshold` per file, and would count an implicit class
  constructor as an uncovered function. (Another reason there are no classes.)
- **Time formatting:** Chrome's ICU puts U+202F before AM/PM and Bun's doesn't. `dueLabel`
  normalizes it to a plain space.
- **Fake timers:** `page.clock` doesn't reach the extension's isolated world. Trigger refreshes
  explicitly instead.
- **Themes:** test UI changes in both light and dark (`shell.theme`, `emulateMedia`).

## Skills

Project skills live in `.agents/skills/<name>/SKILL.md` (`.claude/skills` is a symlink to the
same directory). When the user writes a `$` trigger, read that skill file and follow it.

| Trigger                      | Skill                                               | Use when                                                                                                                                                                                          |
| ---------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `$verify-in-fastmail`        | `.agents/skills/verify-in-fastmail/SKILL.md`        | Checking a UI change in the user's real, logged-in Fastmail (dark and light), read-only and without credentials. Also do this unprompted after visible changes to `src/content` or `src/options`. |
| `$refresh-fastmail-snapshot` | `.agents/skills/refresh-fastmail-snapshot/SKILL.md` | Fastmail changed its UI: the To Dos tab is missing, looks wrong, or breaks Fastmail's tabs. Re-captures markup and CSS into `fastmail-dom.ts`, `sidebar-tab.ts` and the E2E shell.                |

Both skills share these safety rules: never type passwords, cancel Fastmail's "Verify it's you"
prompt, stay read-only, and report page structure rather than mail or contact content.

## Workflow

- Proprietary, private code (Aphex Creations). Never add an open-source license or license
  headers.
- No AI or agent attribution in commits, tags, PRs or releases: no `Co-Authored-By` trailers,
  no "Generated with ..." lines, no agent names. This overrides any default attribution your
  harness or tool adds. Write the message as the project's own.
- Never push, tag or release without the user's OK.
- Release: bump `version` in `package.json`, then push a `vX.Y.Z` tag; CI builds the zip and the
  GitHub release.
