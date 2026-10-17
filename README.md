# To Dos for Fastmail

A Chrome/Chromium extension that adds a **To Dos** tab to the Fastmail web app's sidebar
(`https://app.fastmail.com`), next to Calendar, People and Attachments. Show, add, edit, complete
and delete your Fastmail to-dos there, in Fastmail's own look and light/dark theme.

**Unofficial, not affiliated with Fastmail.**

## What it is

Fastmail's servers store tasks as CalDAV `VTODO` items, but the Fastmail web app has no to-do
screen. This extension provides that screen. It talks directly to `caldav.fastmail.com` with an
app password, with no server of its own. The same lists work in other CalDAV task apps, such as
Apple Reminders, Thunderbird, tasks.org and 2Do. Fields the extension doesn't edit (alarms,
categories, app-specific data) are kept when you change a to-do.

## Requirements

- A Fastmail plan that includes CalDAV access (Basic plans do not).
- Chrome, Chromium, Edge or Brave version 120 or newer.

## Install (local, unpacked)

The extension is not in the Chrome Web Store yet. Install it from a folder:

1. Get the build:
   - **Prebuilt:** download `fastmail-todo-vX.Y.Z.zip` from the [GitHub Releases page](https://github.com/aphexcreations/fastmail-todo/releases) (or the
     `fastmail-todo-dist` artifact of a CI run). Unzip it into a folder you will keep, for example
     `~/Extensions/fastmail-todo`. Chrome loads it from there every time it starts.
   - **From source:** install [Bun](https://bun.com) 1.4.3, then run:

     ```bash
     bun install
     ```

     ```bash
     bun run build
     ```

     This creates `dist/`.
2. Open `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked** and select the folder that contains `manifest.json` (the unzipped
   folder, or `dist/`).
5. Optional: pin the icon from the puzzle-piece menu.
6. **Reload any open Fastmail tabs.** Chrome only adds the extension to pages loaded after
   install.

## Create an app password

1. In Fastmail, open **Settings > Privacy & Security**.
2. Under **Connected apps & API tokens**, click **Manage app passwords and access**, then
   **New app password**.
3. Name it "To Dos for Fastmail" and give it **Calendars (CalDAV)** access only, with full (not
   read-only) access. The extension refuses a password that can also reach your contacts or
   files, or that is read-only.
4. Click **Generate password** and copy it. Fastmail shows it only once.

See Fastmail's guide:
[App passwords](https://www.fastmail.help/hc/en-us/articles/360058752854).

## Connect

1. Open the extension's settings: right-click the toolbar icon > **Options**, or click
   **Set up** in the To Dos tab. The settings page also opens by itself after you install.
2. Enter your Fastmail login email and the app password.
3. Click **Test connection**, then **Save**.

## Use

- Open Fastmail's sidebar (the **Show sidebar** button at the bottom of the left rail) and pick
  the **To Dos** tab. The extension's toolbar icon does both for you.
- First run: Fastmail calendars are event-only, so click **Create a to-do list**. The new list
  may also appear as a calendar in Fastmail's Calendar screen.
- Type in **Add a to-do** and press Enter to add. Click a to-do to edit its title, notes, due
  date and time, and priority.
- Typing in the To Dos tab never triggers Fastmail's keyboard shortcuts.

## Update

1. Get the new build: `git pull` and then `bun run build`, or unzip the new release over the same
   folder.
2. In `chrome://extensions`, click the reload icon on the extension's card.
3. Reload your Fastmail tabs.

The extension ID stays the same (the manifest has a fixed public `key`), so your saved settings
remain.

## Uninstall

1. Remove the extension in `chrome://extensions`.
2. Revoke the app password in Fastmail (**Settings > Privacy & Security > Manage app passwords
   and access**).

## Privacy and security

- The username and app password are stored in `chrome.storage.local` in this browser profile.
  Access is limited to the extension's trusted contexts, so the content script that runs on
  the Fastmail page cannot read them.
- Network destinations are Fastmail only. To-dos go to `https://caldav.fastmail.com`. When you
  test or save a password, it is also tried once against `carddav.fastmail.com` and
  `myfiles.fastmail.com`, only to confirm it cannot access your contacts or files. There is no
  analytics or telemetry.
- Permission checks on test and save:
  - **Calendars only.** Fastmail app passwords can't report their own access, so the extension
    tries the password against Fastmail's contacts (CardDAV) and files (WebDAV) services and
    refuses it if either accepts it. Mail (IMAP/POP/SMTP) can't be reached from a browser, but
    Fastmail's combined "Mail, Contacts & Calendars" access always includes contacts, so it is
    caught.
  - **Not read-only.** The extension sends an upload that can never apply (its `If-Match`
    precondition never matches). A writable password gets "precondition failed" and nothing is
    written; a read-only one gets "forbidden".
- Permissions: `storage`, plus host access to `caldav.fastmail.com`, `carddav.fastmail.com` and
  `myfiles.fastmail.com` (the last two only for the check above). The content script runs only
  on `https://app.fastmail.com/*` and stays idle on the login page.
- The app password is stored unencrypted in the profile, like other extension data. Revoke it
  in Fastmail if you stop using the extension.

## Troubleshooting

| Problem                                    | What to do                                                                                                                        |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| "Fastmail rejected the app password"       | Check the login email and make sure the app password has Calendars (CalDAV) access. Create a new one if needed.                   |
| "This app password can also access your …" | Create a new app password with **Calendars (CalDAV)** access only.                                                                |
| "This app password is read-only"           | Create a new app password with full (not read-only) Calendars access.                                                             |
| "You don't have a to-do list yet"          | Click **Create a to-do list**. Calendars made in Fastmail's UI hold events only.                                                  |
| No "To Dos" tab in the sidebar             | Open the sidebar (**Show sidebar** in the left rail) and reload the tab.                                                          |
| Nothing happens at all                     | Reload the Fastmail tab after installing or updating. Check the **Errors** button on the extension card in `chrome://extensions`. |
| Need logs                                  | In `chrome://extensions`, click **service worker** on the extension card to open its console.                                     |

## Limitations

- Recurring to-dos are shown and can be edited, but can't be marked complete yet.
- Drag a to-do by any part of its row except the checkbox and the edit and delete buttons (a grip
  shows on hover) to reorder it within its section, among to-dos with the same parent. A plain
  click still opens the editor. The order is saved as `X-APPLE-SORT-ORDER`, which Apple Reminders
  and Tasks.org also use, and ordered to-dos come before unordered ones in each section.
- Not yet supported: creating subtasks, moving to-dos between lists, renaming or deleting lists, categories, search, reminders, natural-language dates, offline edits, and
  browsers other than Chromium-based ones.
- The To Dos tab depends on the structure of Fastmail's sidebar. If Fastmail changes it, the tab
  may stop appearing until the extension is updated (all of that code is in
  `src/content/fastmail-dom.ts`).

## Development

Prerequisites:

- Bun 1.4.3.
- Global `oxlint` 1.88.0, `oxlint-tsgolint` 7.0.2004 (type-aware linting), `oxfmt` 0.73.0 and
  `lefthook` 2.2 (they are not project dependencies). Any global installer works, as long as its
  bin directory is on your `PATH`:

  ```bash
  bun add -g oxlint@1.88.0 oxlint-tsgolint@7.0.2004 oxfmt@0.73.0 lefthook@2.2.2
  ```

- Git hooks, once per clone. Pre-commit formats, lints and typechecks staged files; pre-push runs
  `bun run check`:

  ```bash
  lefthook install
  ```

- For E2E tests, Node 24 and Playwright's Chromium:

  ```bash
  bun run e2e:install
  ```

Scripts:

| Script                                                     | What it does                                                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `bun run build`                                            | Production build to `dist/`                                                                       |
| `bun run build:dev`                                        | Unminified build with source maps to `dist/`                                                      |
| `bun run dev`                                              | Dev build that rebuilds on change; reload the extension by hand afterwards                        |
| `bun run build:e2e`                                        | E2E build to `dist-e2e/` (open shadow root so tests can reach the UI)                             |
| `bun run typecheck`                                        | Strict TypeScript checks for `src/`, `tests/` and `scripts/`                                      |
| `bun run lint` / `bun run format` / `bun run format:check` | Type-aware oxlint (strict) and oxfmt (120 columns)                                                |
| `bun test`                                                 | Unit tests (`tests/unit`), with a 90% coverage threshold                                          |
| `bun run test:e2e`                                         | Playwright E2E tests against `dist-e2e/` (`tests/playwright.config.ts`)                           |
| `bun run check`                                            | Format check, lint, typecheck, unit tests and build                                               |
| `bun run package`                                          | Zips `dist/` into `artifacts/fastmail-todo-v<version>.zip`, plus a `-store.zip` without the `key` |

How the code is laid out:

- `src/background/`: the service worker. It holds credentials and does all CalDAV and iCalendar
  work.
- `src/content/`: the panel UI, rendered into a shadow root on the Fastmail page. It talks to the
  service worker through typed messages. All Fastmail DOM coupling is in
  `src/content/fastmail-dom.ts`.
- `src/lib/`: XML, HTTP, CalDAV, iCalendar and grouping code with no browser-extension
  dependencies. Unit tests cover it.
- `tests/mock-caldav/`: an in-memory CalDAV server used by unit and E2E tests.

Real-server fixtures: most tests use the mock server, so `scripts/capture-fixtures.ts` records
Fastmail's real response shapes. It sends only read requests (PROPFIND and REPORT: discovery, the
list collections, the ctag and the to-dos of the first list that has any). It sanitizes them
(your address becomes `user@example.test`, list names `List N`, to-do text placeholders) and
writes `tests/fixtures/caldav/real-*.xml` and `tests/fixtures/ics/real-*.ics`. It refuses to write
anything if a known secret survives sanitizing. Put `FASTMAIL_USER` and `FASTMAIL_APP_PASS` (a
Calendars-only app password) in the gitignored `.env`, which Bun loads, then run:

```bash
bun scripts/capture-fixtures.ts
```

Review the files with `git diff --stat tests/fixtures` before committing them.
`tests/unit/real-fixtures.test.ts` runs the CalDAV client and parsers against them, and skips
when they are absent.

E2E networking: Playwright's `context.route` intercepts the extension service worker's requests
to `caldav.fastmail.com`, so the E2E tests serve both a fake Fastmail page and the mock CalDAV
server through routes. Any other request fails the test.

CI (`.github/workflows/ci.yml`) runs the checks and the E2E tests on every push and pull request,
and uploads `dist/` as an artifact.

Release: bump `version` in `package.json`, commit, then push a tag `vX.Y.Z`. CI builds the zip
and creates a GitHub release.

Chrome Web Store: every build into `dist/` keeps the fixed manifest `key` (the build fails without
it), so an unpacked install keeps its ID whether `dist/` holds a prod or a dev build. The store
rejects packages with a `key` and assigns the ID itself, so `bun run package` also writes
`artifacts/fastmail-todo-v<version>-store.zip`, the same files with `key` removed from
`manifest.json`. `store/listing.md` holds the listing text, permission justifications and
submission checklist, and `store/privacy-policy.md` the privacy policy to host publicly. Uploads
are manual for now: upload the `-store.zip` in the Developer Dashboard.

## License

Proprietary. Copyright (c) 2026 Aphex Creations. All rights reserved. This code is private and
may not be copied, modified or distributed without permission.
