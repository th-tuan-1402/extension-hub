// Build hook: bundle the notebook page (modules/vocab/notebook.{html,css,js}).
import { build } from "esbuild";
import { copyFileSync } from "node:fs";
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
}
