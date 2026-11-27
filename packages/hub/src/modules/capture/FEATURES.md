# Capture — feature inventory

Replaces **GoFullPage – Full Page Screen Capture 8.11** (closed source; studied from its manifest,
page list, option schema and UI strings only — no code or assets copied) and **Screenshot 0.0.8**
(BrowserNative, visible-area capture).

Status legend: **kept** (same feature, our implementation) · **changed** (same goal, different way) ·
**new** (not in the originals) · **dropped** (with reason).

## Capture

| Feature (source) | Lens Hub status |
|---|---|
| Full page capture by scroll + stitch, one click / Alt+Shift+P (GoFullPage) | **kept** — menu "Chụp cả trang", shortcut Alt+Shift+P (rebindable). `captureVisibleTab` throttled to ≤ 2 calls/s, retry on quota error |
| Visible area capture, Alt+P (Screenshot) | **kept** — menu "Chụp vùng nhìn", shortcut Alt+P |
| Adjust repeating elements: fixed / sticky elements (back-to-top, sticky footer) not repeated (GoFullPage `fixed_elts`) | **changed** — fixed/sticky elements are hidden after the first frame (option "Ẩn phần tử dính"), restored afterwards |
| Advanced scrolling: scroll an inner element with its own scroll bars (GoFullPage `adv_scroll`) | **kept** — option "Cuộn khung bên trong": the largest scrollable element (`body` / `html` included) is captured when the document doesn't scroll, or scrolls only a little (footer under a full-height pane) while the pane hides more than twice that |
| Scroll to the real end of the page (GoFullPage) | **kept** — content height re-measured after every scroll; pages that load more while scrolling (lazy images, infinite lists) are followed until they stop growing or reach "Chiều cao tối đa" (default 60 000 px) |
| Very long pages (GoFullPage splits into several images) | **kept** — output split into parts ≤ 16384 device px tall (canvas limit); option "Chiều cao tối đa" |
| Wide pages (horizontal overflow) | **kept** — 2-D tiling when the page scrolls horizontally (> 32 px overflow) |
| devicePixelRatio / browser zoom | **kept** — scale measured from the first frame (image px / viewport CSS px) |
| Scroll inside cross-origin iframes / framesets (GoFullPage asks an iframe permission) | **kept** — when the page's content scrolls inside an iframe (viewers such as claude.ai artifacts, embedded docs), every frame reports its scroll extent + child iframes; the iframe covering ≥ 40 % of the view that hides more than twice what the top page scrolls is scrolled and stitched (only its box, app bars outside it left out). No extra permission: the content script already runs in all frames |
| "Cannot scroll this page, capture visible content" fallback | **kept** — if nothing scrolls, the result is the visible area |
| Restricted pages (chrome://, Web Store, file:// without access) error message (both) | **kept** — toast on the page + badge "!"; the file:// hint is shown when file access is off |
| Capture progress (GoFullPage popup animation) | **changed** — percentage on the toolbar badge of that tab |
| Selected area (drag a rectangle) | **new** — menu "Chụp vùng chọn", Alt+Shift+S, Esc cancels |
| Pick a DOM element | **new** — menu "Chụp phần tử", Alt+Shift+E; taller-than-viewport elements are scrolled + stitched |
| Hide Lens Hub's own UI during capture | **new** — `lens-hub-fab`, `lens-hub-popup` hidden while capturing |

## Output, download, naming

| Feature (source) | Lens Hub status |
|---|---|
| Image format PNG / JPG (GoFullPage `fmt`, Screenshot `format`) | **kept** — option "Định dạng ảnh" |
| JPEG quality (Screenshot fixed 95) | **kept** — option "Chất lượng JPG" (default 92) |
| PDF export, paper sizes US letter / legal / A4 portrait + landscape / full image (GoFullPage `pdf_format`) | **kept** — own PDF writer (JPEG/DCTDecode pages, no deps); same 7 sizes |
| Smart page splitting (don't cut lines of text) (`pdf_smart_page`) | **kept** — cut moved up to the nearest uniform-colour row (≤ 20 % of a page) |
| Add URL and date/time to PDF (`pdf_url_and_date`, date format) | **kept** — option "Ghi URL & thời gian vào PDF" (fixed format yyyy-MM-dd HH:mm) |
| Active links in PDF (`pdf_insert_links`, experimental) | **kept** — link rectangles collected at capture time become PDF URI annotations |
| Custom filename template with `{url}` `{domain}` `{path}` `{title}` `{date:<tokens>}`, invalid chars → `_` (`filename_template`) | **kept** — option "Mẫu tên file", same tokens + `{mode}`, preview in options |
| Directory under Downloads (`dir`) | **kept** — option "Thư mục con" (letters, digits, - _ / only) |
| "Save as" dialog (`save_as`) | **kept** — option "Hỏi nơi lưu" |
| Auto-download instead of opening the capture page (GoFullPage auto-download, Screenshot `action: save`) | **kept** — option "Sau khi chụp": mở trình chỉnh sửa / tải về ngay / chép vào clipboard |
| Open screenshot in a new tab (Screenshot `action: show`) | **changed** — "mở trình chỉnh sửa" shows the image in our editor tab |
| Copy image to clipboard (GoFullPage) + fit copies to 25 MP Google Docs limit (`fit_copies`) | **kept** — option "Thu nhỏ khi chép (≤ 25 MP)" |
| Download permission prompts, analytics permission, sign-in / premium / trial / rating / welcome / tour pages | **dropped** — permissions are in the manifest; no account, no paywall, no telemetry |

## Files (history)

| Feature (source) | Lens Hub status |
|---|---|
| Screenshots kept privately on this computer, files list (GoFullPage "Files") | **kept** — store collections `capture.history` (metadata + thumbnail) and `capture.images` (full parts), both `syncExclude: true` (never synced) |
| Open / delete / download one, multi-select delete & download, confirm dialog | **kept** — page "Lịch sử chụp" (`editor.html?view=history`), shortcut Alt+Shift+H, also linked from options |
| Open / copy original URL | **kept** — editor toolbar "Mở trang gốc", "Chép URL" |
| Search files | **kept** — filter box on the history page (title / URL) |
| History size | **new** — option "Giữ tối đa N ảnh", oldest pruned |

## Editor (GoFullPage: premium to export — Lens Hub: free, no paywall)

| Feature (source) | Lens Hub status |
|---|---|
| Crop (Toggle crop / Done cropping) | **kept** — tool "Cắt", Enter applies, undoable; "Bỏ cắt" |
| Arrow, Line, Rectangle, Oval/Ellipse | **kept** |
| Pen / freehand | **kept** |
| Text (font size, bold, italic, colour, fill/background, outline) | **kept** — size, bold, italic, colour, background box; double-click to edit |
| Highlight | **kept** — translucent marker (multiply) |
| Blur | **kept** — blur and pixelate (two tools) |
| Emoji / stickers | **changed** — emoji palette (built-in set); image stickers dropped (asset pack) |
| Counter / step numbers | **kept** — tool "Đánh số" (auto-increment) |
| Spotlight | **kept** — darken everything outside the box |
| Colour, width, fill vs outline | **kept** |
| Layers: select, move, resize via control points, delete, duplicate, order | **kept** — tool "Chọn": drag to move, end-point handles, Delete, Ctrl+D, `[` `]` order, arrow-key nudge. No layers side pane (changed) |
| Undo / redo | **kept** — Ctrl+Z / Ctrl+Y (Ctrl+Shift+Z) |
| Zoom in / out / exit zoom | **kept** — fit width, fit all, 100 %, Ctrl+wheel |
| Formatting: padding / border colour, rounded corners, URL / date band top or bottom | **kept** — panel "Khung" |
| Edits auto-saved | **kept** — document (ops, crop, frame) saved into the history record |
| Export image (PNG/JPG) / PDF / copy — premium in GoFullPage | **kept, free** — "Tải PNG", "Tải JPG", "Tải PDF", "Chép ảnh" |
| Theme defaults (colours/fonts per user) | **changed** — last used colour / width / text size remembered (localStorage) |
| Help / shortcuts overlay, demo videos | **changed** — shortcut hints in tool tips; no videos |
