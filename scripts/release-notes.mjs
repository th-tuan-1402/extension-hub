// node scripts/release-notes.mjs [--from <tag>] [--to <ref>] > notes.md
// Vietnamese release notes for v<hub version>: install steps, the packages (hub + satellites) and the commits
// since the previous tag, grouped like the settings menu (Tra từ · Trên trang · Học · Dữ liệu · Chung) from the
// commit prefix ("imagelink: …", "feat(vocab): …") and each module's options.js `group`.
// A squash-merged PR keeps its commit list ("* …" lines of the body) as sub-items.
// Used by the release job of .github/workflows/ci.yml; edit the release text on GitHub afterwards if needed.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const arg = (k) => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const git = (...a) => execFileSync("git", a, { encoding: "utf8" }).trim();
const to = arg("--to") ?? "HEAD";
let from = arg("--from");
if (!from) {
  try {
    from = git("describe", "--tags", "--abbrev=0", "--match", "v*", `${to}^`);
  } catch {
    from = ""; // first release: whole history
  }
}

const version = JSON.parse(readFileSync("packages/hub/manifest.json", "utf8")).version;
const repo = process.env.GITHUB_REPOSITORY ?? "rakusvn-tttuan/extension-hub";
const tag = `v${version}`;

// module id → settings group, from options.js
const GROUPS = [
  ["lookup", "Tra từ"],
  ["page", "Trên trang"],
  ["learn", "Học"],
  ["data", "Dữ liệu"],
  ["general", "Chung"],
  ["dev", "Cho người phát triển"],
];
const groupOf = {};
const sats = [];
for (const pk of readdirSync("packages")) {
  const base = pk === "hub" ? "packages/hub/src/modules" : `packages/${pk}/src`;
  if (!existsSync(base)) continue;
  for (const id of readdirSync(base)) {
    const f = `${base}/${id}/options.js`;
    const m = existsSync(f) && readFileSync(f, "utf8").match(/^\s*group:\s*"(\w+)"/m);
    if (m) groupOf[id] = m[1];
  }
  if (pk.startsWith("sat-")) sats.push({ id: pk.slice(4), version: JSON.parse(readFileSync(`packages/${pk}/manifest.json`, "utf8")).version });
}
const DEV = /^(ci|test|tests|chore|docs|build|refactor|perf|style|deps|release)$/i;
const classify = (subject) => {
  const m = subject.match(/^([\w-]+)(?:\(([\w-]+)\))?!?:\s*/);
  if (!m) return "general";
  const [, prefix, scope] = m;
  for (const k of [scope, prefix]) if (k && groupOf[k.toLowerCase()]) return groupOf[k.toLowerCase()];
  if (DEV.test(prefix)) return "dev";
  return "general";
};
const clean = (s) =>
  s
    .replace(/\s*\(v[^()]*\d\)(?=\s*(\(#\d+\))?\s*$)/, "") // version suffix, also before "(#N)"
    .replace(/\s*\(v\{.*$/, "") // a version suffix garbled by tool output (a9b16ae)
    .replace(/\(#(\d+)\)/g, `([#$1](https://github.com/${repo}/pull/$1))`)
    .trim();

// A squash merge with an empty body: list the PR's own commits (needs gh + GH_TOKEN; skipped without them).
// GitHub cuts a long headline with "…" and carries the rest on the body's first line: join them again.
const HEADLINE =
  '.commits[] | if (.messageHeadline | endswith("…")) then (.messageHeadline | rtrimstr("…")) + (.messageBody | split("\n")[0] | ltrimstr("…")) else .messageHeadline end';
function prCommits(n) {
  try {
    const out = execFileSync("gh", ["pr", "view", n, "--repo", repo, "--json", "commits", "-q", HEADLINE], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out
      .split("\n")
      .map((l) => clean(l))
      .filter((l) => l && !/^Merge /.test(l))
      .reverse(); // newest first, like git log
  } catch {
    return [];
  }
}

const range = from ? `${from}..${to}` : to;
const SEP = "\u001e";
const raw = git("log", "--first-parent", "--no-merges", `--format=%s%n%b${SEP}`, range);
const items = raw
  .split(SEP)
  .map((c) => c.trim())
  .filter(Boolean)
  .map((c) => {
    const [subject, ...body] = c.split("\n");
    let subs = body
      .filter((l) => /^\* /.test(l))
      .map((l) => clean(l.slice(2)))
      .filter((l) => l && !/^Co-Authored-By/i.test(l));
    const pr = subject.match(/\(#(\d+)\)\s*$/)?.[1];
    if (pr && !subs.length) subs = prCommits(pr);
    return { subject: clean(subject), group: classify(subject), subs };
  })
  .filter((i) => !/^Merge /.test(i.subject));

const out = [];
out.push(`<p align="center"><img src="https://github.com/${repo}/raw/${tag}/docs/images/logo.svg" width="120" alt="Lens Hub"></p>`, "");
out.push(`Bản phát hành tự động khi merge vào \`master\`. Hướng dẫn dùng: [README](https://github.com/${repo}/blob/${tag}/README.md).`, "");
out.push("## Gói cài đặt", "");
out.push(`- \`lens-hub-${tag}.zip\` — Lens Hub (bắt buộc)`);
for (const s of sats) out.push(`- \`lens-hub-${s.id}-v${s.version}.zip\` — extension vệ tinh **${s.id}** (tuỳ chọn)`);
out.push("", "## Cài đặt", "");
out.push("1. Tải các file `.zip` cần dùng ở mục Assets bên dưới, giải nén mỗi file vào một thư mục riêng.");
out.push("2. `chrome://extensions` → bật **Developer mode** → **Load unpacked** → chọn từng thư mục (thư mục có `manifest.json`).");
out.push("   Đã cài bản cũ theo cách này: giải nén đè lên thư mục cũ rồi bấm ↻ (Reload); dữ liệu được giữ nguyên.", "");
out.push("Không có file `.crx`: Chrome trên Windows không cho cài `.crx` ngoài Chrome Web Store.", "");
out.push(from ? `## Thay đổi từ ${from}` : "## Thay đổi", "");
for (const [g, title] of GROUPS) {
  const list = items.filter((i) => i.group === g);
  if (!list.length) continue;
  out.push(`### ${title}`);
  for (const i of list) {
    out.push(`- ${i.subject}`);
    for (const s of i.subs) out.push(`  - ${s}`);
  }
  out.push("");
}
if (!items.length) out.push("_Không có commit mới._", "");
if (from) out.push(`So sánh đầy đủ: https://github.com/${repo}/compare/${from}...${tag}`);
process.stdout.write(out.join("\n") + "\n");
