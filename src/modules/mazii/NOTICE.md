# Mazii module — notice

This module looks words and kanji up through **Mazii's unofficial web API**
(`https://mazii.net/api/search/word/v3`, `…/kanji/v3`) — the same endpoints the mazii.net
website and the official "Mazii: Japanese Dictionary & Translate" extension call. It is not
affiliated with or endorsed by Mazii. Dictionary content belongs to Mazii.

- Personal use only, with the user's own Mazii account and the user's own request rate
  (one request per lookup, results cached in memory for 30 minutes).
- No code from the closed-source Mazii extension is included; the extension was only studied
  to learn the request format. All rendering, normalizing and the word-class labels in
  `kinds.js` are written for Lens Hub.
- Nothing secret ships with Lens Hub: the `x-no-encryption` header value and any login token
  are pasted by the user and stored in `chrome.storage.local` (`s:mazii`), never synced.
  The `token-id` login cookie is only read when present, and only sent if the user turns on
  "Gửi token đăng nhập".
- The API is undocumented and can change at any time. Every endpoint, path and header is a
  setting (options tab → "Endpoint & header"), and "Kiểm tra kết nối" tests the current values.
- `fixtures/*.json` are trimmed real responses (two words, two kanji), kept only as unit-test
  and E2E data.
