# Lens Hub — module contract

A module is one folder: `packages/hub/src/modules/<id>/` (built into the hub) or `packages/sat-<bundle>/src/<id>/` (built
into a satellite extension that may host several modules, or into the hub with `HUB_EMBED`; see
[adr/0001](adr/0001-satellite-extensions.md) §6). The build
generates the core's `registry.*.js` from `packages/hub/modules.json` (load order) + embedded satellites.
**A module only edits files inside its own folder.** Anything needed outside
(manifest permission, core API, new dependency) → ask, do not edit core files.

## Files

| File | Runs in | Export |
|---|---|---|
| `meta.js` | everywhere | `{ id, title, description, defaults, offscreenReasons? }` |
| `background.js` | service worker | `{ init?(hub), handlers: { [method]: (payload, sender) => result } }` |
| `content.js` | every frame of every page | `{ init(ctx) }` |
| `offscreen.js` | shared offscreen document | `{ init?(), handlers: { [method]: (payload) => result } }` |
| `options.js` | options page | `{ title, group, order, enableHint?, render(el, api), pages?, sections? }` or `null` (no page) — see Options |
| `build.mjs` (optional) | build (Node) | `esbuildPlugins?`, `assets?({ outDir, root })` → files land in `dist/modules/<id>/` |
| `e2e.mjs` (optional) | E2E runner | `default async (h) => {}` — see `test/e2e/harness.mjs` |
| `*.test.mjs` | `npm test` (node --test) | unit tests for pure code |

Keep content.js small: it is injected into every frame of every page.
Put in-page UI in a custom element named `lens-hub-<module>-<thing>` (or mark it `data-lh-ui`) with a
shadow root: furigana and other page-rewriting modules skip those hosts. Put network calls in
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
hub.broadcast(type, payload)                     // → ctx.onEvent / api.onEvent everywhere
hub.callModule(mod, method, payload)             // another module's background handler, in-process
                                                 // (never import core/registry.* from a module)
hub.injectContent(tabId)
```

Handlers get `(payload, sender)`; return a value or a Promise. Throw → caller gets an Error.

## Content: `ctx`

```js
ctx.id, ctx.isTop                       // isTop: top frame (the floating menu lives there)
ctx.settings, ctx.core                  // this module's settings, core settings
ctx.meta                                // every module's meta.js (read-only); also api.meta in options
ctx.onSettings(cb)                      // settings changed (ctx.settings updated before cb)
ctx.call(method, payload)               // → this module's background handler (Promise)
ctx.callModule(mod, method, payload)    // → another module's background handler
ctx.onMessage(method, fn)               // handle hub.sendTab(...)
ctx.onEvent(type, fn)                   // handle hub.broadcast(type, payload) — e.g. "store:changed"
ctx.menu.add({ id, label, icon, short?, type: "toggle"|"action", get?, set?(on), run?, order? })   // top frame only
ctx.lookup.provide({ id, label, langs: ["ja"|"en"|"*"], css?, lookup(query) => Node|null })
ctx.drop.provide({ id, label, accepts(types) => bool, drop({ files, uris, html }) })   // top frame: things dropped on the pig
ctx.pig.react({ pose, bubble, ttl })    // top frame: the pig's reaction (below); a no-op object in other frames
ctx.shortcuts.on(id, fn)                // id declared in meta.shortcuts (below)
```

### In a satellite

The same `ctx` runs inside a satellite extension (`packages/shared/src/satellite/ctx.js`, adr/0001 §4), with these
differences: `ctx.meta` holds only the metas of its own bundle; `ctx.core` is read from the hub once at start (`{}` without
a hub); `ctx.callModule` to a module of the same bundle stays in the satellite, to any other module it goes through the hub
(fails without one). `menu`, `lookup`, `drop` and
`shortcuts` are declared to the hub's content script of the same frame and run here when used: a lookup result
built with `h()` crosses as a view-tree (tags / attributes of `shared/src/viewtree.js`; only `h()`'s `onclick` handlers
survive, as actions), `drop.accepts()` is asked once for `Files`, `text/uri-list`, `text/html`, `text/plain`. Settings
and secrets live in the satellite's own storage; `meta.handoff = { local: [keys] }` lists the `chrome.storage.local`
keys the hub hands over from before the split (§4c), next to `m:<id>` and `s:<id>`. The satellite's toolbar icon opens its options page (one section per module, `#<id>`), or the first module's `meta.actionPage`
(a page of the satellite, e.g. review's `modules/review/review.html`) when set — the options page again while another
hub waits for the user's OK.

### Enable / disable

A module **of the hub** (`packages/hub/src/modules/`) is always on: it has no switch, and `enabled: false` saved by an
older version is ignored (`core/settings.js` › `isBuiltIn`; modules left out of a build with `HUB_MODULES` stay off).
A module **of a satellite bundle** has a switch — also in the all-in-one build, where it runs inside the hub: `meta.defaults.enabled` (default `true`), shown in options › Chung › Module
(installed satellites only; in the all-in-one build every such module) and in the header of the module's page (so a page needs no "Bật" row of its own;
`enableHint` is the line shown under that header). The core does not start a disabled module, starts it live when it is turned on, and on turn-off
calls the optional `export default { destroy() }` of `content.js` (remove your DOM / listeners there)
while hiding its menu items, popup sections, shortcuts and tab messages.

### Floating menu items

The menu is a ring of round icon buttons. `icon` = extension-owned SVG markup (24×24, `stroke="currentColor"`;
shared set in `packages/hub/src/core/icons.js`) or 1–2 characters. `label` ≤ 9 characters is written under the icon;
longer labels show as a hover tip — or give a `short` text for under the icon and keep `label` for the tip.
Toggle items show their on state in accent color.

### Shortcuts

Declare in `meta.js` so the options page "Phím tắt" can list and rebind them:

```js
shortcuts: [{ id: "visible", label: "Chụp vùng đang xem", default: "Alt+Shift+V", hint?: "…" }]
```

Handle in content: `ctx.shortcuts.on("visible", () => ctx.call("captureVisible"))`. Combos are
`Ctrl+Alt+Shift+Meta+<Key>` (letters/digits by physical key), need a modifier or F1–F12; user overrides
live in core settings. They fire in the focused frame of a normal web page (not on chrome:// pages).
Chrome-level commands (work without page focus) can only be declared in `manifest.json` → ask the maintainer.

### Drop target (the pig)

Dragging something a provider `accepts` (its `DataTransfer.types`, e.g. `"Files"`, `"text/uri-list"`) over the page
shows the floating button (even when hidden) with the hint `Thả vào chú heo: <label>`; dropping on it calls `drop()`
of the first enabled provider that accepts it, and the pig shows a busy ring until the promise settles.
Used by `imagelink` (image → link in the clipboard).

### Reactions (the pig)

`ctx.pig.react({ pose, bubble, ttl })` shows what the module is doing, on the floating pig of the top frame
(safe to call from any frame; nothing is shown when the core setting `showFab` is off):

| Field | Values |
|---|---|
| `pose` | `"thinking"` (a hoof scratches the chin, eyes look up) or `null` (normal) |
| `bubble` | speech bubble above the head with a looping icon: `"sent"` (paper plane), `"working"` (bouncing dots), `"done"` (check mark), `"error"` (exclamation mark), or `null` |
| `ttl` | ms; after it the reaction clears itself. Without `ttl` it stays until the next call, so give a cap to anything that waits for a third party |

`react(null)` clears at once; a new call replaces the current reaction. The bubble is `pointer-events: none`, slides
sideways to stay inside the viewport and flips below the pig near the top edge; it never opens the menu or changes
dragging. `prefers-reduced-motion` gives a static icon and a static pose. Test hooks: `data-pose="thinking"` on the
`.wrap` element of `lens-hub-fab`'s shadow root (absent when normal), `data-bubble="<state>"` on `.bubble` (`hidden` when none).
Used by `aibridge` (see its README, `packages/sat-ai/src/aibridge/`). From a satellite, `react` goes through the satellite's
service worker to the hub (`pig` message, adr/0001); without a paired hub it does nothing.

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

- Build the result with `h()` from `packages/hub/src/core/dom.js` (= `packages/shared/src/dom.js`) (strings → text nodes; never `innerHTML` with remote data).
- `css` is injected once into the popup's shadow root; scope rules under a class of your own
  (e.g. `.mz-…`). Popup CSS variables you can use: `--fg --muted --line --accent --chip --bg`.
- Do slow work in background via `ctx.call("lookup", query)` and render the result in content.
- Japanese tokenization is available to any module: `ctx.callModule("furigana", "wordAt", { text, offset })`,
  `ctx.callModule("furigana", "tokens", { texts })` (batched: every token with dictionary form, reading,
  offsets) and `ctx.callModule("furigana", "tokenize", { texts, mode })` (ruby segments). From a background:
  `hub.callModule("furigana", "tokens", …)`.

## Highlight events (in-page, same content script)

All hub modules share one content script, so modules of the same frame can talk through DOM events on `document`
(details are plain objects, `done` a plain callback). The highlight module offers:

| Event | Direction | `detail` |
|---|---|---|
| `lens-hub:hl-rendered` | highlight → page | `{ key, frame, ids }`: the normalized page key, the frame key (`""` = top) and the ids of the highlights anchored in this frame; sent whenever that set changes (`ids: []` when highlight stops) |
| `lens-hub:hl-request` | page → highlight | `{ op, done(result), … }`: `op: "state"` → `done({ key, frame, ids })`; `"jump"` with `id` → scroll + flash, `done(bool)`; `"create"` with `opts?` → highlight the selection, `done(record \| null)`. No answer = highlight is off / disabled here: use a timeout |
| `lens-hub:hl-action` | highlight → page | `{ module, act, rec }`: a button a module declared in `meta.highlightActions` was clicked (toolbar: the highlight being edited, or the new one made from the selection; sidebar: that item) |

`meta.highlightActions = [{ act, label, icon }]` (icon = trusted SVG markup) adds buttons to the highlight toolbar and
to the sidebar items. Marks are `<lh-mark data-lh="<id>">` (text) and `img[data-lh="<id>"]` (images).
Background: `hub.callModule("highlight", "openAndJump", { id, tabId?, newTab? })` opens the highlight's page (in `tabId`,
or a new tab) and scrolls to it once that page anchors it (already open there → just scrolls) → `{ ok, tabId, waiting? }`.
`hub.callModule("highlight", "aiChat", { messages, maxTokens? })` sends chat messages through the AI endpoint set up in
Cài đặt › Highlight › AI tóm tắt (OpenAI-compatible) → `{ text, model }`; it throws when no AI is configured.
Used by `board` (strings between highlights, AI-suggested strings, `packages/hub/src/modules/board/`).

## Annotation layers

The `annotate` module ("Chú thích") is the ONLY code that rewrites page text: it walks text nodes
in every frame / open shadow root, decides the language of each block (closest `lang` attribute when
it fits the script → the script → `chrome.i18n.detectLanguage` for Latin / Han-only text, cached per
block; a node whose script doesn't fit its block is decided alone), and draws the layers that are on
for that language. A module adds a layer with one `meta.js` entry and one background handler:

```js
annotationLayers: [{
  id: "ja.reading",          // "<lang>.<name>", unique
  lang: "ja",                // base language of the blocks it annotates (zh, ko, en, …)
  label: "Cách đọc (furigana)",
  method: "readingLayer",    // background handler of this module
  defaultOn: true,
  position: "over",          // default side: "over" | "under"
  filter?: { notebook: true, statuses: ["new", "learning"] },  // default density (only notebook words)
  chars?: "[一-鿿々]",       // regex source: text nodes without a match are never sent (default: any letter)
  status?: "hanvietStatus",  // handler → { ok, reason } shown in the options tab (e.g. "not configured")
  order?: 10,                // order inside its language (first = over, second = under, more = hover tip)
  hint?: "…",
  replaceable?: true,        // offer "replace the word by the annotation" (cfg.replace): the base shows
                             // the annotation (::before), the slot shows the original, kept in a hidden <furi-o>;
                             // with hoverOnly the word stays original and is replaced only while hovered
  options?: [                // layer options, shown in the tab "Chú thích", passed to the handler as `opts`
    { key: "mode", label: "Kiểu furigana", type: "choice" | "switch" | "select", default: "hiragana",
      choices?: [["hiragana", "ひらがな"], …], when?: "<key of a switch that must be on>", hint? },
    { type: "legend", when?, items: (opts) => [[label, color], …] },   // read-only chips
  ],
}]
```

Handler `({ texts, lang, opts, filter }) → { segs, partial? } | null` — `null` when the module is off. For each
text, `segs` is `[{ text, ann?, key?, color?, baseColor? }]` whose `text`s concatenate to the input
text exactly: `ann` = the annotation (plain text), `key` = the word's lemma (the notebook filter matches
it: Japanese dictionary form, English lower-case word), `color` / `baseColor` = optional colors of the
annotation / annotated text. Cut segments on word (token) boundaries so layers line up: the engine
merges overlapping annotated ranges of all layers into one unit (pieces of one layer inside a unit are
joined with a space). `partial: true` = some data is still loading (the engine asks again later).
`filter` = `{ statuses }` when the layer's "only notebook words" switch is on (else `null`): a layer
that fetches data per word (machine translation) can skip the other words — the engine filters anyway.

- One layer on a unit → `<ruby>` on its side; two → nested ruby (first over, second under); more → a
  hover tip (CSS pseudo-element). Annotations are in `<rt>` (or the tip): never in the copied text.
- Wrapper: `<furi-w>` holds the annotated copy of a text node (the original is emptied, React-safe),
  the annotated text is in `<furi-b>`, each annotation `<rt class="fl-rt" data-l="<layer id>">`.
  Text models (lookup, highlight, vocab) skip `rt`/`rp` and empty text nodes.
- Everything about a layer is stored in `m:annotate.layers[<id>]` (only what differs from meta):
  `on, position, hoverOnly, unselectable, notebook, statuses, replace, opts` — changing it re-annotates open
  pages. Module-wide settings of the owner (IPA style, Mazii endpoint, the module switch) stay in its
  own settings; switching the owner module off turns its layers off.
- The notebook filter asks `vocab` (`notebookAny`, `notebookMatch`); without vocab a filtered layer is off.
- Per tab: `annotate` handlers `state` / `setOn` / `toggle`; menu item `annotate:toggle`
  ("Chú thích trên tab này"); manifest command `toggle-furigana` (Alt+Shift+F). `m:annotate.autoStart`
  = default for new page loads. `m:annotate.exclude` = pages / sites where it does not start by itself
  (`exclude.js`: `a.com` site + subdomains, `a.com/docs` one page, `a.com/docs/*` wildcard); a choice made
  in the tab still wins. Context menu (page): "Không chú thích trang web này / trang này" (checkboxes,
  ticked for the active tab); handlers `exclude { url?, scope, on }`, `excludedBy { url? }`.

Layers today: `ja.reading`, `ja.romaji` (furigana), `ja.hanviet` (mazii, Mazii kanji API, cached per
kanji in `chrome.storage.local`), `en.ipa` (ipa, offline CMUdict, notebook words only by default),
`ja.meaning` / `en.meaning` / `zh.meaning` / `ko.meaning` (vocab, "Nghĩa": saved notebook meaning, else a
machine translation of the word through `translate`, cached in `chrome.storage.local` `vocab:mt`;
words: Japanese tokenizer, Latin letters, `Intl.Segmenter` for zh / ko; off by default, notebook words only).
A `zh.pinyin` / `ko.romaja` is one more entry + handler.

## Data: the `store` module

Shared local database (IndexedDB in the service worker) — the single source of truth that sync
channels replicate. Call from content `ctx.callModule("store", m, p)`, from options `api.callModule(...)`,
from another background via messaging is not needed (import nothing from other modules).

```js
put({ collection, record })            → record   // id auto (uuid) if missing; sets createdAt/updatedAt
patch({ collection, id, patch })       → record
get({ collection, id, includeDeleted? }) → record | null
list({ collection, key?, since?, includeDeleted? }) → record[]   // key = your secondary lookup (e.g. page URL)
remove({ collection, id })             → tombstone               // deletions are tombstones so they sync
changes({ since })                     → record[] across collections (sync / export)
merge({ records })                     → { applied, skipped }     // last-write-wins by updatedAt
collections()                          → { [collection]: { total, deleted, excluded, bytes } }
```

- Name collections `<module>.<thing>` (e.g. `highlight.items`, `capture.history`).
- Record fields are yours; reserved: `collection id key createdAt updatedAt deleted syncExclude localAt`
  (`localAt` is device-local, stripped before sync and export).
- Export is JSON: `Blob` values are not carried — store blobs you want exported as data-URL strings.
- Profiles, sync channels, providers, export format: [docs/SYNC.md](SYNC.md).
- `syncExclude: true` → stays on this device (big blobs such as screenshots).
- Every write broadcasts `store:changed` `{ collection, ids }` → `ctx.onEvent("store:changed", …)`.

## Options: pages, groups, `api`

The options page is a side menu of groups → pages. A module's `options.js` export:

```js
export default {
  title: "Dịch",               // page title (menu + header), default meta.title
  group: "lookup",             // lookup = Tra từ · page = Trên trang · learn = Học · data = Dữ liệu · general = Chung
  order: 20,                   // order inside the group
  enableHint?: "…",            // shown under the header switch (meta.defaults.enabled)
  render(el, api) {},          // the page body; use ui.card / ui.row so the search can filter rows
  pages?: [{ id, title, group, order, render(el, api) }],  // extra pages owned by the module (e.g. highlight → "ai")
  sections?: [{ page, slot?, render(el, api) }],           // added to another page, inside its [data-slot=<slot>]
};
```

Page ids = URL hash (`options.html#translate`); the old `#core` opens "Cách tra". The search box renders
every page and keeps the `.card`s / `.row`s whose title, label or hint match (accents ignored).
Core pages: `lookup` (Cách tra), `modules`, `fab` (Nút & menu nổi), `shortcuts`, `about`.
The store page offers slot `data` (card "Dữ liệu trên máy này").


```js
api.getSettings() / api.save(patch)          // save flashes "Đã lưu"
api.getSecret() / api.setSecret(patch)
api.call(method, payload) / api.callModule(mod, method, payload)
api.h                                        // DOM builder
api.ui.card(title, ...rows) / ui.row(label, hint, control)
api.ui.switch(checked, onchange) / ui.select(value, [[v, label]], onchange) / ui.text(value, onchange, attrs)
```

Shared classes in `packages/shared/src/options.css`: `card row row-text label hint switch segmented btn btn.primary chip legend`.

## External APIs (rule for every provider)

Every remote endpoint is **configurable in the module's settings** (base URL, paths, headers),
with the current working values as defaults, so a changed endpoint is a settings edit, not a
release. Each module with remote calls offers a "Kiểm tra kết nối" (health check) button in its tab.
On failure the popup section shows a short error and, when possible, a link to the source website.

## Build, test, run

```bash
npm run build                       # → dist/ ; Load unpacked in chrome://extensions
npm test                            # unit tests: packages/*/src/**/*.test.mjs
npm run build && node test/e2e/run.mjs core <id>   # E2E (Chromium from Playwright cache)
```

### Working on one module while others are in progress

Several people/agents may work on different modules in the same checkout at once. Isolate your build:

```bash
export HUB_OUT=dist-<id> HUB_MODULES=furigana,<id> E2E_PORT=<your port>
node scripts/build.mjs              # other modules become empty stubs in YOUR build
node test/e2e/run.mjs core <id>     # same env → loads dist-<id>, serves on E2E_PORT and E2E_PORT+1
node --test "packages/hub/src/modules/<id>/**/*.test.mjs"
```

Never write to `dist/`, never edit `packages/hub/src/core/`, `packages/shared/`, `scripts/`,
`test/e2e/harness.mjs|run.mjs|core.e2e.mjs`, a `manifest.json`, a `package.json`, or another module's folder.
