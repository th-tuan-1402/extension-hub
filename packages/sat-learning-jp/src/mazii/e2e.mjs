// Mazii provider against a mock API served by the harness (no live mazii.net calls):
// popup rendering (meanings, Hán Việt, examples, link), error states, options tab + health check.
import { readFileSync } from "node:fs";

const fx = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

const PAGE = `<!doctype html><meta charset="utf-8"><body style="font-size:24px;padding:40px">
<p id="ja">私は毎日学校で日本語を勉強しています。</p>
<p id="ja2">猫が好きです。</p>
</body>`;

const charPoint = (frame, sel, n) =>
  frame.evaluate(
    ([s, i]) => {
      const t = document.querySelector(s).firstChild;
      const r = document.createRange();
      r.setStart(t, i);
      r.setEnd(t, i + 1);
      const b = r.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    },
    [sel, n],
  );

const maziiSection = (frame) =>
  frame.evaluate(() => {
    const sec = document.querySelector("lens-hub-popup")?.shadowRoot?.querySelector('section[data-key="mazii:mazii"]');
    if (!sec) return null;
    const a = sec.querySelector(".mz-foot a");
    return { text: sec.innerText, href: a?.href ?? null, target: a?.target ?? null, waiting: !!sec.querySelector(".wait") };
  });

async function hoverLookup(pg, sel, n) {
  await pg.keyboard.press("Escape");
  await pg.mouse.move(5, 5);
  const p = await charPoint(pg.mainFrame(), sel, n);
  await pg.mouse.move(p.x, p.y);
  await pg.keyboard.down("Shift");
  await pg.mouse.move(p.x + 1, p.y);
  let sec = null;
  for (let i = 0; i < 40; i++) {
    await pg.waitForTimeout(150);
    sec = await maziiSection(pg.mainFrame());
    if (sec && !sec.waiting) break;
  }
  await pg.keyboard.up("Shift");
  return sec;
}

const setSecret = (h, patch) =>
  h.swOf("mazii").evaluate(async (p) => {
    const cur = (await chrome.storage.local.get("s:mazii"))["s:mazii"] ?? {};
    await chrome.storage.local.set({ "s:mazii": { ...cur, ...p } });
  }, patch);

export default async function (h) {
  let wordCalls = 0;
  h.route("/mz", PAGE);
  h.route("/mz-api/word", () => (wordCalls++, fx("word-gakkou.javi.json")));
  h.route("/mz-api/kanji", fx("kanji-gakkou.javi.json"));
  h.route("/mz-api/encrypted", fx("encrypted.json"));
  h.route("/mz-api/empty", '{"status":200,"data":{"words":[],"suggestWords":[]}}');

  await h.setSettings("annotate", { autoStart: false }); // plain text for exact hit-testing
  await h.setSettings("mazii", { baseUrl: h.urlA(""), wordPath: "/mz-api/word", kanjiPath: "/mz-api/kanji" });
  await setSecret(h, { secret: "e2e-test-value" });

  const pg = await h.ctx.newPage();
  await pg.goto(h.urlA("/mz"));
  await pg.waitForTimeout(1200);

  // ---- happy path: hover 校 of 学校 ----
  const ok = await hoverLookup(pg, "#ja", 5);
  const t = ok?.text ?? "";
  h.check("mazii: popup section renders meaning", t.includes("trường học"), JSON.stringify(t.slice(0, 80)));
  h.check("mazii: word Hán Việt + reading + level", t.includes("HỌC GIÁO") && t.includes("がっこう") && t.includes("N5"));
  h.check("mazii: word class in Vietnamese", t.includes("danh từ"));
  h.check("mazii: one example (default maxExamples=1)", t.includes("学校で学ぶ") && !t.includes("学校がないのを"));
  h.check("mazii: kanji block with Hán Việt, on/kun", t.includes("GIÁO, HIỆU, HÀO") && t.includes("On: ガク") && t.includes("Kun: まな.ぶ"));
  h.check(
    "mazii: 'Mở trên Mazii' link opens new tab",
    ok?.href === "https://mazii.net/vi-VN/search/word/javi/%E5%AD%A6%E6%A0%A1" && ok?.target === "_blank",
    ok?.href,
  );

  // ---- cache: same word again → no second request ----
  const before = wordCalls;
  await hoverLookup(pg, "#ja", 4); // 学 of 学校 → same word
  h.check("mazii: repeated lookup served from cache", wordCalls === before, `calls ${before} → ${wordCalls}`);

  // ---- missing secret header → API returns encryptedData → readable error + link ----
  await h.setSettings("mazii", { wordPath: "/mz-api/encrypted" });
  const enc = await hoverLookup(pg, "#ja2", 0);
  h.check(
    "mazii: encrypted response → Vietnamese error + link",
    enc?.text.includes("x-no-encryption") && enc?.href?.startsWith("https://mazii.net/"),
    JSON.stringify(enc?.text.slice(0, 90)),
  );

  // ---- endpoint broken (404) ----
  await h.setSettings("mazii", { wordPath: "/mz-api/gone" });
  const e404 = await hoverLookup(pg, "#ja2", 2); // 好 of 好き
  h.check("mazii: HTTP error shown, never blank", e404?.text.includes("HTTP 404") && !!e404?.href, JSON.stringify(e404?.text.slice(0, 80)));

  // ---- no entry ----
  await h.setSettings("mazii", { wordPath: "/mz-api/empty", showKanji: false });
  const none = await hoverLookup(pg, "#ja", 7); // 日本語
  h.check("mazii: no entry → short note + link", none?.text.includes("Mazii không có mục từ này") && !!none?.href, JSON.stringify(none?.text.slice(0, 60)));

  // ---- disabled → section removed ----
  await h.setSettings("mazii", { enabled: false });
  await pg.waitForTimeout(300);
  await hoverLookup(pg, "#ja", 11); // 勉強
  const off = await maziiSection(pg.mainFrame());
  const popup = await h.popupText(pg.mainFrame());
  // only a satellite module has a switch; built into the hub (all-in-one build) it is always on
  if (h.sats.mazii) h.check("mazii: disabled → no Mazii section", off === null && popup !== null, JSON.stringify(popup?.slice(0, 40)));
  else h.check("mazii: built into the hub → always on (a saved enabled:false is ignored)", off !== null, JSON.stringify(popup?.slice(0, 40)));
  await h.setSettings("mazii", { enabled: true, wordPath: "/mz-api/word", showKanji: true });

  // ---- options tab ----
  const opt = await h.ctx.newPage();
  await opt.goto(h.optionsUrl("mazii"));
  await opt.waitForSelector(".mz-opt [data-out=health]", { state: "attached", timeout: 5000 });
  await opt.waitForFunction(() => document.querySelector(".mz-opt [data-out=auth]")?.textContent.length > 0, null, { timeout: 5000 });
  const auth = await opt.$eval(".mz-opt [data-out=auth]", (e) => e.textContent);
  h.check("mazii options: login status shown", /đăng nhập|token/i.test(auth), JSON.stringify(auth));
  const secretVisible = await opt.evaluate(() => document.body.innerText.includes("e2e-test-value") || [...document.querySelectorAll("input")].some((i) => i.value === "e2e-test-value"));
  h.check("mazii options: secret value never displayed", !secretVisible);
  await opt.click('button:has-text("Kiểm tra kết nối")'); // the guide tooltip also mentions this text
  const tips = await opt.$$eval(".mz-opt .mz-info", (els) => els.map((e) => e.querySelector(".mz-tip").innerText));
  h.check(
    "mazii options: info guides for header + token",
    tips.length === 2 && tips[0].includes("requestXHTMLPost") && tips[1].includes("token-id"),
    `${tips.length} guides`,
  );
  await opt.waitForFunction(() => !/Đang kiểm tra/.test(document.querySelector(".mz-opt [data-out=health]").textContent), null, { timeout: 10000 });
  const health = await opt.$eval(".mz-opt [data-out=health]", (e) => e.textContent);
  h.check("mazii options: health check OK against mock", health.startsWith("Kết nối tốt") && health.includes("trường học"), JSON.stringify(health));

  const baseIn = '.mz-opt input[data-field="baseUrl"]';
  h.check("mazii options: endpoint editor shows current base", (await opt.$eval(baseIn, (e) => e.value)) === h.urlA(""));
  await opt.click("text=Khôi phục mặc định");
  await opt.waitForTimeout(400);
  const stored = await h.swOf("mazii").evaluate(async () => (await chrome.storage.sync.get("m:mazii"))["m:mazii"] ?? {});
  h.check(
    "mazii options: 'Khôi phục mặc định' resets endpoint",
    (await opt.$eval(baseIn, (e) => e.value)) === "https://mazii.net" && !("baseUrl" in stored) && !("wordPath" in stored),
    JSON.stringify(stored),
  );
  await opt.close();

  // ---- clean up ----
  await h.swOf("mazii").evaluate(() => Promise.all([chrome.storage.sync.remove("m:mazii"), chrome.storage.local.remove("s:mazii")]));
  await h.setSettings("annotate", { autoStart: true });
  await pg.close();
}
