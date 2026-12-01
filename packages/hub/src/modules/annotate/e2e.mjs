// Annotate engine E2E: language per block (lang attribute, Chrome detector, mixed scripts), several
// layers on one page (Japanese readings + English IPA for notebook words only), two layers over /
// under on one word, a third as hover tip, Hán Việt through a mocked Mazii (not configured → nothing,
// configured → shown + cached), copy gives the original text, hover-only, settings migration.
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Mixed</title></head>
<body style="font-size:24px;padding:40px 40px 200px">
<p id="ja">私は毎日学校で日本語を勉強しています。</p>
<div lang="zh"><p id="zh">我们每天在学校学习汉语。</p></div>
<p id="zh2">这是一个很长的中文句子，我们正在学习如何使用这个工具来阅读网页上的内容。</p>
<p id="en">The quick brown fox jumps over the lazy dog.</p>
<p id="mix">The word <b id="mixja">勉強</b> means study.</p>
</body></html>`;

// Mazii kanji search mock: the harness can't read the POST body, so it answers every kanji of the page.
const KANJI = { 私: "TƯ", 毎: "MỖI", 日: "NHẬT", 学: "HỌC", 校: "GIÁO, HIỆU, HÀO", 本: "BẢN, BỔN", 語: "NGỮ, NGỨ", 勉: "MIỄN", 強: "CƯỜNG, CƯỠNG" };
const KANJI_JSON = JSON.stringify({ status: 200, results: Object.entries(KANJI).map(([kanji, mean]) => ({ kanji, mean, on: "", kun: "", level: ["N5"], detail: "" })), total: 9 });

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

// A Chinese page without any lang attribute: the long paragraph is detected, the short heading follows it.
const ZH_PAGE = `<!doctype html><meta charset="utf-8"><body style="font-size:24px;padding:40px">
<h1 id="h">中文学习</h1><p id="p">这是一个很长的中文句子，我们正在学习如何使用这个工具来阅读网页上的内容。</p></body>`;

export default async function (h) {
  let kanjiCalls = 0;
  h.route("/an", PAGE);
  h.route("/an-zh", ZH_PAGE);
  h.route("/an-mz/kanji", () => (kanjiCalls++, KANJI_JSON));

  for (const id of ["translate"]) await h.setSettings(id, { enabled: false });
  await h.setSettings("ipa", { online: false });
  await h.setSettings("mazii", { baseUrl: h.urlA(""), kanjiPath: "/an-mz/kanji" });

  const ext = await h.ctx.newPage();
  await ext.goto(`chrome-extension://${h.extId}/options.html#about`);
  const call = (mod, method, payload) =>
    ext.evaluate(([m, me, p]) => chrome.runtime.sendMessage({ hub: "call", mod: m, method: me, payload: p }).then((r) => (r.error ? { error: r.error } : r.result)), [mod, method, payload]);
  const raw = (k) => h.sw.evaluate(async (key) => (await chrome.storage.sync.get(key))[key] ?? null, k);
  // a notebook word: English IPA is limited to notebook words by default
  await call("store", "put", { collection: "vocab.items", record: { id: "en:fox", lang: "en", text: "fox", kind: "word", status: "new", forms: [], tags: [] } });

  const pg = await h.ctx.newPage();
  await pg.goto(h.urlA("/an"));
  await pg.waitForSelector("#ja ruby.fl-r", { timeout: 20000 });
  await pg.waitForTimeout(1500);
  const top = pg.mainFrame();
  const rubies = (sel, layer) =>
    top.evaluate(
      ([s, l]) =>
        [...document.querySelectorAll(`${s} rt.fl-rt${l ? `[data-l="${l}"]` : ""}`)].map((rt) => {
          const r = rt.closest("ruby");
          return `${r.querySelector("furi-b").textContent}(${rt.textContent})`;
        }),
      [sel, layer],
    );
  const visible = (sel) =>
    top.evaluate((s) => {
      const w = document.createTreeWalker(document.querySelector(s), NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement.closest("rt,rp") ? 2 : 1) });
      let out = "";
      for (let t = w.nextNode(); t; t = w.nextNode()) out += t.data;
      return out;
    }, sel);
  const selectAll = (sel) =>
    top.evaluate((s) => {
      const r = document.createRange();
      r.selectNodeContents(document.querySelector(s));
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      const text = getSelection().toString();
      getSelection().removeAllRanges();
      return text;
    }, sel);

  // ---- language per block ----
  const ja = await rubies("#ja", "ja.reading");
  h.check("annotate: Japanese block gets readings", ja.includes("学校(がっこう)") && ja.includes("勉強(べんきょう)"), ja.join(" "));
  const zh = await rubies("#zh");
  h.check("annotate: lang=\"zh\" block on the same page is NOT furiganated", zh.length === 0, zh.join(" "));
  const zh2 = await rubies("#zh2");
  h.check("annotate: Chinese block without lang attribute (Chrome language detector) not furiganated", zh2.length === 0, zh2.join(" "));
  const zpg = await h.ctx.newPage();
  await zpg.goto(h.urlA("/an-zh"));
  await zpg.waitForTimeout(2500);
  const zhPage = await zpg.evaluate(() => document.querySelectorAll("ruby.fl-r").length);
  h.check("annotate: Chinese page without lang attributes (heading + paragraph) not furiganated", zhPage === 0, String(zhPage));
  await zpg.close();
  const mixja = await rubies("#mix", "ja.reading");
  h.check("annotate: Japanese word inside an English paragraph still gets its reading", JSON.stringify(mixja) === '["勉強(べんきょう)"]', JSON.stringify(mixja));
  const en = await rubies("#en");
  h.check("annotate: English IPA only on notebook words by default (fox)", en.length === 1 && /^fox\(f[ɑɔ]ks\)$/.test(en[0]), JSON.stringify(en));
  h.check("annotate: text unchanged for the reader (readings excluded)", (await visible("#ja")) === "私は毎日学校で日本語を勉強しています。" && (await visible("#en")) === "The quick brown fox jumps over the lazy dog.");
  const copy1 = await selectAll("#ja");
  h.check("annotate: copy / selection of annotated text gives the original only", copy1 === "私は毎日学校で日本語を勉強しています。", JSON.stringify(copy1));

  // the notebook changes → the IPA layer follows (lazy saved as "new" → annotated live)
  await call("store", "put", { collection: "vocab.items", record: { id: "en:lazy", lang: "en", text: "lazy", kind: "word", status: "learning", forms: [], tags: [] } });
  const en2 = await until(async () => {
    const r = await rubies("#en");
    return r.length === 2 ? r : null;
  }, 10000);
  h.check("annotate: word added to the notebook gets IPA on the open page", en2?.some((x) => x.startsWith("lazy(")), JSON.stringify(en2 ?? (await rubies("#en"))));

  // ---- Hán Việt: Mazii not configured (no secret) → nothing, reason in options ----
  await h.setSettings("annotate", { layers: { "ja.hanviet": { on: true } } });
  await pg.waitForTimeout(2000);
  const hv0 = await rubies("#ja", "ja.hanviet");
  h.check("annotate: Hán Việt layer is a no-op while Mazii's secret header is not configured", hv0.length === 0 && kanjiCalls === 0, `${hv0.join(" ")} calls=${kanjiCalls}`);
  const opt = await h.ctx.newPage();
  await opt.goto(`chrome-extension://${h.extId}/options.html#annotate`);
  const reason = await until(() => opt.evaluate(() => document.querySelector('[data-layer="ja.hanviet"] [data-out="status"]')?.textContent || null), 6000);
  h.check("annotate options: the reason is shown on the Hán Việt layer", /x-no-encryption/.test(reason ?? ""), reason);
  const cards = await opt.evaluate(() => [...document.querySelectorAll("#panel-annotate .card[data-lang] h2")].map((e) => e.textContent));
  h.check("annotate options: one card per language", cards.includes("Tiếng Nhật") && cards.includes("Tiếng Anh"), JSON.stringify(cards));

  // ---- configured → two layers on one word: reading over, Hán Việt under ----
  await h.swOf("mazii").evaluate(async () => chrome.storage.local.set({ "s:mazii": { secret: "e2e" } }));
  await pg.reload();
  await pg.waitForSelector('#ja rt[data-l="ja.hanviet"]', { timeout: 15000 }).catch(() => {});
  const hv = await until(async () => {
    const r = await rubies("#ja", "ja.hanviet");
    return r.includes("勉強(MIỄN CƯỜNG)") ? r : null;
  }, 10000);
  h.check("annotate: Hán Việt via (mocked) Mazii, word = kanji readings joined", !!hv && hv.includes("学校(HỌC GIÁO)"), JSON.stringify(hv ?? (await rubies("#ja", "ja.hanviet"))));
  const layout = await top.evaluate(() => {
    const rt = [...document.querySelectorAll('#ja rt[data-l="ja.hanviet"]')].find((x) => x.textContent === "MIỄN CƯỜNG");
    const outer = rt?.parentElement;
    const inner = outer?.querySelector(":scope > ruby");
    const irt = inner?.querySelector(":scope > rt");
    return outer && inner && irt
      ? { outer: getComputedStyle(outer).rubyPosition, inner: getComputedStyle(inner).rubyPosition, irt: irt.textContent, il: irt.dataset.l, base: inner.querySelector("furi-b").textContent }
      : null;
  });
  h.check(
    "annotate: two layers on one word → nested ruby, reading over, Hán Việt under",
    layout?.base === "勉強" && layout.irt === "べんきょう" && layout.il === "ja.reading" && layout.inner === "over" && layout.outer === "under",
    JSON.stringify(layout),
  );
  const cached = (await until(async () => {
    const c = await h.swOf("mazii").evaluate(async () => (await chrome.storage.local.get("mazii:hanviet"))["mazii:hanviet"] ?? null);
    return c?.["勉"] ? c : null;
  }, 5000)) ?? {};
  h.check("annotate: Hán Việt cached per kanji on this device", cached["勉"] === "MIỄN" && cached["校"] === "GIÁO" && kanjiCalls >= 1, `calls=${kanjiCalls} ${JSON.stringify(cached).slice(0, 80)}`);
  const callsBefore = kanjiCalls;
  await pg.reload();
  await pg.waitForSelector('#ja rt[data-l="ja.hanviet"]', { timeout: 15000 }).catch(() => {});
  h.check("annotate: cached kanji are not fetched again", kanjiCalls === callsBefore, `${callsBefore} → ${kanjiCalls}`);
  const copy2 = await selectAll("#ja");
  h.check("annotate: copy with two layers still gives the original", copy2 === "私は毎日学校で日本語を勉強しています。", JSON.stringify(copy2));

  // ---- a third layer → hover tip ----
  await h.setSettings("annotate", { layers: { "ja.hanviet": { on: true }, "ja.romaji": { on: true } } });
  const tipOf = () => top.evaluate(() => [...document.querySelectorAll("#ja furi-b[data-tip]")].find((b) => b.textContent === "勉強")?.getAttribute("data-tip") ?? null);
  const tip = await until(tipOf, 10000);
  h.check("annotate: third layer (romaji) → hover tip on the word (勉強 → benkyou)", tip === "benkyou", tip);
  const box = await (await top.evaluateHandle(() => [...document.querySelectorAll("#ja furi-b[data-tip]")].find((b) => b.textContent === "勉強"))).asElement().boundingBox();
  await pg.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await pg.waitForTimeout(200);
  const after = await top.evaluate(() => {
    const b = [...document.querySelectorAll("#ja furi-b[data-tip]")].find((x) => x.matches(":hover"));
    return b ? getComputedStyle(b, "::after").content : null;
  });
  h.check("annotate: hover shows the tip", after === JSON.stringify("benkyou"), after);
  const rtCount = await top.evaluate(() => document.querySelectorAll('#ja rt[data-l="ja.romaji"]').length);
  h.check("annotate: the tip layer adds no ruby text", rtCount === 0, String(rtCount));
  const copy3 = await selectAll("#ja");
  h.check("annotate: copy with three layers still gives the original", copy3 === "私は毎日学校で日本語を勉強しています。", JSON.stringify(copy3));

  // ---- hover-only ----
  await h.setSettings("annotate", { layers: { "ja.reading": { hoverOnly: true } } });
  await pg.mouse.move(5, 5);
  const hidden = await until(async () => {
    const v = await top.evaluate(() => {
      const rt = document.querySelector('#ja rt[data-l="ja.reading"]');
      return rt ? getComputedStyle(rt).visibility : null;
    });
    return v === "hidden" ? v : null;
  }, 6000);
  h.check("annotate: hover-only layer hidden until the word is hovered", hidden === "hidden", hidden);
  await h.setSettings("annotate", { layers: {} });

  // ---- options preview shows every enabled layer ----
  await h.setSettings("annotate", { layers: { "ja.hanviet": { on: true } } });
  await opt.reload();
  const prev = await until(async () => {
    const r = await opt.evaluate(() => [...document.querySelectorAll('.preview [data-lang="ja"] rt')].map((x) => x.dataset.l));
    return r.includes("ja.hanviet") && r.includes("ja.reading") ? r : null;
  }, 10000);
  h.check("annotate options: preview shows all enabled layers", !!prev, JSON.stringify(prev));
  const prevEn = await opt.evaluate(() => document.querySelectorAll('.preview [data-lang="en"] rt[data-l="en.ipa"]').length);
  h.check("annotate options: preview ignores the notebook filter (IPA on every word)", prevEn >= 8, String(prevEn));
  await opt.close();
  await h.setSettings("annotate", { layers: {} });

  // ---- settings migration from the old m:furigana / m:vocab ----
  // what an older version left in sync storage; the migration runs at service-worker start (here: on request)
  await h.sw.evaluate(() =>
    chrome.storage.sync.set({
      "m:annotate": {},
      "m:furigana": { autoStart: false, hoverOnly: true, unselectable: false, maxEntries: 1234, mode: "katakana", colorEnabled: true },
      "m:vocab": { annotateStatuses: ["learning"], mark: true },
    }),
  );
  const moved = await call("annotate", "migrate", {});
  const mig = await raw("m:annotate");
  const fu = await raw("m:furigana");
  const vo = await raw("m:vocab");
  h.check(
    "annotate: legacy m:furigana switches migrated (autoStart, maxEntries, hoverOnly, unselectable)",
    moved === true && mig?.autoStart === false && mig.maxEntries === 1234 && mig.layers?.["ja.reading"]?.hoverOnly === true && mig.layers["ja.reading"].unselectable === false && mig.migrated === 1,
    JSON.stringify(mig),
  );
  h.check(
    "annotate: reading options → layer opts, legacy keys removed from m:furigana / m:vocab, vocab statuses → layer filters",
    fu && Object.keys(fu).length === 0 && mig?.layers?.["ja.reading"]?.opts?.mode === "katakana" && mig.layers["ja.reading"].opts.colorEnabled === true && vo?.mark === true && !("annotateStatuses" in vo) && JSON.stringify(mig?.layers?.["en.ipa"]?.statuses) === '["learning"]',
    JSON.stringify({ fu, vo }),
  );
  const again = await call("annotate", "migrate", {});
  const mig2 = await raw("m:annotate");
  h.check("annotate: migration is idempotent (second run moves nothing)", again === false && JSON.stringify(mig2) === JSON.stringify(mig), JSON.stringify(again));
  // a legacy key written later is not consumed (once only) — legacy m:furigana is the hub's own storage, even when
  // furigana runs as a satellite
  await h.sw.evaluate(async () => chrome.storage.sync.set({ "m:furigana": { ...(await chrome.storage.sync.get("m:furigana"))["m:furigana"], autoStart: true } }));
  await new Promise((r) => setTimeout(r, 500));
  h.check("annotate: migration runs once — later legacy writes are left alone", (await raw("m:annotate"))?.autoStart === false && (await raw("m:furigana"))?.autoStart === true);
  const pg2 = await h.ctx.newPage();
  await pg2.goto(h.urlA("/an"));
  await pg2.waitForTimeout(2500);
  const off = await pg2.evaluate(() => document.querySelectorAll("ruby.fl-r").length);
  h.check("annotate: migrated autoStart=false → a new page is not annotated", off === 0, String(off));
  await pg2.close();

  // ---- clean up ----
  await h.sw.evaluate(() => Promise.all([chrome.storage.sync.remove(["m:annotate", "m:furigana", "m:mazii", "m:vocab"]), chrome.storage.local.remove(["s:mazii", "mazii:hanviet"])]));
  // mazii in a satellite keeps its own (same keys there)
  await h.swOf("mazii").evaluate(() => Promise.all([chrome.storage.sync.remove("m:mazii"), chrome.storage.local.remove(["s:mazii", "mazii:hanviet"])]));
  await h.setSettings("translate", { enabled: true });
  await h.setSettings("ipa", { online: true });
  await pg.close();

  // ---- icons and UI text are left alone (annotations there break the layout) ----
  h.route(
    "/an-icons",
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><style>
      body{font-size:20px;padding:40px}
      .ico::before{content:"\\e900";font-family:"icomoon"}
      .hide{font-size:0} .hide::before{content:"*";font-size:16px}
      .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}
      .svgico::before{content:"";display:inline-block;width:16px;height:16px;background-image:linear-gradient(red,blue)}
    </style></head><body>
    <p id="body">Search the river near home.</p>
    <span id="mi" class="material-icons">search</span>
    <span id="ms" style="font-family:'Material Symbols Outlined'">home</span>
    <a id="pseudo" class="ico" href="#">search</a>
    <span id="hide" class="hide">close</span>
    <span id="sr" class="sr">search</span>
    <i id="ah" aria-hidden="true">home</i>
    <span class="nav-icon"><span id="inner">home</span></span>
    <a id="svgico" class="svgico" href="#">search</a>
    <button id="btn">Search</button>
    <div id="tab" role="tab">Home</div>
    </body></html>`,
  );
  await h.setSettings("ipa", { online: false });
  await h.setSettings("annotate", { layers: { "en.ipa": { on: true, notebook: false } } });
  const ip = await h.ctx.newPage();
  await ip.goto(h.urlA("/an-icons"));
  const ids = ["body", "mi", "ms", "pseudo", "hide", "sr", "ah", "inner", "svgico", "btn", "tab"];
  const ipaCount = () => ip.evaluate((list) => Object.fromEntries(list.map((id) => [id, document.getElementById(id).querySelectorAll('rt[data-l="en.ipa"]').length])), ids);
  const c1 = await until(async () => {
    const c = await ipaCount();
    return c.body > 0 ? c : null;
  }, 8000);
  await ip.waitForTimeout(800);
  const c1b = await ipaCount();
  const quiet = ids.filter((id) => id !== "body" && c1b[id] > 0);
  h.check("annotate: normal English text annotated, icon fonts / pseudo-element icons / hidden labels / aria-hidden / buttons / tabs left alone", !!c1 && quiet.length === 0, JSON.stringify(c1b));
  const texts = await ip.evaluate(() => ["mi", "ms", "pseudo", "btn"].map((id) => document.getElementById(id).textContent).join("|"));
  h.check("annotate: icon text unchanged", texts === "search|home|search|Search", texts);
  await h.setSettings("annotate", { layers: { "en.ipa": { on: true, notebook: false } }, skipControls: false });
  const c2 = await until(async () => {
    const c = await ipaCount();
    return c.btn > 0 && c.tab > 0 ? c : null;
  }, 6000);
  h.check("annotate: option off → buttons / tabs annotated again, icons still skipped", !!c2 && ["mi", "ms", "pseudo", "hide", "sr", "ah", "inner", "svgico"].every((id) => c2[id] === 0), JSON.stringify(c2 ?? (await ipaCount())));
  await h.setSettings("annotate", { layers: { "en.ipa": { on: true, notebook: false } }, skipControls: true });
  const c3 = await until(async () => {
    const c = await ipaCount();
    return c.btn === 0 && c.tab === 0 && c.body > 0 ? c : null;
  }, 6000);
  h.check("annotate: option back on → annotations removed from buttons / tabs", !!c3, JSON.stringify(c3 ?? (await ipaCount())));
  await ip.close();

  // ---- Vietnamese page that keeps a template's <html lang="en">: no English layers on Vietnamese text ----
  h.route(
    "/an-vi",
    () => `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body>
    <nav><a id="nav1" href="#">Trang chu</a> <a id="nav2" href="#">Xem them</a></nav>
    <p id="vi1">Giá vàng hôm nay tăng mạnh sau khi ngân hàng công bố chính sách mới, nhiều nhà đầu tư đã chuyển sang mua vàng miếng.</p>
    <p id="vi2">Thị trường chứng khoán vẫn giao dịch thận trọng, thanh khoản giảm so với phiên trước và khối ngoại bán ròng.</p>
    <p id="vi3">con ban may the an tin</p>
    <p id="en1">The quick brown fox jumps over the lazy dog while the farmer watches from the old wooden fence near the river.</p>
    </body></html>`,
  );
  const vp = await h.ctx.newPage();
  await vp.goto(h.urlA("/an-vi"));
  const viIds = ["nav1", "nav2", "vi1", "vi2", "vi3", "en1"];
  const viCount = () => vp.evaluate((list) => Object.fromEntries(list.map((id) => [id, document.getElementById(id).querySelectorAll('rt[data-l="en.ipa"]').length])), viIds);
  const v1 = await until(async () => {
    const c = await viCount();
    return c.en1 > 0 ? c : null;
  }, 8000);
  await vp.waitForTimeout(600);
  const v1b = await viCount();
  h.check(
    "annotate: Vietnamese text on a page with <html lang=\"en\"> gets no IPA (diacritics, short menu items, words without diacritics); the English paragraph does",
    !!v1 && v1b.en1 > 0 && ["nav1", "nav2", "vi1", "vi2", "vi3"].every((id) => v1b[id] === 0),
    JSON.stringify(v1b),
  );
  await h.setSettings("annotate", { layers: { "en.ipa": { on: true, notebook: false } }, showLang: true });
  const marks = () => vp.evaluate(() => Object.fromEntries(["vi1", "vi3", "en1"].map((id) => [id, document.getElementById(id).getAttribute("data-lh-lang")])));
  const lm1 = await until(async () => {
    const m = await marks();
    return m.vi1 && m.en1 ? m : null;
  }, 6000);
  h.check("annotate debug view: blocks show the detected language and why", !!lm1 && /^vi /.test(lm1.vi1) && /^vi /.test(lm1.vi3) && /^en /.test(lm1.en1), JSON.stringify(lm1 ?? (await marks())));
  const outline = await vp.evaluate(() => getComputedStyle(document.getElementById("vi1")).outlineStyle);
  h.check("annotate debug view: outlined", outline === "dashed", outline);
  await h.setSettings("annotate", { layers: { "en.ipa": { on: true, notebook: false } }, showLang: false });
  const lm2 = await until(async () => {
    const left = await vp.evaluate(() => document.querySelectorAll("[data-lh-lang]").length);
    return left === 0 ? true : null;
  }, 6000);
  h.check("annotate debug view: switched off → marks removed", !!lm2);
  await vp.close();

  // ---- "Nghĩa" layers (vocab): saved meaning for notebook words, machine translation (mocked) for the rest ----
  const mtHits = [];
  const MT = { valley: "thung lũng", river: "SHOULD-NOT-BE-USED", 学校: "trường học" };
  h.route("/an-mt", (url) => {
    const q = url.searchParams.get("q");
    mtHits.push({ q, sl: url.searchParams.get("sl"), tl: url.searchParams.get("tl") });
    return JSON.stringify({ sentences: [{ trans: MT[q] ?? `«${q}»` }], src: url.searchParams.get("sl") });
  });
  h.route(
    "/an-mean",
    `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body style="font-size:22px;padding:30px">
    <p id="m1">The river winds through the valley and the hills.</p>
    <p id="m2" lang="ja">毎日学校で勉強します。</p></body></html>`,
  );
  await h.sw.evaluate(() => chrome.storage.local.remove("vocab:mt"));
  await h.setSettings("translate", { enabled: true, engine: "google", fallback: [], target: "vi", endpoints: { google: { translate: h.urlA("/an-mt") } } });
  await call("store", "put", { collection: "vocab.items", record: { id: "en:river", lang: "en", text: "river", kind: "word", status: "new", meaning: "dòng sông; con sông", forms: [], tags: [] } });
  await call("store", "put", { collection: "vocab.items", record: { id: "ja:勉強", lang: "ja", text: "勉強", kind: "word", status: "learning", meaning: "(n) học tập, sự học", forms: [], tags: [] } });
  await h.setSettings("annotate", { layers: { "en.meaning": { on: true }, "ja.meaning": { on: true }, "en.ipa": { on: false }, "ja.reading": { on: false } } });
  const mp = await h.ctx.newPage();
  await mp.goto(h.urlA("/an-mean"));
  const meanings = (sel, layer) =>
    mp.evaluate(([s, l]) => [...document.querySelectorAll(`${s} rt[data-l="${l}"]`)].map((rt) => `${rt.closest("ruby").querySelector("furi-b").textContent}=${rt.textContent}`), [sel, layer]);
  const m1 = await until(async () => {
    const en = await meanings("#m1", "en.meaning");
    const ja = await meanings("#m2", "ja.meaning");
    return en.length && ja.length ? { en, ja } : null;
  }, 15000);
  h.check("annotate: meaning layer — notebook words get their saved meaning (first sense, notes dropped)", JSON.stringify(m1) === JSON.stringify({ en: ["river=dòng sông"], ja: ["勉強=học tập, sự học"] }), JSON.stringify(m1 ?? { en: await meanings("#m1", "en.meaning"), ja: await meanings("#m2", "ja.meaning") }));
  h.check("annotate: meaning layer limited to notebook words → no machine translation requested", mtHits.length === 0, JSON.stringify(mtHits));
  await h.setSettings("annotate", { layers: { "en.meaning": { on: true, notebook: false }, "ja.meaning": { on: true, notebook: false }, "en.ipa": { on: false }, "ja.reading": { on: false } } });
  const m2 = await until(async () => {
    const en = await meanings("#m1", "en.meaning");
    const ja = await meanings("#m2", "ja.meaning");
    return en.includes("valley=thung lũng") && ja.includes("学校=trường học") ? { en, ja } : null;
  }, 15000);
  h.check("annotate: meaning layer — other words machine-translated (en → vi, ja → vi), saved meaning still wins", !!m2 && m2.en.includes("river=dòng sông") && m2.ja.includes("勉強=học tập, sự học"), JSON.stringify(m2 ?? { en: await meanings("#m1", "en.meaning"), ja: await meanings("#m2", "ja.meaning") }));
  const asked = mtHits.map((x) => x.q);
  h.check(
    "annotate: meaning layer skips common English words and particles, never re-asks notebook words",
    !asked.some((q) => ["the", "and", "through", "river", "で", "毎日学校で"].includes(q)) && mtHits.every((x) => x.tl === "vi"),
    JSON.stringify(mtHits),
  );
  const n0 = mtHits.length;
  await mp.reload();
  await until(async () => ((await meanings("#m1", "en.meaning")).includes("valley=thung lũng") ? true : null), 10000);
  h.check("annotate: machine-translated meanings cached (reload → no new requests)", mtHits.length === n0, `${n0} → ${mtHits.length}`);
  const visibleM = await mp.evaluate(() => {
    const w = document.createTreeWalker(document.querySelector("#m1"), NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement.closest("rt,rp") ? 2 : 1) });
    let out = "";
    for (let t = w.nextNode(); t; t = w.nextNode()) out += t.data;
    return out;
  });
  h.check("annotate: meaning layer leaves the text itself unchanged", visibleM === "The river winds through the valley and the hills.", visibleM);

  // ---- "Thay từ gốc bằng nghĩa": the word shows its meaning, the slot shows the original, copy = original ----
  const repLayers = (extra = {}) => ({ layers: { "en.meaning": { on: true, notebook: false, replace: true, ...extra }, "ja.meaning": { on: true, notebook: false }, "en.ipa": { on: false }, "ja.reading": { on: false } } });
  await h.setSettings("annotate", repLayers());
  const reps = () =>
    mp.evaluate(() =>
      [...document.querySelectorAll("#m1 furi-b.fl-rep")].map((b) => {
        const rt = b.closest("ruby")?.querySelector('rt[data-l="en.meaning"]');
        return `${b.dataset.rep}|${b.textContent}|${rt?.textContent}|${getComputedStyle(b, "::before").content}`;
      }),
    );
  const r1 = await until(async () => {
    const r = await reps();
    return r.some((x) => x.startsWith("thung lũng|")) ? r : null;
  }, 10000);
  h.check("annotate: replace — word shows its meaning, original in the annotation slot", !!r1 && r1.includes('thung lũng|valley|valley|"thung lũng"') && r1.includes('dòng sông|river|river|"dòng sông"'), JSON.stringify(r1 ?? (await reps())));
  const ja1 = await mp.evaluate(() => document.querySelectorAll("#m2 furi-b.fl-rep").length);
  h.check("annotate: replace is per layer (Japanese meaning layer not replaced)", ja1 === 0, String(ja1));
  const copyRep = await mp.evaluate(() => {
    const r = document.createRange();
    r.selectNodeContents(document.querySelector("#m1"));
    getSelection().removeAllRanges();
    getSelection().addRange(r);
    const t = getSelection().toString();
    getSelection().removeAllRanges();
    return t;
  });
  h.check("annotate: replace — copying the sentence gives the original words", copyRep.replace(/\s+/g, " ").trim() === "The river winds through the valley and the hills.", JSON.stringify(copyRep));
  const repBox = await mp.evaluate(() => {
    const b = [...document.querySelectorAll("#m1 furi-b.fl-rep")].find((x) => x.dataset.rep === "thung lũng");
    const o = b.querySelector("furi-o").getBoundingClientRect();
    return { w: b.getBoundingClientRect().width, ow: o.width };
  });
  h.check("annotate: replace — original visually hidden, meaning takes the room", repBox.ow <= 1 && repBox.w > 40, JSON.stringify(repBox));
  await h.setSettings("annotate", repLayers({ hoverOnly: true }));
  const hid = await until(
    () =>
      mp.evaluate(() => {
        const rt = [...document.querySelectorAll('#m1 rt[data-l="en.meaning"]')].find((x) => x.textContent === "valley");
        return rt && getComputedStyle(rt).visibility === "hidden" ? true : null;
      }),
    6000,
  );
  h.check("annotate: replace + hover-only → annotation slot hidden until hover", !!hid);
  const repState = () =>
    mp.evaluate(() => {
      const b = [...document.querySelectorAll("#m1 furi-b.fl-rep")].find((x) => x.dataset.rep === "thung lũng");
      return { before: getComputedStyle(b, "::before").content, ow: b.querySelector("furi-o").getBoundingClientRect().width };
    });
  const idle = await repState();
  h.check("annotate: replace + hover-only → sentence keeps the original word when not hovered", idle.before === "none" && idle.ow > 20, JSON.stringify(idle));
  await mp.hover('#m1 furi-b.fl-rep[data-rep="thung lũng"]');
  const hov = await repState();
  h.check("annotate: replace + hover-only → hovering swaps the word for its meaning", hov.before === '"thung lũng"' && hov.ow <= 1, JSON.stringify(hov));
  await mp.mouse.move(0, 0);
  await h.setSettings("annotate", repLayers({ replace: false }));
  const r2 = await until(async () => ((await reps()).length === 0 ? true : null), 6000);
  h.check("annotate: replace off → words back, meaning as annotation again", !!r2 && (await meanings("#m1", "en.meaning")).includes("valley=thung lũng"), JSON.stringify(await meanings("#m1", "en.meaning")));

  // ---- excluded pages: settings list, handler of the context menu; the tab's own choice still wins ----
  const anyRt = () => mp.evaluate(() => document.querySelectorAll("#m1 rt, #m2 rt").length);
  await h.setSettings("annotate", { exclude: ["localhost:1/an-mean"] }); // port ignored → this page
  const offX = await until(async () => ((await anyRt()) === 0 ? true : null), 8000);
  h.check("annotate: page in the exclusion list → annotations removed live", !!offX, String(await anyRt()));
  await mp.reload();
  await mp.waitForTimeout(2000);
  h.check("annotate: excluded page stays plain after reload", (await anyRt()) === 0, String(await anyRt()));
  const by = await call("annotate", "excludedBy", { url: h.urlA("/an-mean") });
  h.check("annotate: excludedBy reports the matching entry", JSON.stringify(by) === JSON.stringify({ site: [], page: ["localhost:1/an-mean"] }), JSON.stringify(by));
  const still = await call("annotate", "exclude", { url: h.urlA("/an-mean"), scope: "page", on: false });
  const back = await until(async () => ((await anyRt()) > 0 ? true : null), 10000);
  h.check("annotate: un-excluding (context menu handler) annotates the open page again", still === false && !!back, `${still} rt=${await anyRt()}`);
  await call("annotate", "exclude", { url: h.urlA("/an-mean"), scope: "site", on: true });
  const sx = await raw("m:annotate");
  const off2 = await until(async () => ((await anyRt()) === 0 ? true : null), 8000);
  h.check("annotate: 'exclude this site' adds the host and turns the page off", JSON.stringify(sx?.exclude) === '["localhost"]' && !!off2, JSON.stringify(sx?.exclude));
  const t2 = await h.ctx.newPage();
  await t2.goto(h.urlA("/an-icons"));
  await t2.waitForTimeout(1500);
  const otherOff = await t2.evaluate(() => document.querySelectorAll("rt").length);
  await t2.close();
  const btn = await h.menuButton(mp, "annotate:toggle");
  await btn.asElement()?.click();
  const forced = await until(async () => ((await anyRt()) > 0 ? true : null), 10000);
  h.check("annotate: other pages of an excluded site stay plain; the tab button still switches it on", otherOff === 0 && !!forced, `other=${otherOff} forced=${!!forced}`);
  await mp.close();
  await h.setSettings("translate", { enabled: false, endpoints: {} });
  await h.sw.evaluate(() => chrome.storage.sync.remove(["m:annotate"]));
  await h.setSettings("ipa", { online: true });
  await ext.close();
}
