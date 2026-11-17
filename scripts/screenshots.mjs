// README screenshots (npm run screenshots): loads dist/ in Chromium through the E2E harness and writes
// docs/images/*.png. Run `npm run build` first. The lookup popup's "Dịch" part needs the network.
import { mkdirSync } from "node:fs";
import { createHarness } from "../test/e2e/harness.mjs";

const OUT = "docs/images";
mkdirSync(OUT, { recursive: true });

const DEMO = `<!doctype html><meta charset="utf-8"><title>Bài đọc mẫu</title>
<body style="font:19px/1.7 Georgia,'Yu Mincho',serif;max-width:760px;margin:40px auto;padding:0 24px;color:#222;background:#fdfcf9">
<h1 style="font:600 28px system-ui">日本の四季 · Four seasons</h1>
<p id="ja">日本には四つの季節があります。春になると桜が咲き、多くの人が公園で花見を楽しみます。</p>
<p id="en">In spring, cherry blossoms cover the parks and people gather beneath the trees to celebrate the fleeting beauty of the season.</p>
<p id="en2">Autumn brings crisp air and maple leaves that turn the hillsides red and gold.</p>
</body>`;

/** Centre of the first occurrence of `word` in the visible text of `sel` (ruby annotations skipped). */
const wordPoint = (page, sel, word) =>
  page.evaluate(
    ([s, w]) => {
      const el = document.querySelector(s);
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (t) => (t.parentElement.closest("rt,rp") ? 2 : 1) });
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        const i = t.data.indexOf(w);
        if (i < 0) continue;
        const r = document.createRange();
        r.setStart(t, i);
        r.setEnd(t, i + w.length);
        const b = r.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      }
      return null;
    },
    [sel, word],
  );

const boxIn = (page, host, sel) =>
  page.evaluate(([hs, s]) => {
    const b = document.querySelector(hs)?.shadowRoot?.querySelector(s)?.getBoundingClientRect();
    return b ? { x: b.x, y: b.y, width: b.width, height: b.height } : null;
  }, [host, sel]);

const pad = (b, p, page) => {
  const vp = page.viewportSize();
  const x = Math.max(0, b.x - p);
  const y = Math.max(0, b.y - p);
  return { x, y, width: Math.min(vp.width - x, b.width + 2 * p), height: Math.min(vp.height - y, b.height + 2 * p) };
};

const h = await createHarness({});
try {
  h.route("/demo", DEMO);
  await h.setSettings("annotate", { autoStart: true, layers: { "en.ipa": { on: true, notebook: false }, "ja.reading": { on: true, notebook: false } } });
  const pg = await h.ctx.newPage();
  await pg.setViewportSize({ width: 1000, height: 600 });
  await pg.goto(h.urlA("/demo"));
  await pg.waitForFunction(() => document.querySelectorAll("#ja rt").length > 3 && document.querySelectorAll("#en rt").length > 3, null, { timeout: 20000 });
  await pg.waitForTimeout(800);
  await pg.screenshot({ path: `${OUT}/annotate.png`, clip: { x: 0, y: 0, width: 1000, height: 340 } });
  console.log(`${OUT}/annotate.png`);

  // lookup popup: Shift + hover
  const p = await wordPoint(pg, "#en", "blossoms");
  await pg.mouse.move(p.x, p.y);
  await pg.keyboard.down("Shift");
  await pg.mouse.move(p.x + 1, p.y);
  await pg.waitForTimeout(3000);
  await pg.keyboard.up("Shift");
  const pop = await boxIn(pg, "lens-hub-popup", ".pop");
  if (pop) {
    const top = Math.min(pop.y, p.y - 30);
    const x0 = Math.min(pop.x, p.x - 80);
    const x1 = Math.max(pop.x + pop.width, p.x + 80);
    await pg.screenshot({ path: `${OUT}/lookup.png`, clip: pad({ x: x0, y: top, width: x1 - x0, height: pop.y + pop.height - top }, 16, pg) });
    console.log(`${OUT}/lookup.png`);
  } else console.log("lookup popup did not open");
  await pg.keyboard.press("Escape");

  // floating menu
  const fab = await boxIn(pg, "lens-hub-fab", ".fab");
  await pg.mouse.click(fab.x + fab.width / 2, fab.y + fab.height / 2);
  await pg.mouse.move(10, 10);
  await pg.waitForTimeout(600);
  const menu = await boxIn(pg, "lens-hub-fab", ".menu");
  await pg.screenshot({ path: `${OUT}/menu.png`, clip: pad(menu, 24, pg) });
  console.log(`${OUT}/menu.png`);
  await pg.keyboard.press("Escape");

  // highlight + sidebar
  await pg.evaluate(() => {
    const t = document.querySelector("#en").firstChild ?? document.querySelector("#en");
    const r = document.createRange();
    r.selectNodeContents(document.querySelector("#en"));
    getSelection().removeAllRanges();
    getSelection().addRange(r);
    void t;
  });
  await pg.keyboard.press("Alt+A");
  await pg.waitForTimeout(600);
  await pg.evaluate(() => getSelection().removeAllRanges());
  await pg.keyboard.press("Alt+W");
  await pg.waitForTimeout(1200);
  await pg.screenshot({ path: `${OUT}/highlight.png` });
  console.log(`${OUT}/highlight.png`);

  // settings
  const opt = await h.ctx.newPage();
  await opt.setViewportSize({ width: 1100, height: 760 });
  await opt.goto(`chrome-extension://${h.extId}/options.html#annotate`);
  await opt.waitForTimeout(2500);
  await opt.screenshot({ path: `${OUT}/settings.png` });
  console.log(`${OUT}/settings.png`);

  // focus page
  const fo = await h.ctx.newPage();
  await fo.setViewportSize({ width: 1100, height: 720 });
  await fo.goto(`chrome-extension://${h.extId}/modules/focus/focus.html`);
  await fo.waitForTimeout(2000);
  await fo.screenshot({ path: `${OUT}/focus.png` });
  console.log(`${OUT}/focus.png`);
} finally {
  await h.close();
}
process.exit(0);
