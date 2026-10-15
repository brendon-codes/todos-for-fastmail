# Privacy Policy: To Dos for Fastmail

Effective date: 2026-10-15

To Dos for Fastmail is a Chrome extension published by Aphex Creations. It adds a To Dos tab to
the Fastmail web app. It is unofficial and not affiliated with Fastmail.

## Summary

The extension has no server of its own. Your data goes only between your browser and Fastmail.
Aphex Creations never receives, sees, stores or sells any of it, and the extension has no
analytics, telemetry, advertising or tracking.

## What the extension handles

| Data                                                   | Why                                             | Where it is kept                                                                                         |
| ------------------------------------------------------ | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Your Fastmail login email and an app password          | To sign in to Fastmail's CalDAV service for you | `chrome.storage.local` in your browser profile, until you click Disconnect or remove the extension       |
| Your to-do lists and to-dos (titles, notes, dates)     | To show and edit them                           | Fetched from Fastmail; a copy is kept in `chrome.storage.session` (memory only, cleared on browser exit) |
| Display preferences (last list opened, show completed) | To reopen the tab the way you left it           | `chrome.storage.local` in your browser profile                                                           |

The app password is stored unencrypted in your browser profile, like other extension data. The
content script on the Fastmail page cannot read it: only the extension's own background service
worker and settings page can.

## Where data is sent

Data is sent only to Fastmail, over HTTPS:

- `caldav.fastmail.com`: reading and writing your to-dos.
- `carddav.fastmail.com` and `myfiles.fastmail.com`: when you test or save an app password, it is
  tried once against each, only to confirm it **cannot** access your contacts or files. The
  extension refuses passwords with that access. No contacts or files are read.

The extension does not send data to Aphex Creations or to any other third party. Fastmail's own
handling of your data is covered by Fastmail's privacy policy.

## What the extension reads on the Fastmail page

The extension runs on `https://app.fastmail.com` only to add the To Dos tab to the sidebar. It
reads the page's layout and theme so the tab fits in. It does not read, collect or send your
email, contacts or other page content.

## Your control

- **Disconnect** on the extension's settings page deletes the stored login email, app password
  and cached to-dos.
- Removing the extension deletes everything it stored.
- Revoke the app password in Fastmail (Settings > Privacy & Security > Manage app passwords and
  access) to cut off access at the source.

## Limited use

The use of information received from Fastmail and from Chrome APIs adheres to the Chrome Web
Store User Data Policy, including the Limited Use requirements. Data is used only to provide the
extension's single purpose: managing your Fastmail to-dos. It is not transferred, sold, or used
for advertising, credit decisions or any other purpose.

## Changes

If this policy changes, the new version will be posted at this address with a new effective date.

## Contact

Aphex Creations: TODO add a contact email or page before publishing.
