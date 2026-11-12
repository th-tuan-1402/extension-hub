// Build hook: the core build only bundles background/content/offscreen/options, so the editor
// page (modules/capture/editor.html) is bundled here into <HUB_OUT>/modules/capture/.
import { build } from "esbuild";
import { copyFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export async function assets({ outDir }) {
  await build({
    entryPoints: [here("./editor.js")],
    outfile: `${outDir}/editor.js`,
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "chrome116",
    charset: "utf8",
    legalComments: "eof",
    logLevel: "warning",
  });
  for (const f of ["editor.html", "editor.css"]) copyFileSync(here(`./${f}`), `${outDir}/${f}`);
}
