// Build hook: bundle the focus page, the blocked page and the on-demand reader (with Readability).
import { build } from "esbuild";
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export async function assets({ outDir }) {
  for (const name of ["focus", "blocked", "reader"]) {
    await build({
      entryPoints: [here(`./${name}.js`)],
      bundle: true,
      outfile: `${outDir}/${name}.js`,
      format: "iife",
      platform: "browser",
      target: "chrome116",
      charset: "utf8",
      legalComments: "eof",
      logLevel: "warning",
    });
  }
  for (const f of ["focus.html", "blocked.html", "focus.css"]) copyFileSync(here(`./${f}`), `${outDir}/${f}`);
}
