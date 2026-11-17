// E2E for "Ảnh → link": zero config = Base64; sources added one by one in the options (pick a type →
// fields → Kiểm tra → Lưu), ImgBB twice (two keys: the first out of quota → the second), drag to reorder,
// remove; drops on the pig (files, dragged image links, non-images) against mocked hosts.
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
  h.route("/il-page", `<!doctype html><html><head><meta charset="utf-8"></head><body style="height:1200px"><h1>Ảnh</h1></body></html>`);
  h.route("/il-img.png", () => ({ type: "image/png", body: Buffer.from(PNG_1x1, "base64") }));
  h.route("/il-catbox", async (url, req) => {
    uploads.push({ to: "catbox", body: await h.body(req) });
    return { type: "text/plain", body: "https://files.catbox.moe/e2e123.png" };
  });
  h.route("/il-litter", async (url, req) => {
    uploads.push({ to: "litter", body: await h.body(req) });
    return { type: "text/plain", body: "https://litter.catbox.moe/tmp1.png" };
  });
  h.route("/il-imgbb", async (url, req) => {
    const key = url.searchParams.get("key");
    uploads.push({ to: "imgbb", key, query: url.search, body: await h.body(req) });
    if (key === "KEY-A") return { status: 400, type: "application/json", body: JSON.stringify({ status_code: 400, error: { message: "Rate limit reached" } }) };
    return { type: "application/json", body: JSON.stringify({ success: true, data: { url: `https://i.ibb.co/${key}/a.png`, delete_url: "https://ibb.co/e2e/del" } }) };
  });
  await h.ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: h.urlA("") });

  const page = await h.ctx.newPage();
  await page.goto(h.urlA("/il-page"));
  await page.waitForSelector("lens-hub-fab", { state: "attached" });

  /** Drag `what` over the page and drop it on the pig. what = { png } | { uri } | { text } */
  const drop = (what) =>
    page.evaluate(async (w) => {
      const dt = new DataTransfer();
      if (w.png) {
        const c = document.createElement("canvas");
        c.width = c.height = 8;
        c.getContext("2d").fillRect(0, 0, 8, 8);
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
      ev("drop", fab);
      return { ready, tip };
    }, what);
  const toastText = () => page.evaluate(() => document.querySelector("lens-hub-imagelink-toast")?.shadowRoot?.querySelector(".box")?.lastElementChild?.innerText ?? "");
  const clearToasts = () => page.evaluate(() => document.querySelector("lens-hub-imagelink-toast")?.shadowRoot?.querySelector(".box")?.replaceChildren());
  const copied = () => until(async () => ((await toastText()).includes("Đã copy") ? toastText() : null));
  const clip = () => page.evaluate(() => navigator.clipboard.readText());

  // ---- zero config: Base64, nothing leaves the machine ----
  await page.bringToFront();
  const d1 = await drop({ png: true });
  const t1 = await copied();
  const c1 = await clip();
  h.check("imagelink: dragging a file over the page shows the pig as a drop target", d1.ready && /ảnh → link/.test(d1.tip), JSON.stringify(d1));
  h.check("imagelink: zero config → Base64 in the clipboard, no upload", !!t1 && /Base64/.test(t1) && c1.startsWith("data:image/png;base64,") && uploads.length === 0, `${t1?.slice(0, 80)} | ${c1.slice(0, 30)} | uploads ${uploads.length}`);

  // ---- options: add sources one by one ----
  const op = await h.ctx.newPage();
  op.on("dialog", (d) => d.accept());
  await op.goto(`chrome-extension://${h.extId}/options.html#imagelink`);
  const P = "#panel-imagelink";
  await op.waitForSelector(`${P} [data-il="sources"] .il-p`);
  const cards = () => op.$$eval(`${P} [data-il="sources"] .il-p`, (ns) => ns.map((n) => `${n.querySelector(".il-name").textContent}:${n.querySelector("[data-il=state]").textContent}`));
  const types = () => op.$$eval(`${P} [data-il="add-type"] option`, (os) => os.map((o) => o.value).filter(Boolean));
  h.check("imagelink options: zero config lists Base64 only; Catbox and ImgBB can be added", (await cards()).join("|") === "Base64 (data URL):Dùng trước tiên" && (await types()).join() === "catbox,imgbb", `${(await cards()).join("|")} / ${(await types()).join()}`);

  async function add(type, fill) {
    await op.selectOption(`${P} [data-il="add-type"]`, type);
    await op.click(`${P} [data-il="add-next"]`);
    await op.waitForSelector(`${P} [data-il="form"][data-type="${type}"]`);
    await op.evaluate((p) => document.querySelector(`${p} [data-il="form"] details`)?.setAttribute("open", ""), P);
    for (const [k, v] of Object.entries(fill)) await op.fill(`${P} [data-il="form"] [data-il="f-${k}"]`, v);
  }
  const formOut = () => op.textContent(`${P} [data-il="form"] .il-out`);

  // Catbox: fields → Kiểm tra (temporary litterbox) → Lưu
  await add("catbox", { url: h.urlA("/il-catbox"), litterUrl: h.urlA("/il-litter") });
  await op.click(`${P} [data-il="form-test"]`);
  const ft = await until(async () => (/Được|Lỗi/.test(await formOut()) ? formOut() : null), 6000);
  h.check("imagelink options: “Kiểm tra” in the form tests the unsaved settings (1-pixel image, temporary host)", /Được: https:\/\/litter\.catbox\.moe\/tmp1\.png/.test(ft ?? "") && /name="time"\r\n\r\n1h/.test(uploads.at(-1)?.body ?? ""), ft);
  await op.click(`${P} [data-il="form-save"]`);
  const k1 = await until(async () => ((await cards()).length === 2 ? cards() : null), 4000);
  h.check("imagelink options: saved source appended after Base64; Catbox no longer offered", k1?.join("|") === "Base64 (data URL):Dùng trước tiên|Catbox:Sẵn sàng" && (await types()).join() === "imgbb", `${k1?.join("|")} / ${(await types()).join()}`);

  // ImgBB twice: a key is required; each entry keeps its own key (local secret, not synced)
  await add("imgbb", { url: h.urlA("/il-imgbb") });
  await op.click(`${P} [data-il="form-save"]`);
  const lack = await until(async () => ((await formOut()).includes("Thiếu") ? formOut() : null), 3000);
  await op.fill(`${P} [data-il="form"] [data-il="f-key"]`, "KEY-A");
  await op.fill(`${P} [data-il="form"] [data-il="f-name"]`, "ImgBB chính");
  await op.click(`${P} [data-il="form-save"]`);
  await until(async () => ((await cards()).length === 3 ? true : null), 4000);
  await add("imgbb", { url: h.urlA("/il-imgbb"), key: "KEY-B", name: "ImgBB phụ" });
  await op.click(`${P} [data-il="form-save"]`);
  const k2 = await until(async () => ((await cards()).length === 4 ? cards() : null), 4000);
  const store = await h.sw.evaluate(async () => ({ sync: (await chrome.storage.sync.get("m:imagelink"))["m:imagelink"], local: (await chrome.storage.local.get("s:imagelink"))["s:imagelink"] }));
  const ids = store.sync.sources.filter((x) => x.type === "imgbb").map((x) => x.id);
  h.check("imagelink options: a key is required before an ImgBB source is saved", /Thiếu: API key/.test(lack ?? ""), lack);
  h.check(
    "imagelink options: ImgBB added twice, one key each — keys only in local storage, never in synced settings",
    k2?.join("|") === "Base64 (data URL):Dùng trước tiên|Catbox:Sẵn sàng|ImgBB chính:Sẵn sàng|ImgBB phụ:Sẵn sàng" && ids.length === 2 && store.local[`src.${ids[0]}`]?.key === "KEY-A" && store.local[`src.${ids[1]}`]?.key === "KEY-B" && !JSON.stringify(store.sync).includes("KEY-"),
    `${k2?.join("|")} | ${JSON.stringify(store.local)}`,
  );

  // order: drag "ImgBB chính" onto the top half of Base64, then ↑ "ImgBB phụ" twice → chính, phụ, Base64, Catbox
  await op.evaluate((p) => {
    const cs = [...document.querySelectorAll(`${p} [data-il="sources"] .il-p`)];
    const [b64, main] = [cs[0], cs[2]];
    const dt = new DataTransfer();
    const ev = (t, el, y) => el.dispatchEvent(new DragEvent(t, { dataTransfer: dt, bubbles: true, cancelable: true, clientY: y }));
    const top = b64.getBoundingClientRect().top + 2;
    ev("dragstart", main, 0);
    ev("dragover", b64, top);
    ev("drop", b64, top);
    ev("dragend", main, 0);
  }, P);
  await until(async () => ((await cards())[0].startsWith("ImgBB chính") ? true : null), 4000);
  for (let i = 0; i < 2; i++) {
    await op.click(`${P} .il-p[data-source="${ids[1]}"] button[title="Lên"]`);
    await op.waitForTimeout(300);
  }
  const k3 = await until(async () => {
    const c = await cards();
    return c.map((x) => x.split(":")[0]).join("|") === "ImgBB chính|ImgBB phụ|Base64 (data URL)|Catbox" ? c : null;
  }, 4000);
  h.check("imagelink options: drag a card / ↑ to reorder (Base64 can move down)", !!k3, (await cards()).join("|"));

  // ---- drop: the first key is out of quota → the second key ----
  await page.bringToFront();
  await clearToasts();
  await drop({ png: true });
  const t2 = await copied();
  const c2 = await clip();
  h.check("imagelink: first ImgBB key out of quota → the second key's link, and the toast says so", !!t2 && /ImgBB phụ/.test(t2) && /ImgBB chính lỗi/.test(t2) && c2 === "https://i.ibb.co/KEY-B/a.png", `${t2} | ${c2}`);

  // ---- Markdown + a dragged image link (fetched by the extension) ----
  await clearToasts();
  await h.setSettings("imagelink", { copyAs: "markdown" });
  await page.waitForTimeout(200);
  await drop({ uri: h.urlA("/il-img.png") });
  await copied();
  const c3 = await clip();
  h.check("imagelink: dragged image link → fetched and uploaded; Markdown in the clipboard", c3 === "![il-img](https://i.ibb.co/KEY-B/a.png)" && /filename="il-img.png"/.test(uploads.at(-1).body), c3);
  await h.setSettings("imagelink", { copyAs: "url" });

  // ---- not an image ----
  await clearToasts();
  await drop({ text: true });
  const t4 = await until(async () => ((await toastText()) ? toastText() : null), 4000);
  h.check("imagelink: a non-image file is refused with a message", /chỉ nhận file ảnh/.test(t4 ?? ""), t4);

  // ---- switch off / remove ----
  await op.bringToFront();
  await op.click(`${P} .il-p[data-source="${ids[0]}"] input.switch`);
  await until(async () => ((await cards())[0] === "ImgBB chính:Tắt" ? true : null), 4000);
  await op.click(`${P} .il-p[data-source="${ids[1]}"] [data-il="remove"]`);
  const k5 = await until(async () => ((await cards()).length === 3 ? cards() : null), 4000);
  const local = await h.sw.evaluate(async () => (await chrome.storage.local.get("s:imagelink"))["s:imagelink"]);
  h.check("imagelink options: switch off; remove a source (its key goes too); ImgBB still addable", k5?.join("|") === "ImgBB chính:Tắt|Base64 (data URL):Dùng trước tiên|Catbox:Sẵn sàng" && !local[`src.${ids[1]}`] && (await types()).join() === "imgbb", `${k5?.join("|")} | ${JSON.stringify(local)}`);
  const hist = await until(async () => {
    const t = await op.textContent(`${P} [data-il="history"]`);
    return t.includes("i.ibb.co/KEY-B") ? t : null;
  }, 4000);
  h.check("imagelink options: recent uploads listed with their source (base64 not kept)", !!hist && hist.includes("ImgBB phụ") && !hist.includes("data:image"), (hist ?? "").slice(0, 160));
  await op.close();
  await page.close();
}
