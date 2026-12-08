// Build hook: bundle the notebook page (modules/vocab/notebook.{html,css,js}) and write the data the
// auto-collector needs into dist/modules/vocab/data/:
//   kanji-jlpt.json  { "<jlpt 1..5>": "<kanji…>" } — derived from the furigana module's data file
//                    (read as a file at build time; no code import across modules).
//   en-common.txt    common English words (hand-compiled, see NOTICE.md).
import { build } from "esbuild";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export async function assets({ outDir }) {
  await build({
    entryPoints: [here("./notebook.js")],
    bundle: true,
    outfile: `${outDir}/notebook.js`,
    format: "iife",
    platform: "browser",
    target: "chrome116",
    charset: "utf8",
    legalComments: "eof",
    logLevel: "warning",
  });
  for (const f of ["notebook.html", "notebook.css"]) copyFileSync(here(`./${f}`), `${outDir}/${f}`);

  mkdirSync(`${outDir}/data`, { recursive: true });
  copyFileSync(here("./data/en-common.txt"), `${outDir}/data/en-common.txt`);
  // { 漢: [grade, jlpt] } — the furigana module's data file (a satellite package now; in the hub folder before)
  const src = [here("../../../../sat-learning-jp/src/furigana/data/kanji-levels.json"), here("../furigana/data/kanji-levels.json")].find((p) => existsSync(p)) ?? "";
  const byLevel = {};
  if (existsSync(src)) {
    // kanji without a JLPT level: estimate one from the school grade (分 grade 2 → N4 …);
    // secondary-school / name kanji (grade 8–10) or no grade → N1
    const fromGrade = (g) => (g === 1 ? 5 : g <= 3 ? 4 : g <= 6 ? 3 : 1);
    for (const [k, v] of Object.entries(JSON.parse(readFileSync(src, "utf8")))) {
      const lv = v?.[1] || (v?.[0] ? fromGrade(v[0]) : 1);
      byLevel[lv] = (byLevel[lv] ?? "") + k;
    }
  } else console.warn("[vocab] furigana kanji-levels.json not found: Japanese difficulty filter disabled");
  writeFileSync(`${outDir}/data/kanji-jlpt.json`, JSON.stringify(byLevel));
}
