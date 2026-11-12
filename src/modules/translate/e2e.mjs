// Translate: popup section, dictionary, "Dịch câu", 🔊, errors, same-language skip,
// Japanese hover, options health check. No live engine: the Google endpoints are pointed
// at mock routes of the harness through settings (the module's external-API rule).
const PAGE = `<!doctype html><meta charset="utf-8"><body style="font-size:24px;padding:40px">
<p id="en">The quick brown fox jumps over the lazy dog.</p>
<p id="vi">Tôi học tiếng Nhật mỗi ngày.</p>
<p id="ja">私は毎日学校で日本語を勉強しています。</p>
</body>`;

const GTX = {
  quick: { sentences: [{ trans: "nhanh", orig: "quick" }, { src_translit: "kwik" }], dict: [{ pos: "tính từ", terms: ["nhanh", "mau lẹ"] }], src: "en" },
  "The quick brown fox jumps over the lazy dog": { sentences: [{ trans: "Con cáo nâu nhanh nhẹn nhảy qua con chó lười." }], src: "en" },
  học: { sentences: [{ trans: "học" }], src: "vi" },
  学校: { sentences: [{ trans: "trường học" }, { src_translit: "gakkō" }], src: "ja" },
  hello: { sentences: [{ trans: "Xin chào" }], src: "en" },
};

const popupEval = (pg, fn, arg) =>
  pg.evaluate(([src, a]) => new Function("root", "arg", src)(document.querySelector("lens-hub-popup")?.shadowRoot, a), [fn, arg]);

async function selectText(pg, sel, start, end) {
  const pick = (args) =>
    pg.evaluate(([s, a, b]) => {
      const t = document.querySelector(s).firstChild;
      const r = document.createRange();
      r.setStart(t, a);
      r.setEnd(t, b);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      const rc = r.getBoundingClientRect();
      return { x: rc.left + rc.width / 2, y: rc.top + rc.height / 2 };
    }, args);
  const p = await pick([sel, start, end]);
  await pg.mouse.move(p.x, p.y);
  await pg.mouse.down();
  await pick([sel, start, end]);
  await pg.mouse.up();
}

async function waitPopup(h, pg, pred, ms = 5000) {
  const t0 = Date.now();
  let txt = null;
  while (Date.now() - t0 < ms) {
    txt = await h.popupText(pg.mainFrame());
    if (txt && pred(txt)) return txt;
    await pg.waitForTimeout(100);
  }
  return txt;
}

export default async function (h) {
  const hits = { gtx: [], tts: [] };
  h.route("/tr-page", PAGE);
  h.route("/tr-gtx", (url) => {
    const q = url.searchParams.get("q");
    hits.gtx.push({ q, sl: url.searchParams.get("sl"), tl: url.searchParams.get("tl") });
    return JSON.stringify(GTX[q] ?? GTX[q.replace(/[.。]$/, "")] ?? { sentences: [{ trans: `«${q}»` }], src: "en" });
  });
  h.route("/tr-tts", (url) => {
    hits.tts.push({ q: url.searchParams.get("q"), tl: url.searchParams.get("tl") });
    return "not audio"; // playback fails → module falls back to chrome.tts; we only check the request
  });

  const base = {
    enabled: true, target: "vi", target2: "", engine: "google", fallback: [], ttsEngine: "google",
    endpoints: { google: { translate: h.urlA("/tr-gtx") }, googleTts: { tts: h.urlA("/tr-tts") } },
  };
  await h.setSettings("furigana", { autoStart: false });
  await h.setSettings("translate", base);

  const pg = await h.ctx.newPage();
  await pg.goto(h.urlA("/tr-page"));
  await pg.waitForTimeout(1000);

  // ---- selection of an English word: translation + dictionary ----
  await selectText(pg, "#en", 4, 9);
  let txt = await waitPopup(h, pg, (t) => t.includes("nhanh"));
  h.check("translate: popup section with translation", /DỊCH/i.test(txt ?? "") && txt.includes("nhanh"), JSON.stringify(txt?.slice(0, 80)));
  h.check("translate: dictionary entries", txt?.includes("tính từ") && txt.includes("mau lẹ"));
  h.check("translate: transliteration + engine tag", txt?.includes("kwik") && txt.includes("Google · en→vi"));
  h.check("translate: request params", hits.gtx.some((x) => x.q === "quick" && x.sl === "auto" && x.tl === "vi"), JSON.stringify(hits.gtx.at(-1)));

  // ---- "Dịch câu" ----
  await popupEval(pg, "root.querySelector('.tr-sent-btn').click()");
  txt = await waitPopup(h, pg, (t) => t.includes("Con cáo"));
  h.check("translate: 'Dịch câu' translates the sentence on demand", txt?.includes("Con cáo nâu nhanh nhẹn"), JSON.stringify(txt?.slice(-60)));

  // ---- 🔊 → Google TTS request for the source word ----
  await popupEval(pg, "root.querySelector('.tr-say').click()");
  for (let i = 0; i < 30 && !hits.tts.length; i++) await pg.waitForTimeout(100);
  h.check("translate: 🔊 requests TTS of the source word", hits.tts.some((x) => x.q === "quick" && x.tl === "en"), JSON.stringify(hits.tts));
  await pg.keyboard.press("Escape");

  // ---- text already in the target language → section hidden ----
  await selectText(pg, "#vi", 4, 7);
  txt = await waitPopup(h, pg, (t) => !t.includes("Đang tra"));
  h.check("translate: same source/target → no section", txt && !/DỊCH/i.test(txt), JSON.stringify(txt));
  await pg.keyboard.press("Escape");

  // ---- …unless a second target is set ----
  await h.setSettings("translate", { target2: "en" });
  await selectText(pg, "#vi", 4, 7);
  txt = await waitPopup(h, pg, (t) => /DỊCH/i.test(t) && !t.includes("Đang tra"));
  h.check("translate: second target used when text is already in target", txt?.includes("vi→en") && hits.gtx.some((x) => x.q === "học" && x.tl === "en"), JSON.stringify(txt));
  await pg.keyboard.press("Escape");
  await h.setSettings("translate", { target2: "" });

  // ---- Shift+hover on Japanese: tokenized word, source = ja ----
  const p = await pg.evaluate(() => {
    const t = document.querySelector("#ja").firstChild;
    const r = document.createRange();
    r.setStart(t, 4);
    r.setEnd(t, 5); // 学
    const b = r.getBoundingClientRect();
    return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
  });
  await pg.mouse.move(p.x, p.y);
  await pg.keyboard.down("Shift");
  await pg.mouse.move(p.x + 1, p.y);
  txt = await waitPopup(h, pg, (t) => t.includes("trường học"), 8000);
  await pg.keyboard.up("Shift");
  h.check("translate: Shift+hover Japanese word (sl=ja)", txt?.includes("trường học") && hits.gtx.some((x) => x.q === "学校" && x.sl === "ja"), JSON.stringify(txt?.slice(0, 60)));
  await pg.keyboard.press("Escape");

  // ---- engine down → short error + link to the website ----
  await h.setSettings("translate", { endpoints: { google: { translate: h.urlA("/tr-missing") } } });
  await selectText(pg, "#en", 10, 15);
  txt = await waitPopup(h, pg, (t) => t.includes("Lỗi"));
  const link = await popupEval(pg, "return root.querySelector('.tr-note a')?.href ?? null");
  h.check("translate: engine error shows message + link", txt?.includes("Lỗi dịch") && txt.includes("404") && link?.startsWith("https://translate.google.com/"), JSON.stringify(txt?.slice(0, 90)));
  await pg.keyboard.press("Escape");
  await pg.close();

  // ---- options tab: endpoints editor + health check ----
  await h.setSettings("translate", base);
  const opt = await h.ctx.newPage();
  await opt.goto(`chrome-extension://${h.extId}/options.html#translate`);
  await opt.waitForSelector("#tr-health", { timeout: 5000 });
  const ep = await opt.$eval('input[data-key="google.translate"]', (e) => e.value);
  h.check("translate: options shows endpoint override", ep === h.urlA("/tr-gtx"), ep);
  await opt.click("#tr-health");
  await opt.waitForFunction(() => /[✓✗]/.test(document.querySelector(".tr-result")?.textContent ?? ""), null, { timeout: 5000 }).catch(() => {});
  const health = await opt.$eval(".tr-result", (e) => e.textContent);
  h.check("translate: 'Kiểm tra kết nối' against the mock", health.startsWith("✓") && health.includes("Xin chào"), health);
  await opt.close();

  await h.setSettings("translate", { endpoints: {}, ttsEngine: "google", target2: "" });
  await h.setSettings("furigana", { autoStart: true });
}
