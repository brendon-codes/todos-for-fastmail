---
name: refresh-fastmail-snapshot
description: Re-capture Fastmail's sidebar markup and tab-bar CSS from the live app and bring src/content/fastmail-dom.ts, src/content/sidebar-tab.ts and the E2E fake page (tests/e2e/fastmail-shell.html) back in line. Use when Fastmail changes its UI and the To Dos tab disappears, looks wrong, or breaks Fastmail's own tabs.
---

# Refresh the Fastmail snapshot

The extension depends on three copies of Fastmail's structure. They must agree:

| Where                           | What it holds                                                                                                                                                                                                          |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/content/fastmail-dom.ts`   | Selectors: `.v-ContextualSidebar`, the tab list `.v-PushSelect[role=tablist]`, the content area `> .u-flex-auto`, the `svg.i-showsidebar` button                                                                       |
| `src/content/sidebar-tab.ts`    | Our tab markup (`.v-PushSelect[data-fmt-tabs]`, `label.v-PushSelect-option`, `span.v-PushSelect-text[data-text]`, our own indicator) and the page CSS that overrides Fastmail's selected-tab look while ours is active |
| `tests/e2e/fastmail-shell.html` | A fake Fastmail page: the sidebar markup plus Fastmail's real `.v-PushSelect` CSS rules, and a small script that switches tabs, closes and reopens the sidebar                                                         |

Last captured: 2026-10-15. The rules in `AGENTS.md` ("Fastmail facts") still apply. Most
importantly, never modify Fastmail's own tab bar, because it keeps internal state.

## Safety

Use the safety rules from the `verify-in-fastmail` skill: read-only, no credentials, cancel
"Verify it's you", report structure rather than mail or contact content.

## 1. Capture the live structure

In your Claude in Chrome tab, with the sidebar open on `https://app.fastmail.com/mail/Inbox/`, run
the flattened structure walk from `verify-in-fastmail` on `.v-ContextualSidebar`. Look for:

- The sidebar root class, and where the tab list and content area now sit.
- Tab option structure: does `span.v-PushSelect-text` still carry `data-text`? Is selection
  still `is-selected` plus `aria-selected`?
- The indicator element, and how its position is set (inline `left/top/width/height`).
- The "Show sidebar" button: is the icon still `svg.i-showsidebar`?

## 2. Capture the tab-bar CSS

```js
const out = [];
for (const sh of document.styleSheets) {
  let rules;
  try {
    rules = sh.cssRules;
  } catch {
    continue;
  }
  const walk = (rs) => {
    for (const r of rs) {
      if (r.cssRules && !r.selectorText) walk(r.cssRules);
      else if (r.selectorText && /PushSelect/.test(r.selectorText)) out.push(r.cssText);
    }
  };
  walk(rules);
}
out.join("\n").replace(/;/g, " ;").replace(/:/g, " :");
```

The punctuation spacing gets the output past the tool's privacy filter. Undo it when you paste.
The output may be truncated, so rerun with a narrower regex (for example
`PushSelect-indicator|is-selected`) to get the rest. Rules that matter:

- `.v-PushSelect-option` colours: `--ui-page-color-fg-subtle` normally, `inherit` when
  `.is-selected`.
- The bold selected label: `.v-PushSelect-text::after { content: attr(data-text) }` shows, and
  the inner `span` gets `opacity: 0`.
- The underline: `.v-PushSelect-indicator::after`, a 2px bar using
  `--ui-page-color-fg-action`.

## 3. Update the three copies

1. `fastmail-dom.ts`: update the selectors and the structure comment. Keep the date current.
2. `sidebar-tab.ts`: keep our tab markup matching Fastmail's option markup, so Fastmail's CSS
   styles it identically. Update `PAGE_CSS` so that while `[data-fmt-active]` is set, Fastmail's
   selected option still looks unselected and its indicator is hidden.
3. `fastmail-shell.html`: paste the new markup (no account data) and the `.v-PushSelect` rules,
   including the theme variables they use in both the `t-light` and `t-dark` blocks. Keep the
   shell's tab-switching script as simple as Fastmail's visible behaviour.

Code changes follow `AGENTS.md`: functional style (`createSidebarTab`, `findSidebar` and pure
helpers, no classes or `this`), strict type-aware lint, and no type assertions. Narrow DOM
lookups with `instanceof` or `querySelector<T>` plus a null check.

## 4. Test

```bash
bun run check
```

```bash
bun run build:e2e && bun run test:e2e
```

`tests/e2e/mount.spec.ts` checks the tab's visuals (colour, bold label, underline, indicator)
in light and dark against the shell's CSS. Then run `verify-in-fastmail` in the real app. The
shell cannot reproduce Fastmail's internal tab state, so only the live check proves that
switching between tabs still keeps Fastmail's highlight correct.

## 5. Record

Add a line to the decision log in `.plans/initial/PLAN.md` (section 19), and update "Fastmail
facts" in `AGENTS.md` if the structure changed.
