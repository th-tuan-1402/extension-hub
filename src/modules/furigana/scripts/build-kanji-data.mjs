// Builds ../data/kanji-levels.json: { "漢": [grade, jlptN] } from
// davidluzgouveia/kanji-data (MIT; derived from KANJIDIC2 © EDRDG, CC BY-SA 4.0).
// grade: 1-6 kyōiku, 8 jōyō (secondary), 9-10 jinmeiyō, 0 unknown.
// jlptN: 5..1 for N5..N1 (new JLPT levels), 0 unknown.
//   node src/modules/furigana/scripts/build-kanji-data.mjs
import { writeFileSync, mkdirSync } from "node:fs";

const SRC = "https://raw.githubusercontent.com/davidluzgouveia/kanji-data/master/kanji.json";
const OUT = new URL("../data/", import.meta.url);

const res = await fetch(SRC);
if (!res.ok) throw new Error(`${res.status} ${SRC}`);
const src = await res.json();

const out = {};
for (const [kanji, k] of Object.entries(src)) {
  const grade = k.grade ?? 0;
  const jlpt = k.jlpt_new ?? 0;
  if (grade || jlpt) out[kanji] = [grade, jlpt];
}

mkdirSync(OUT, { recursive: true });
writeFileSync(new URL("kanji-levels.json", OUT), JSON.stringify(out));
console.log(`kanji-levels.json: ${Object.keys(out).length} kanji`);
