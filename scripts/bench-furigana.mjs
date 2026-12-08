// Furigana across extensions vs in-process (docs/adr/0001-satellite-extensions.md › Performance risk).
//   npm run build && npm run build:full
//   E2E_TMP=<folder with room> node scripts/bench-furigana.mjs [paragraphs=600] [warmRuns=3]
// Loads a long synthetic Japanese page with
//   remote:     dist/ (hub) + dist-sat-learning-jp/ (furigana is in the Learning-JP satellite)
//   in-process: dist-full/ (furigana built into the hub)
// and reports, per mode: time until every paragraph carries furigana (cold = first page, tokenizer dictionary
// loading included; warm = later pages, median), long tasks (> 50 ms) on the page while annotating, and for the remote
// mode the JSON bytes the hub sends to / receives from the satellite (core.satStats).
import { createHarness } from "../test/e2e/harness.mjs";

const N = Number(process.argv[2] ?? 600);
const WARM = Number(process.argv[3] ?? 3);

// Deterministic, varied, kanji-rich sentences (so no two paragraphs are the same text).
const WORDS = ["東京", "日本語", "勉強", "経済", "政府", "会議", "発表", "地震", "天気", "予報", "新聞", "記者", "大学", "研究", "技術", "開発", "環境", "問題", "社会", "文化", "歴史", "選挙", "結果", "影響", "市場", "株価", "円安", "輸出", "企業", "利益", "交通", "事故", "警察", "病院", "医療", "制度", "改革", "教育", "学校", "子供", "家族", "生活", "物価", "上昇", "観光", "旅行", "空港", "電車", "運転", "再開"];
const PARTS = ["は", "が", "を", "に", "で", "と", "の", "から", "まで", "も"];
const ENDS = ["しました。", "されています。", "と発表しました。", "が続いています。", "を検討しています。", "について話し合いました。"];
let seed = 7;
const rnd = (n) => ((seed = (seed * 1103515245 + 12345) % 2147483648) % n);
const sentence = () => Array.from({ length: 6 }, () => WORDS[rnd(WORDS.length)] + PARTS[rnd(PARTS.length)]).join("") + WORDS[rnd(WORDS.length)] + ENDS[rnd(ENDS.length)];
const paragraphs = Array.from({ length: N }, () => sentence() + sentence());
const PAGE = `<!doctype html><html lang="ja"><meta charset="utf-8"><title>bench</title><body style="font:16px sans-serif">
${paragraphs.map((p, i) => `<p id="p${i}">${p}</p>`).join("\n")}
<script>
  window.__long = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.duration > 50) window.__long++; }).observe({ type: "longtask", buffered: true });
</script></body></html>`;
const chars = paragraphs.reduce((n, p) => n + p.length, 0);

async function annotateOnce(h, label) {
  const pg = await h.ctx.newPage();
  const t0 = Date.now();
  await pg.goto(h.urlA(`/bench?${label}`));
  let done = -1;
  for (let i = 0; i < 1200; i++) {
    const n = await pg.evaluate(() => [...document.querySelectorAll("p")].filter((p) => p.querySelector("ruby.fl-r")).length);
    if (n >= N) {
      done = Date.now() - t0;
      break;
    }
    await pg.waitForTimeout(50);
  }
  const longTasks = await pg.evaluate(() => window.__long);
  await pg.close();
  return { ms: done, longTasks };
}

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function bench(mode, out) {
  process.env.HUB_OUT = out;
  const h = await createHarness({ sats: mode === "remote" ? ["furigana"] : [] });
  try {
    h.route("/bench", PAGE);
    if (mode === "remote" && !h.sats.furigana) throw new Error("dist-sat-learning-jp not loaded");
    // the counters live in the hub service worker; read them through a hub page
    const opt = await h.ctx.newPage();
    await opt.goto(`chrome-extension://${h.extId}/options.html`);
    const satStats = (p) => opt.evaluate((x) => chrome.runtime.sendMessage({ hub: "call", mod: "core", method: "satStats", payload: x }), p).then((r) => r?.result);
    await satStats({ on: true, reset: true });
    const cold = await annotateOnce(h, "cold");
    const coldBytes = (await satStats({}))?.by?.furigana ?? null;
    const warm = [];
    let warmBytes = null;
    for (let i = 0; i < WARM; i++) {
      await satStats({ reset: true });
      warm.push(await annotateOnce(h, `warm${i}`));
      warmBytes = (await satStats({}))?.by?.furigana ?? null;
    }
    await opt.close();
    return { mode, cold, coldBytes, warm, warmMedian: median(warm.map((w) => w.ms)), warmLongTasks: median(warm.map((w) => w.longTasks)), warmBytes };
  } finally {
    await h.close();
  }
}

const results = [await bench("in-process", "dist-full"), await bench("remote", "dist")];
console.log(`\npage: ${N} paragraphs, ${chars} characters (${Buffer.byteLength(paragraphs.join(""))} bytes UTF-8)`);
for (const r of results) {
  console.log(`\n${r.mode}`);
  console.log(`  cold: ${r.cold.ms} ms, long tasks ${r.cold.longTasks}${r.coldBytes ? `, hub→sat ${r.coldBytes.calls} calls, ${r.coldBytes.bytesOut} B out / ${r.coldBytes.bytesIn} B in, ${r.coldBytes.ms} ms in calls` : ""}`);
  console.log(`  warm: ${r.warm.map((w) => w.ms).join(" / ")} ms (median ${r.warmMedian}), long tasks median ${r.warmLongTasks}${r.warmBytes ? `, hub→sat per page ${r.warmBytes.calls} calls, ${r.warmBytes.bytesOut} B out / ${r.warmBytes.bytesIn} B in, ${r.warmBytes.ms} ms in calls` : ""}`);
}
const [a, b] = results;
console.log(`\nremote / in-process: cold ${(b.cold.ms / a.cold.ms).toFixed(2)}×, warm ${(b.warmMedian / a.warmMedian).toFixed(2)}×`);
console.log(JSON.stringify(results));
