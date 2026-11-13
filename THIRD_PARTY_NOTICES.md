# Third-party notices

Full license texts and per-module details: `src/modules/<id>/NOTICE.md`.

| Component | Module | Use | License |
|---|---|---|---|
| [kuromoji.js](https://github.com/takuyaa/kuromoji.js) | furigana | Japanese morphological analyzer (bundled in `offscreen.js`) | Apache-2.0 |
| IPADIC (`modules/furigana/dict/`, shipped with kuromoji.js) | furigana | dictionary data for the analyzer | IPADIC license (permissive, see kuromoji.js `NOTICE.md`) |
| [async](https://github.com/caolan/async), [doublearray](https://github.com/takuyaa/doublearray) | furigana | kuromoji.js dependencies | MIT |
| [WanaKana](https://github.com/WaniKani/WanaKana) | furigana | kana → romaji | MIT |
| [kanji-data](https://github.com/davidluzgouveia/kanji-data) → `src/modules/furigana/data/kanji-levels.json` | furigana | JLPT (N5–N1) and school grade per kanji | MIT; derived from [KANJIDIC2](https://www.edrdg.org/wiki/index.php/KANJIDIC_Project) © EDRDG, CC BY-SA 4.0 |
| [CMU Pronouncing Dictionary](https://github.com/cmusphinx/cmudict) @ `74790861` → `src/modules/ipa/data/` | ipa | offline US English pronunciations (re-encoded) | BSD-2-Clause style © Carnegie Mellon University |
| [dictionaryapi.dev](https://dictionaryapi.dev/) | ipa | optional online fallback for missing words (endpoint configurable) | free public API |
| [MouseTooltipTranslator](https://github.com/ttop32/MouseTooltipTranslator) @ `042a3a34` → `src/modules/translate/vendor/` | translate | translation engines + TTS (only the parts in use; patches in `UPSTREAM.md`) | MIT © 2020 sang won kim |
| [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) 6.0.0 + [@open-spaced-repetition/srs-kit](https://github.com/open-spaced-repetition/srs-kit) 1.0.0 | review | FSRS spaced-repetition scheduler (bundled in `background.js`, `modules/review/review.js`) | MIT / BSD-3-Clause © Open Spaced Repetition |
| [Readability.js](https://github.com/mozilla/readability) 0.6.0 (`@mozilla/readability`) | focus | article extraction for the reader view (bundled in `modules/focus/reader.js`, injected on demand) | Apache-2.0 © Arc90 Inc, Mozilla |
| Mazii web API (`mazii.net/api/search/*`) | mazii | Japanese–Vietnamese dictionary lookups, user's own account, personal use | unofficial; content © Mazii; no Mazii code included |

Idea and option set of the furigana module inspired by the *Furiganator* Chrome extension by Crelier;
no code from Furiganator is included.
