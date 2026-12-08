# Notices — module `vocab`

## `data/en-common.txt` — common English words

- Used for: the auto-collector drops these words (and their simple inflections) so that only less
  common English words are suggested / added (setting "Bỏ từ tiếng Anh thông dụng").
- Source: hand-compiled for Lens Hub (about 1 100 words): English function words, numbers, time
  words and basic everyday vocabulary, in the spirit of C. K. Ogden's *Basic English* word list
  (1930), which is in the public domain. No corpus frequency list or third-party word list was copied.
- License: same as Lens Hub; may be reused without restriction.

## `kanji-jlpt.json` (generated into `dist/modules/vocab/data/` at build time)

- Used for: Japanese difficulty filter (hardest kanji JLPT level of a word).
- Source: derived by `build.mjs` from `src/modules/furigana/data/kanji-levels.json` (read as a data
  file at build time). Only the JLPT level per kanji is kept.
- Upstream: [kanji-data](https://github.com/davidluzgouveia/kanji-data) (MIT), derived from
  [KANJIDIC2](https://www.edrdg.org/wiki/index.php/KANJIDIC_Project) © EDRDG, CC BY-SA 4.0 — as listed
  in the repository's `THIRD_PARTY_NOTICES.md`. The derived file keeps that attribution and license.
