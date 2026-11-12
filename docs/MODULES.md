# Lens Hub — module contract

A module is one folder `src/modules/<id>/`. The core lists every module once in
`src/core/registry.*.js` (already done for `furigana`, `ipa`, `mazii`, `translate`).
**A module only edits files inside its own folder.** Anything needed outside
(manifest permission, core API, new dependency) → ask, do not edit core files.

## Files

| File | Runs in | Export |
|---|---|---|
| `meta.js` | everywhere | `{ id, title, description, defaults, offscreenReasons? }` |
| `background.js` | service worker | `{ init?(hub), handlers: { [method]: (payload, sender) => result } }` |
| `content.js` | every frame of every page | `{ init(ctx) }` |
| `offscreen.js` | shared offscreen document | `{ init?(), handlers: { [method]: (payload) => result } }` |
| `options.js` | options page | `{ title, render(el, api) }` or `null` (no tab) |
| `build.mjs` (optional) | build (Node) | `esbuildPlugins?`, `assets?({ outDir, root })` → files land in `dist/modules/<id>/` |
| `e2e.mjs` (optional) | E2E runner | `default async (h) => {}` — see `test/e2e/harness.mjs` |
| `*.test.mjs` | `npm test` (node --test) | unit tests for pure code |

Keep content.js small: it is injected into every frame of every page. Put network calls in
`background.js` (no page CORS/CSP), heavy data/parsing in `offscreen.js` or `background.js`.

## Settings & secrets

- `meta.defaults` = default settings; stored in `chrome.storage.sync` key `m:<id>` (only the diff).
  Keep it small (sync limit 8 KB per item). `defaults.enabled` = module on/off.
- Secrets (tokens, cookies, API keys) → `hub.getSecret()/setSecret()` (background) or
  `api.getSecret()/setSecret()` (options): `chrome.storage.local` key `s:<id>`, never synced.

## Background: `hub`

```js
hub.id
hub.offscreen(method, payload)      // call this module's offscreen handler
hub.getSettings() / hub.setSettings(patch)
hub.getSecret() / hub.setSecret(patch)
hub.sendTab(tabId, method, payload, frameId?)   // → this module's ctx.onMessage in that tab
hub.injectContent(tabId)
```

Handlers get `(payload, sender)`; return a value or a Promise. Throw → caller gets an Error.

## Content: `ctx`

```js
ctx.id, ctx.isTop                       // isTop: top frame (the floating menu lives there)
ctx.settings, ctx.core                  // this module's settings, core settings
ctx.onSettings(cb)                      // settings changed (ctx.settings updated before cb)
ctx.call(method, payload)               // → this module's background handler (Promise)
ctx.callModule(mod, method, payload)    // → another module's background handler
ctx.onMessage(method, fn)               // handle hub.sendTab(...)
ctx.menu.add({ id, label, type: "toggle"|"action", get?, set?(on), run?, order? })   // top frame only
ctx.lookup.provide({ id, label, langs: ["ja"|"en"|"*"], css?, lookup(query) => Node|null })
```

### Lookup providers (the shared popup)

The core owns the ONLY hover/selection listener. On a lookup it builds a `query` and calls
`lookup(query)` of every provider whose `langs` match, in parallel. Each provider fills its own
section of one popup; returning `null` removes the section.

```js
query = {
  key, text,           // text = what to look up (dictionary form for Japanese when known)
  surface,             // as written on the page
  reading, pos,        // Japanese only, when the tokenizer knows (reading = hiragana)
  lang,                // "ja" | "en"
  sentence,            // surrounding sentence (≤ ~240 chars)
  source,              // "hover" | "select"
  url, title,
}
```

- Build the result with `h()` from `src/core/dom.js` (strings → text nodes; never `innerHTML` with remote data).
- `css` is injected once into the popup's shadow root; scope rules under a class of your own
  (e.g. `.mz-…`). Popup CSS variables you can use: `--fg --muted --line --accent --chip --bg`.
- Do slow work in background via `ctx.call("lookup", query)` and render the result in content.
- Japanese tokenization is available to any module: `ctx.callModule("furigana", "wordAt", { text, offset })`
  and `ctx.callModule("furigana", "tokenize", { texts, mode })`.

## Options: `api`

```js
api.getSettings() / api.save(patch)          // save flashes "Đã lưu"
api.getSecret() / api.setSecret(patch)
api.call(method, payload) / api.callModule(mod, method, payload)
api.h                                        // DOM builder
api.ui.card(title, ...rows) / ui.row(label, hint, control)
api.ui.switch(checked, onchange) / ui.select(value, [[v, label]], onchange) / ui.text(value, onchange, attrs)
```

Shared classes in `src/core/options.css`: `card row row-text label hint switch segmented btn btn.primary chip legend`.

## External APIs (rule for every provider)

Every remote endpoint is **configurable in the module's settings** (base URL, paths, headers),
with the current working values as defaults, so a changed endpoint is a settings edit, not a
release. Each module with remote calls offers a "Kiểm tra kết nối" (health check) button in its tab.
On failure the popup section shows a short error and, when possible, a link to the source website.

## Build, test, run

```bash
npm run build                       # → dist/ ; Load unpacked in chrome://extensions
npm test                            # unit tests: src/**/*.test.mjs
npm run build && node test/e2e/run.mjs core <id>   # E2E (Chromium from Playwright cache)
```

### Working on one module while others are in progress

Several people/agents may work on different modules in the same checkout at once. Isolate your build:

```bash
export HUB_OUT=dist-<id> HUB_MODULES=furigana,<id> E2E_PORT=<your port>
node scripts/build.mjs              # other modules become empty stubs in YOUR build
node test/e2e/run.mjs core <id>     # same env → loads dist-<id>, serves on E2E_PORT and E2E_PORT+1
node --test "src/modules/<id>/**/*.test.mjs"
```

Never write to `dist/`, never edit `src/core/`, `scripts/`, `test/e2e/harness.mjs|run.mjs|core.e2e.mjs`,
`manifest.json`, `package.json`, or another module's folder.
