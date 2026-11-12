// Build hook (optional per module): extra esbuild plugins + assets copied into dist/modules/furigana/.
import { cpSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

// kuromoji ships an XHR loader + Node's `path`; swap both for browser-friendly versions.
export const esbuildPlugins = [
  {
    name: "kuromoji-browser",
    setup(b) {
      b.onResolve({ filter: /loader[\\/]NodeDictionaryLoader(\.js)?$/ }, () => ({ path: here("./fetch-dictionary-loader.cjs") }));
      b.onResolve({ filter: /^path$/ }, () => ({ path: here("./path-shim.cjs") }));
    },
  },
];

export async function assets({ outDir, root }) {
  cpSync(`${root}/node_modules/kuromoji/dict`, `${outDir}/dict`, { recursive: true });
  cpSync(here("./data"), `${outDir}/data`, { recursive: true });
}
