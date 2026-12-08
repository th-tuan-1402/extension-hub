// Builds ../data/*.txt from the CMU Pronouncing Dictionary (BSD-2-Clause, see ../NOTICE.md).
//   node src/modules/ipa/scripts/build-cmudict.mjs [path/to/cmudict.dict]
// Output: one shard per first letter (a.txt … z.txt, _.txt for the rest), sorted lines
//   word<TAB>code[|code…]      code = one char per ARPAbet phone (see ../ipa.js encode)
// plus index.json { source, commit, words, prons, shards }.
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { encode, shardOf } from "../ipa.js";

const COMMIT = "74790861f652b15e4ac49015a90074ad62a27690"; // cmusphinx/cmudict master, 2025-10-24
const SRC = `https://raw.githubusercontent.com/cmusphinx/cmudict/${COMMIT}/cmudict.dict`;
const OUT = new URL("../data/", import.meta.url);

let text;
if (process.argv[2]) text = readFileSync(process.argv[2], "utf8");
else {
  const res = await fetch(SRC);
  if (!res.ok) throw new Error(`${res.status} ${SRC}`);
  text = await res.text();
}

const dict = new Map(); // word → [code…] in file order (main pronunciation first)
let prons = 0;
for (const raw of text.split("\n")) {
  const line = raw.replace(/#.*/, "").trim();
  if (!line) continue;
  const [head, ...phones] = line.split(/\s+/);
  const word = head.replace(/\(\d+\)$/, "");
  const code = encode(phones);
  const list = dict.get(word) ?? [];
  if (!list.includes(code)) {
    list.push(code);
    prons++;
  }
  dict.set(word, list);
}

const shards = new Map();
for (const word of [...dict.keys()].sort((a, b) => Number(a > b) - Number(a < b))) {
  const s = shardOf(word);
  if (!shards.has(s)) shards.set(s, []);
  shards.get(s).push(`${word}\t${dict.get(word).join("|")}`);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const [s, lines] of shards) writeFileSync(new URL(`${s}.txt`, OUT), lines.join("\n") + "\n");
const index = { source: `cmusphinx/cmudict@${COMMIT.slice(0, 8)}`, words: dict.size, prons, shards: [...shards.keys()].sort((a, b) => Number(a > b) - Number(a < b)) };
writeFileSync(new URL("index.json", OUT), JSON.stringify(index) + "\n");
console.log(`ipa data: ${dict.size} words, ${prons} pronunciations, ${shards.size} shards`);
