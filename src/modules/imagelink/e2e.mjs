// E2E for "Ảnh → link": drop an image on the pig → mocked Catbox / ImgBB → link in the clipboard;
// fallback to base64; Markdown format; dragged image links; options page (order, key, test, history).
const until = async (fn, ms = 8000, step = 150) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch(() => null);
    if (v || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, step));
  }
};

const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

export default async function (h) {
  const uploads = [];
  let catboxDown = false;
  h.route("/il-page", `<!doctype html><html><head><meta charset="utf-8"></head><body style="height:1200px"><h1>Ảnh</h1><img id="pic" src="/il-img.png" width="40" height="40"></body></html>`);
  h.route("/il-img.png", () => ({ type: "image/png", body: Buffer.from(PNG_1x1, "base64") }));
  h.route("/il-catbox", async (url, req) => {
    const body = await h.body(req);
    uploads.push({ to: "catbox", body });
    if (catboxDown) return { status: 503, body: "busy" };
    return { type: "text/plain", body: "https://files.catbox.moe/e2e123.png" };
  });
  h.route("/il-litter", async (url, req) => {
    uploads.push({ to: "litter", body: await h.body(req) });
    return { type: "text/plain", body: "https://litter.catbox.moe/tmp1.png" };
  });
  h.route("/il-imgbb", async (url, req) => {
    uploads.push({ to: "imgbb", query: url.search, body: await h.body(req) });
    return { type: "application/json", body: JSON.stringify({ success: true, data: { url: "https://i.ibb.co/e2e/a.png", delete_url: "https://ibb.co/e2e/del" } }) };
  });
  await h.setSettings("imagelink", { catboxUrl: h.urlA("/il-catbox"), litterboxUrl: h.urlA("/il-litter"), imgbbUrl: h.urlA("/il-imgbb") });
  await h.ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: h.urlA("") });

  const page = await h.ctx.newPage();
  await page.goto(h.urlA("/il-page"));
  await page.waitForSelector("lens-hub-fab", { state: "attached" });
  await page.bringToFront();

  /** Drag `what` over the page and drop it on the pig. what = { png: true } | { uri } */
  const drop = (what) =>
    page.evaluate(async (w) => {
      const dt = new DataTransfer();
      if (w.png) {
        const c = document.createElement("canvas");
        c.width = c.height = 8;
        const g = c.getContext("2d");
        g.fillStyle = "#e8577c";
        g.fillRect(0, 0, 8, 8);
        const blob = await new Promise((r) => c.toBlob(r, "image/png"));
        dt.items.add(new File([blob], "shot.png", { type: "image/png" }));
      }
      if (w.uri) dt.setData("text/uri-list", w.uri);
      if (w.text) dt.items.add(new File(["hello"], "a.txt", { type: "text/plain" }));
      const root = document.querySelector("lens-hub-fab").shadowRoot;
      const fab = root.querySelector(".fab");
      const ev = (type, target) => target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, composed: true }));
      ev("dragenter", document.body);
      const ready = root.querySelector(".wrap").classList.contains("drag-ready");
      const tip = root.querySelector(".drop-tip").textContent;
      ev("dragenter", fab);
      ev("dragover", fab);
      const over = root.querySelector(".wrap").classList.contains("drag-over");
      ev("drop", fab);
      return { ready, tip, over, busy: root.querySelector(".wrap").classList.contains("busy") };
    }, what);
  const toastText = () => page.evaluate(() => document.querySelector("lens-hub-imagelink-toast")?.shadowRoot?.querySelector(".box")?.lastElementChild?.innerText ?? "");
  const clearToasts = () => page.evaluate(() => document.querySelector("lens-hub-imagelink-toast")?.shadowRoot?.querySelector(".box")?.replaceChildren());
  const clip = () => page.evaluate(() => navigator.clipboard.readText());

  // ---- zero config: Catbox ----
  const d1 = await drop({ png: true });
  h.check("imagelink: dragging a file over the page shows the pig as a drop target", d1.ready && /ảnh → link/.test(d1.tip) && d1.over, JSON.stringify(d1));
  const t1 = await until(async () => ((await toastText()).includes("Đã copy") ? toastText() : null));
  const c1 = await clip();
  const up1 = uploads.find((u) => u.to === "catbox");
  h.check("imagelink: zero config → dropped image uploaded to Catbox, link in the clipboard", !!t1 && /Catbox/.test(t1) && c1 === "https://files.catbox.moe/e2e123.png", `${t1} | ${c1}`);
  h.check("imagelink: Catbox gets a multipart file upload", !!up1 && /name="reqtype"\r\n\r\nfileupload/.test(up1.body) && /name="fileToUpload"; filename="shot.png"/.test(up1.body) && up1.body.includes("PNG"), up1?.body.slice(0, 200));

  // ---- Catbox down → base64 ----
  await clearToasts();
  catboxDown = true;
  await drop({ png: true });
  const t2 = await until(async () => ((await toastText()).includes("Đã copy") ? toastText() : null));
  const c2 = await clip();
  h.check("imagelink: Catbox fails → falls back to base64, says so", !!t2 && /Base64/.test(t2) && /catbox lỗi/.test(t2) && c2.startsWith("data:image/png;base64,"), `${t2?.slice(0, 160)} | ${c2.slice(0, 40)}`);
  catboxDown = false;

  // ---- Markdown + a dragged image link (fetched by the extension) ----
  await clearToasts();
  await h.setSettings("imagelink", { copyAs: "markdown" });
  await page.waitForTimeout(200);
  const n = uploads.length;
  await drop({ uri: h.urlA("/il-img.png") });
  const t3 = await until(async () => ((await toastText()).includes("Đã copy") ? toastText() : null));
  const c3 = await clip();
  h.check("imagelink: dragged image link → fetched, uploaded; Markdown in the clipboard", !!t3 && c3 === "![il-img](https://files.catbox.moe/e2e123.png)" && uploads.length === n + 1 && /filename="il-img.png"/.test(uploads.at(-1).body), `${c3}`);

  // ---- not an image ----
  await clearToasts();
  await drop({ text: true });
  const t4 = await until(async () => ((await toastText()) ? toastText() : null), 4000);
  h.check("imagelink: a non-image file is refused with a message", /chỉ nhận file ảnh/.test(t4 ?? ""), t4);

  // ---- ImgBB first, with a key ----
  await clearToasts();
  await h.sw.evaluate(() => chrome.storage.local.set({ "s:imagelink": { imgbbKey: "E2EKEY" } }));
  await h.setSettings("imagelink", { copyAs: "url", order: ["imgbb", "catbox", "dataurl"], imgbbExpire: 86400 });
  await page.waitForTimeout(200);
  await drop({ png: true });
  const t5 = await until(async () => ((await toastText()).includes("Đã copy") ? toastText() : null));
  const c5 = await clip();
  const ib = uploads.findLast((u) => u.to === "imgbb");
  h.check("imagelink: ImgBB (key saved, first in the order) → its link + delete button", !!t5 && /ImgBB/.test(t5) && /Xoá ảnh/.test(t5) && c5 === "https://i.ibb.co/e2e/a.png" && ib?.query === "?key=E2EKEY&expiration=86400", `${t5} | ${c5} | ${ib?.query}`);
  await h.sw.evaluate(() => chrome.storage.local.remove("s:imagelink"));
  await h.setSettings("imagelink", { order: ["catbox", "imgbb", "dataurl"], imgbbExpire: 0 });

  // ---- options page ----
  const op = await h.ctx.newPage();
  await op.goto(`chrome-extension://${h.extId}/options.html#imagelink`);
  const panel = "#panel-imagelink";
  await op.waitForSelector(`${panel} [data-il="providers"] .il-p`);
  const names = () => op.$$eval(`${panel} .il-p`, (ns) => ns.map((n) => `${n.dataset.provider}:${n.querySelector("[data-il=state]").textContent}`));
  const o1 = await names();
  h.check("imagelink options: providers in order, ImgBB skipped until a key is entered", o1.join("|") === "catbox:Dùng trước tiên|imgbb:Cần API key — đang bỏ qua|dataurl:Sẵn sàng", o1.join("|"));
  await op.fill(`${panel} input[data-il="imgbbKey"]`, "OPTKEY");
  await op.press(`${panel} input[data-il="imgbbKey"]`, "Tab");
  const o2 = await until(async () => ((await names())[1] === "imgbb:Sẵn sàng" ? names() : null), 4000);
  const sec = await h.sw.evaluate(async () => (await chrome.storage.local.get("s:imagelink"))["s:imagelink"]);
  h.check("imagelink options: API key saved as a local secret (not synced), ImgBB becomes ready", !!o2 && sec?.imgbbKey === "OPTKEY", JSON.stringify(o2));
  // drag ImgBB onto the top half of Catbox
  await op.evaluate((p) => {
    const cards = [...document.querySelectorAll(`${p} .il-p`)];
    const [cat, img] = [cards[0], cards[1]];
    const dt = new DataTransfer();
    const ev = (t, el, y) => el.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true, clientY: y }));
    const top = cat.getBoundingClientRect().top + 2;
    ev("dragstart", img, 0);
    ev("dragover", cat, top);
    ev("drop", cat, top);
    ev("dragend", img, 0);
  }, panel);
  const o3 = await until(async () => ((await names())[0].startsWith("imgbb") ? names() : null), 4000);
  const saved = await h.sw.evaluate(async () => (await chrome.storage.sync.get("m:imagelink"))["m:imagelink"]?.order);
  h.check("imagelink options: drag a provider card to reorder (saved)", !!o3 && JSON.stringify(saved) === JSON.stringify(["imgbb", "catbox", "dataurl"]), JSON.stringify(saved));
  await op.click(`${panel} .il-p[data-provider="dataurl"] button[aria-label^="Đưa"][title="Lên"]`);
  const o4 = await until(async () => ((await names())[1]?.startsWith("dataurl") ? names() : null), 4000);
  h.check("imagelink options: ↑ moves a provider up", !!o4, JSON.stringify(await names()));
  // test button (Catbox → litterbox, temporary)
  const nl = uploads.filter((u) => u.to === "litter").length;
  await op.click(`${panel} .il-p[data-provider="catbox"] button:text("Kiểm tra")`);
  const out = await until(async () => {
    const t = await op.textContent(`${panel} .il-p[data-provider="catbox"] .il-out`);
    return /Được|Lỗi/.test(t) ? t : null;
  }, 6000);
  h.check("imagelink options: “Kiểm tra” uploads a 1-pixel test image to the temporary host", /Được: https:\/\/litter\.catbox\.moe\/tmp1\.png/.test(out ?? "") && uploads.filter((u) => u.to === "litter").length === nl + 1 && /name="time"\r\n\r\n1h/.test(uploads.findLast((u) => u.to === "litter").body), out);
  const hist = await until(async () => {
    const t = await op.textContent(`${panel} [data-il="history"]`);
    return t.includes("files.catbox.moe/e2e123.png") && t.includes("i.ibb.co") ? t : null;
  }, 4000);
  h.check("imagelink options: recent uploads listed (base64 not kept)", !!hist && !hist.includes("data:image"), (hist ?? "").slice(0, 160));
  await op.close();
  await page.close();
}
