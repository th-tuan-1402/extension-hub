// The hub without its satellites (none installed): every hub feature that used them degrades as the ADR says —
// Japanese lookup still finds words (Intl.Segmenter instead of the furigana tokenizer, no reading), annotation layers
// of a missing satellite are off, and the hub's options say the satellite is not installed.
export const harness = { sats: [] };

export default async function (h) {
  const known = await h.sw.evaluate(() => chrome.runtime.getManifest().externally_connectable?.ids ?? []);
  if (!known.length) {
    console.log("skip: every satellite is built into the hub (all-in-one)");
    return;
  }
  h.route("/ja-plain", "<!doctype html><html lang='ja'><meta charset='utf-8'><title>ja</title><body style='font:20px sans-serif'><p id='ja'>私は学校へ行きます。東京の天気</p>");
  const pg = await h.ctx.newPage();
  const errors = [];
  pg.on("pageerror", (e) => errors.push(e.message));
  await pg.goto(h.urlA("/ja-plain"));
  await pg.waitForTimeout(2500);
  h.check("no furigana satellite: Japanese text is left without readings (layer off)", (await pg.evaluate(() => document.querySelectorAll("ruby.fl-r, furi-w").length)) === 0);

  // Shift + hover on 学 of 学校: the popup still opens on a whole word
  const p = await pg.evaluate(() => {
    const t = document.querySelector("#ja").firstChild;
    const r = document.createRange();
    r.setStart(t, 3);
    r.setEnd(t, 4);
    const b = r.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  await pg.mouse.move(p.x, p.y);
  await pg.keyboard.down("Shift");
  await pg.mouse.move(p.x + 1, p.y);
  await pg.waitForTimeout(1500);
  await pg.keyboard.up("Shift");
  const popup = await h.popupText(pg.mainFrame());
  h.check("no furigana satellite: Shift+hover still looks up the whole word (Intl.Segmenter)", !!popup && popup.startsWith("学校"), JSON.stringify(popup?.slice(0, 40)));
  h.check("no furigana satellite: no page errors", errors.length === 0, errors.join(" | "));

  const opt = await h.ctx.newPage();
  await opt.goto(`chrome-extension://${h.extId}/options.html#modules`);
  await opt.waitForSelector("#panel-modules:not([hidden]) .card", { timeout: 8000 }).catch(() => null);
  await opt.waitForTimeout(500);
  const card = await opt.evaluate(() => !!document.querySelector("[data-sats]"));
  h.check("hub options: no satellite installed → no “Extension vệ tinh” card", !card);
  // a module of a satellite that is not installed has no page, no Module row, no annotation layer, no lookup part
  const absent = await opt.evaluate(() => ({
    tabs: ["mazii", "review", "ipa", "aibridge", "furigana"].filter((id) => document.getElementById(`tab-${id}`)),
    rows: [...document.querySelectorAll("[data-module]")].map((e) => e.dataset.module).filter((id) => ["mazii", "review", "ipa", "aibridge", "furigana"].includes(id)),
  }));
  h.check("hub options: no page / Module row for modules of satellites that are not installed", !absent.tabs.length && !absent.rows.length, JSON.stringify(absent));
  await opt.goto(`chrome-extension://${h.extId}/options.html#annotate`);
  await opt.waitForSelector("#panel-annotate [data-layer]", { timeout: 8000 }).catch(() => null);
  const layers = await opt.evaluate(() => [...new Set([...document.querySelectorAll("#panel-annotate [data-layer]")].map((e) => e.dataset.layer))]);
  h.check("hub options: annotation layers of missing satellites are not listed (Chú thích)", layers.length > 0 && !layers.some((l) => ["ja.reading", "ja.romaji", "ja.hanviet", "en.ipa"].includes(l)), layers.join(","));
  await opt.goto(`chrome-extension://${h.extId}/options.html#lookup`);
  await opt.waitForSelector("[data-part]", { timeout: 8000 }).catch(() => null);
  const parts = await opt.evaluate(() => [...document.querySelectorAll("[data-part]")].map((e) => e.dataset.part.split(":")[0]));
  h.check("hub options: lookup parts of missing satellites are not listed (Cách tra)", !parts.some((m) => ["mazii", "ipa"].includes(m)), [...new Set(parts)].join(","));
  const reg = await h.sw.evaluate(async () => (await chrome.storage.local.get("core:satellites"))["core:satellites"] ?? {});
  h.check("hub: the satellite registry knows furigana is not installed", Object.values(reg).some((x) => x.id === "furigana" && x.installed === false));
  await opt.close();
  await pg.close();
}
