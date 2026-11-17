// Furigana (layer "ja.reading" of the annotate engine) in every kind of frame, dynamic content,
// shadow DOM, React-style updates, menu toggle, romaji (layer option, live), options (tab Chú thích).
const FRAME = (title) => `<!doctype html><meta charset="utf-8"><body><p id="t">${title}は日本語の勉強です。</p></body>`;

const PAGE = (crossUrl) => `<!doctype html><html><head><meta charset="utf-8"><title>漢字タイトル</title></head><body>
<p id="top">東京で天気を確認しました。</p>
<textarea id="ta">入力欄の漢字</textarea>
<div id="react"></div>
<div id="host"></div>
<iframe id="same" src="/fg-frame?n=同一"></iframe>
<iframe id="cross" src="${crossUrl}"></iframe>
<iframe id="srcdoc" srcdoc="<p id='t'>埋め込み文書の内容</p>"></iframe>
<iframe id="blank"></iframe>
<script>
  document.getElementById('blank').contentDocument.body.innerHTML = "<p id='t'>空白フレームの文章</p>";
  const tn = document.createTextNode("最初の文章");
  document.getElementById('react').append(tn);
  window.__tn = tn;
  const sr = document.getElementById('host').attachShadow({mode:'open'});
  sr.innerHTML = "<span id='t'>影の中の漢字</span>";
  setTimeout(() => {
    const p = document.createElement('p'); p.id = 'late'; p.textContent = '後から追加された段落';
    document.body.append(p);
    const f = document.createElement('iframe'); f.id = 'late-frame'; f.src = '/fg-frame?n=遅延';
    document.body.append(f);
  }, 1500);
</script></body></html>`;

export default async function (h) {
  h.route("/fg-frame", (url) => FRAME(url.searchParams.get("n")));
  h.route("/fg", PAGE(h.urlB("/fg-frame?n=別")));

  const pg = await h.ctx.newPage();
  const t0 = Date.now();
  await pg.goto(h.urlA("/fg"));
  await pg.waitForSelector("#top ruby.fl-r", { timeout: 20000 });
  console.log(`first furigana after ${Date.now() - t0} ms (includes dictionary load)`);
  await pg.waitForTimeout(3000);

  const rubyIn = (frame, sel = "#t") =>
    frame.evaluate((s) => {
      const el = document.querySelector(s);
      return el
        ? [...el.querySelectorAll("ruby.fl-r")].map((r) => r.firstChild.textContent + "(" + r.querySelector("rt").textContent + ")").join(" ")
        : null;
    }, sel);
  const frameBy = async (id) => (await pg.$(`#${id}`)).contentFrame();

  const top = await rubyIn(pg.mainFrame(), "#top");
  h.check("furigana: top page", top?.includes("東京(とうきょう)"), top);
  h.check("furigana: textarea untouched", (await pg.$eval("#ta", (e) => e.value)) === "入力欄の漢字");
  h.check("furigana: <title> untouched", (await pg.title()) === "漢字タイトル");
  for (const id of ["same", "cross", "srcdoc", "blank", "late-frame"]) {
    const got = await rubyIn(await frameBy(id));
    h.check(`furigana: iframe ${id}`, !!got, got ?? "no ruby");
  }
  h.check("furigana: dynamic paragraph", !!(await rubyIn(pg.mainFrame(), "#late")));
  const shadow = await pg.evaluate(() => document.getElementById("host").shadowRoot.querySelectorAll("ruby.fl-r").length);
  h.check("furigana: open shadow DOM", shadow > 0, `${shadow} ruby`);

  await pg.evaluate(() => (window.__tn.nodeValue = "新しい言葉"));
  await pg.waitForTimeout(800);
  const react = await pg.$eval("#react", (e) => e.innerText.replace(/\s+/g, ""));
  h.check("furigana: page-updated text node re-furiganated", react.includes("新") && !react.includes("最初"), react);

  // Toggle annotations off via the floating menu item (top frame) → all frames revert.
  const item = await h.menuButton(pg, "annotate:toggle");
  const wasOn = await item.evaluate((e) => e?.getAttribute("aria-checked"));
  await item.evaluate((e) => e.click());
  await pg.waitForTimeout(600);
  const leftTop = await pg.evaluate(() => document.querySelectorAll("ruby.fl-r").length);
  const crossLeft = await (await frameBy("cross")).evaluate(() => document.querySelectorAll("ruby.fl-r").length);
  const topText = await pg.$eval("#top", (e) => e.textContent);
  h.check(
    "furigana: menu toggle off reverts top + iframes",
    wasOn === "true" && leftTop === 0 && crossLeft === 0 && topText === "東京で天気を確認しました。",
    `menu=${wasOn} top=${leftTop} cross=${crossLeft} "${topText}"`,
  );

  // Romaji mode (option of the reading layer), turned back on through the module's own message.
  await h.setSettings("annotate", { layers: { "ja.reading": { opts: { mode: "romaji" } } } });
  await item.evaluate((e) => e.click());
  await pg.waitForSelector("#top ruby.fl-r", { timeout: 5000 });
  let romaji = await rubyIn(pg.mainFrame(), "#top");
  for (let i = 0; i < 20 && !romaji?.includes("toukyou"); i++) {
    await pg.waitForTimeout(200);
    romaji = await rubyIn(pg.mainFrame(), "#top");
  }
  h.check("furigana: romaji mode", romaji?.includes("東京(toukyou)"), romaji);
  // switching back re-annotates the open page
  await h.setSettings("annotate", { layers: {} });
  let back = "";
  for (let i = 0; i < 30 && !back?.includes("東京(とうきょう)"); i++) {
    await pg.waitForTimeout(200);
    back = await rubyIn(pg.mainFrame(), "#top");
  }
  h.check("furigana: changing the script live re-annotates the page", back?.includes("東京(とうきょう)"), back);

  const opt = await h.ctx.newPage();
  await opt.goto(`chrome-extension://${h.extId}/options.html#annotate`);
  await opt.waitForSelector(".preview ruby.fl-r", { timeout: 10000 });
  h.check("furigana: options preview (tab Chú thích)", (await opt.$$(".preview ruby.fl-r")).length > 3);
  const modes = await opt.$$('#panel-annotate [data-layer="ja.reading"] [data-opt="mode"] input[type="radio"]');
  const colorRows = await opt.evaluate(() => ["colorEnabled", "colorBy", "colorWhat", "colorTheme"].every((k) => document.querySelector(`#panel-annotate [data-layer="ja.reading"] [data-opt="${k}"]`)));
  h.check("furigana: reading options (script, colors by level) in the Japanese card of tab Chú thích", modes.length === 3 && colorRows, `${modes.length} ${colorRows}`);
  // coloring on → preview words colored, legend shown
  await opt.evaluate(() => document.querySelector('#panel-annotate [data-layer="ja.reading"] [data-opt="colorEnabled"] input').click());
  const colored = await opt
    .waitForFunction(() => [...document.querySelectorAll('.preview rt[data-l="ja.reading"]')].some((r) => r.style.color) && document.querySelectorAll('#panel-annotate [data-layer="ja.reading"] .legend .chip').length === 5, null, { timeout: 8000 })
    .then(() => true, () => false);
  h.check("furigana: color by level (preview colored + legend)", colored);
  const tabs = await opt.$$eval("#nav a", (as) => as.map((a) => a.textContent));
  h.check("furigana: no separate Furigana page", !tabs.includes("Furigana") && tabs.includes("Chú thích"), tabs.join(" | "));
  await h.setSettings("annotate", { layers: {} });
  await opt.close();
  await pg.close();
}
