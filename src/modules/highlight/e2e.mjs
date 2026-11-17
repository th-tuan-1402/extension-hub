// Highlight module E2E: selection toolbar (vs lookup popup), restore after reload, iframes,
// furigana on/off, quick highlighter, notes/recolor/delete, image, dynamic content, other tab sync,
// sidebar, library + export, options + AI health check, module switch.
const EN = `<p id="p1">The quick brown fox jumps over the lazy dog. Pack my box with five dozen liquor jugs.</p>
<p id="p2">Sphinx of black quartz, judge my vow. How vexingly quick daft zebras jump!</p>`;
const IMG = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><rect width="120" height="60" fill="#8cf"/></svg>')}`;
const PAGE = (cross) => `<!doctype html><html><head><meta charset="utf-8"><title>HL test page</title></head>
<body style="font-size:22px;padding:120px 40px 40px;max-width:900px">
${EN}
<img id="img" src="${IMG}" alt="diagram">
<iframe id="same" src="/hl-frame?n=same" style="width:700px;height:140px"></iframe>
<iframe id="cross" src="${cross}" style="width:700px;height:140px"></iframe>
<div style="height:600px"></div>
</body></html>`;
const FRAME = (n) => `<!doctype html><meta charset="utf-8"><body style="font-size:20px"><p id="fp">Frame ${n} says: reading inside frames is supported too.</p></body>`;
const JA = `<!doctype html><html><head><meta charset="utf-8"><title>日本語ページ</title></head><body style="font-size:24px;padding:120px 40px">
<p id="ja">私は毎日学校で日本語を勉強しています。東京で天気を確認しました。</p></body></html>`;
const DYN = `<!doctype html><meta charset="utf-8"><title>dyn</title><body style="font-size:22px;padding:120px 40px"><div id="app"></div>
<script>setTimeout(() => { document.getElementById("app").innerHTML = "<p id='d'>Content rendered later by a script framework.</p>"; }, 1200);</script></body>`;
const AI_REPLY = JSON.stringify({ choices: [{ message: { content: "Ý chính: trang thử nghiệm.\n- con cáo\n- con chó" } }] });

/** In-page: select the first occurrence of `needle` in the visible text (rt/rp excluded) of `sel`. */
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
      const box = r.getBoundingClientRect();
      return { top: box.top, bottom: box.bottom, left: box.left, right: box.right, text: getSelection().toString() };
    },
    [sel, needle],
  );
}
/** Selection + a mouseup (what the user does), as a synthetic event in that frame. */
async function selectAndRelease(frame, sel, needle, mods = {}) {
  const r = await selectIn(frame, sel, needle);
  await frame.evaluate((m) => document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, button: 0, ...m })), mods);
  await frame.waitForTimeout(150);
  return r;
}
const toolbar = (frame) =>
  frame.evaluate(() => {
    const bar = document.querySelector("lens-hub-hl-toolbar")?.shadowRoot?.querySelector(".bar");
    if (!bar || bar.hidden) return null;
    const r = bar.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, dots: bar.querySelectorAll(".dot").length };
  });
const clickToolbar = (frame, selector) => frame.evaluate((s) => document.querySelector("lens-hub-hl-toolbar").shadowRoot.querySelector(s).click(), selector);
/** Visible text of every highlight in a frame: [{ id, text, color, note }] (rt excluded). */
const marks = (frame) =>
  frame.evaluate(() => {
    const by = new Map();
    for (const m of document.querySelectorAll("lh-mark[data-lh]")) {
      const id = m.dataset.lh;
      const w = document.createTreeWalker(m, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement.closest("rt,rp") ? 2 : 1) });
      let s = "";
      for (let t = w.nextNode(); t; t = w.nextNode()) s += t.data;
      const e = by.get(id) ?? { id, text: "", color: m.style.getPropertyValue("--lh-c"), note: m.title, style: m.dataset.s ?? "" };
      e.text += s;
      by.set(id, e);
    }
    return [...by.values()];
  });
const sidebar = (pg) =>
  pg.evaluate(() => {
    const p = document.querySelector("lens-hub-hl-sidebar")?.shadowRoot?.querySelector(".panel");
    if (!p || p.hidden) return null;
    return { items: [...p.querySelectorAll(".item")].map((i) => i.querySelector(".text")?.textContent ?? "[img]"), count: p.querySelector(".count").textContent };
  });
const sbClick = (pg, selector) => pg.evaluate((s) => document.querySelector("lens-hub-hl-sidebar").shadowRoot.querySelector(s).click(), selector);

export default async function (h) {
  h.route("/hl", PAGE(h.urlB("/hl-frame?n=cross")));
  h.route("/hl-frame", (url) => FRAME(url.searchParams.get("n")));
  h.route("/hl-ja", JA);
  h.route("/hl-dyn", DYN);
  h.route("/v1/chat/completions", AI_REPLY);

  // keep the run offline and the popup empty (core lookup still opens on selection)
  for (const id of ["mazii", "translate", "ipa", "capture"]) await h.setSettings(id, { enabled: false });
  await h.setSettings("annotate", { autoStart: false });
  await h.setSettings("highlight", { enabled: true });

  // an extension page to read the store with (same messaging as modules)
  const ext = await h.ctx.newPage();
  await ext.goto(`chrome-extension://${h.extId}/options.html#about`);
  const store = (method, payload) => ext.evaluate(([m, p]) => chrome.runtime.sendMessage({ hub: "call", mod: "store", method: m, payload: p }).then((r) => r.result), [method, payload]);
  const items = () => store("list", { collection: "highlight.items" });
  const pageRec = (key) => store("get", { collection: "highlight.pages", id: key });

  const pg = await h.ctx.newPage();
  await pg.goto(h.urlA("/hl"));
  await pg.waitForTimeout(1200);
  const top = pg.mainFrame();

  // ---------- 1. toolbar above the selection, lookup popup below, no overlap ----------
  const sel = await selectIn(top, "#p1", "quick brown fox");
  await pg.mouse.move(sel.left + 5, sel.top + 5);
  await pg.mouse.down();
  await selectIn(top, "#p1", "quick brown fox");
  await pg.mouse.up();
  await pg.waitForTimeout(1500);
  const tb = await toolbar(top);
  const pop = await top.evaluate(() => {
    const b = document.querySelector("lens-hub-popup")?.shadowRoot?.querySelector(".pop");
    if (!b || b.hidden) return null;
    const r = b.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right };
  });
  const overlap = (a, b) => a && b && !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
  h.check("highlight: toolbar shows above the selection", tb && tb.bottom <= sel.top + 1 && tb.dots === 6, JSON.stringify({ tb, sel }));
  h.check("highlight: toolbar and lookup popup don't overlap", pop && !overlap(tb, pop), JSON.stringify({ tb, pop }));

  // ---------- 2. click a color → highlight + record ----------
  await clickToolbar(top, '.dot[data-color="#a6f4a6"]');
  await pg.waitForTimeout(600);
  let m = await marks(top);
  let recs = await items();
  h.check(
    "highlight: color click wraps the selection",
    m.length === 1 && m[0].text === "quick brown fox" && m[0].color === "#a6f4a6" && (await toolbar(top)) === null,
    JSON.stringify(m),
  );
  const r0 = recs.find((r) => r.text === "quick brown fox");
  h.check(
    "highlight: record saved (key, frame, quote, position)",
    r0 && r0.key === h.urlA("/hl") && r0.frame === "" && r0.prefix.endsWith("The ") && r0.suffix.startsWith(" jumps") && r0.end - r0.start === 15,
    JSON.stringify(r0),
  );
  h.check("highlight: page record created with title", (await pageRec(h.urlA("/hl")))?.title === "HL test page");

  // ---------- 3. Alt+A same format, Alt+S picker ----------
  await selectIn(top, "#p2", "black quartz");
  await pg.keyboard.press("Alt+KeyA");
  await pg.waitForTimeout(500);
  m = await marks(top);
  const q2 = m.find((x) => x.text === "black quartz");
  h.check("highlight: Alt+A highlights with the last format", q2?.color === "#a6f4a6", JSON.stringify(m));
  await top.evaluate(() => getSelection().removeAllRanges());
  await pg.waitForTimeout(100);
  await selectIn(top, "#p2", "judge my vow");
  await pg.keyboard.press("Alt+KeyS");
  await pg.waitForTimeout(300);
  h.check("highlight: Alt+S shows the color picker", !!(await toolbar(top)));
  await clickToolbar(top, '.dot[data-color="#9fd3ff"]');
  await pg.waitForTimeout(400);
  // underline style
  await selectAndRelease(top, "#p2", "daft zebras");
  await clickToolbar(top, '[data-act="underline"]');
  await pg.waitForTimeout(400);
  m = await marks(top);
  h.check("highlight: underline style", m.find((x) => x.text === "daft zebras")?.style === "underline", JSON.stringify(m.map((x) => [x.text, x.style])));

  // ---------- 4. click a highlight → note, recolor ----------
  await top.evaluate(() => document.querySelector("lh-mark[data-lh]").click());
  await pg.waitForTimeout(200);
  const editBar = await top.evaluate(() => !!document.querySelector("lens-hub-hl-toolbar").shadowRoot.querySelector('[data-act="delete"]'));
  await clickToolbar(top, '[data-act="note"]');
  await top.evaluate(() => {
    const ta = document.querySelector("lens-hub-hl-toolbar").shadowRoot.querySelector("textarea");
    ta.value = "a classic pangram";
    document.querySelector("lens-hub-hl-toolbar").shadowRoot.querySelector(".btn.primary").click();
  });
  await pg.waitForTimeout(500);
  recs = await items();
  const noted = recs.find((r) => r.text === "quick brown fox");
  const noteMark = await top.evaluate(() => document.querySelector("lh-mark[data-note-end]")?.textContent);
  h.check("highlight: note on a highlight (toolbar)", editBar && noted?.note === "a classic pangram" && noteMark === "quick brown fox", JSON.stringify({ editBar, note: noted?.note, noteMark }));
  await top.evaluate(() => document.querySelector("lh-mark[data-lh]").click());
  await pg.waitForTimeout(150);
  await clickToolbar(top, '.dot[data-color="#ffb3d9"]');
  await pg.waitForTimeout(400);
  m = await marks(top);
  h.check("highlight: recolor from the toolbar", m.find((x) => x.text === "quick brown fox")?.color === "#ffb3d9");

  // ---------- 5. iframes (same + cross origin) ----------
  let fSame = await (await pg.$("#same")).contentFrame();
  let fCross = await (await pg.$("#cross")).contentFrame();
  for (const [name, fr] of [["same-origin", fSame], ["cross-origin", fCross]]) {
    await selectAndRelease(fr, "#fp", "reading inside frames");
    const ftb = await toolbar(fr);
    if (ftb) await clickToolbar(fr, ".dot");
    await pg.waitForTimeout(500);
    const fm = await marks(fr);
    h.check(`highlight: ${name} iframe — toolbar + highlight`, ftb && fm.length === 1 && fm[0].text === "reading inside frames", JSON.stringify({ ftb, fm }));
  }
  recs = await items();
  const frameRecs = recs.filter((r) => r.frame);
  h.check(
    "highlight: iframe records keyed by top page + frame URL",
    frameRecs.length === 2 && frameRecs.every((r) => r.key === h.urlA("/hl")) && frameRecs.some((r) => r.frame === h.urlA("/hl-frame?n=same")) && frameRecs.some((r) => r.frame === h.urlB("/hl-frame?n=cross")),
    JSON.stringify(frameRecs.map((r) => [r.key, r.frame])),
  );

  // ---------- 6. image (context menu path: SW → tab message) ----------
  const imgSrc = await top.evaluate(() => document.getElementById("img").currentSrc);
  await h.sw.evaluate(
    async ([url, src]) => {
      const t = (await chrome.tabs.query({})).find((x) => x.url === url);
      return chrome.tabs.sendMessage(t.id, { hub: "tab", mod: "highlight", method: "highlightImage", payload: { src } }, { frameId: 0 });
    },
    [h.urlA("/hl"), imgSrc],
  );
  await pg.waitForTimeout(500);
  h.check("highlight: image highlight", await top.evaluate(() => !!document.querySelector("#img[data-lh-img]")));

  // overlapping highlight (nests with the existing one)
  await selectAndRelease(top, "#p1", "fox jumps over");
  await clickToolbar(top, ".dot[data-color=\"#ffc285\"]");
  await pg.waitForTimeout(400);
  m = await marks(top);
  h.check("highlight: overlapping highlight", m.some((x) => x.text === "fox jumps over") && m.some((x) => x.text === "quick brown fox"), JSON.stringify(m.map((x) => x.text)));

  // ---------- 7. reload → everything restored ----------
  const before = (await items()).filter((r) => r.key === h.urlA("/hl")).length;
  await pg.reload();
  await pg.waitForTimeout(1800);
  m = await marks(top);
  fSame = await (await pg.$("#same")).contentFrame();
  fCross = await (await pg.$("#cross")).contentFrame();
  const fm1 = await marks(fSame);
  const fm2 = await marks(fCross);
  const imgOk = await top.evaluate(() => !!document.querySelector("#img[data-lh-img]"));
  h.check(
    "highlight: restored after reload (top, both iframes, image)",
    m.length === 5 && m.some((x) => x.text === "fox jumps over") && fm1.length === 1 && fm2.length === 1 && imgOk && before === 8,
    JSON.stringify({ top: m.map((x) => x.text), fm1: fm1.length, fm2: fm2.length, imgOk, before }),
  );
  h.check("highlight: note + color restored", m.find((x) => x.text === "quick brown fox")?.note === "a classic pangram" && m.find((x) => x.text === "quick brown fox")?.color === "#ffb3d9");

  // ---------- 8. page changed → fuzzy / quote fallback ----------
  await top.evaluate(() => {
    for (const mk of [...document.querySelectorAll("lh-mark")]) mk.replaceWith(...mk.childNodes);
    const p = document.getElementById("p2");
    p.textContent = "NEW LEAD SENTENCE. " + p.textContent.replace("judge my vow", "judge my vows");
  });
  await pg.waitForTimeout(1200);
  m = await marks(top);
  h.check(
    "highlight: re-anchored after the page re-rendered and edited the text",
    m.some((x) => x.text === "black quartz") && m.some((x) => x.text.startsWith("judge my vow")) && m.some((x) => x.text === "quick brown fox"),
    JSON.stringify(m.map((x) => x.text)),
  );

  // ---------- 9. other tab sees changes (store:changed) ----------
  const pg2 = await h.ctx.newPage();
  await pg2.goto(h.urlA("/hl"));
  await pg2.waitForTimeout(1500);
  const n2 = (await marks(pg2.mainFrame())).length;
  const del = (await items()).find((r) => r.text === "daft zebras");
  await store("remove", { collection: "highlight.items", id: del.id });
  await pg2.waitForTimeout(800);
  const after2 = await marks(pg2.mainFrame());
  const after1 = await marks(top);
  h.check("highlight: delete elsewhere re-renders open tabs", n2 >= 4 && !after2.some((x) => x.text === "daft zebras") && !after1.some((x) => x.text === "daft zebras"), `${n2} → ${after2.length}`);
  await pg2.close();

  // ---------- 10. quick highlighter ----------
  await pg.bringToFront();
  const qbtn = await h.menuButton(pg, "highlight:quick");
  await qbtn.evaluate((b) => b.click());
  await pg.waitForTimeout(400);
  const pill = await top.evaluate(() => !!document.querySelector(".lens-hub-hl-pill"));
  await selectAndRelease(top, "#p1", "five dozen");
  await pg.waitForTimeout(500);
  m = await marks(top);
  h.check("highlight: quick highlighter (menu) — selection becomes a highlight, no toolbar", pill && m.some((x) => x.text === "five dozen") && (await toolbar(top)) === null, JSON.stringify({ pill, m: m.map((x) => x.text) }));
  await selectAndRelease(fSame, "#fp", "Frame same");
  await pg.waitForTimeout(500);
  h.check("highlight: quick mode applies to iframes of the tab", (await marks(fSame)).some((x) => x.text === "Frame same"));
  await top.evaluate(() => document.body.focus());
  await pg.keyboard.press("Alt+KeyQ");
  await pg.waitForTimeout(500);
  await selectAndRelease(top, "#p1", "liquor jugs");
  const offOk = !(await marks(top)).some((x) => x.text === "liquor jugs") && !!(await toolbar(top));
  h.check("highlight: Alt+Q turns quick mode off (toolbar again)", offOk && !(await top.evaluate(() => !!document.querySelector(".lens-hub-hl-pill"))));
  await pg.keyboard.press("Escape");

  // ---------- 11. sidebar ----------
  const sbtn = await h.menuButton(pg, "highlight:sidebar");
  await sbtn.evaluate((b) => b.click());
  await pg.waitForTimeout(800);
  let sb = await sidebar(pg);
  const total = (await items()).filter((r) => r.key === h.urlA("/hl")).length;
  h.check("highlight: sidebar lists this page's highlights (all frames)", sb && sb.items.length === total && sb.items.includes("reading inside frames"), JSON.stringify(sb));
  await pg.evaluate(() => {
    const ta = document.querySelector("lens-hub-hl-sidebar").shadowRoot.querySelector('textarea[data-field="page-note"]');
    ta.value = "ghi chú của trang";
    ta.dispatchEvent(new Event("input"));
    ta.dispatchEvent(new Event("blur"));
  });
  await sbClick(pg, '[data-act="bookmark"]');
  await pg.waitForTimeout(900);
  const pr = await pageRec(h.urlA("/hl"));
  h.check("highlight: sidebar page note + bookmark", pr?.note === "ghi chú của trang" && pr?.bookmarked === true, JSON.stringify({ note: pr?.note, bm: pr?.bookmarked }));
  // tags on the page
  await pg.evaluate(() => {
    const inp = document.querySelector("lens-hub-hl-sidebar").shadowRoot.querySelector('.page input[type="text"]');
    inp.value = "vocab";
    inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  });
  await pg.waitForTimeout(600);
  h.check("highlight: sidebar page tags", (await pageRec(h.urlA("/hl")))?.tags?.includes("vocab"));
  // jump to an iframe highlight
  await pg.evaluate(() => scrollTo(0, 0));
  await pg.evaluate(() => {
    const root = document.querySelector("lens-hub-hl-sidebar").shadowRoot;
    const it = [...root.querySelectorAll(".item")].find((i) => i.querySelector(".text")?.textContent === "reading inside frames");
    it.querySelector('[data-act="jump"]').click();
  });
  await pg.waitForTimeout(500);
  const flashed = (await fSame.evaluate(() => !!document.querySelector("lh-mark.lh-flash"))) || (await fCross.evaluate(() => !!document.querySelector("lh-mark.lh-flash")));
  h.check("highlight: sidebar jump reaches a highlight inside an iframe", flashed);
  // edit a note in the sidebar, delete from the sidebar
  await pg.evaluate(() => {
    const root = document.querySelector("lens-hub-hl-sidebar").shadowRoot;
    const it = [...root.querySelectorAll(".item")].find((i) => i.querySelector(".text")?.textContent === "black quartz");
    it.querySelector('[data-act="note"]').click();
  });
  await pg.waitForTimeout(100);
  await pg.evaluate(() => {
    const ta = document.querySelector("lens-hub-hl-sidebar").shadowRoot.querySelector('textarea[data-field="note"]');
    ta.value = "từ vựng";
    ta.blur();
  });
  await pg.waitForTimeout(600);
  h.check("highlight: sidebar note editor saves", (await items()).find((r) => r.text === "black quartz")?.note === "từ vựng");
  await pg.evaluate(() => {
    const root = document.querySelector("lens-hub-hl-sidebar").shadowRoot;
    const it = [...root.querySelectorAll(".item")].find((i) => i.querySelector(".text")?.textContent === "five dozen");
    it.querySelector('[data-act="delete"]').click();
  });
  await pg.waitForTimeout(700);
  sb = await sidebar(pg);
  h.check("highlight: sidebar delete removes record, mark and list entry", !(await marks(top)).some((x) => x.text === "five dozen") && !sb.items.includes("five dozen") && !(await items()).some((r) => r.text === "five dozen"));

  // ---------- 12. AI summary through a configurable endpoint (local fake) ----------
  await h.setSettings("highlight", { aiBaseUrl: h.urlA("/v1") });
  await h.sw.evaluate(() => chrome.storage.local.set({ "s:highlight": { apiKey: "test-key" } }));
  await pg.keyboard.press("Alt+KeyW"); // close
  await pg.waitForTimeout(300);
  const closed = (await sidebar(pg)) === null;
  await pg.keyboard.press("Alt+KeyW"); // open again (re-reads AI status)
  await pg.waitForTimeout(800);
  await sbClick(pg, '[data-act="ai-page"]');
  await pg.waitForTimeout(1500);
  const sum = await pg.evaluate(() => document.querySelector("lens-hub-hl-sidebar").shadowRoot.querySelector('[data-field="summary"]')?.textContent ?? null);
  h.check("highlight: Alt+W toggles the sidebar", closed && (await sidebar(pg)) !== null);
  h.check("highlight: AI summary of the page (OpenAI-compatible endpoint)", sum?.includes("con cáo") && (await pageRec(h.urlA("/hl")))?.summary?.text?.includes("con cáo"), sum);
  await pg.keyboard.press("Alt+KeyW");

  // ---------- 13. dynamic content: highlight restored once the text arrives ----------
  const dyn = await h.ctx.newPage();
  await dyn.goto(h.urlA("/hl-dyn"));
  await dyn.waitForSelector("#d");
  await dyn.waitForTimeout(300);
  await selectAndRelease(dyn.mainFrame(), "#d", "rendered later");
  await clickToolbar(dyn.mainFrame(), ".dot");
  await dyn.waitForTimeout(500);
  await dyn.reload();
  await dyn.waitForSelector("#d");
  await dyn.waitForTimeout(2500);
  h.check("highlight: restored on content added after load", (await marks(dyn.mainFrame())).some((x) => x.text === "rendered later"));
  await dyn.close();

  // ---------- 14. furigana coexistence ----------
  await h.setSettings("annotate", { autoStart: true });
  const ja = await h.ctx.newPage();
  await ja.goto(h.urlA("/hl-ja"));
  await ja.waitForSelector("#ja ruby.fl-r", { timeout: 20000 });
  await ja.waitForTimeout(800);
  const jf = ja.mainFrame();
  const jsel = await selectAndRelease(jf, "#ja", "学校で日本語");
  await clickToolbar(jf, ".dot");
  await ja.waitForTimeout(600);
  let jm = await marks(jf);
  const jr = (await items()).find((r) => r.key === h.urlA("/hl-ja"));
  h.check("highlight+furigana: highlight over furiganated text (readings excluded)", jsel?.text && jm.length === 1 && jm[0].text === "学校で日本語" && jr?.text === "学校で日本語", JSON.stringify({ jm, rec: jr?.text }));
  // furigana off → highlight survives on the plain text
  const fbtn = await h.menuButton(ja, "annotate:toggle");
  await fbtn.evaluate((b) => b.click());
  await ja.keyboard.press("Escape");
  await ja.waitForTimeout(1200);
  jm = await marks(jf);
  const rubyLeft = await jf.evaluate(() => document.querySelectorAll("ruby.fl-r").length);
  h.check("highlight+furigana: furigana off → highlight re-applied on plain text", rubyLeft === 0 && jm.length === 1 && jm[0].text === "学校で日本語", JSON.stringify({ rubyLeft, jm }));
  // highlight while furigana is off, then furigana on again
  await selectAndRelease(jf, "#ja", "東京で天気");
  await clickToolbar(jf, ".dot");
  await ja.waitForTimeout(400);
  await (await h.menuButton(ja, "annotate:toggle")).evaluate((b) => b.click());
  await ja.keyboard.press("Escape");
  await ja.waitForSelector("#ja ruby.fl-r", { timeout: 10000 });
  await ja.waitForTimeout(1500);
  jm = await marks(jf);
  h.check("highlight+furigana: furigana on again → both highlights intact", jm.length === 2 && jm.some((x) => x.text === "学校で日本語") && jm.some((x) => x.text === "東京で天気"), JSON.stringify(jm));
  await ja.reload();
  await ja.waitForSelector("#ja ruby.fl-r", { timeout: 20000 });
  await ja.waitForTimeout(2000);
  jm = await marks(jf);
  const rubyInMark = await jf.evaluate(() => !!document.querySelector("lh-mark ruby.fl-r, ruby.fl-r lh-mark"));
  h.check("highlight+furigana: restored after reload with furigana on", jm.length === 2 && jm.some((x) => x.text === "学校で日本語") && jm.some((x) => x.text === "東京で天気") && rubyInMark, JSON.stringify({ jm, rubyInMark }));
  const uiFuri = await jf.evaluate(() => document.querySelector("lens-hub-hl-toolbar")?.shadowRoot?.querySelectorAll("ruby").length ?? 0);
  h.check("highlight+furigana: our UI is never furiganated", uiFuri === 0);
  await h.setSettings("annotate", { autoStart: false });
  await ja.close();

  // ---------- 15. library page: list, search, filter, export ----------
  const lib = await h.ctx.newPage();
  await lib.goto(`chrome-extension://${h.extId}/modules/highlight/library.html`);
  await lib.waitForSelector("article.page");
  const libPages = await lib.$$eval("article.page", (as) => as.map((a) => a.dataset.key));
  h.check("highlight: library lists highlighted pages", libPages.includes(h.urlA("/hl")) && libPages.includes(h.urlA("/hl-ja")), libPages.join(" | "));
  await lib.fill("#q", "quartz");
  await lib.waitForTimeout(400);
  const found = await lib.$$eval(".hl .text", (els) => els.map((e) => e.textContent));
  h.check("highlight: library search", found.length === 1 && found[0] === "black quartz", JSON.stringify(found));
  await lib.fill("#q", "");
  await lib.waitForTimeout(300);
  await lib.click('aside .dot[aria-label="Màu #ffb3d9"]');
  await lib.waitForTimeout(300);
  const byColor = await lib.$$eval(".hl .text", (els) => els.map((e) => e.textContent));
  h.check("highlight: library color filter", byColor.length === 1 && byColor[0] === "quick brown fox", JSON.stringify(byColor));
  await lib.click('aside .dot[aria-label="Màu #ffb3d9"]');
  await lib.waitForTimeout(200);
  for (const [fmt, test] of [
    ["markdown", (t) => t.includes("## [HL test page]") && t.includes("> quick brown fox") && t.includes("Ghi chú: a classic pangram")],
    ["json", (t) => JSON.parse(t).items.length >= 8],
    ["html", (t) => t.includes("<mark") && t.includes("quick brown fox")],
    ["csv", (t) => t.split("\r\n")[0].includes("page_title") && t.includes("black quartz")],
  ]) {
    await lib.selectOption("#fmt", fmt);
    const [dl] = await Promise.all([lib.waitForEvent("download", { timeout: 5000 }), lib.click("#export")]);
    const { readFileSync } = await import("node:fs");
    const text = readFileSync(await dl.path(), "utf8");
    h.check(`highlight: library export ${fmt}`, test(text), `${dl.suggestedFilename()} ${text.length} chars`);
  }
  await lib.close();

  // ---------- 16. options tab: AI health check ----------
  const opt = await h.ctx.newPage();
  await opt.goto(`chrome-extension://${h.extId}/options.html#ai`);
  await opt.waitForSelector("#panel-ai >> text=Kiểm tra kết nối");
  await opt.click("#panel-ai >> text=Kiểm tra kết nối");
  await opt.waitForTimeout(800);
  const out = await opt.$eval('[data-out="ai"]', (e) => e.textContent);
  h.check("highlight: options — AI 'Kiểm tra kết nối' (page AI tóm tắt)", out.startsWith("OK"), out);
  await opt.goto(`chrome-extension://${h.extId}/options.html#store`);
  await opt.waitForFunction(() => /\d+\s*highlight/.test(document.querySelector('#panel-store [data-slot="data"] .hl-opt .stats')?.innerText ?? ""), null, { timeout: 10000 }).catch(() => {});
  const statText = await opt.$eval('#panel-store [data-slot="data"] .hl-opt .stats', (e) => e.innerText).catch((e) => e.message);
  h.check("highlight: data stats shown in the store page's data card", /\d+\s*highlight/.test(statText), statText.replace(/\s+/g, " "));
  await opt.close();

  // ---------- 16b. selectKey: toolbar only with the modifier held ----------
  await h.setSettings("highlight", { selectKey: "alt" });
  await pg.waitForTimeout(400);
  await top.evaluate(() => getSelection().removeAllRanges());
  await selectAndRelease(top, "#p1", "liquor jugs");
  const plain = await toolbar(top);
  await top.evaluate(() => getSelection().removeAllRanges());
  await selectAndRelease(top, "#p1", "liquor jugs", { altKey: true });
  const withAlt = await toolbar(top);
  await top.evaluate(() => getSelection().removeAllRanges());
  await pg.waitForTimeout(100);
  await selectIn(top, "#p1", "liquor jugs");
  await top.evaluate(() => document.dispatchEvent(new KeyboardEvent("keyup", { key: "ArrowRight", shiftKey: true, altKey: true, bubbles: true })));
  await pg.waitForTimeout(150);
  const viaKeys = await toolbar(top);
  h.check("highlight: selectKey alt — plain selection no toolbar, Alt+selection (mouse / keyboard) shows it", plain === null && !!withAlt && !!viaKeys, JSON.stringify({ plain, withAlt: !!withAlt, viaKeys: !!viaKeys }));
  await top.evaluate(() => getSelection().removeAllRanges());
  await h.setSettings("highlight", { selectKey: "none" });
  await pg.waitForTimeout(400);
  await selectAndRelease(top, "#p1", "liquor jugs");
  h.check("highlight: selectKey none — toolbar on every selection", !!(await toolbar(top)));
  await top.evaluate(() => getSelection().removeAllRanges());
  await pg.waitForTimeout(100);

  // ---------- 17. module switch off → marks removed; on → restored ----------
  await h.setSettings("highlight", { enabled: false });
  await pg.waitForTimeout(600);
  const offMarks = (await marks(top)).length;
  await h.setSettings("highlight", { enabled: true });
  await pg.waitForTimeout(1200);
  const onMarks = (await marks(top)).length;
  h.check("highlight: module off removes marks, on restores them", offMarks === 0 && onMarks >= 3, `${offMarks} → ${onMarks}`);

  // clean up shared state for later suites
  await h.setSettings("highlight", { aiBaseUrl: "https://api.openai.com/v1" });
  await h.sw.evaluate(() => chrome.storage.local.remove("s:highlight"));
  for (const id of ["mazii", "translate", "ipa", "capture"]) await h.setSettings(id, { enabled: true });
  await h.setSettings("annotate", { autoStart: true });
  await pg.close();
  await ext.close();
}
