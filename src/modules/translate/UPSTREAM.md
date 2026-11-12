# Upstream — MouseTooltipTranslator

- Repo: https://github.com/ttop32/MouseTooltipTranslator (MIT, see `NOTICE.md`)
- Vendored from commit **`042a3a34dc2e01a2a1862657ed02fb4402f8751e`** (main, 2026-09-06)
- Size: 26.8 KB vendored (23.6 KB engine code + 3.2 KB shims) vs ~69 KB in upstream `src/translator/` + `src/tts/`

## Updating

```bash
SHA=<new sha>
for f in baseTranslator google googleGTX googleV2 bing yandex; do
  curl -s --ssl-no-revoke https://raw.githubusercontent.com/ttop32/MouseTooltipTranslator/$SHA/src/translator/$f.js -o /tmp/up-$f.js
done
# diff each /tmp/up-*.js against the OLD upstream at 042a3a3…, then re-apply that diff to vendor/translator/*.js;
# every local change carries a "patched" comment (grep -n patched vendor -r).
node --test "src/modules/translate/**/*.test.mjs"   # fixtures catch response-format changes
```

## File map

| Upstream | Vendored | Patches (all marked `patched` in the code) |
|---|---|---|
| `src/translator/baseTranslator.js` | `vendor/translator/baseTranslator.js` | `static endpoints = {}`; `translate()` rethrows instead of `console.log` + `return undefined` (the caller needs the reason for fallback / error display) |
| `src/translator/google.js` | `vendor/translator/google.js` | `var apiUrl` → `static endpoints.translate`; also returns `dictRaw: res.dict` (structured dictionary entries) |
| `src/translator/googleGTX.js` | `vendor/translator/googleGTX.js` | `const apiPath` → `static endpoints.translate`; `he` → `shim/misc.js` `decode` |
| `src/translator/googleV2.js` | `vendor/translator/googleV2.js` | `tokenUrl` / `newGoogleUrl` → `static endpoints.page` / `.rpc` (`getTokenV2(tokenUrl)` takes it as an argument) |
| `src/translator/bing.js` | `vendor/translator/bing.js` | the 4 static URL fields → `static endpoints` {translate, token, translateCn, tokenCn, tts} + getters with the old names |
| `src/translator/yandex.js` | `vendor/translator/yandex.js` | `var mainUrl` → `static endpoints.translate`; `uuid` → `crypto.randomUUID` (shim) |
| `src/tts/engine_google_tts.js` | `vendor/tts/engine_google_tts.js` | inline URL → `static endpoints.tts`; `splitText` also cuts sentences > 180 chars (endpoint limit 200) |
| `src/tts/engine_bing_tts.js` | `vendor/tts/engine_bing_tts.js` | imports; `bingTtsUrl` → `bing.endpoints.tts`; SSML text XML-escaped (upstream breaks on `&` / `<`); `util.getBase64Url` → local FileReader-free version; removed a `console.log` |
| `src/tts/engine_base.js` | `vendor/tts/engine_base.js` | **replaced**: same interface, the player is injected by `tts.js` (upstream messaged its own offscreen page) |
| `src/tts/offscreen.js` | `offscreen.js` (module root) | **rewritten small**: `play` / `stop` of one `<audio>`; pause/resume and speechSynthesis dropped |
| `ky` (npm) | `vendor/shim/ky.js` | fetch wrapper with the subset used: `ky()/get/post`, `searchParams` (appended), `json`, `timeout`, `.json()/.text()/.blob()`, `HTTPError` |
| `he`, `uuid` (npm) | `vendor/shim/misc.js` | `decode`, `v4`, plus `escapeXml` |

Imports were changed to explicit `.js` paths so the files load in Node for the unit tests.

## Not vendored (and why)

| Upstream | Reason |
|---|---|
| `deepl.js` | Keyless `www2.deepl.com/jsonrpc` now answers HTTP 200 with *"You're using an older version of DeepL…"* as the "translation" (checked 2026-11-12) |
| `papago.js` | Token scraping broken: papago.naver.com no longer exposes `"/main.*.js"`; also needs crypto-js HmacMD5 |
| `lingva.js` | lingva.ml and the public instances tried return 403 (Cloudflare) / 500 |
| `duckduckgo.js`, `chatgpt.js`, `localLlm.js` | LLM engines — out of scope for now (DDG also needs a challenge a service worker can't solve) |
| `baidu.js`, `googleWeb*.js`, `wiktionary.js`, `browserAPI.js`, image engines | Not requested; `googleWeb` needs cheerio |
| `translateCaller.js` | Replaced by `engines.js` `translate()` (ordered fallback list from settings, per engine+pair bench of 10 min, LRU cache) |
| `src/tts/index.js`, `enigine_browser_tts.js`, `engine_mdn_tts.js` | Replaced by `tts.js` (chrome.tts for browser voices) |

## Offscreen document and AUDIO_PLAYBACK

The core creates ONE offscreen document with the union of every module's `offscreenReasons`
(furigana: `WORKERS`, this module: `AUDIO_PLAYBACK`). Chrome gives each reason a lifetime
enforcer and closes the document only when **none** is active
(`extensions/browser/api/offscreen/offscreen_document_manager.cc`,
`OnOffscreenDocumentActivityChanged`). `WORKERS` uses `EmptyLifetimeEnforcer`, whose
`IsActive()` is always true, so the 30 s "no audio" rule of `AUDIO_PLAYBACK` can never close the
shared document while furigana is built in. Checked live (headless Chromium, 2026-11-12):
`furigana,translate` build → document still open 45 s after TTS ended, tokenizer still answering;
`translate`-only build (`AUDIO_PLAYBACK` alone) → document closed within 45 s (re-created on the
next 🔊, nothing heavy lost).
