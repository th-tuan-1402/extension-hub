# Lens Hub

Personal Chrome extension (MV3) that replaces several overlapping reading / language-learning
extensions with one: **one floating menu, one lookup popup, one settings page**.

| Module | Replaces | How |
|---|---|---|
| `furigana` | Furiganator | rewritten (original only worked in the top frame); also provides Japanese tokenization to other modules |
| `mazii` | Mazii (closed source) | own UI + configurable API layer over Mazii's web API, user's own account |
| `translate` | Mouse Tooltip Translator (MIT) | only the used parts (engines + TTS) vendored from upstream |
| `ipa` | Phonetic Portal | rewritten, offline CMUdict |
| `focus` | Forest-style focus timer, LeechBlock-style blocking, reader / ruler (new) | Pomodoro that grows a procedural SVG tree per cycle (withers when abandoned), declarativeNetRequest blocking (focus periods + schedules), synthesized ambient sounds, Readability reader view, reading ruler |
| `review` | MochiVocab-style review (new) | FSRS scheduler ([ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs)) over the vocab notebook: flip / choice / typing / listening, 5 memory levels |

Integration rule: simple / small extension → rewrite as a built-in module; large one → keep only
the parts in use; closed source → replace, with every endpoint / header / cookie configurable in settings.

## Build & install

```bash
npm install
npm run build          # → dist/
```

`chrome://extensions` → Developer mode → **Load unpacked** → `dist/`.
Then turn off / remove the extensions it replaces so their popups don't overlap.

- Floating button (drag to move) or the toolbar button → menu: furigana on/off for the tab, lookup on/off, settings.
- Look up: hold <kbd>Shift</kbd> and hover a word, or select text. Furigana: <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd>.

## Develop

- Module contract and parallel-work rules: [docs/MODULES.md](docs/MODULES.md).
- `npm test` — unit tests (`src/**/*.test.mjs`); `node test/e2e/run.mjs [suite…] [--headed]` — E2E in Chromium
  (Playwright's cached Chromium or `$CHROMIUM`).

```
src/core/        router (SW, offscreen, content), settings, lookup popup, floating menu, options shell
src/modules/<id> meta / background / content / offscreen / options / build hook / tests
```

Third-party licenses: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
