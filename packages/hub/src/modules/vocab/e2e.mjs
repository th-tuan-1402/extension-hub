// Vocab module E2E: save from the popup, marks after reload, English inflection + phrase, Japanese
// lemma matched in an inflected form with furigana off / on / toggled, annotations of notebook words
// by status (drawn by the annotate module's layers with the notebook filter),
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
  await h.setSettings("annotate", { autoStart: false }); // annotations only where a step turns them on
  await h.setSettings("vocab", { enabled: true, sightScope: "all" }); // sections 1–11 test sightings on any page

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

  // ---------- 3. annotations of notebook words come from the annotate module (IPA layer, notebook filter) ----------
  await h.setSettings("annotate", { layers: { "en.ipa": { statuses: ["learning"] } } });
  await (await h.menuButton(pg, "annotate:toggle")).evaluate((b) => b.click()); // annotations on for this tab
  await pg.keyboard.press("Escape");
  await pg.waitForTimeout(1500);
  const ipaRts = () => top.evaluate(() => [...document.querySelectorAll('rt[data-l="en.ipa"]')].map((r) => [r.closest("ruby").querySelector("furi-b").textContent, r.textContent]));
  let mk = await marks(top);
  let rts = await ipaRts();
  h.check("vocab+annotate: status “new” not annotated when the IPA layer wants only “learning”", mk.length === 2 && mk.every((m) => m.s === "new") && rts.length === 0, JSON.stringify({ mk, rts }));
  await selectAndRelease(top, "#en", "fox");
  await until(() => vocabSection(top));
  await popupClick(top, '[data-st="learning"]');
  const sec2 = await until(async () => ((await vocabSection(top))?.pressed === "learning" ? vocabSection(top) : null));
  await pg.keyboard.press("Escape");
  mk = await until(async () => {
    const m = await marks(top);
    return m.length === 2 && m.every((x) => x.s === "learning") ? m : null;
  });
  rts = await until(async () => {
    const r = await ipaRts();
    return r.length >= 2 ? r : null;
  }, 8000);
  const foxIpa = (fox?.ipa ?? "").replace(/\//g, "");
  h.check(
    "vocab+annotate: status → Đang học from the popup; learning words (fox, foxes) get IPA from the annotate layer, nothing else",
    sec2 && mk && rts?.length === 2 && rts.some(([w, ipa]) => w === "fox" && ipa === foxIpa) && rts.some(([w]) => w === "foxes"),
    JSON.stringify({ rts, foxIpa }),
  );
  const own = await top.evaluate(() => [...document.querySelectorAll("lhv-m")].some((m) => m.dataset.r || m.dataset.x || getComputedStyle(m, "::after").content !== "none"));
  h.check("vocab: the marker draws no annotation of its own", !own);
  h.check("vocab: status saved", (await item("en:fox"))?.status === "learning");
  await (await h.menuButton(pg, "annotate:toggle")).evaluate((b) => b.click()); // off again for the next steps
  await pg.keyboard.press("Escape");
  await h.setSettings("annotate", { layers: {} });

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
    "vocab: inflected form 読んだ matched by lemma (annotations off), 読書 not; no reading drawn by the marker",
    jm?.length === 1 && jm[0].t === "読ん" && !jm[0].r && !jm[0].before,
    JSON.stringify(jm),
  );
  // reading layer limited to notebook words: only 読ん gets furigana (menu "Chú thích trên tab này")
  await h.setSettings("annotate", { layers: { "ja.reading": { notebook: true, statuses: ["new", "learning"] } } });
  await (await h.menuButton(ja, "annotate:toggle")).evaluate((b) => b.click());
  await ja.keyboard.press("Escape");
  await ja.waitForSelector("#ja2 ruby.fl-r", { timeout: 20000 });
  const rubyList = () => jf2.evaluate(() => [...document.querySelectorAll("#ja2 ruby.fl-r")].map((r) => `${r.querySelector("furi-b").textContent}(${r.querySelector("rt").textContent})`));
  const only = await until(async () => {
    const r = await rubyList();
    return r.length === 1 ? r : null;
  }, 6000);
  h.check("vocab+annotate: reading layer “only notebook words” → furigana on the saved word only", JSON.stringify(only) === '["読(よ)"]', JSON.stringify(only ?? (await rubyList())));
  // every word again (filter off): mark kept, furigana inside / around the mark
  await h.setSettings("annotate", { layers: {} });
  await until(async () => ((await rubyList()).length > 3 ? true : null), 8000);
  jm = await until(async () => {
    const m = await marks(jf2);
    return m.length === 1 && m[0].t === "読ん" && !m[0].r ? m : null;
  }, 8000);
  const rubyInside = await jf2.evaluate(() => !!document.querySelector("lhv-m ruby.fl-r, lhv-m furi-w, furi-w lhv-m"));
  h.check("vocab+furigana: furigana on → still marked, furigana inside / around the mark, no double reading", !!jm && rubyInside, JSON.stringify({ jm: jm ?? (await marks(jf2)), rubyInside }));
  // furigana off again
  await (await h.menuButton(ja, "annotate:toggle")).evaluate((b) => b.click());
  await ja.keyboard.press("Escape");
  jm = await until(async () => {
    const m = await marks(jf2);
    const ruby = await jf2.evaluate(() => document.querySelectorAll("ruby.fl-r").length);
    return ruby === 0 && m.length === 1 && m[0].t === "読ん" && !m[0].r ? m : null;
  }, 8000);
  h.check("vocab+furigana: furigana off → mark restored on plain text", !!jm, JSON.stringify(await marks(jf2)));
  // page loaded with furigana already on
  await h.setSettings("annotate", { autoStart: true });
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
  await h.setSettings("annotate", { autoStart: false });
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

  // ---------- 10. built into the hub: always on (a saved enabled:false of an older version is ignored) ----------
  await h.setSettings("vocab", { enabled: false });
  await top.waitForTimeout(800);
  const kept = (await texts(top)).includes("fox");
  await h.setSettings("vocab", { enabled: true });
  h.check("vocab: always on — a saved enabled:false leaves the marks", kept);

  // ---------- 11. auto-collection by URL rules ----------
  await collectSuite(h, { store, item, sightings, ext });

  // restore
  await h.setSettings("annotate", { autoStart: true, layers: {} });
  for (const id of ["mazii", "translate", "capture", "highlight"]) await h.setSettings(id, { enabled: true });
  await h.setSettings("ipa", { online: true });
  await pg.close();
  await ext.close();
}

// ---------------- auto-collection by URL rules ----------------

const RULE_PAGE = (title) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head>
<body style="font-size:20px;padding:120px 40px;max-width:900px">
<p id="en">The economy shows remarkable resilience despite the turbulent markets.</p>
<p id="ja" lang="ja">私は毎日経済の勉強をしています。複雑な問題を解決した。</p></body></html>`;
const AUTO_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Auto page</title></head>
<body style="font-size:20px;padding:120px 40px"><p>The scholarly treatise examines ephemeral phenomena carefully.</p></body></html>`;
const OTHER_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Other</title></head>
<body style="font-size:20px;padding:120px 40px"><p>A turbulent and ephemeral treatise about obscure phenomena.</p></body></html>`;

const newRows = (pg) =>
  pg.evaluate(() => {
    const p = document.querySelector("lens-hub-vocab-panel")?.shadowRoot?.querySelector(".p");
    if (!p || p.hidden) return null;
    return [...p.querySelectorAll(".cand")].map((c) => ({ id: c.dataset.id, item: c.dataset.item, t: c.querySelector(".t").textContent, lang: c.dataset.lang }));
  });
/** Run `body` (a function source taking (root, a)) against the panel's shadow root. */
const panelDo = (pg, body, arg) => pg.evaluate(([f, a]) => new Function("root", "a", f)(document.querySelector("lens-hub-vocab-panel").shadowRoot, a), [body, arg]);

async function collectSuite(h, { store, item, sightings, ext }) {
  const until = async (fn, ms = 15000, step = 200) => {
    const end = Date.now() + ms;
    let v;
    while (Date.now() < end) {
      v = await fn().catch(() => null);
      if (v) return v;
      await new Promise((r) => setTimeout(r, step));
    }
    return v;
  };
  h.route("/c-page/news", RULE_PAGE("Rule page"));
  h.route("/c-page/second", RULE_PAGE("Rule page 2"));
  h.route("/c-auto/x", AUTO_PAGE);
  h.route("/c-other", OTHER_PAGE);
  const rules = [
    { id: "r1", name: "Kinh tế", enabled: true, pattern: "/c-page/", flags: "i", tags: ["kinh-te"], langs: [], mode: "suggest", status: "learning", maxPerPage: 50, minLen: 4 },
    { id: "r2", name: "Tự động", enabled: true, pattern: "/c-auto/", flags: "i", tags: ["tu-dong"], langs: [], mode: "auto", status: "new", maxPerPage: 2, minLen: 4 },
  ];
  await h.setSettings("vocab", { rules, collectLangs: ["ja", "en"], jaLevel: 3 });
  // a word already known: never suggested, only tagged
  await ext.evaluate(() =>
    chrome.runtime.sendMessage({ hub: "call", mod: "vocab", method: "save", payload: { query: { text: "resilience", surface: "resilience", lang: "en" }, status: "known" } }),
  );

  // ---- suggest mode ----
  const pg = await h.ctx.newPage();
  await pg.goto(h.urlA("/c-page/news"));
  await pg.waitForTimeout(800);
  await (await h.menuButton(pg, "vocab:newWords")).evaluate((b) => b.click());
  const want = ["remarkable", "turbulent", "経済", "複雑", "解決"];
  let rows = await until(async () => {
    await panelDo(pg, `root.querySelector('[data-tab="new"]').click()`);
    await pg.waitForTimeout(150);
    const r = await newRows(pg);
    return r && want.every((w) => r.some((x) => x.t === w)) ? r : null;
  });
  const texts = rows?.map((r) => r.t) ?? (await newRows(pg))?.map((r) => r.t);
  h.check("vocab collect: suggest mode lists new words (en + ja) in panel “Từ mới”", !!rows, JSON.stringify(texts));
  h.check(
    "vocab collect: known word and common / easy words excluded (resilience, the, shows, 毎日, 勉強, 問題, 私)",
    !!texts && !["resilience", "the", "shows", "show", "毎日", "勉強", "問題", "私", "する"].some((w) => texts.includes(w)),
    JSON.stringify(texts),
  );
  const res = await until(async () => ((await item("en:resilience"))?.tags?.includes("kinh-te") ? item("en:resilience") : null));
  h.check("vocab collect: word already in the notebook gets the rule tag (status kept)", res?.status === "known", JSON.stringify(res));
  const jaOnly = await panelDo(pg, `root.querySelector('.bar [data-lang="ja"]').click(); return [...root.querySelectorAll(".cand")].map((c) => c.dataset.lang);`);
  await panelDo(pg, `root.querySelector('.bar [data-lang="ja"]').click()`);
  h.check("vocab collect: panel language filter", jaOnly?.length >= 3 && jaOnly.every((l) => l === "ja"), JSON.stringify(jaOnly));

  // add selected → items with the rule's tags / status / source
  await panelDo(pg, `for (const id of a) root.querySelector('.cand[data-item="' + id + '"] input').click(); root.querySelector('[data-act="add"]').click();`, ["en:turbulent", "ja:経済"]);
  const added = await until(async () => {
    const a = await item("en:turbulent");
    const b = await item("ja:経済");
    return a && b ? [a, b] : null;
  });
  h.check(
    "vocab collect: “Thêm đã chọn” adds items with rule tags + status + source",
    added?.every((x) => x.tags?.includes("kinh-te") && x.rules?.includes("r1") && x.status === "learning" && x.url === h.urlA("/c-page/news")) && added[0].sentence?.includes("turbulent"),
    JSON.stringify(added),
  );
  rows = await until(async () => {
    const r = await newRows(pg);
    return r && !r.some((x) => x.item === "en:turbulent") ? r : null;
  }, 5000);
  h.check("vocab collect: added words leave the suggestion list", !!rows, JSON.stringify(rows?.map((r) => r.t)));

  // ignore → never suggested again (also after reload)
  await panelDo(pg, `root.querySelector('.cand[data-item="en:remarkable"] input').click(); root.querySelector('[data-act="ignore"]').click();`);
  const ign = await until(async () => (await store("get", { collection: "vocab.ignored", id: "en:remarkable" })) ?? null, 5000);
  await pg.reload();
  await pg.waitForTimeout(2500);
  await (await h.menuButton(pg, "vocab:newWords")).evaluate((b) => b.click());
  rows = await until(async () => {
    const r = await newRows(pg);
    return r?.length ? r : null;
  }, 8000);
  h.check(
    "vocab collect: “Bỏ qua” remembers the word (not suggested after reload)",
    ign?.syncExclude === true && rows && !rows.some((x) => x.item === "en:remarkable") && rows.some((x) => x.item === "ja:複雑"),
    JSON.stringify({ ign, rows: rows?.map((r) => r.t) }),
  );
  await pg.close();

  // ---- language setting excludes a language ----
  await h.setSettings("vocab", { collectLangs: ["en"] });
  const p2 = await h.ctx.newPage();
  await p2.goto(h.urlA("/c-page/second"));
  const c2 = await until(async () => {
    const l = await store("list", { collection: "vocab.candidates", key: h.urlA("/c-page/second") });
    return l?.length ? l : null;
  });
  h.check(
    "vocab collect: “Ngôn ngữ cần thu thập” = en → no Japanese candidates",
    c2?.length && c2.every((c) => c.lang === "en") && c2.some((c) => c.text === "economy"),
    JSON.stringify(c2?.map((c) => c.text)),
  );
  await p2.close();
  await h.setSettings("vocab", { collectLangs: ["ja", "en"] });

  // ---- auto mode ----
  const p3 = await h.ctx.newPage();
  await p3.goto(h.urlA("/c-auto/x"));
  const autoItems = await until(async () => {
    const l = (await store("list", { collection: "vocab.items" })).filter((i) => i.tags?.includes("tu-dong"));
    return l.length >= 2 ? l : null;
  });
  await p3.waitForTimeout(1500);
  const autoAll = (await store("list", { collection: "vocab.items" })).filter((i) => i.tags?.includes("tu-dong"));
  const s3 = autoItems ? await until(async () => (await sightings(autoItems[0].id)).find((s) => s.url === h.urlA("/c-auto/x"))) : null;
  h.check(
    "vocab collect: auto mode adds up to maxPerPage words with tags, rule, sighting (url/title/sentence)",
    autoAll.length === 2 && autoAll.every((i) => i.status === "new" && i.rules?.includes("r2")) && s3?.title === "Auto page" && s3.sentence.includes("treatise"),
    JSON.stringify({ items: autoAll.map((i) => i.text), s3 }),
  );
  const toast = await until(() => p3.evaluate(() => document.querySelector("lens-hub-vocab-toast")?.textContent ?? null), 5000);
  h.check("vocab collect: toast “Đã thêm N từ (thẻ …)” with undo", /Đã thêm 2 từ \(thẻ tu-dong\)/.test(toast ?? "") && toast.includes("Hoàn tác"), toast);
  await p3.evaluate(() => document.querySelector('lens-hub-vocab-toast [data-act="undo"]').click());
  const undone = await until(async () => ((await store("list", { collection: "vocab.items" })).filter((i) => i.tags?.includes("tu-dong")).length === 0 ? true : null), 5000);
  h.check("vocab collect: undo removes the auto-added words", !!undone);
  await p3.close();

  // ---- non-matching page: nothing ----
  const before = (await store("list", { collection: "vocab.items" })).length;
  const p4 = await h.ctx.newPage();
  await p4.goto(h.urlA("/c-other"));
  await p4.waitForTimeout(4000);
  const c4 = await store("list", { collection: "vocab.candidates", key: h.urlA("/c-other") });
  const after = (await store("list", { collection: "vocab.items" })).length;
  h.check("vocab collect: a page no rule matches collects nothing", c4.length === 0 && after === before, JSON.stringify({ c4: c4.length, before, after }));
  await p4.close();

  // ---- notebook: rule tag + "nguồn: luật" filters ----
  const nb = await h.ctx.newPage();
  await nb.goto(`chrome-extension://${h.extId}/modules/vocab/notebook.html`);
  await until(async () => nb.evaluate(() => !!document.querySelector('[data-f="rule"] [data-v="r1"]')), 5000);
  await nb.evaluate(() => document.querySelector('[data-f="rule"] [data-v="r1"]').click());
  await nb.waitForTimeout(200);
  const byRule = await nb.evaluate(() => [...document.querySelectorAll(".item .word")].map((e) => e.textContent).sort((a, b) => Number(a > b) - Number(a < b)));
  const ruleLabel = await nb.evaluate(() => document.querySelector('[data-f="rule"] [data-v="r1"]').textContent);
  await nb.evaluate(() => document.querySelector('[data-f="rule"] [data-v="r1"]').click());
  await nb.evaluate(() => document.querySelector('[data-f="tag"] [data-v="kinh-te"]').click());
  await nb.waitForTimeout(200);
  const byTag = await nb.evaluate(() => [...document.querySelectorAll(".item .word")].map((e) => e.textContent).sort((a, b) => Number(a > b) - Number(a < b)));
  h.check(
    "vocab collect: notebook filters “nguồn: luật …” and rule tag",
    JSON.stringify(byRule) === JSON.stringify(["turbulent", "経済"].sort((a, b) => Number(a > b) - Number(a < b))) && ruleLabel.includes("luật Kinh tế") && JSON.stringify(byTag) === JSON.stringify(["resilience", "turbulent", "経済"].sort((a, b) => Number(a > b) - Number(a < b))),
    JSON.stringify({ byRule, ruleLabel, byTag }),
  );
  await nb.close();

  // ---- sightings scope "rules" (default): only pages a rule matches; old ones pruned ----
  const vcall = (method, payload) => ext.evaluate(([m, p]) => chrome.runtime.sendMessage({ hub: "call", mod: "vocab", method: m, payload: p }).then((r) => r.result ?? r.error), [method, payload]);
  await h.setSettings("vocab", { sightScope: "rules" });
  const dry = await vcall("pruneSightings", { dryRun: true });
  const pruned = await vcall("pruneSightings", {});
  const fox = await item("en:fox");
  const foxSis = await sightings("en:fox");
  const turbSis = await sightings("en:turbulent");
  h.check(
    "vocab sightings: prune removes pages outside the rules, keeps the page a word was saved from",
    dry.count > 0 && pruned.count === dry.count && foxSis.length >= 1 && foxSis.every((s) => s.url === fox.url) && !turbSis.some((s) => s.url === h.urlA("/c-other")),
    JSON.stringify({ dry, pruned, fox: foxSis.map((s) => s.url), turb: turbSis.map((s) => s.url) }),
  );
  const p6 = await h.ctx.newPage();
  await p6.goto(h.urlA("/c-other")); // "turbulent" on a page no rule matches
  await p6.waitForTimeout(3000);
  const offRule = (await sightings("en:turbulent")).filter((s) => s.url === h.urlA("/c-other")).length;
  await p6.goto(h.urlA("/c-page/second"));
  const onRule = await until(async () => (await sightings("en:turbulent")).find((s) => s.url === h.urlA("/c-page/second")) ?? null, 8000);
  h.check("vocab sightings: scope “chỉ trang khớp luật” — not recorded outside the rules, recorded on a rule page", offRule === 0 && !!onRule, JSON.stringify({ offRule, onRule: !!onRule }));
  await p6.close();

  // ---- notebook: selection + bulk actions (status, tags, translate, delete) ----
  await vcall("save", { query: { text: "zebra", surface: "zebra", lang: "en" }, status: "new" });
  await vcall("update", { id: "en:fox", patch: { ipa: "" } });
  const nb3 = await h.ctx.newPage();
  await nb3.goto(`chrome-extension://${h.extId}/modules/vocab/notebook.html`);
  await until(async () => nb3.evaluate(() => !!document.querySelector('.item[data-id="en:zebra"] input.pick')), 6000);
  await nb3.click('.item[data-id="en:fox"] input.pick');
  await nb3.click('.item[data-id="en:zebra"] input.pick');
  const bar = await nb3.evaluate(() => document.querySelector("#bulk [data-sel]")?.textContent);
  await nb3.selectOption('#bulk [data-act="bulk-status"]', "known");
  const stOk = await until(async () => ((await item("en:fox"))?.status === "known" && (await item("en:zebra"))?.status === "known" ? true : null), 6000);
  nb3.once("dialog", (d) => d.accept("e2e-bulk, #hai"));
  await nb3.click('#bulk [data-act="bulk-tags"]');
  const tagOk = await until(async () => {
    const [a, b] = [await item("en:fox"), await item("en:zebra")];
    return ["e2e-bulk", "hai"].every((t) => a?.tags?.includes(t) && b?.tags?.includes(t)) ? true : null;
  }, 6000);
  await until(async () => nb3.evaluate(() => !document.querySelector('#bulk [data-act="bulk-translate"]')?.disabled), 6000);
  await nb3.click('#bulk [data-act="bulk-translate"]');
  const ipaOk = await until(async () => ((await item("en:fox"))?.ipa ? (await item("en:fox")).ipa : null), 15000);
  h.check(
    "vocab notebook bulk: select 2 → status, tags (prompt), translate refills reading (offline IPA)",
    bar === "Đã chọn 2" && !!stOk && !!tagOk && /f/.test(ipaOk ?? ""),
    JSON.stringify({ bar, stOk, tagOk, ipaOk }),
  );
  await until(async () => nb3.evaluate(() => !document.querySelector('#bulk [data-act="bulk-delete"]')?.disabled), 15000);
  await nb3.click('.item[data-id="en:fox"] input.pick'); // keep fox
  nb3.once("dialog", (d) => d.accept());
  await nb3.click('#bulk [data-act="bulk-delete"]');
  const delOk = await until(async () => ((await item("en:zebra")) == null ? true : null), 8000);
  const foxLeft = !!(await item("en:fox"));
  const selAfter = await until(async () => nb3.evaluate(() => (document.querySelector('.item[data-id="en:zebra"]') ? null : document.querySelector("#bulk [data-sel]")?.textContent ?? "none")), 6000);
  h.check("vocab notebook bulk: delete the selection only, list + selection updated", !!delOk && foxLeft && selAfter === "none", JSON.stringify({ delOk, foxLeft, selAfter }));

  // ---- notebook: dashboard ----
  const nItems = (await store("list", { collection: "vocab.items" })).length;
  await nb3.click("#v-dash");
  const dash = await until(
    async () =>
      nb3.evaluate(() => {
        const t = document.querySelector('#dash [data-kpi="total"] .t-value')?.textContent;
        if (!t) return null;
        return {
          total: t,
          listHidden: document.getElementById("list").hidden,
          weekly: document.querySelectorAll('#dash [data-chart="weekly"] .col').length,
          lastWeekBar: document.querySelector('#dash [data-chart="weekly"] .col:last-child .cbar')?.style.height,
          status: document.querySelectorAll('#dash [data-chart="status"] .segp').length,
          langs: [...document.querySelectorAll('#dash [data-chart="langs"] .hrow')].map((r) => r.dataset.v),
          tip: document.querySelector('#dash [data-chart="langs"] .hrow')?.dataset.tip,
          top: document.querySelectorAll('#dash [data-chart="topSeen"] li').length,
        };
      }),
    6000,
  );
  h.check(
    "vocab dashboard: tiles, weekly columns, status bar, languages, most seen",
    dash?.total === String(nItems) && dash.listHidden && dash.weekly === 12 && dash.lastWeekBar !== "0%" && dash.status >= 2 && dash.langs.includes("ja") && dash.langs.includes("en") && /từ/.test(dash.tip) && dash.top >= 1,
    JSON.stringify({ nItems, dash }),
  );
  await nb3.click('#dash [data-chart="langs"] .hrow[data-v="ja"]');
  const jaList = await until(async () =>
    nb3.evaluate(() => {
      if (document.getElementById("list").hidden) return null;
      const ids = [...document.querySelectorAll("#list .item")].map((e) => e.dataset.id);
      return ids.length ? ids : null;
    }),
  );
  h.check("vocab dashboard: clicking a language bar filters the list", !!jaList && jaList.every((id) => id.startsWith("ja:")), JSON.stringify(jaList));
  await nb3.close();

  // ---- options: rules editor, invalid regex, "Thử URL" ----
  const op = await h.ctx.newPage();
  await op.goto(`chrome-extension://${h.extId}/options.html#vocab`);
  await until(async () => op.evaluate(() => document.querySelectorAll("#panel-vocab fieldset.rule").length === 2), 8000);
  await op.evaluate(() => document.querySelector('#panel-vocab [data-act="add-rule"]').click());
  const errText = await op.evaluate(() => {
    const f = [...document.querySelectorAll("#panel-vocab fieldset.rule")].at(-1);
    const inp = f.querySelector('textarea[data-field="patterns"]');
    inp.value = "(abc";
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.dispatchEvent(new Event("change", { bubbles: true }));
    return f.querySelector("[data-err]").textContent;
  });
  h.check("vocab collect: options show an error for an invalid regex", /Regex lỗi/.test(errText), errText);
  const tried = await op.evaluate((u) => {
    const inp = document.querySelector('#panel-vocab [data-try="url"]');
    inp.value = u;
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    return document.querySelector('#panel-vocab [data-try="result"]').textContent;
  }, h.urlA("/c-page/news"));
  h.check("vocab collect: “Thử URL” lists matching rules and skips the broken one", tried.includes("Khớp: Kinh tế") && !tried.includes("Tự động") && tried.includes("Bỏ qua luật lỗi"), tried);
  const savedRules = await until(async () => {
    const s = await h.sw.evaluate(async () => (await chrome.storage.sync.get("m:vocab"))["m:vocab"]);
    return s?.rules?.length === 3 && s.rules.at(-1).patterns?.[0] === "(abc" ? s.rules : null;
  }, 5000);
  h.check("vocab collect: rules editor saves (invalid rule kept)", !!savedRules, JSON.stringify(savedRules?.map((r) => r.patterns)));

  // ---- several URL patterns + exclusion list on one rule (old single `pattern` shown as line 1) ----
  const multi = await op.evaluate(async ({ other, skip }) => {
    const f = document.querySelector("#panel-vocab fieldset.rule");
    const pat = f.querySelector('textarea[data-field="patterns"]');
    const exc = f.querySelector('textarea[data-field="excludes"]');
    const before = pat.value;
    const set = (el, v) => {
      el.value = v;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };
    set(pat, "/c-page/\n\n/c-other/");
    set(exc, "/c-page/skip");
    const tryIn = document.querySelector('#panel-vocab [data-try="url"]');
    const out = document.querySelector('#panel-vocab [data-try="result"]');
    const probe = (u) => (set(tryIn, u), out.textContent);
    return { before, other: probe(other), skip: probe(skip) };
  }, { other: h.urlA("/c-other/a"), skip: h.urlA("/c-page/skip") });
  h.check(
    "vocab collect: one rule, several URL patterns + exclusions (“Thử URL” shows the excluded rule)",
    multi.before === "/c-page/" && multi.other.startsWith("Khớp: Kinh tế") && multi.skip.includes("Bị loại trừ: Kinh tế") && !multi.skip.startsWith("Khớp: Kinh tế"),
    JSON.stringify(multi),
  );
  const savedMulti = await until(async () => {
    const s = await h.sw.evaluate(async () => (await chrome.storage.sync.get("m:vocab"))["m:vocab"]);
    const r = s?.rules?.[0];
    return r?.patterns?.length === 2 && r.excludes?.[0] === "/c-page/skip" && !("pattern" in r) ? r : null;
  }, 5000);
  h.check("vocab collect: patterns / excludes saved as lists (old field dropped)", !!savedMulti, JSON.stringify(savedMulti));
  const pg5 = await h.ctx.newPage();
  await pg5.goto(h.urlA("/c-page/news"));
  await pg5.waitForTimeout(3000);
  const stillOk = await pg5.evaluate(() => !!document.querySelector("lens-hub-fab"));
  h.check("vocab collect: an invalid rule never breaks pages", stillOk);
  await pg5.close();
  await op.close();
  await h.setSettings("vocab", { rules: [] });
}
