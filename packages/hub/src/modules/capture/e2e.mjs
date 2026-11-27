// Capture: full page (menu) with fixed header/footer, visible (Alt+P), area (drag), element (Alt+Shift+E),
// inner scroller (Alt+Shift+P), editor (annotate, undo/redo, crop, PNG/PDF export + download),
// after-capture download, history page, options tab.
const BANDS = ["#1e3a8a", "#7c3aed", "#0e7490", "#a16207", "#be185d", "#334155", "#4d7c0f", "#9a3412"];
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

const LONG = `<!doctype html><meta charset="utf-8"><title>Trang dài</title>
<style>html,body{margin:0} .b{height:500px;color:#fff;font:20px sans-serif} .b a{color:#fff}
#hd{position:fixed;top:0;left:0;right:0;height:60px;background:#ff0000;z-index:5}
#ft{position:fixed;bottom:0;left:0;right:0;height:40px;background:#00ff00;z-index:5}
#tall{position:absolute;left:700px;top:1000px;width:300px;height:1500px;background:#222222;z-index:2}</style>
<div id="hd"></div>
${BANDS.map((c, i) => `<div class="b" style="background:${c}"><a href="https://example.com/band${i}" style="margin-left:40px">band ${i}</a></div>`).join("")}
<div id="tall"></div><div id="ft"></div>`;

const INNER = `<!doctype html><meta charset="utf-8"><title>Khung cuộn</title>
<style>html,body{margin:0;height:100%;overflow:hidden} #top{height:50px;background:#000}
#sc{position:absolute;top:50px;left:0;right:0;bottom:0;overflow:auto} .b{height:500px}</style>
<div id="top"></div><div id="sc">${BANDS.slice(0, 6).map((c) => `<div class="b" style="background:${c}"></div>`).join("")}</div>`;

// 18000 px: 6 bands of 3000 px (band 5 spans the 16384-px part boundary)
const HUGE = `<!doctype html><meta charset="utf-8"><title>Rất dài</title><style>html,body{margin:0}</style>
${BANDS.slice(0, 6).map((c) => `<div style="height:3000px;background:${c}"></div>`).join("")}`;

const near =(a, b, tol = 3) => a && b && a.slice(0, 3).every((v, i) => Math.abs(v - b[i]) <= tol);

export default async function (h) {
  h.route("/cap-long", LONG);
  h.route("/cap-inner", INNER);
  h.route("/cap-huge", HUGE);
  h.route("/cap-body", `<!doctype html><meta charset="utf-8"><style>html{height:100%;overflow:hidden}body{margin:0;height:100%;overflow-y:auto} .b{height:500px}</style>
${BANDS.slice(0, 6).map((c) => `<div class="b" style="background:${c}"></div>`).join("")}`);
  h.route("/cap-grow", `<!doctype html><meta charset="utf-8"><style>html,body{margin:0} .b{height:500px}</style>
${BANDS.slice(0, 4).map((c) => `<div class="b" style="background:${c}"></div>`).join("")}
<script>const B=${JSON.stringify(BANDS)};let n=4;addEventListener("scroll",()=>{if(n<8&&scrollY+innerHeight>=document.documentElement.scrollHeight-300){const d=document.createElement("div");d.className="b";d.style.background=B[n++];document.body.append(d);}});</script>`);
  h.route("/cap-nearly", `<!doctype html><meta charset="utf-8"><style>html,body{margin:0} #sc{height:100vh;overflow:auto} .b{height:500px} #ft{height:120px;background:#000}</style>
<div id="sc">${BANDS.slice(0, 6).map((c) => `<div class="b" style="background:${c}"></div>`).join("")}</div><div id="ft"></div>`);
  // viewer page (e.g. claude.ai artifact): app bar outside, the page scrolls inside a cross-origin iframe
  h.route("/cap-frame-page", `<!doctype html><meta charset="utf-8"><style>html,body{margin:0} nav{position:sticky;top:0;height:40px;background:#ff0000} .b{height:500px}
#tt{position:fixed;right:16px;bottom:16px;width:44px;height:44px;background:#00ff00}</style>
<nav></nav>${BANDS.slice(0, 6).map((c) => `<div class="b" style="background:${c}"></div>`).join("")}<div id="tt"></div>`);
  h.route("/cap-frame", () => `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;overflow:hidden} #bar{height:56px;background:#000}
iframe{display:block;border:0;width:100%;height:calc(100% - 56px)}</style><div id="bar"></div><iframe src="${h.urlB("/cap-frame-page")}"></iframe>`);
  await h.setSettings("annotate", { autoStart: false });
  await h.setSettings("capture", { after: "editor", delay: 30 });
  const pg = await h.ctx.newPage();
  await pg.goto(h.urlA("/cap-long"));
  await pg.waitForTimeout(1000);
  await pg.evaluate(() => scrollTo(0, 300));
  const fabCenter = await pg.evaluate(() => {
    const r = document.querySelector("lens-hub-fab").shadowRoot.querySelector(".fab").getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });

  const editors = [];
  async function openEditor(trigger) {
    const next = h.ctx.waitForEvent("page", { timeout: 40000 });
    await trigger();
    const ed = await next;
    editors.push(ed);
    await ed.waitForFunction(() => window.__capture?.ready === true, null, { timeout: 40000 });
    return ed;
  }
  const rec = (ed) => ed.evaluate(() => window.__capture.record());
  const px = (ed, x, y) => ed.evaluate(([a, b]) => window.__capture.pixel(a, b), [x, y]);

  // ---- menu items ----
  await h.menuButton(pg, "capture:full");
  const items = await pg.evaluate(() =>
    [...document.querySelector("lens-hub-fab").shadowRoot.querySelectorAll('.item[data-id^="capture:"]')].map((it) => `${it.dataset.id}=${it.querySelector(".lbl")?.textContent}`),
  );
  await pg.keyboard.press("Escape");
  h.check(
    "capture: 5 menu items with short labels",
    items.length === 5 && items.includes("capture:full=Cả trang") && items.includes("capture:visible=Vùng nhìn"),
    items.join(", "),
  );

  // ---- full page via the floating menu ----
  const t0 = Date.now();
  const ed = await openEditor(async () => (await h.menuButton(pg, "capture:full")).click());
  const full = await rec(ed);
  const ms = Date.now() - t0;
  h.check("capture: full page height = page height × DPR (4000)", full.height === 4000 && full.parts === 1 && full.width >= 1260 && full.width <= 1280, `${full.width}×${full.height} parts=${full.parts} in ${ms} ms`);
  const bandsOk = [];
  for (let i = 0; i < BANDS.length; i++) bandsOk.push(near(await px(ed, 300, 250 + 500 * i), hex(BANDS[i])));
  h.check("capture: every band stitched at the right place", bandsOk.every(Boolean), JSON.stringify(bandsOk));
  const hdTop = await px(ed, 600, 20);
  const hdMid = [await px(ed, 600, 830), await px(ed, 600, 1630)];
  h.check("capture: fixed header only in the first frame", near(hdTop, [255, 0, 0]) && hdMid.every((p) => !near(p, [255, 0, 0])), JSON.stringify({ hdTop, hdMid }));
  const ftEnd = await px(ed, 600, 3985);
  const ftMid = await px(ed, 600, 785);
  h.check("capture: fixed footer only at the bottom", near(ftEnd, [0, 255, 0]) && !near(ftMid, [0, 255, 0]), JSON.stringify({ ftEnd, ftMid }));
  const fabPx = await px(ed, fabCenter.x, fabCenter.y);
  h.check("capture: Lens Hub floating button not in the image", near(fabPx, hex(BANDS[Math.floor(fabCenter.y / 500)])), `${JSON.stringify(fabCenter)} → ${fabPx}`);
  const after = await pg.evaluate(() => ({ y: scrollY, hd: getComputedStyle(document.getElementById("hd")).visibility, fab: getComputedStyle(document.querySelector("lens-hub-fab")).visibility }));
  h.check("capture: scroll position and hidden elements restored", after.y === 300 && after.hd === "visible" && after.fab === "visible", JSON.stringify(after));

  // ---- editor: export, annotate, undo/redo, autosave, crop ----
  const png = await ed.evaluate(() => window.__capture.render("png"));
  h.check("capture: editor exports PNG", png.type === "image/png" && png.head.slice(1, 4) === "PNG" && png.size > 1000, JSON.stringify({ ...png, head: undefined }));
  const pdf = await ed.evaluate(() => window.__capture.render("pdf", { paper: "a4" }));
  h.check("capture: editor exports PDF (A4 pages, links)", pdf.type === "application/pdf" && pdf.head.startsWith("%PDF-1.4") && pdf.pages === 3 && pdf.links >= 8 && pdf.tail.includes("%%EOF"), JSON.stringify({ ...pdf, head: undefined }));
  const pdfFull = await ed.evaluate(() => window.__capture.render("pdf", { paper: "full" }));
  h.check("capture: PDF 'full image' = one tall page", pdfFull.pages === 1, `pages=${pdfFull.pages}`);
  const edits = await ed.evaluate(async () => {
    const c = window.__capture;
    c.addOp({ type: "rect", a: { x: 10, y: 100 }, b: { x: 200, y: 200 }, color: "#ff00ff", width: 6 });
    c.addOp({ type: "arrow", a: { x: 300, y: 300 }, b: { x: 500, y: 400 }, color: "#ff00ff", width: 6 });
    c.addOp({ type: "text", x: 50, y: 600, text: "Ghi chú", size: 24, color: "#ffffff", bold: true });
    c.addOp({ type: "blur", a: { x: 600, y: 600 }, b: { x: 900, y: 800 }, width: 4 });
    const n1 = c.doc().ops.length;
    c.undo();
    const n2 = c.doc().ops.length;
    c.redo();
    await new Promise((r) => setTimeout(r, 1200)); // autosave debounce
    const saved = await chrome.runtime.sendMessage({ hub: "call", mod: "store", method: "get", payload: { collection: "capture.history", id: c.id } });
    const png = await c.render("png");
    return { n1, n2, saved: saved.result?.doc?.ops?.length, edited: saved.result?.edited, png: png.size };
  });
  h.check("capture: annotate + undo/redo + autosave", edits.n1 === 4 && edits.n2 === 3 && edits.saved === 4 && edits.edited === true && edits.png > 1000, JSON.stringify(edits));
  const crop = await ed.evaluate(async () => {
    const c = window.__capture;
    c.setDoc({ crop: { x: 0, y: 0, w: 500, h: 400 }, frame: { pad: 20, padColor: "#ffffff", radius: 8, stamp: "bottom" } });
    const s = c.size();
    const pdf = await c.render("pdf", { paper: "a4" });
    return { ...s, pdfPages: pdf.pages };
  });
  h.check("capture: crop + padding + URL band change the output size", crop.outW === 540 && crop.outH === 440 + 26 && crop.pdfPages === 1, JSON.stringify(crop));
  // Playwright renames downloaded files (GUIDs) → record what we asked chrome.downloads for
  const recordDownloads = () => {
    const orig = chrome.downloads.download.bind(chrome.downloads);
    globalThis.__dl = [];
    chrome.downloads.download = (o) => (globalThis.__dl.push({ filename: o.filename, url: o.url.slice(0, 5) }), orig(o));
  };
  await ed.evaluate(recordDownloads);
  const dl = await ed.evaluate(() => window.__capture.download("pdf"));
  await ed.waitForTimeout(500);
  const pdfDl = await ed.evaluate(() => globalThis.__dl);
  const done = await h.sw.evaluate(async () => (await chrome.downloads.search({ orderBy: ["-startTime"] }))[0]?.mime);
  h.check(
    "capture: PDF download with filename pattern",
    dl === 1 && /^screencapture-localhost.*\.pdf$/.test(pdfDl[0]?.filename) && pdfDl[0].url === "blob:" && done === "application/pdf",
    `${JSON.stringify(pdfDl)} mime=${done}`,
  );

  // ---- real mouse drawing in the editor: rect tool, select + Delete ----
  await ed.evaluate(() => {
    const c = window.__capture;
    c.setDoc({ crop: null, frame: { pad: 0, padColor: "#ffffff", radius: 0, stamp: "none" }, ops: [] });
  });
  await ed.bringToFront();
  await ed.click('[data-tool="rect"]');
  const box = await (await ed.$(".stage canvas")).boundingBox();
  await ed.mouse.move(box.x + 100, box.y + 100);
  await ed.mouse.down();
  await ed.mouse.move(box.x + 220, box.y + 180, { steps: 5 });
  await ed.mouse.up();
  const drawn = await ed.evaluate(() => window.__capture.doc().ops.map((o) => o.type));
  await ed.keyboard.press("v");
  await ed.mouse.click(box.x + 100, box.y + 140); // on the rectangle's left edge
  await ed.keyboard.press("Delete");
  const left = await ed.evaluate(() => window.__capture.doc().ops.length);
  h.check("capture: editor mouse drawing + select/Delete", drawn.join() === "rect" && left === 0, `${drawn} → ${left}`);
  await pg.bringToFront();

  // ---- visible area via shortcut Alt+P ----
  await pg.bringToFront();
  const ed2 = await openEditor(() => pg.keyboard.press("Alt+KeyP"));
  const vis = await rec(ed2);
  h.check("capture: Alt+P → visible area 1280×800", vis.width === 1280 && vis.height === 800 && vis.mode === "visible", `${vis.width}×${vis.height} ${vis.mode}`);

  // ---- area: drag a rectangle ----
  await pg.bringToFront();
  await pg.evaluate(() => scrollTo(0, 300));
  const ed3 = await openEditor(async () => {
    await (await h.menuButton(pg, "capture:area")).click();
    await pg.waitForTimeout(300);
    await pg.mouse.move(100, 150);
    await pg.mouse.down();
    await pg.mouse.move(250, 250, { steps: 4 });
    await pg.mouse.move(400, 350, { steps: 4 });
    await pg.mouse.up();
  });
  const area = await rec(ed3);
  const a0 = await px(ed3, 10, 10);
  const a1 = await px(ed3, 10, 190);
  h.check(
    "capture: area selection → 300×200 crop at the right place",
    area.width === 300 && area.height === 200 && near(a0, hex(BANDS[0])) && near(a1, hex(BANDS[1])),
    `${area.width}×${area.height} ${a0} ${a1}`,
  );

  // ---- element pick (Alt+Shift+E), taller than the viewport, fixed header hidden ----
  await pg.bringToFront();
  await pg.evaluate(() => scrollTo(0, 1050));
  const ed4 = await openEditor(async () => {
    await pg.keyboard.press("Alt+Shift+KeyE");
    await pg.waitForTimeout(300);
    await pg.mouse.move(850, 300);
    await pg.mouse.move(851, 301);
    await pg.mouse.click(851, 301);
  });
  const el = await rec(ed4);
  const e0 = await px(ed4, 150, 20);
  const e1 = await px(ed4, 150, 1490);
  h.check("capture: element pick → 300×1500, stitched, no fixed header", el.width === 300 && el.height === 1500 && near(e0, [34, 34, 34]) && near(e1, [34, 34, 34]), `${el.width}×${el.height} ${e0} ${e1}`);

  // ---- inner scroller (document doesn't scroll), shortcut Alt+Shift+P ----
  await pg.goto(h.urlA("/cap-inner"));
  await pg.waitForTimeout(800);
  await pg.bringToFront();
  const ed5 = await openEditor(() => pg.keyboard.press("Alt+Shift+KeyP"));
  const inner = await rec(ed5);
  const i5 = await px(ed5, 100, 2750);
  h.check("capture: inner scroll container captured in full (3000 px)", inner.height === 3000 && near(i5, hex(BANDS[5])), `${inner.width}×${inner.height} ${i5}`);

  // ---- very long page → split into parts ≤ 16384 px, editor joins them ----
  await pg.goto(h.urlA("/cap-huge"));
  await pg.waitForTimeout(600);
  await pg.bringToFront();
  const t1 = Date.now();
  const ed6 = await openEditor(() => pg.keyboard.press("Alt+Shift+KeyP"));
  const huge = await rec(ed6);
  const size6 = await ed6.evaluate(() => window.__capture.size());
  const hp = [await px(ed6, 50, 16380), await px(ed6, 50, 16390), await px(ed6, 50, 17990)];
  const pdf6 = await ed6.evaluate(() => window.__capture.render("pdf", { paper: "full" }));
  h.check(
    "capture: 18000-px page → 2 parts, joined in the editor, PDF split under 200 in",
    huge.height === 18000 && huge.parts === 2 && size6.parts === 2 && size6.baseH === 18000 &&
      near(hp[0], hex(BANDS[5])) && near(hp[1], hex(BANDS[5])) && near(hp[2], hex(BANDS[5])) && pdf6.pages === 1,
    `${huge.width}×${huge.height} parts=${huge.parts} ${Date.now() - t1} ms px=${JSON.stringify(hp)} pdfPages=${pdf6.pages}`,
  );

  // ---- full page must reach the real end: body scroller, content loaded while scrolling, pane + short footer ----
  const toEnd = [
    ["/cap-body", "body { overflow: auto } is the scroller", 3000, 5],
    ["/cap-grow", "page grows while scrolling (lazy / infinite)", 4000, 7],
    ["/cap-nearly", "full-height pane, window scrolls only a footer", 3000, 5],
  ];
  for (const [path, label, H, lastBand] of toEnd) {
    await pg.goto(h.urlA(path));
    await pg.waitForTimeout(800);
    const edx = await openEditor(() => pg.keyboard.press("Alt+Shift+KeyP"));
    const r = await rec(edx);
    const end = await px(edx, 300, H - 20);
    h.check(`capture: reaches the end — ${label}`, r.height === H && near(end, hex(BANDS[lastBand])), `${r.width}×${r.height} end=${end}`);
  }

  // ---- page scrolling inside a cross-origin iframe (viewer): only the iframe content, to its end ----
  await pg.goto(h.urlA("/cap-frame"));
  await pg.waitForTimeout(1200);
  const edf = await openEditor(() => pg.keyboard.press("Alt+Shift+KeyP"));
  const rf = await rec(edf);
  const fp = { nav: await px(edf, 300, 20), b0: await px(edf, 300, 300), mid: await px(edf, 300, 760), end: await px(edf, 300, 3020), tt: await px(edf, rf.width - 38, 3002), ttMid: await px(edf, rf.width - 38, 1500) };
  h.check(
    "capture: iframe page captured to its end (no app bar, sticky nav once, fixed button at the bottom only)",
    rf.height === 3040 && near(fp.nav, [255, 0, 0]) && near(fp.b0, hex(BANDS[0])) && !near(fp.mid, [255, 0, 0]) && near(fp.end, hex(BANDS[5])) && near(fp.tt, [0, 255, 0]) && !near(fp.ttMid, [0, 255, 0]),
    `${rf.width}×${rf.height} ${JSON.stringify(fp)}`,
  );

  // ---- after-capture action: download directly ----
  await pg.goto(h.urlA("/cap-huge"));
  await pg.waitForTimeout(600);
  await h.setSettings("capture", { after: "download", format: "jpg" });
  await pg.bringToFront();
  await h.sw.evaluate(recordDownloads);
  await pg.keyboard.press("Alt+KeyP");
  await pg.waitForTimeout(2500);
  const dls = await h.sw.evaluate(() => globalThis.__dl);
  const last = await h.sw.evaluate(async () => (await chrome.downloads.search({ orderBy: ["-startTime"] }))[0]?.mime);
  h.check(
    "capture: after-capture 'download' saves a JPG (blob URL)",
    dls.length === 1 && /^screencapture-localhost_cap-huge-.*\.jpg$/.test(dls[0].filename) && dls[0].url === "blob:" && last === "image/jpeg",
    `${JSON.stringify(dls)} mime=${last}`,
  );
  await h.setSettings("capture", { after: "editor", format: "png" });

  // ---- history page ----
  const hist = await h.ctx.newPage();
  await hist.goto(`chrome-extension://${h.extId}/modules/capture/editor.html?view=history`);
  await hist.waitForFunction(() => window.__capture?.ready, null, { timeout: 10000 });
  const cards = await hist.$$eval(".card", (cs) => cs.length);
  const count = await hist.evaluate(() => window.__capture.count());
  h.check("capture: history page lists captures", count >= 6 && cards === count, `count=${count} cards=${cards}`);
  hist.on("dialog", (d) => d.accept());
  await hist.click(".card .acts .btn.danger");
  await hist.waitForFunction((n) => document.querySelectorAll(".card").length === n - 1, count, { timeout: 8000 }).catch(() => {});
  const cards2 = await hist.$$eval(".card", (cs) => cs.length);
  h.check("capture: delete from history", cards2 === count - 1, `${count} → ${cards2}`);
  await hist.close();

  // ---- options tab ----
  const opt = await h.ctx.newPage();
  await opt.goto(`chrome-extension://${h.extId}/options.html#capture`);
  await opt.waitForSelector('[data-cap="filename"]', { timeout: 10000 });
  const preview = await opt.$eval(".cap-preview", (e) => e.textContent);
  const sc = await (async () => {
    await opt.goto(`chrome-extension://${h.extId}/options.html#shortcuts`);
    await opt.waitForSelector('[data-shortcut="capture:full"]', { timeout: 10000 });
    return opt.$$eval('[data-shortcut^="capture:"]', (els) => els.map((e) => `${e.dataset.shortcut}=${e.value}`));
  })();
  h.check("capture: options tab (filename preview) + shortcuts listed", preview.includes("screencapture-example.com_docs_page") && sc.includes("capture:full=Alt+Shift+P") && sc.length === 5, `${preview} | ${sc.join(", ")}`);
  await opt.close();

  for (const e of editors) await e.close().catch(() => {});
  await h.setSettings("annotate", { autoStart: true });
  await pg.close();
}
