// Build hook: bundle the review page (modules/review/review.{html,css,js}) with ts-fsrs.
import { build } from "esbuild";
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export async function assets({ outDir }) {
  await build({
    entryPoints: [here("./review.js")],
    bundle: true,
    outfile: `${outDir}/review.js`,
    format: "iife",
    platform: "browser",
    target: "chrome116",
    charset: "utf8",
    legalComments: "eof",
    logLevel: "warning",
  });
  for (const f of ["review.html", "review.css"]) copyFileSync(here(`./${f}`), `${outDir}/${f}`);
}
