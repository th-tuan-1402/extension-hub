// Vocab module E2E: save from the popup, marks after reload, English inflection + phrase, Japanese
// lemma matched in an inflected form with furigana off / on / toggled, annotation by status,
// sightings (url / title / sentence), "words on this page" panel (incl. iframe), shortcut,
// notebook page (list, search, CSV export), module switch.
const EN = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>English page</title></head>
<body style="font-size:22px;padding:120px 40px 40px;max-width:900px">
<p id="en">The quick brown fox jumps over the lazy dog. Two foxes ran away.</p>
<p id="en2">The plane will take off soon. It takes off daily.</p>
<iframe id="f" srcdoc="<p style='font-size:20px'>Another fox lives in this frame.</p>" style="width:600px;height:120px"></iframe>
</body></html>`;
const EN2 = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Second page</title></head>
<body style="font-size:22px;padding:120px 40px"><p id="p">Many foxes live here in winter.</p></body></html>`;
const JA = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>日本語ページ</title></head>
<body style="font-size:24px;padding:120px 40px"><p id="ja">毎日本を読みました。</p></body></html>`;
const JA2 = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>二ページ目</title></head>
<body style="font-size:24px;padding:120px 40px"><p id="ja2">昨日、友達と本を読んだ。読書は楽しい。</p></body></html>`;

/** Select the first occurrence of `needle` in the visible text (rt/rp excluded) of `sel`. */
function selectIn(frame, sel, needle) {
  return frame.evaluate(
    ([s, n]) => {
      const root = document.querySelector(s);
      const nodes = [];
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement.closest("rt,rp") ? 2 : 1) });
      let text = "";
      for (let t = w.nextNode(); t; t = w.nextNode()) {
        nodes.push([t, text.length]);
        text += t.data;
      }
      const a = text.indexOf(n);
      if (a < 0) return null;
      const b = a + n.length;
      const at = (i, end) => {
        for (const [t, st] of nodes) if (t.data.length && (end ? i <= st + t.data.length && i > st : i < st + t.data.length && i >= st)) return [t, i - st];
        return null;
      };
      const [sn, so] = at(a, false);
      const [en, eo] = at(b, true);
      const r = document.createRange();
      r.setStart(sn, so);
      r.setEnd(en, eo);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      return getSelection().toString();
    },
    [sel, needle],
  );
}
async function selectAndRelease(frame, sel, needle) {
  const r = await selectIn(frame, sel, needle);
  await frame.evaluate(() => document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0 })));
  return r;
}
const until = async (fn, ms = 8000, step = 150) => {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    v = await fn().catch(() => null);
    if (v) return v;
    await new Promise((r) => setTimeout(r, step));
  }
  return v;
};
/** The popup's "Sổ từ" section once it has its buttons. */
const vocabSection = (frame) =>
  frame.evaluate(() => {
    const sec = document.querySelector("lens-hub-popup")?.shadowRoot?.querySelector('section[data-mod="vocab"]');
    const vb = sec?.querySelector(".vb");
    if (!vb || vb.querySelector("button:disabled")) return null;
    return { text: vb.innerText, saved: !vb.querySelector(".vb-save"), pressed: vb.querySelector('[aria-pressed="true"]')?.dataset.st ?? null, head: sec.closest(".pop").querySelector(".word")?.textContent };
  });
const popupClick = (frame, sel) =>
  frame.evaluate((s) => {
    const b = document.querySelector("lens-hub-popup")?.shadowRoot?.querySelector(`section[data-mod="vocab"] ${s}`);
    if (!b) return false;
    b.click();
    return true;
  }, sel);
/** Occurrences marked in a frame: [{ t (visible text, rt excluded), s, r, x, after }] grouped by occurrence. */
const marks = (frame) =>
  frame.evaluate(() => {
    const by = new Map();
    for (const m of document.querySelectorAll("lhv-m")) {
      const o = m.dataset.o;
      const w = document.createTreeWalker(m, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement.closest("rt,rp") ? 2 : 1) });
      let s = "";
      for (let t = w.nextNode(); t; t = w.nextNode()) s += t.data;
      const e = by.get(o) ?? { t: "", s: m.dataset.s, r: "", x: "", after: "", before: "" };
      e.t += s;
      if (m.dataset.r) e.r = m.dataset.r;
      if (m.dataset.x) {
        e.x = m.dataset.x;
        e.after = getComputedStyle(m, "::after").content;
      }
      if (m.dataset.r) e.before = getComputedStyle(m, "::before").content;
      by.set(o, e);
    }
    return [...by.values()];
  });
const texts = async (frame) => (await marks(frame)).map((m) => m.t);
const panelRows = (pg) =>
  pg.evaluate(() => {
    const p = document.querySelector("lens-hub-vocab-panel")?.shadowRoot?.querySelector(".p");
    if (!p || p.hidden) return null;
    return [...p.querySelectorAll(".row")].map((r) => ({ id: r.dataset.id, status: r.dataset.status, n: r.querySelector(".n").textContent }));
  });

export default async function (h) {
  h.route("/v-en", EN);
  h.route("/v-en2", EN2);
  h.route("/v-ja", JA);
  h.route("/v-ja2", JA2);
  // offline: no network providers; IPA stays (offline dictionary) so a save snapshots the IPA
  for (const id of ["mazii", "translate", "capture", "highlight"]) await h.setSettings(id, { enabled: false });
  await h.setSettings("ipa", { online: false });
  await h.setSettings("furigana", { autoStart: false });
  await h.setSettings("vocab", { enabled: true });

  const ext = await h.ctx.newPage();
  await ext.goto(`chrome-extension://${h.extId}/options.html#about`);
  const store = (method, payload) => ext.evaluate(([m, p]) => chrome.runtime.sendMessage({ hub: "call", mod: "store", method: m, payload: p }).then((r) => r.result ?? r.error), [method, payload]);
  const item = (id) => store("get", { collection: "vocab.items", id });
  const sightings = (id) => store("list", { collection: "vocab.sightings", key: id });

  // ---------- 1. save from the popup ----------
  const pg = await h.ctx.newPage();
  await pg.goto(h.urlA("/v-en"));
  await pg.waitForTimeout(1000);
  const top = pg.mainFrame();
  await selectAndRelease(top, "#en", "fox");
  const sec0 = await until(() => vocabSection(top));
  h.check("vocab: popup has a “Sổ từ” section with ＋ Lưu", sec0 && !sec0.saved && sec0.text.includes("＋ Lưu"), JSON.stringify(sec0));
  await popupClick(top, ".vb-save");
  const sec1 = await until(async () => {
    const s = await vocabSection(top);
    return s?.saved ? s : null;
  });
  h.check("vocab: after ＋ Lưu the section shows the status (Mới)", sec1?.pressed === "new" && sec1.text.includes("Đang học") && sec1.text.includes("Bỏ"), JSON.stringify(sec1));
  const fox = await until(() => item("en:fox"));
  h.check(
    "vocab: item saved (lemma, lang, status, source url + sentence, IPA snapshot)",
    fox?.text === "fox" && fox.lang === "en" && fox.status === "new" && fox.url === h.urlA("/v-en") && fox.sentence?.includes("quick brown fox") && /fɑks|fɔks|fɒks/.test(fox.ipa ?? ""),
    JSON.stringify(fox),
  );
  await pg.keyboard.press("Escape");

  // ---------- 2. marks: word + English plural, live and after reload ----------
  let tx = await until(async () => ((await texts(top)).length >= 2 ? texts(top) : null));
  h.check("vocab: saved word marked live (incl. plural)", tx?.includes("fox") && tx.includes("foxes"), JSON.stringify(tx));
  await pg.reload();
  tx = await until(async () => ((await texts(top)).length >= 2 ? texts(top) : null));
  h.check("vocab: marked again after reload (fox + plural foxes)", JSON.stringify(tx) === JSON.stringify(["fox", "foxes"]), JSON.stringify(tx));
  const frame = pg.frames().find((f) => f !== top);
  const ftx = await until(async () => ((await texts(frame)).length ? texts(frame) : null));
  h.check("vocab: marked inside an iframe", JSON.stringify(ftx) === JSON.stringify(["fox"]), JSON.stringify(ftx));
  const noText = await top.evaluate(() => document.querySelector("#en").textContent);
  h.check("vocab: page text unchanged by marks/annotations", noText === "The quick brown fox jumps over the lazy dog. Two foxes ran away.", noText);

  // ---------- 3. annotation only for the statuses chosen ----------
  await h.setSettings("vocab", { annotateStatuses: ["learning"] });
  await pg.waitForTimeout(500);
  let mk = await marks(top);
  h.check("vocab: status “new” not annotated when only “learning” is", mk.length === 2 && mk.every((m) => !m.x && m.s === "new"), JSON.stringify(mk));
  await selectAndRelease(top, "#en", "fox");
  await until(() => vocabSection(top));
  await popupClick(top, '[data-st="learning"]');
  const sec2 = await until(async () => ((await vocabSection(top))?.pressed === "learning" ? vocabSection(top) : null));
  await pg.keyboard.press("Escape");
  mk = await until(async () => {
    const m = await marks(top);
    return m.length === 2 && m.every((x) => x.x && x.s === "learning") ? m : null;
  });
  h.check("vocab: status → Đang học from the popup; learning word annotated with IPA after it", sec2 && mk?.[0].after?.includes(fox.ipa), JSON.stringify(mk));
  h.check("vocab: status saved", (await item("en:fox"))?.status === "learning");

  // ---------- 4. sightings ----------
  const s1 = await until(async () => {
    const l = await sightings("en:fox");
    const top1 = l.find((s) => !s.frame && s.url === h.urlA("/v-en"));
    return top1?.count >= 2 ? l : null;
  });
  const sTop = s1?.find((s) => !s.frame);
  h.check(
    "vocab: sighting recorded with url / title / sentence (local only), counted per page load",
    sTop?.title === "English page" && sTop.sentence.includes("fox") && sTop.syncExclude === true && sTop.count === 2 && sTop.site === "localhost",
    JSON.stringify(sTop),
  );
  h.check("vocab: iframe sighting recorded separately", s1?.some((s) => s.frame && s.sentence.includes("Another fox")), JSON.stringify(s1?.map((s) => [s.frame, s.sentence])));
  const pg2 = await h.ctx.newPage();
  await pg2.goto(h.urlA("/v-en2"));
  const tx2 = await until(async () => ((await texts(pg2.mainFrame())).length ? texts(pg2.mainFrame()) : null));
  const s2 = await until(async () => (await sightings("en:fox")).find((s) => s.url === h.urlA("/v-en2")));
  h.check("vocab: plural on another page marked + sighting with its sentence", JSON.stringify(tx2) === '["foxes"]' && s2?.title === "Second page" && s2.sentence === "Many foxes live here in winter." && s2.form === "foxes", JSON.stringify({ tx2, s2 }));
  await pg2.close();

  // ---------- 5. phrase from a selection + shortcut ----------
  await selectAndRelease(top, "#en2", "take off");
  await until(() => vocabSection(top));
  await popupClick(top, ".vb-save");
  await until(() => item("en:take off"));
  await pg.keyboard.press("Escape");
  tx = await until(async () => ((await texts(top)).filter((t) => /off/.test(t)).length === 2 ? texts(top) : null));
  h.check("vocab: phrase saved and matched (incl. “takes off”)", tx?.includes("take off") && tx.includes("takes off"), JSON.stringify(tx));
  await h.setSettings("core", { shortcuts: { "vocab:saveSelection": "Alt+Shift+K" } });
  await pg.waitForTimeout(300);
  await selectIn(top, "#en", "lazy");
  await pg.keyboard.press("Alt+Shift+K");
  const lazy = await until(() => item("en:lazy"));
  h.check("vocab: shortcut “Lưu từ đang chọn” saves the selection", lazy?.status === "new" && lazy.sentence?.includes("lazy dog"), JSON.stringify(lazy));
  await h.setSettings("core", { shortcuts: {} });

  // ---------- 6. panel "Từ trên trang này" ----------
  await (await h.menuButton(pg, "vocab:panel")).evaluate((b) => b.click());
  let rows = await until(async () => {
    const r = await panelRows(pg);
    return r?.find((x) => x.id === "en:fox" && x.n === "×3") && r.some((x) => x.id === "en:lazy") ? r : null;
  });
  h.check("vocab: panel lists notebook words of the page (all frames, counts)", !!rows, JSON.stringify(rows ?? (await panelRows(pg))));
  await pg.evaluate(() => document.querySelector("lens-hub-vocab-panel").shadowRoot.querySelector('.row[data-id="en:lazy"] [data-st="known"]').click());
  const lazyKnown = await until(async () => ((await item("en:lazy"))?.status === "known" ? true : null));
  rows = await until(async () => ((await panelRows(pg))?.find((x) => x.id === "en:lazy")?.status === "known" ? panelRows(pg) : null));
  h.check("vocab: panel changes status", lazyKnown && !!rows);
  const flashed = await pg.evaluate(async () => {
    document.querySelector("lens-hub-vocab-panel").shadowRoot.querySelector('.row[data-id="en:fox"] [data-act="jump"]').click();
    await new Promise((r) => setTimeout(r, 100));
    return document.querySelectorAll("lhv-m.lhv-flash").length;
  });
  h.check("vocab: panel jump-to flashes the occurrence", flashed >= 1, String(flashed));
  await pg.evaluate(() => document.querySelector("lens-hub-vocab-panel").shadowRoot.querySelector('[data-act="close"]').click());

  // ---------- 7. Japanese: lemma saved, inflected form matched, furigana off / on / toggled ----------
  await h.setSettings("vocab", { annotateStatuses: ["new", "learning"] });
  const ja = await h.ctx.newPage();
  await ja.goto(h.urlA("/v-ja"));
  await ja.waitForTimeout(1200);
  const jf = ja.mainFrame();
  await selectAndRelease(jf, "#ja", "読み");
  const js0 = await until(() => vocabSection(jf), 15000);
  await popupClick(jf, ".vb-save");
  const yomu = await until(() => item("ja:読む"), 10000);
  h.check("vocab: Japanese saved as dictionary form (読み → 読む)", yomu?.text === "読む" && yomu.kind === "word" && /^動詞/.test(yomu.pos ?? "") && yomu.forms?.includes("読み"), JSON.stringify({ js0, yomu }));
  await ja.keyboard.press("Escape");
  const jm0 = await until(async () => ((await texts(jf)).includes("読み") ? marks(jf) : null), 10000);
  h.check("vocab: the saved form is marked on its own page", !!jm0, JSON.stringify(jm0 ?? (await marks(jf))));

  await ja.goto(h.urlA("/v-ja2"));
  const jf2 = ja.mainFrame();
  let jm = await until(async () => ((await marks(jf2)).length ? marks(jf2) : null), 15000);
  h.check(
    "vocab: inflected form 読んだ matched by lemma (furigana off), 読書 not; reading annotated",
    jm?.length === 1 && jm[0].t === "読ん" && jm[0].r === "よん" && jm[0].before?.includes("よん"),
    JSON.stringify(jm),
  );
  // furigana on (menu toggle): mark kept, our reading yields to furigana's ruby
  await (await h.menuButton(ja, "furigana:toggle")).evaluate((b) => b.click());
  await ja.keyboard.press("Escape");
  await ja.waitForSelector("#ja2 ruby.fl-r", { timeout: 20000 });
  jm = await until(async () => {
    const m = await marks(jf2);
    return m.length === 1 && m[0].t === "読ん" && !m[0].r ? m : null;
  }, 8000);
  const rubyInside = await jf2.evaluate(() => !!document.querySelector("lhv-m ruby.fl-r, lhv-m furi-w, furi-w lhv-m"));
  h.check("vocab+furigana: furigana on → still marked, furigana inside / around the mark, no double reading", !!jm && rubyInside, JSON.stringify({ jm: jm ?? (await marks(jf2)), rubyInside }));
  // furigana off again
  await (await h.menuButton(ja, "furigana:toggle")).evaluate((b) => b.click());
  await ja.keyboard.press("Escape");
  jm = await until(async () => {
    const m = await marks(jf2);
    const ruby = await jf2.evaluate(() => document.querySelectorAll("ruby.fl-r").length);
    return ruby === 0 && m.length === 1 && m[0].t === "読ん" && m[0].r === "よん" ? m : null;
  }, 8000);
  h.check("vocab+furigana: furigana off → mark restored on plain text with our reading", !!jm, JSON.stringify(await marks(jf2)));
  // page loaded with furigana already on
  await h.setSettings("furigana", { autoStart: true });
  await ja.reload();
  await ja.waitForSelector("#ja2 ruby.fl-r", { timeout: 20000 });
  jm = await until(async () => {
    const m = await marks(jf2);
    return m.length === 1 && m[0].t === "読ん" && !m[0].r ? m : null;
  }, 10000);
  h.check("vocab+furigana: matched on a page furiganated before the scan", !!jm, JSON.stringify(await marks(jf2)));
  const pageText = await jf2.evaluate(() => {
    const w = document.createTreeWalker(document.querySelector("#ja2"), NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement.closest("rt,rp") ? 2 : 1) });
    let s = "";
    for (let t = w.nextNode(); t; t = w.nextNode()) s += t.data;
    return s;
  });
  h.check("vocab+furigana: visible text intact", pageText === "昨日、友達と本を読んだ。読書は楽しい。", pageText);
  await h.setSettings("furigana", { autoStart: false });
  const jsee = await until(async () => (await sightings("ja:読む")).find((s) => s.url === h.urlA("/v-ja2")));
  h.check("vocab: Japanese sighting with sentence", jsee?.sentence === "昨日、友達と本を読んだ。" && jsee.title === "二ページ目", JSON.stringify(jsee));
  await ja.close();

  // ---------- 8. notebook page ----------
  const nb = await h.ctx.newPage();
  await nb.goto(`chrome-extension://${h.extId}/modules/vocab/notebook.html`);
  const words = await until(async () => {
    const w = await nb.evaluate(() => [...document.querySelectorAll(".item .word")].map((e) => e.textContent));
    return w.length >= 4 ? w : null;
  });
  h.check("vocab: notebook lists the words", ["fox", "take off", "lazy", "読む"].every((w) => words?.includes(w)), JSON.stringify(words));
  await nb.fill("#q", "読");
  await nb.waitForTimeout(400);
  const found = await nb.evaluate(() => [...document.querySelectorAll(".item .word")].map((e) => e.textContent));
  h.check("vocab: notebook search", JSON.stringify(found) === '["読む"]', JSON.stringify(found));
  await nb.fill("#q", "");
  await nb.evaluate(() => document.querySelector('[data-f="status"] [data-v="learning"]').click());
  await nb.waitForTimeout(200);
  const learning = await nb.evaluate(() => [...document.querySelectorAll(".item .word")].map((e) => e.textContent));
  h.check("vocab: notebook status filter", JSON.stringify(learning) === '["fox"]', JSON.stringify(learning));
  const sightN = await nb.evaluate(() => document.querySelectorAll('.item[data-id="en:fox"] .sight').length);
  h.check("vocab: notebook shows sightings of a word", sightN >= 3, String(sightN));
  try {
    const [dl] = await Promise.all([nb.waitForEvent("download", { timeout: 5000 }), nb.click("#csv")]);
    const csv = await new Promise(async (ok, bad) => {
      const s = await dl.createReadStream();
      let t = "";
      s.on("data", (c) => (t += c));
      s.on("end", () => ok(t));
      s.on("error", bad);
    });
    const line = csv.split("\n").find((l) => l.startsWith("fox,"));
    h.check(
      "vocab: CSV export (Anki header, front/back/reading/sentence/source)",
      csv.includes("#columns:Front,Back,Reading,Sentence,Source,Tags") && line?.includes(h.urlA("/v-en")) && line.includes("lens-hub::learning") && line.includes("quick brown fox"),
      line,
    );
  } catch (e) {
    h.check("vocab: CSV export", false, String(e));
  }
  // delete from the notebook → gone from the store and from the page
  await nb.evaluate(() => document.querySelector('[data-f="status"] [data-v="learning"]').click());
  nb.once("dialog", (d) => d.accept());
  await nb.evaluate(() => document.querySelector('.item[data-id="en:lazy"] [data-act="delete"]').click());
  const gone = await until(async () => ((await item("en:lazy")) == null ? true : null));
  const lazyMarks = await until(async () => (!(await texts(top)).includes("lazy") ? true : null));
  h.check("vocab: delete from notebook removes item + its marks", gone && lazyMarks);
  await nb.close();

  // ---------- 9. options tab ----------
  const op = await h.ctx.newPage();
  await op.goto(`chrome-extension://${h.extId}/options.html#vocab`);
  const cards = await until(async () => {
    const c = await op.evaluate(() => [...document.querySelectorAll("#panel-vocab .card h2")].map((e) => e.textContent));
    return c.length >= 4 ? c : null;
  });
  h.check("vocab: options tab renders (marking, annotation, AnkiConnect)", cards?.includes("Đánh dấu trên trang") && cards.includes("AnkiConnect"), JSON.stringify(cards));
  await op.evaluate(() => document.querySelector('#panel-vocab [data-key="markLangs"] input[data-v="zh"]').click());
  const langsSaved = await until(async () => {
    const s = await h.sw.evaluate(async () => (await chrome.storage.sync.get("m:vocab"))["m:vocab"]);
    return s?.markLangs && !s.markLangs.includes("zh") && s.markLangs.includes("ja") ? s.markLangs : null;
  });
  h.check("vocab: options save marked languages", !!langsSaved, JSON.stringify(langsSaved));
  await op.evaluate(() => document.querySelector('#panel-vocab [data-act="anki-test"]').click());
  const ankiMsg = await until(async () => {
    const t = await op.evaluate(() => document.querySelector('#panel-vocab [data-anki="status"]').textContent);
    return /^(OK|Lỗi)/.test(t) ? t : null;
  }, 10000);
  h.check("vocab: AnkiConnect health check reports a result (no Anki here → error text)", !!ankiMsg, ankiMsg);
  await h.setSettings("vocab", { markLangs: ["ja", "en", "zh", "ko", "vi", "other"] });
  await op.close();

  // ---------- 10. module switch ----------
  await h.setSettings("vocab", { enabled: false });
  const off = await until(async () => ((await marks(top)).length === 0 ? true : null));
  await h.setSettings("vocab", { enabled: true });
  const back = await until(async () => ((await texts(top)).includes("fox") ? true : null));
  h.check("vocab: module off removes marks, on brings them back", off && back);

  // restore
  await h.setSettings("vocab", { annotateStatuses: ["new", "learning"] });
  for (const id of ["mazii", "translate", "capture", "highlight"]) await h.setSettings(id, { enabled: true });
  await h.setSettings("ipa", { online: true });
  await pg.close();
  await ext.close();
}
