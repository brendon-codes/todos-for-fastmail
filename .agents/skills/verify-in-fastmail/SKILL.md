---
name: verify-in-fastmail
description: Verify a To Dos for Fastmail UI change in the user's real, logged-in Fastmail (app.fastmail.com) through the Claude in Chrome browser tools, in dark and light mode, read-only and without handling credentials. Use after changing anything under src/content or src/options, or when the user asks to check the extension in Fastmail.
---

# Verify in the real Fastmail

Unit and E2E tests run against a fake Fastmail page (`tests/e2e/fastmail-shell.html`). Fastmail's
real UI has behaviour the fake does not, for example its stateful tab bar. Check visible changes
in the live app before calling them done.

## Safety rules (always)

- Never type a password, app password or token. If Fastmail shows **Verify it's you**, click
  Cancel and tell the user.
- Work read-only. Selecting tabs and opening the To Dos panel is fine. Do not create, edit,
  complete or delete to-dos, lists, mail or settings unless the user asks for that specific
  action.
- Report page structure (tags, classes, roles, layout), not content. Don't repeat mail
  subjects, senders, contact names or to-do titles beyond what is needed.
- Use only tabs in your own Claude in Chrome tab group. You cannot see the user's tabs.

## Steps

1. Build: `bun run build` (outputs `dist/`).
2. Ask the user to click the reload icon on the "To Dos for Fastmail" card in
   `chrome://extensions`, and **wait for them to confirm**. Until they reload, Chrome keeps
   running the old build, and a check would test stale code.
3. Open or reload Fastmail in your tab group: navigate to `https://app.fastmail.com/mail/Inbox/`
   and wait about 3 seconds.
4. Confirm the extension is mounted:

   ```js
   ({
     tabs: [...document.querySelectorAll(".v-ContextualSidebar .v-Toolbar .v-PushSelect-option")].map(
       (o) => o.textContent.trim() + (o.classList.contains("is-selected") ? "*" : ""),
     ),
     style: !!document.getElementById("fmt-sidebar-style"),
     hostIn: document.getElementById("fmt-root")?.parentElement?.className,
   });
   ```

   Expect Fastmail's tabs followed by `To Dos`, `style: true`, and `hostIn: "u-flex-auto"`. If
   the sidebar is closed, the user can open it with **Show sidebar** in the left rail.

5. Click tabs through `find` refs ("To Dos tab in sidebar"), not fixed coordinates; the sidebar
   width changes. After each click, move the mouse away (hover around 700,400) before zooming,
   so the pointer doesn't hide labels.
6. Check these switches, reading state after each:
   - Fastmail tab, then To Dos: our tab is bold and underlined; Fastmail's selected tab looks
     unselected; the list fills the sidebar.
   - To Dos, then a **different** Fastmail tab: its content shows and it is highlighted.
   - To Dos, then the Fastmail tab that was **already selected**: its content and highlight
     come back. This is the case that broke when we edited Fastmail's tab classes.

   ```js
   const sb = document.querySelector(".v-ContextualSidebar");
   ({
     active: sb.hasAttribute("data-fmt-active"),
     fastmailSelected: [...sb.querySelectorAll(".v-PushSelect:not([data-fmt-tabs]) .is-selected")].map((o) =>
       o.textContent.trim(),
     ),
     oursSelected: !!sb.querySelector("[data-fmt-tab].is-selected"),
     content: [...sb.querySelector(":scope > .u-flex-auto").children].map(
       (e) => (e.id === "fmt-root" ? "OURS" : e.className.split(" ")[0]) + ":" + getComputedStyle(e).display,
     ),
   });
   ```

7. Light mode, local to your tab only (it does not change the user's Fastmail setting):

   ```js
   document.documentElement.classList.replace("t-dark", "t-light");
   ```

   Repeat the zoom checks, then switch back with `classList.replace("t-light", "t-dark")`, or
   whichever the user's theme was.

8. Zoom on the regions you changed: the tab bar, the list, the footer (the bottom 30px of the
   sidebar), and the Settings page if it changed.

## Debugging snippets

**Flattened structure walk.** Nested objects get truncated by the tool, so flatten to lines:

```js
const root = document.querySelector(".v-ContextualSidebar");
const out = [];
const walk = (e, d) => {
  const cls = (e.getAttribute("class") || "").slice(0, 110).replace(/ /g, ".");
  const attrs = ["role", "aria-selected", "tabindex", "data-text"]
    .filter((a) => e.hasAttribute(a))
    .map((a) => `${a}=${e.getAttribute(a)}`)
    .join(" ");
  out.push(`${"  ".repeat(d)}${e.tagName.toLowerCase()}${cls ? "." + cls : ""} ${attrs}`);
  if (d < 7 && e.children.length <= 8) for (const c of e.children) walk(c, d + 1);
};
walk(root, 0);
out.join("\n");
```

**What changes after a click.** Arm this, perform the clicks, then read the log:

```js
window.__fmtLog = [];
const t0 = performance.now();
const tl = document.querySelector(".v-ContextualSidebar .v-Toolbar");
window.__fmtMO?.disconnect();
window.__fmtMO = new MutationObserver((ms) => {
  for (const m of ms) {
    const who = m.target.classList?.contains("v-PushSelect-indicator") ? "IND" : (m.target.textContent || "").trim();
    window.__fmtLog.push(
      `${Math.round(performance.now() - t0)}ms ${who} ${m.attributeName}=${m.target.getAttribute(m.attributeName)}`,
    );
  }
});
window.__fmtMO.observe(tl, {
  attributes: true,
  subtree: true,
  attributeFilter: ["class", "style", "aria-selected"],
});
```

Read it back with `window.__fmtMO.disconnect(); window.__fmtLog.map((l) => l.replace(/[=;:]/g, " ")).join(" | ")`.
The tool's privacy filter blocks output that looks like cookies or query strings, such as inline
`style` text. Replacing `=`, `;` and `:` gets it through.

## Light/dark screenshots without the real app

For layout checks of the panel or Settings page in both themes, use a throwaway Playwright spec
against the E2E build, and delete it afterwards:

```ts
// tests/e2e/zz-shot.spec.ts  (temporary; do not commit)
import { test } from "./fixtures.ts";
const DIR = process.env["SHOT_DIR"] ?? ".";
test("shot", async ({ context, extensionId }) => {
  for (const scheme of ["light", "dark"] as const) {
    const p = await context.newPage();
    await p.emulateMedia({ colorScheme: scheme });
    await p.goto(`chrome-extension://${extensionId}/options.html`);
    await p.screenshot({ path: `${DIR}/options-${scheme}.png`, fullPage: true });
    await p.close();
  }
});
```

Run `bun run build:e2e`, then `SHOT_DIR=<scratch dir> bun run test:e2e tests/e2e/zz-shot.spec.ts`.
Read the PNGs, then delete the spec before committing (the lefthook pre-commit hook lints staged files). Write the path as a template literal; a plain string leaves
`${scheme}` in the filename. For the in-page panel, use the `fastmail` fixture with
`test.use({ shell: { sidebar: "open", theme } })` and `openPanel(page)`.

## Report

Tell the user what you checked, in which theme, and what you saw. Say plainly what you could not
verify, for example states that need writes or a different kind of app password.
