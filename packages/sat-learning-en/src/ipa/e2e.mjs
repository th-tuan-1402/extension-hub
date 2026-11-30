// IPA section in the shared popup: hover, selection (word / phrase / too long), online fallback
// (served locally), error + link, speak button, Japanese ignored, options tab (test box, health check).
const PAGE = `<!doctype html><meta charset="utf-8"><body style="font-size:24px;padding:40px">
<p id="w">Say pronunciation slowly.</p>
<p id="p">The quick brown fox jumps over the lazy dog today.</p>
<p id="x">Unknown zxqvw and qwzrt here.</p>
<p id="ja">私は学校で勉強します。</p>
</body>`;

const charPoint = (frame, sel, n) =>
  frame.evaluate(
    ([s, i]) => {
      const node = document.querySelector(s).firstChild;
      const r = document.createRange();
      r.setStart(node, i);
      r.setEnd(node, i + 1);
      const b = r.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    },
    [sel, n],
  );

export default async function (h) {
  h.route("/ipa", PAGE);
  h.route("/ipa-api", (url) => {
    const w = url.searchParams.get("w");
    return w === "zxqvw" || w === "hello"
      ? JSON.stringify([{ word: w, phonetics: [{ text: w === "hello" ? "/həˈloʊ/" : "/ˈzɪkwəv/", audio: "" }] }])
      : JSON.stringify({ title: "No Definitions Found" });
  });
  await h.setSettings("annotate", { autoStart: false }); // plain text for exact hit-testing
  await h.setSettings("ipa", { online: true, onlineUrl: h.urlA("/ipa-api?w={word}") });
  const pg = await h.ctx.newPage();
  await pg.goto(h.urlA("/ipa"));
  await pg.waitForTimeout(1000);
  const main = pg.mainFrame();

  async function hover(sel, n) {
    const p = await charPoint(main, sel, n);
    await pg.mouse.move(p.x, p.y);
    await pg.keyboard.down("Shift");
    await pg.mouse.move(p.x + 1, p.y);
    await pg.waitForTimeout(1200);
    await pg.keyboard.up("Shift");
    return h.popupText(main);
  }
  async function select(sel, a, b) {
    await pg.keyboard.press("Escape");
    const q = await charPoint(main, sel, a);
    await pg.mouse.move(q.x, q.y);
    await pg.mouse.down();
    await pg.evaluate(
      ([s, a, b]) => {
        const t = document.querySelector(s).firstChild;
        const r = document.createRange();
        r.setStart(t, a);
        r.setEnd(t, b);
        getSelection().removeAllRanges();
        getSelection().addRange(r);
      },
      [sel, a, b],
    );
    await pg.mouse.up();
    await pg.waitForTimeout(1200);
    return h.popupText(main);
  }

  // ---- hover a word (offline CMUdict) ----
  const t1 = await hover("#w", 8); // "pronunciation"
  h.check("ipa: Shift+hover shows IPA section", t1?.includes("IPA") && t1.includes("/prəˌnʌnsiˈeɪʃən/"), JSON.stringify(t1));

  // ---- speak button → chrome.tts ----
  await h.swOf("ipa").evaluate(() => {
    globalThis.__spoken = [];
    chrome.tts.speak = (t) => globalThis.__spoken.push(t);
  });
  await pg.evaluate(() => document.querySelector("lens-hub-popup").shadowRoot.querySelector(".ipa-say").click());
  await pg.waitForTimeout(400);
  const spoken = await h.swOf("ipa").evaluate(() => globalThis.__spoken);
  h.check("ipa: speak button calls chrome.tts with the word", spoken?.[0] === "pronunciation", JSON.stringify(spoken));

  // ---- selections ----
  const t2 = await select("#p", 4, 19); // "quick brown fox"
  h.check("ipa: phrase selection → IPA per word", t2?.includes("/kwɪk braʊn fɑks/"), JSON.stringify(t2));
  const t3 = await select("#p", 0, 44); // 9 words
  h.check("ipa: long selection → no IPA section", t3 !== null && !t3.includes("IPA"), JSON.stringify(t3));

  // ---- online fallback (local endpoint), not-found, error + link ----
  const t4 = await select("#x", 8, 13); // "zxqvw"
  h.check("ipa: online fallback for a word missing offline", t4?.includes("/ˈzɪkwəv/") && t4.includes("online"), JSON.stringify(t4));
  const t5 = await select("#x", 18, 23); // "qwzrt" — online says not found
  h.check("ipa: not found anywhere → no IPA section", t5 !== null && !t5.includes("IPA"), JSON.stringify(t5));
  await h.setSettings("ipa", { onlineUrl: "http://127.0.0.1:9/{word}" });
  const t6 = await select("#x", 18, 23);
  const link = await pg.evaluate(() => document.querySelector("lens-hub-popup").shadowRoot.querySelector(".ipa-err a")?.href);
  h.check("ipa: online error → short error + web link", t6?.includes("Tra online lỗi") && link === "https://en.wiktionary.org/wiki/qwzrt", `${JSON.stringify(t6)} ${link}`);

  // ---- Japanese is not for this provider ----
  const t7 = await hover("#ja", 3); // 学校
  h.check("ipa: Japanese word → no IPA section", t7 !== null && !t7.includes("IPA"), JSON.stringify(t7?.slice(0, 40)));

  // ---- disabled (only a satellite module has a switch; built into the hub it is always on) ----
  await h.setSettings("ipa", { enabled: false });
  await pg.waitForTimeout(300);
  const t8 = await select("#w", 4, 17);
  if (h.sats.ipa) h.check("ipa: disabled → no IPA section", t8 !== null && !t8.includes("IPA"), JSON.stringify(t8));
  else h.check("ipa: built into the hub → always on (a saved enabled:false is ignored)", t8?.includes("IPA"), JSON.stringify(t8));
  await h.setSettings("ipa", { enabled: true, onlineUrl: h.urlA("/ipa-api?w={word}") });
  await pg.keyboard.press("Escape");

  // ---- options tab ----
  const opt = await h.ctx.newPage();
  await opt.goto(h.optionsUrl("ipa"));
  await opt.waitForSelector(".ipa-out .ipa-t", { timeout: 10000 });
  const info = await opt.$eval('[data-ipa="info"]', (e) => e.textContent);
  h.check("ipa: options shows data size", /126[.,]\d{3} từ/.test(info), info);
  await opt.fill('[data-ipa="test"]', "either");
  await opt.waitForFunction(() => document.querySelector(".ipa-out")?.innerText.includes("ˈaɪðɚ"), null, { timeout: 5000 }).catch(() => {});
  const test = await opt.$eval(".ipa-out", (e) => e.innerText);
  h.check("ipa: options test box", test.includes("/ˈiðɚ/") && test.includes("/ˈaɪðɚ/"), JSON.stringify(test));
  await opt.click('[data-ipa="check"]');
  await opt.waitForFunction(() => !document.querySelector('[data-ipa="health"]').textContent.includes("Đang"), null, { timeout: 8000 }).catch(() => {});
  const health = await opt.$eval('[data-ipa="health"]', (e) => e.textContent);
  h.check("ipa: Kiểm tra kết nối", health.startsWith("Kết nối tốt") && health.includes("həˈloʊ"), health);
  await opt.close();

  await h.setSettings("ipa", { onlineUrl: "https://api.dictionaryapi.dev/api/v2/entries/en/{word}" });
  await h.setSettings("annotate", { autoStart: true });
  await pg.close();
}
