# Lens Hub app (Android / iOS)

The all-in-one hub (every module, no satellites) inside a [Capacitor](https://capacitorjs.com) WebView. The hub's code
is not forked: the app gives it a `chrome.*` to talk to, and a page to run its content script on.

## How it fits together

```
index.html (shell.js)          the only top document: home screen, tab bar, host of chrome.* (host.js)
├─ background.html             hidden frame: the hub's background.js (the "service worker")
├─ offscreen.html              hidden frame, made by chrome.offscreen.createDocument (kuromoji, audio…)
└─ one frame per tab
   ├─ options.html, modules/<id>/<page>.html     the hub's own pages, unchanged
   └─ reader.html?u=<address> | ?t=<text id>     a web page or a pasted text + the hub's content.js
```

- **`src/host.js`**: `chrome.runtime` (messages between the frames, with Chrome's rules: an extension context never
  hears itself, a content page is reached with `tabs.sendMessage` only), `chrome.storage` (`local` / `sync` in
  IndexedDB, `session` in memory), `tabs`, `alarms`, `offscreen`, `tts` (the WebView's speech synthesis, when it has
  one), and harmless stand-ins for what a phone has not (`contextMenus`, `commands`, `declarativeNetRequest`,
  `cookies`, `scripting`, `action`). No DOM in it: unit-tested with `npm test`.
- **`src/shim.js`**: first script of every page (added by the build); takes the page's `chrome` from the shell. Web
  links open in the reader; on a device, `fetch` of an extension context goes through native HTTP (no CORS, like
  `host_permissions`).
- **`src/reader.js` + `src/sanitize.js`**: the shell fetches the page, everything that could run is removed (scripts,
  frames, handlers, `javascript:` links; `reader.html` adds a CSP), the rest replaces the reader's document and
  `content.js` starts. The app build (`scripts/build.mjs --app`) compiles `location.href` & co. of the hub's code to
  `__lhLocation` and `window.top` to `__lhTop`, so highlights, vocab sources and per-site settings use **the page's
  real address** — the same keys as in desktop Chrome, which matters for sync.
- **Narrow screens**: the hub's pages fold their side panels at 760px and less — the board (`modules/board`: "Thêm
  thẻ" slides over the board, "Chi tiết" is a sheet at the bottom, two fingers zoom), the notebook and the highlight
  library (filters behind "Bộ lọc"). The same CSS serves a narrow window of desktop Chrome.
- **Touch**: a new install on a touch device sets `hoverKey: "none"` (tap a word = look it up); a selection made with a long press ends
  with a synthetic `mouseup` so "select to look up" works.
- **Android** (`native/android/java`): `LensSharePlugin` + two intent filters put "Lens Hub" in the menu of a text
  selection (`PROCESS_TEXT`) and in the share sheet (`SEND`, text): an address opens the page, a text opens as text.
  `LensCapturePlugin` = the picture behind `chrome.tabs.captureVisibleTab`.
- **Android, outside the app** (home › "Tra từ ngoài app", `LensFloatPlugin`):
  - `FloatService` — a foreground service that draws a draggable bubble over the other apps ("display over other
    apps" permission). Copy a word anywhere, tap the bubble. The bubble is the hub's animated pig, as on the
    floating button of a web page: a small see-through web view on `float-pig.html` (written by
    `scripts/build-app.mjs` from `core/mascot.js`); the launcher icon when a web view cannot be made.
  - `FloatActivity` — the lookup popup: a see-through activity in its own task, a second web view on the same web
    folder. The shell runs in *popup mode* (`<html data-popup>`): a sheet at the bottom with the copied text in the
    reader (`reader.html?f=`, text in `chrome.storage.session`), a short text selected so the hub's lookup popup
    opens at once. It reads the clipboard itself once it has the focus — Android 10+ lets only the focused app read
    it. ⤢ sends the text to the app itself; ✕, back or a tap outside puts the task in the back, loaded for next time.
  - `CopyWatchService` — "look up on copy" for Android 10+ (older versions tell the bubble's service about a copy):
    an accessibility service the user turns on, limited to tap events and unable to read the screen; a tap on a
    button named "Copy" (several languages) opens the popup. A sideloaded APK on Android 13+ must first be allowed
    "restricted settings" (App info › ⋮).
  - Two web views = two copies of the store in memory: each takes what is saved again when it comes back on screen
    (`createStorage().reload`, `host.js`).
  - In a browser: `index.html#float=<text>` shows the popup mode (that is what `npm run test:app` checks).

## Build

```bash
npm run build:app        # dist-app/www/  (HUB_MINIFY=1 for a release build)
npm run test:app         # smoke test in desktop Chromium, phone-sized
```

The native projects are **generated, not committed** (`packages/app/android`, `packages/app/ios` are git-ignored):

```bash
cd packages/app
npx cap add android                       # or ios (on a Mac)
node ../../scripts/app-native.mjs android # version, icon, share plugin + manifest (from packages/app/native)
npx cap sync android
cd android && ./gradlew assembleDebug     # needs JDK 21 + the Android SDK
```

CI does exactly this (`.github/workflows/app.yml`: a PR that touches the app, Run workflow, and — as the `app` job of
`ci.yml` — every push to `master`) and keeps the results as artifacts of the run. On `master` the release job attaches
them to the GitHub release `v<hub version>`:

| Artifact | File | Use |
|---|---|---|
| `lens-hub-app-android` | `lens-hub-app-v<version>-debug.apk` | install on a phone (debug key; allow "install unknown apps") |
| `lens-hub-app-ios` | `…-ios-simulator.zip` | drag `App.app` onto an iOS simulator |
| | `…-ios-unsigned.ipa` | sign with your own Apple ID (AltStore, Sideloadly, Xcode) before installing |

Version: `npm run bump -- <level> --pkg app` (`package.json`); the build number is the commit's time in minutes.
**Signing (Android):** an update installs only over an app signed with the same key, and a CI runner makes a new
debug key every time. The key is therefore two repository secrets — `APP_KEYSTORE_P12` (base64 of a PKCS#12
keystore, alias `lenshub`) and `APP_KEYSTORE_PASSWORD`; the keystore itself is kept outside the repository. Without
the secrets the APK gets a one-time key (uninstall the old app before installing it). Launcher icons:
`node scripts/make-app-icons.mjs` (committed PNGs in `native/`).

## What differs from desktop Chrome

| | In the app |
|---|---|
| Saving files (exports, screenshots) | `<a download>` and `chrome.downloads` go to the share sheet ("save to files", or an app) — `shell.js › save` |
| Focus: blocking sites | the hub's `declarativeNetRequest` redirect rules are kept by `host.js`; the shell asks them before a tab opens a web page, so a blocked site shows the hub's "blocked" page |
| Capture (screenshots) | **Android only**: `LensCapturePlugin` draws the WebView, the shell cuts it to the tab (`chrome.tabs.captureVisibleTab`). iOS: not yet (needs a Swift plugin in the generated Xcode project) |
| Mazii login | no `chrome.cookies`: paste the token in Cài đặt › Mazii › Token nhập tay (word / kanji lookups need no login) |
| Sync channel "Google" | **left out**: it is `chrome.storage.sync` of a Chrome profile, which an app does not have. Use a WebDAV / HTTP channel — the same channel on desktop makes both sides meet |
| AI bridge | **left out** of the app build (`scripts/build-app.mjs › SKIP`): it drives an AI chat tab of desktop Chrome for a bridge process on the same computer |
| Pages built by JavaScript | the reader shows the HTML the server sends, scripts removed |
| Signed release APK, TestFlight / App Store | needs a keystore / an Apple Developer account |
| iOS share extension | Android only for now |

Tested here: the web folder in desktop Chromium (`npm run test:app`). The native parts — the APK and iOS builds, the
Android plugins, native HTTP, the share sheet, the bubble / popup / look up on copy — only run on a device: try them
there.
