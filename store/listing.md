# Chrome Web Store listing

Text to paste into the Chrome Web Store Developer Dashboard for **To Dos for Fastmail**, plus the
checklist for a submission. Keep it in step with `src/manifest.ts` and `privacy-policy.md`.

## Before the first submission

- [ ] Register a developer account (one-time USD 5 fee, 2-step verification on the Google
      account). Prefer a group publisher for Aphex Creations over a personal account.
- [ ] Declare trader status in the account settings. Publishing as Aphex Creations makes it a
      trader: legal name, address, phone and email are verified and shown to EU users, so use
      business contact details.
- [ ] Fill in the contact line of `privacy-policy.md` and host it at a public URL (the repo is
      private, so not GitHub).
- [ ] `bun run build && bun run package`, then upload `artifacts/fastmail-todo-vX.Y.Z-store.zip`
      (never the plain zip). It has no manifest `key`; the store assigns the extension ID.
- [ ] Screenshots: at least one 1280x800 (or 640x400) PNG of the To Dos tab in Fastmail, ideally
      light and dark. Use a test account or placeholder to-dos; no real mail in view.
- [ ] Small promo tile 440x280. Use our icon; never Fastmail's logo.
- [ ] Choose visibility (Public, Unlisted, or Private to trusted testers).
- [ ] After the first upload: record the store's item ID and public key in the decision log.

## Store listing tab

**Name** (from the manifest): To Dos for Fastmail

**Summary** (from the manifest, 132 characters max): Manage your Fastmail (CalDAV) to-dos inside
the Fastmail web app. Unofficial, not affiliated with Fastmail.

**Category:** Productivity (Workflow & Planning)

**Language:** English

**Description:**

```text
Adds a To Dos tab to the Fastmail web app's sidebar, next to Calendar, People and Attachments.

Fastmail stores tasks on its CalDAV server, but the web app has no screen for them. To Dos for Fastmail adds one, in Fastmail's own look and light or dark theme:

- See your to-do lists, grouped by due date
- Add, edit, complete and delete to-dos
- Set due dates and times, notes and priority
- Create a to-do list (Fastmail's own calendars hold events only)

The lists stay in your Fastmail account, so they also work in other CalDAV task apps such as Apple Reminders, Thunderbird, tasks.org and 2Do. Fields the extension doesn't edit are kept.

Setup: create a Fastmail app password with Calendars (CalDAV) access only, then enter it in the extension's settings. The extension refuses passwords that can also reach your contacts or files, or that are read-only.

Privacy: no server of its own, no analytics. Your app password stays in your browser profile and is sent only to Fastmail.

Requires a Fastmail plan with CalDAV access.

Unofficial, not affiliated with Fastmail.
```

## Privacy practices tab

**Single purpose:**

```text
Show and edit the user's Fastmail to-dos (CalDAV VTODO items) in a To Dos tab inside the Fastmail web app.
```

**Permission justifications:**

| Permission                                     | Justification                                                                                                                                                                                                                                                                                |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`                                      | Stores the user's Fastmail login email and app password (local, limited to trusted extension contexts), two display preferences, and a session-only cache of to-dos so the tab opens quickly.                                                                                                |
| Host `https://caldav.fastmail.com/*`           | Fastmail's CalDAV server, where to-dos live. Fastmail sends no CORS headers, so the background service worker must make these requests under host permission. All reading and writing of to-dos goes here.                                                                                   |
| Host `https://carddav.fastmail.com/*`          | Safety check only. When the user tests or saves an app password, the extension makes one request here to confirm the password is refused (no contacts access). If Fastmail accepts it, the extension rejects the password and asks for a Calendars-only one. No contacts are read or stored. |
| Host `https://myfiles.fastmail.com/*`          | Safety check only, as above for Fastmail's file storage: one request to confirm the app password has no file access. No files are read or stored.                                                                                                                                            |
| Content script on `https://app.fastmail.com/*` | Adds the To Dos tab and panel to the Fastmail web app's sidebar. It does not read email or other page content, and cannot read the stored credentials.                                                                                                                                       |

**Remote code:** No, I am not using remote code. All JavaScript is bundled in the package; there
is no `eval` or `new Function` (the build checks this).

**Data usage**, collected or used (data never leaves the browser except to Fastmail):

- [x] Personally identifiable information: the Fastmail login email address.
- [x] Authentication information: the Fastmail app password.
- [x] Website content: the user's to-dos, fetched from Fastmail to display and edit.
- [ ] Health, financial and payment, personal communications, location, web history, user
      activity: not collected.

**Certifications** (all three apply):

- [x] I do not sell or transfer user data to third parties, outside of the approved use cases.
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single
      purpose.
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** the hosted copy of `privacy-policy.md`.

## Notes for the reviewer (optional field)

```text
Testing requires a Fastmail account with CalDAV access and an app password with Calendars (CalDAV) access only. After saving it in the Options page, open https://app.fastmail.com, show the sidebar and pick the To Dos tab. The carddav and myfiles host permissions are used only to verify that the app password is refused there.
```
