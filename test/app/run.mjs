// Smoke test of the app's web folder in desktop Chromium (a phone-sized page): `npm run build:app` first.
//   node test/app/run.mjs [--headed]
// Covers what runs the same on a device: the chrome.* layer (shell ↔ background ↔ offscreen ↔ pages), storage that
// survives a restart, tabs, the reader (fetch, clean-up, content script, links, back). Native parts (Capacitor HTTP,
// the Android back button, the system browser) are not reachable here.
// Env: APP_OUT (as scripts/build-app.mjs), CHROMIUM=<chrome.exe>, APP_PORT (default 8741; the test site is on +1).
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { homedir } from "node:os";

const www = resolve(process.env.APP_OUT || "dist-app", "www");
if (!existsSync(join(www, "index.html"))) {
  console.error(`${www}: not built — run npm run build:app`);
  process.exit(1);
}
const PORT = Number(process.env.APP_PORT ?? 8741);
const APP = `http://localhost:${PORT}/`;
const SITE = `http://127.0.0.1:${PORT + 1}/`;

function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const base = join(homedir(), "AppData/Local/ms-playwright");
  const dirs = existsSync(base) ? readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9))) : [];
  for (const d of dirs) {
    for (const sub of ["chrome-win64/chrome.exe", "chrome-win/chrome.exe", "chrome-linux/chrome"]) {
      const p = join(base, d, sub);
      if (existsSync(p)) return p;
    }
  }
  return undefined; // Playwright's own default
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".wasm": "application/wasm" };
const appServer = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, APP).pathname);
  const file = join(www, path === "/" ? "index.html" : path);
  if (!file.startsWith(www) || !existsSync(file)) return void res.writeHead(404).end("not found");
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
// a web site the reader opens: allows any origin, as the native HTTP of a device needs no CORS at all
const SITE_PAGES = {
  "/a.html": `<!doctype html><html lang="ja"><head><title>記事A</title><script>window.__ran = 1</script></head>
    <body onload="window.__ran = 2"><h1 id="t">日本語を勉強する</h1><p>これは読み物です。</p>
    <img src="x" onerror="window.__ran = 3"><iframe src="/b.html"></iframe>
    <a id="next" href="/b.html" target="_blank">次へ</a> <a id="js" href="javascript:window.__ran=4">x</a> <a id="frag" href="#t">top</a></body></html>`,
  "/b.html": `<!doctype html><html lang="en"><head><title>Page B</title></head><body><p id="b">Second page</p></body></html>`,
};
const siteServer = createServer((req, res) => {
  const body = SITE_PAGES[new URL(req.url, SITE).pathname];
  if (!body) return void res.writeHead(404, { "access-control-allow-origin": "*" }).end("not found");
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "access-control-allow-origin": "*" }).end(body);
});
await Promise.all([new Promise((ok) => appServer.listen(PORT, "127.0.0.1", ok)), new Promise((ok) => siteServer.listen(PORT + 1, "127.0.0.1", ok))]);

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "  ok  " : "  FAIL"} ${name}${ok || !detail ? "" : ` — ${detail}`}`);
};

const browser = await chromium.launch({ executablePath: findChromium(), headless: !process.argv.includes("--headed") });
const context = await browser.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true });
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e?.message ?? e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

const frameOf = async (match) => {
  for (let i = 0; i < 100; i++) {
    const f = page.frames().find((x) => match(x.url()));
    // the frame has its address before its first script (app-shim.js) has run: wait for its chrome
    if (f && (await f.evaluate(() => !!window.__lhApp).catch(() => false))) return f;
    await page.waitForTimeout(100);
  }
  throw new Error("frame not found");
};
const send = (frame, msg) => frame.evaluate((m) => chrome.runtime.sendMessage(m), msg);

try {
  // ----- start -----
  await page.goto(APP);
  await page.waitForSelector("body[data-ready='1']", { timeout: 20000 });
  check("shell starts, no fatal error", !(await page.$(".fatal")));
  const tiles = await page.$$eval("#tiles .tile-title", (els) => els.map((e) => e.textContent));
  check("home lists the hub's pages", ["Ôn tập", "Sổ từ", "Highlight", "Bảng ghim", "Cài đặt"].every((t) => tiles.includes(t)), tiles.join(", "));

  // ----- an extension page in a tab, talking to the background -----
  await page.click("#tiles .tile:has-text('Cài đặt')");
  const options = await frameOf((u) => u.includes("/options.html"));
  await options.waitForSelector("#nav a, #nav button", { state: "attached", timeout: 10000 }); // a phone shows the <select> instead
  check("options page renders its menu", (await options.$$("#nav a, #nav button")).length > 3);
  check("options shows the hub version", /\d+\.\d+/.test(await options.$eval("#version", (e) => e.textContent)));
  const pong = await send(options, { hub: "call", mod: "core", method: "ping" });
  check("page → background (core.ping)", pong?.result === "pong", JSON.stringify(pong));
  const tabsSeen = await options.evaluate(async () => ({ mine: (await chrome.tabs.getCurrent())?.url, all: (await chrome.tabs.query({})).length }));
  check("chrome.tabs sees the tab", tabsSeen.mine?.endsWith("/options.html") && tabsSeen.all === 1, JSON.stringify(tabsSeen));
  check("bar shows the page title", (await page.textContent("#b-title")).includes("Lens Hub"));

  // ----- background → offscreen (kuromoji dictionary) -----
  const tok = await send(options, { hub: "call", mod: "furigana", method: "tokenize", payload: { texts: ["日本語を勉強する"], mode: "hiragana" } });
  check("background → offscreen: furigana tokenizes", JSON.stringify(tok?.result ?? "").includes("にほんご"), JSON.stringify(tok).slice(0, 200));

  // ----- storage: change events, and a restart -----
  const heard = await options.evaluate(
    () =>
      new Promise((ok) => {
        chrome.storage.onChanged.addListener((c, area) => c["app:test"] && ok({ area, v: c["app:test"].newValue }));
        chrome.storage.local.set({ "app:test": { n: 1 } });
      }),
  );
  check("storage.onChanged fires", heard.area === "local" && heard.v?.n === 1, JSON.stringify(heard));

  // ----- reader: a web page -----
  await page.click("#b-home");
  await page.fill("#q", `${SITE}a.html`);
  await page.click("#go button[type=submit]");
  const reader = await frameOf((u) => u.includes("/reader.html?u="));
  await reader.waitForSelector("#t", { timeout: 10000 });
  // the annotate module may already have drawn furigana over the heading: read it without the <rt>
  const heading = await reader.$eval("#t", (h) => {
    const c = h.cloneNode(true);
    c.querySelectorAll("rt, rp").forEach((n) => n.remove());
    return c.textContent;
  });
  check("reader shows the page", heading === "日本語を勉強する", heading);
  check("reader: nothing of the page runs", (await reader.evaluate(() => window.__ran)) === undefined && !(await reader.$("iframe, [onload], [onerror]")) && (await reader.evaluate(() => [...document.scripts].every((s) => !s.textContent && /^(app-|http:\/\/localhost:)/.test(s.getAttribute("src"))))));
  check("reader: javascript: link is dead", !(await reader.$eval("#js", (a) => a.hasAttribute("href"))));
  await reader.waitForSelector("lens-hub-fab", { state: "attached", timeout: 10000 });
  check("reader: the hub's content script runs (floating button)", true);
  check("reader: the hub's code sees the page's address", (await reader.evaluate(() => window.__lhLocation.href)) === `${SITE}a.html`);
  await page.waitForFunction(() => document.getElementById("b-title").textContent === "記事A", null, { timeout: 5000 }).catch(() => {});
  check("tab takes the page's title and address", (await page.textContent("#b-title")) === "記事A" && (await options.evaluate(async (u) => (await chrome.tabs.query({ active: true }))[0]?.url === u, `${SITE}a.html`)));
  const ping2 = await send(reader, { hub: "call", mod: "core", method: "ping" });
  check("content → background", ping2?.result === "pong");

  // furigana on the page: the annotate module draws <ruby> when its layer is on
  const where = await send(reader, { hub: "call", mod: "highlight", method: "whereAmI", payload: { index: 0, href: `${SITE}a.html`, title: "記事A" } }).catch((e) => ({ error: String(e) }));
  check("highlight knows the page by its real address", JSON.stringify(where).includes(`127.0.0.1:${PORT + 1}`), JSON.stringify(where).slice(0, 200));

  // ----- links stay in the reader; back returns -----
  await reader.click("#frag");
  check("fragment link stays on the page", page.frames().some((f) => f.url().includes(encodeURIComponent(`${SITE}a.html`))));
  await reader.click("#next");
  const second = await frameOf((u) => u.includes(encodeURIComponent(`${SITE}b.html`)));
  await second.waitForSelector("#b", { timeout: 10000 });
  check("a link opens in the same tab", (await page.$$("#stage iframe")).length === 2);
  await page.click("#b-back");
  const again = await frameOf((u) => u.includes(encodeURIComponent(`${SITE}a.html`)));
  await again.waitForSelector("#t", { timeout: 10000 });
  check("back returns to the previous page", true);

  // ----- a page saves a file: <a download> with a blob: URL it revokes at once -----
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 10000 }).catch(() => null),
    options.evaluate(() => {
      const href = URL.createObjectURL(new Blob(["id,word\n1,猫\n"], { type: "text/csv" }));
      Object.assign(document.createElement("a"), { href, download: "vocab.csv" }).click();
      URL.revokeObjectURL(href);
    }),
  ]);
  check("a page's file is saved", download?.suggestedFilename() === "vocab.csv", download?.suggestedFilename());
  const sync = await send(options, { hub: "call", mod: "store", method: "info" }).catch((e) => ({ error: String(e) }));
  check("no Google (Chrome sync) channel in the app", Array.isArray(sync?.result?.providers) && sync.result.providers.length === 2 && !JSON.stringify(sync.result).includes("chrome-sync"), JSON.stringify(sync).slice(0, 120));

  // ----- reader: a pasted text -----
  await page.click("#b-home");
  await page.fill("#q", "東京に行きます。\n明日は雨です。");
  await page.click("#go button[type=submit]");
  const text = await frameOf((u) => u.includes("/reader.html?t="));
  await text.waitForSelector("article.lh-reader-text p", { timeout: 10000 });
  check("reader shows a pasted text", (await text.$$("article.lh-reader-text p")).length === 2);
  const openCount = await (async () => (await page.click("#b-home"), (await page.$$("#open li")).length))();
  check("home lists the open tabs", openCount === 3, String(openCount));

  // ----- focus: blocked sites — the open tab and a new one go to the hub's "blocked" page -----
  await options.evaluate(async () => {
    const all = [0, 1, 2, 3, 4, 5, 6];
    await chrome.storage.sync.set({ "m:focus": { blockList: "127.0.0.1", windows: [{ days: all, from: "00:00", to: "23:59" }, { days: all, from: "23:59", to: "00:00" }] } });
    for (let i = 0; i < 50 && !(await chrome.declarativeNetRequest.getDynamicRules()).length; i++) await new Promise((r) => setTimeout(r, 100));
  });
  const wasOpen = await frameOf((u) => u.endsWith(`/modules/focus/blocked.html#${SITE}a.html`)).catch(() => null);
  check("focus: a tab already on a blocked site goes to the blocked page", !!wasOpen);
  await page.fill("#q", `${SITE}b.html`);
  await page.click("#go button[type=submit]");
  const blocked = await frameOf((u) => u.endsWith(`/modules/focus/blocked.html#${SITE}b.html`)).catch(() => null);
  check("focus: a blocked site opens the blocked page", !!blocked);
  await options.evaluate(async () => {
    await chrome.storage.sync.remove("m:focus");
    for (let i = 0; i < 50 && (await chrome.declarativeNetRequest.getDynamicRules()).length; i++) await new Promise((r) => setTimeout(r, 100));
  });

  // ----- restart: storage and recent list are kept -----
  await page.reload();
  await page.waitForSelector("body[data-ready='1']", { timeout: 20000 });
  check("recent list survives a restart", (await page.$$("#recent li")).length >= 2);
  await page.click("#tiles .tile:has-text('Sổ từ')");
  const notebook = await frameOf((u) => u.includes("/notebook.html"));
  const kept = await notebook.evaluate(async () => (await chrome.storage.local.get("app:test"))["app:test"]);
  check("storage survives a restart", kept?.n === 1, JSON.stringify(kept));
  for (const title of ["Ôn tập", "Highlight", "Bảng ghim", "Tập trung"]) {
    await page.click("#b-home");
    await page.click(`#tiles .tile:has-text('${title}')`);
    await page.waitForTimeout(700);
  }
  check("every page of the hub opens", (await page.$$("#stage iframe")).length === 5);

  // ----- the board on a phone: "Thêm thẻ" slides over the board, "Chi tiết" is a sheet that opens / folds -----
  await page.click("#b-home");
  await page.click("#tiles .tile:has-text('Bảng ghim')");
  const board = await frameOf((u) => u.includes("/board.html"));
  await board.waitForSelector("#insp h2", { state: "attached", timeout: 10000 });
  const panels = () =>
    board.evaluate(() => {
      const box = (id) => document.getElementById(id).getBoundingClientRect();
      const shown = (id) => !!document.getElementById(id).getClientRects().length;
      return { drawer: shown("drawer"), insp: shown("insp"), vp: Math.round(box("vp").width), top: Math.round(box("inspHandle").top), inspBottom: Math.round(box("insp").bottom), title: document.getElementById("inspTitle").textContent };
    });
  let p = await panels();
  check("board (phone): starts with the board alone, full width", !p.drawer && !p.insp && p.vp === 390 && p.title === "Bảng", JSON.stringify(p));
  await board.click("#drawerBtn");
  p = await panels();
  check("board (phone): Thêm thẻ slides over the board", p.drawer && p.vp === 390, JSON.stringify(p));
  await board.click("#scrim", { position: { x: 375, y: 300 } });
  check("board (phone): a tap beside the drawer closes it", !(await panels()).drawer);
  await board.click("#inspHandle");
  p = await panels();
  check("board (phone): the handle opens the Chi tiết sheet above it", p.insp && p.inspBottom <= p.top + 1 && p.vp === 390, JSON.stringify(p));
  await board.click("#inspHandle");
  check("board (phone): … and folds it", !(await panels()).insp);
  // two fingers zoom the board (pointer events as a touch screen sends them)
  const zoomed = await board.evaluate(() => {
    const vp = document.getElementById("vp");
    const r = vp.getBoundingClientRect();
    const ev = (type, id, x, y) => vp.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: "touch", isPrimary: id === 1, button: 0, clientX: r.left + x, clientY: r.top + y, bubbles: true, cancelable: true }));
    const before = document.getElementById("zoomVal").textContent;
    ev("pointerdown", 1, 150, 300);
    ev("pointerdown", 2, 250, 300);
    ev("pointermove", 2, 300, 300);
    ev("pointermove", 1, 100, 300);
    ev("pointerup", 1, 100, 300);
    return { before, after: document.getElementById("zoomVal").textContent };
  });
  check("board (phone): two fingers zoom", parseInt(zoomed.after) > parseInt(zoomed.before), JSON.stringify(zoomed));

  // ----- the notebook on a phone: the filters fold away behind "Bộ lọc" -----
  await page.click("#b-home");
  await page.click("#tiles .tile:has-text('Sổ từ')");
  await notebook.waitForSelector("#filters h3", { state: "attached", timeout: 10000 });
  const filtersShown = () => notebook.evaluate(() => !!document.getElementById("filters").getClientRects().length);
  const folded = !(await filtersShown());
  await notebook.click("#filterBtn");
  check("notebook (phone): filters start folded, Bộ lọc opens them", folded && (await filtersShown()));

  // ----- the floating bubble's picture (Android: FloatService shows this page): the animated pig -----
  const pig = await context.newPage();
  await pig.goto(`${APP}float-pig.html`);
  const moving = await pig.evaluate(() => ({ anim: getComputedStyle(document.querySelector(".hg .float")).animationName, bg: getComputedStyle(document.body).backgroundColor, scripts: document.scripts.length }));
  check("bubble: the pig is animated, on a clear page", moving.anim === "hg-float" && moving.bg === "rgba(0, 0, 0, 0)" && moving.scripts === 0, JSON.stringify(moving));
  await pig.close();

  // ----- the lookup popup (Android: over another app) — its look and its lookup, in a browser -----
  await page.goto(`${APP}#float=${encodeURIComponent("日本語")}`);
  await page.reload();
  await page.waitForSelector("html[data-popup] body[data-ready='1']", { timeout: 20000 });
  const sheet = await frameOf((u) => u.includes("/reader.html?f="));
  await sheet.waitForSelector("article.lh-reader-float p", { timeout: 10000 });
  check("popup: shows the copied text in a sheet", (await sheet.textContent("article.lh-reader-float")) === "日本語" && !(await page.isVisible("#home")) && (await page.isVisible("#bar")));
  const looked = await sheet.waitForSelector("lens-hub-popup", { state: "attached", timeout: 10000 }).then(() => true, () => false);
  check("popup: a short text is looked up at once", looked);
  const box = await page.$eval("#stage", (s) => s.getBoundingClientRect().toJSON());
  check("popup: the sheet sits at the bottom, the rest is clear", box.top > 150 && box.bottom > 700 && (await page.evaluate(() => getComputedStyle(document.body).backgroundColor)) === "rgba(0, 0, 0, 0)", JSON.stringify(box));
  await page.click("#b-close");
  check("popup: ✕ closes it", (await page.$$("#stage iframe")).length === 0);

  const real = errors.filter((e) => !/favicon|net::ERR_|Failed to load resource/.test(e));
  check("no script errors", real.length === 0, real.slice(0, 5).join(" | "));
} catch (e) {
  check(`run: ${e?.message ?? e}`, false);
  if (errors.length) console.log("  console errors:", errors.slice(0, 8).join(" | "));
} finally {
  await browser.close();
  appServer.close();
  siteServer.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
