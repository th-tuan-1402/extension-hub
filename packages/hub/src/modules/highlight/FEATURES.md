# Highlight module — feature inventory

Replaces **Web Highlights: PDF & Web Highlighter + Notes & AI Summary** 13.0.58 (closed source).
Inventory built from its manifest (commands, permissions, context menus), its i18n strings
(`i18n/*.en.json`: `planFeatures`, `upgradeFeatures`, `shortcutOverview`, `quickHighlighter`,
`markActionSheet`, `notesEditor`, `sidebarOptions`, `settingsSettings`, `settingsBackup`, `filterBar`,
`bookmarkActions`, `aiSummary*`, …) and its pages (`viewer.html` = bundled pdf.js viewer, `reader.html`).
No code or assets were copied.

Status: **done** · **later** (worth doing, not in this phase) · **dropped** (reason given).

## Highlighting

| Feature (original) | Plan | Lens Hub status |
|---|---|---|
| Highlight selected text on any page | free | done — `<lh-mark>` elements, toolbar above the selection |
| Multiple colors, palette, add / change colors | free / premium | done — 6 default colors, editable palette (≤ 10) in options |
| "Recent colors", "Highlight (same format)" Alt+A | free | done — last color + style remembered (per device) |
| "Highlight text" Alt+S (popup with colors) | free | done — shows the picker for the current selection |
| Highlighter popup on/off, "always hide popup" | free | done — option *Hiện thanh highlight*; shortcuts / context menu still work |
| "Hide until next visit" | free | dropped — the switch + disabled websites cover it |
| Quick highlighter Alt+Q (+ pill, Esc to stop) | free | done — per tab, all frames of the tab; default in options |
| Highlight styles (underline) | free | done — background or underline |
| Formatted highlighting (headings, lists, quotes, code kept as structure — "expert mode") | premium | later — we store plain text; could store a sanitized HTML/Markdown snapshot per highlight |
| Favorites colors | premium | dropped — palette order does the same |
| Notes on highlights | free | done — toolbar note editor, sidebar note editor, ✎ marker, note as tooltip |
| Rich-text notes (bold, lists, headings, code) | free | later — notes are plain text (Markdown is kept as typed and exported as is) |
| Copy highlight text | free | done |
| Delete / recolor highlight | free | done (toolbar on click, sidebar) |
| Tags on highlights | premium | done — sidebar tag editor, library filter |
| Image highlighting (right click › image) | premium | done — context menu "Highlight ảnh này", outline on the image, listed / exported |
| Highlights inside iframes | — (original injects top frame only) | done — every frame, keyed by top page + frame URL |
| Dynamic pages / SPAs | free | done — re-anchors when marks are removed or content arrives; SPA URL changes reload |
| YouTube transcript highlighting (jump to timestamp) | premium | later — transcript text is highlightable as a normal page; timestamp jump not built |
| PDF highlighting (own pdf.js viewer) | free / premium | later — needs pdf.js (new dependency), see report below |
| Kindle import | free | dropped — out of scope for this hub |
| Disable on websites (blacklist with `*`) | free | done — options › Tắt trên các trang, live |

## Page level

| Feature | Plan | Status |
|---|---|---|
| Bookmark page (toggle-bookmark command, context menu) | free | done — shortcut (no default), menu item, context menu, sidebar ★ |
| Page tags | premium | done |
| Standalone page note | free | done — one note per page in the sidebar |
| Multiple page notes inserted at positions (outline) | free | later |
| Highlights outline (minimap at the scrollbar) | free | later |
| Email reminders for pages | premium | dropped — needs a mail server (a local `chrome.alarms` reminder could come later) |
| Reader mode / save page permanently / add content | premium | dropped — not a highlighter feature (capture module covers page saving) |
| Public sharing link | premium | dropped — needs a hosting server |

## Sidebar (Alt+W)

| Feature | Status |
|---|---|
| Current page highlights (all frames), jump to highlight, edit note, delete, recolor | done |
| Page note, tags, bookmark toggle | done |
| Search + color filter inside the page list | done |
| Align left / right, overlay vs push website | done (options) |
| History / domains / tags lists in the sidebar | dropped — the library page does this |
| Export / copy current page | done (Markdown / JSON / HTML / CSV) |
| AI summary button | done (when AI is configured) |

## Library / dashboard (`modules/highlight/library.html`)

| Feature | Status |
|---|---|
| All pages + highlights, open page | done |
| Search (text, notes, tags, titles) | done |
| Filters: color, tag, website, date range, bookmarked, has note | done |
| Sort: recent, oldest, title, highlight count | done |
| Delete highlight / page | done |
| Collections (folders), grid views, custom visible fields | dropped — tags + filters cover it |
| Export: Markdown, HTML, JSON | done |
| Export: CSV | done |
| Export: PDF | later — print the HTML export (Ctrl+P → PDF) meanwhile |
| Copy Markdown / HTML | done (sidebar copy) |
| Export to Notion / Capacities | dropped — third-party APIs + tokens; JSON/Markdown cover import into them |
| Backup import (JSON) | done — merge (last write wins) |
| Contribution graph, recommendations, onboarding, notifications | dropped (product marketing) |

## AI & learning (premium in the original)

| Feature | Status |
|---|---|
| AI summary of the page | done — OpenAI-compatible endpoint (base URL, path, model, extra headers; key via `setSecret`, never synced); off until configured; "Kiểm tra kết nối" |
| AI summary of my highlights | done |
| Summary type / length / language options | done partly — language + custom system prompt |
| AI chat with the page | later — same endpoint, needs a chat UI |
| Flashcards, spaced repetition, AI flashcard generation | later — better shared with the vocab/Mazii side of the hub |
| Studio (AI writing from highlights) | dropped |

## Sync, account, misc

| Feature | Status |
|---|---|
| Cloud sync / any device | via the **store** module (records are plain store records; tombstones on delete) |
| Account, billing, plans | dropped |
| Dark mode | done (follows the system) |
| UI languages | dropped — Vietnamese UI |
| Rebindable shortcuts | done — options › Phím tắt |

## Shortcuts (`meta.shortcuts`, in-page, rebindable)

| id | Label | Default (= original) |
|---|---|---|
| `same` | Highlight (định dạng gần nhất) | Alt+A |
| `pick` | Highlight — chọn màu | Alt+S |
| `quick` | Bật/tắt highlight nhanh | Alt+Q |
| `sidebar` | Bật/tắt sidebar highlight | Alt+W |
| `bookmark` | Lưu / bỏ lưu trang | — (original: none) |
| `library` | Mở thư viện highlight | — |

## Data model (store collections)

`highlight.items` — one record per highlight

```js
{
  collection: "highlight.items", id: "<uuid>",
  key: "https://example.com/article",   // normalizeUrl(top page URL) — store secondary key
  url: "https://www.example.com/article?utm_source=x#s",  // URL as visited (top page)
  title: "Page title",
  frame: "",                            // "" = top frame; else normalizeUrl(frame URL),
                                        // about:/data:/blob: frames → "about:srcdoc#<index in parent>"
  kind: "text" | "image",
  text: "exact quote",                  // TextQuoteSelector.exact (visible text, furigana <rt> excluded)
  prefix: "≤32 chars before", suffix: "≤32 chars after",
  start: 123, end: 145,                 // TextPositionSelector in the frame's visible text
  image: { src, alt, width, height },   // kind "image" only
  color: "#ffe066",                     // hex
  style: "highlight" | "underline",
  note: "",                             // plain text
  tags: ["…"],
  createdAt, updatedAt                  // set by the store
}
```

`highlight.pages` — one record per page with highlights / bookmark / note / tags

```js
{
  collection: "highlight.pages", id: key, key,   // id = key = normalized top URL (same on every device)
  url, title, site: "example.com",
  bookmarked: false, tags: [], note: "",
  summary: { kind: "page" | "highlights", text, model, at } | null,
  createdAt, updatedAt
}
```

URL normalization (`url.js`): lower-case host, drop `www.`, default port, trailing slash, `#fragment`
(kept when it is a `#/` or `#!/` route) and tracking parameters (`utm_*`, `fbclid`, `gclid`, …);
remaining query parameters sorted.

Local only (not synced): last used color/style (`chrome.storage.local` `highlight:last`), quick mode per tab and
the per-tab frame registry (`chrome.storage.session`).

## Anchoring

Text model (`textmodel.js`): text nodes under `<body>` in document order, minus `script/style/textarea/…`,
`<rt>/<rp>` (furigana readings), contenteditable, non-HTML namespaces and Lens Hub UI. With the furigana module on,
the original text node is empty and the `<furi-w>` copy holds the same characters, so the model text is identical
with furigana on or off. `anchor.js` › `locate()` tries: position → quote (+ prefix/suffix score, closest to the old
position) → whitespace-insensitive quote → head/tail of long quotes → fuzzy (edit distance ≤ 20 %).
Marks are re-applied when they disappear (page re-render, furigana toggled) or when content is added while some
highlights are still unanchored (with back-off).

## PDF highlighting — evaluation

Chrome's built-in PDF viewer is an extension-internal plugin: content scripts can't reach its text, so the original
ships its own pdf.js viewer (`pdf/` ≈ 9.7 MB). Options for Lens Hub:

- **pdf.js (`pdfjs-dist`, Apache-2.0)** — recommended. Our own page `modules/highlight/pdf.html?file=<url>` renders
  pages + text layer; `textmodel.js` / `anchor.js` / `toolbar.js` work unchanged on the text layer; key = normalized
  PDF URL; the top frame of a PDF tab offers "Mở bằng trình xem có highlight" (or auto-redirect, setting).
  Size: `pdf.min.mjs` ≈ 0.35 MB + `pdf.worker.min.mjs` ≈ 1.0 MB + standard fonts ≈ 0.2 MB (+ CJK cmaps ≈ 1.5 MB if
  wanted) → ≈ 1.6–3.1 MB unpacked. Effort ≈ 1.5–2 days incl. E2E. Needs: `pdfjs-dist` in package.json + notices;
  local files need "Allow access to file URLs".
- Without a dependency: not feasible (PDF parsing, fonts, layout).
- Today: no text highlighting in PDFs. Page-level features (bookmark, tags, page note) should work wherever the
  content script runs on the PDF tab's top document — not verified.
