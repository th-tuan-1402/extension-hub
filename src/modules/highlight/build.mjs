// Build hook: bundle the library page (modules/highlight/library.{html,css,js}).
import { build } from "esbuild";
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export async function assets({ outDir }) {
  await build({
    entryPoints: [here("./library.js")],
    bundle: true,
    outfile: `${outDir}/library.js`,
    format: "iife",
    platform: "browser",
    target: "chrome116",
    charset: "utf8",
    legalComments: "eof",
    logLevel: "warning",
  });
  for (const f of ["library.html", "library.css"]) copyFileSync(here(`./${f}`), `${outDir}/${f}`);
}
