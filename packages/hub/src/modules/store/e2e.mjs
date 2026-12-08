// Store: data API through messaging, Google (chrome.storage.sync) channel, fresh-device pull,
// export → wipe → import, options tab (channels, quota, counts, export download, import preview),
// WebDAV channel against in-process mock servers (Nextcloud-like + Alist-like) with a second device.
import { gunzipSync } from "node:zlib";
import { fakeDav } from "./fakedav.mjs";
import webdav from "./providers/webdav.js";
import { syncChannel } from "./sync.js";
import { clock, memLocal } from "./fakes.mjs";

export default async function (h) {
  const opt = await h.ctx.newPage();
  await opt.goto(`chrome-extension://${h.extId}/options.html#store`);
  await opt.waitForSelector('[data-store="sync-all"]', { timeout: 10000 });

  const call = (method, payload = {}) =>
    opt.evaluate(
      async ([method, payload]) => {
        const res = await chrome.runtime.sendMessage({ hub: "call", mod: "store", method, payload });
        if (res?.error) throw new Error(res.error);
        return res?.result;
      },
      [method, payload],
    );
  const wipeLocal = () =>
    opt.evaluate(async () => {
      await chrome.storage.local.remove("store:sync"); // channel cursors of this device
      await new Promise((ok, no) => {
        const r = indexedDB.deleteDatabase("lens-hub");
        r.onsuccess = ok;
        r.onerror = () => no(r.error);
        r.onblocked = () => setTimeout(ok, 500);
      });
    });
  const syncItems = () => h.sw.evaluate(async () => Object.fromEntries(Object.entries(await chrome.storage.sync.get(null)).filter(([k]) => k.startsWith("st:"))));
  /** Decode every bucket of the Google channel inside the SW (gzip + base64), → records. */
  const decodeSync = () =>
    h.sw.evaluate(async () => {
      const all = await chrome.storage.sync.get(null);
      const meta = all["st:m"];
      const out = [];
      for (const [b, info] of Object.entries(meta?.b ?? {})) {
        let s = "";
        for (let i = 0; i < info.n; i++) s += all[`st:${b}.${i}`];
        const bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
        const text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).text();
        out.push(...JSON.parse(text));
      }
      return out;
    });

  // ---- data API ----
  const a = await call("put", { collection: "highlight.items", record: { text: "日本語を勉強する", key: "https://ex.com/a", color: "yellow" } });
  const b = await call("put", { collection: "highlight.items", record: { id: "fixed", text: "Tiếng Việt", key: "https://ex.com/b" } });
  await call("put", { collection: "highlight.items", record: { id: "gone", text: "to delete" } });
  await call("remove", { collection: "highlight.items", id: "gone" });
  await call("put", { collection: "capture.history", record: { id: "shot", dataUrl: "data:image/png;base64," + "A".repeat(20000), syncExclude: true } });
  await call("patch", { collection: "highlight.items", id: "fixed", patch: { note: "ghi chú" } });
  const listed = await call("list", { collection: "highlight.items" });
  const byKey = await call("list", { collection: "highlight.items", key: "https://ex.com/a" });
  h.check(
    "store: put / patch / remove / list(key) via messaging",
    a.id && b.id === "fixed" && listed.length === 2 && byKey.length === 1 && listed.find((r) => r.id === "fixed").note === "ghi chú",
    `${listed.length} listed`,
  );

  // ---- Google sync channel ----
  const res = await call("syncNow", { id: "google" });
  const items = await syncItems();
  const remote = await decodeSync();
  const remoteIds = remote.map((r) => r.id).sort((a, b) => Number(a > b) - Number(a < b));
  h.check(
    "store: Google sync writes compressed chunks to chrome.storage.sync",
    !res.google?.lastError && items["st:m"]?.v === 1 && Object.keys(items).every((k) => k === "st:m" || /^st:\d+\.\d+$/.test(k)),
    `${Object.keys(items).length} keys; ${res.google?.lastError ?? "ok"}`,
  );
  h.check(
    "store: synced records = live + tombstones, no syncExclude, no local fields",
    remoteIds.join() === [a.id, "fixed", "gone"].sort((a, b) => Number(a > b) - Number(a < b)).join() && remote.find((r) => r.id === "gone").deleted && remote.every((r) => !("localAt" in r)),
    remoteIds.join(),
  );

  // ---- a fresh device (empty DB, no cursor) pulls everything back ----
  await wipeLocal();
  const empty = await call("list", { collection: "highlight.items" });
  await call("syncNow", { id: "google" });
  const back = await call("list", { collection: "highlight.items" });
  const tomb = await call("get", { collection: "highlight.items", id: "gone", includeDeleted: true });
  h.check("store: fresh device pulls from Google sync", empty.length === 0 && back.length === 2 && tomb?.deleted === true, `${empty.length} → ${back.length}`);

  // ---- export → wipe → import (capture.history was syncExclude → gone with the wipe, by design) ----
  await call("put", { collection: "vocab.words", record: { id: "w1", word: "勉強", reading: "べんきょう" } });
  const doc = await call("exportData", { settings: true });
  await wipeLocal();
  await call("saveChannel", { channel: { id: "google", type: "chrome-sync", enabled: false } }); // keep Google out of this step
  const pv = await call("importPreview", { data: doc });
  const imp = await call("importData", { data: doc, mode: "merge" });
  const again = await call("exportData", { settings: true });
  const norm = (d) => JSON.stringify(d.records);
  h.check(
    "store: export → import into a cleared DB gives the same data",
    doc.format === "lens-hub-export" && doc.counts["highlight.items"] === 2 && !doc.counts["capture.history"] && imp.applied === doc.records.length && norm(again) === norm(doc),
    `preview ${JSON.stringify(pv.collections["highlight.items"])}, applied ${imp.applied}`,
  );
  h.check("store: export carries module settings, never secrets", !!doc.settings && !JSON.stringify(doc).includes('"s:'), Object.keys(doc.settings ?? {}).join());
  const rep = await call("importData", { data: { ...doc, records: doc.records.filter((r) => r.id !== "fixed") }, mode: "replace", collections: ["highlight.items"] });
  const afterRep = await call("list", { collection: "highlight.items" });
  h.check("store: replace import tombstones what the file lacks", rep.removed === 1 && afterRep.length === 1, JSON.stringify(rep));
  await call("saveChannel", { channel: { id: "google", type: "chrome-sync", enabled: true } });

  // ---- options tab ----
  await opt.reload();
  await opt.waitForSelector('[data-store="quota"]', { timeout: 10000 });
  const ui = await opt.evaluate(() => ({
    quota: document.querySelector('[data-store="quota"]')?.innerText,
    count: document.querySelector('[data-store="count-highlight.items"]')?.textContent,
    status: document.querySelector('[data-store="status-google"]')?.innerText,
    channels: [...document.querySelectorAll(".st-acts .switch")].length,
  }));
  h.check("store: options tab shows channel, quota and counts", /KB/.test(ui.quota ?? "") && ui.count === "1" && /Lần cuối|Lỗi/.test(ui.status ?? ""), JSON.stringify(ui));

  await opt.click('[data-store="sync-all"]');
  await opt.waitForFunction(() => /Lần cuối: \d/.test(document.querySelector('[data-store="status-google"]')?.innerText ?? ""), null, { timeout: 8000 }).catch(() => {});
  const st = await opt.$eval('[data-store="status-google"]', (e) => e.innerText);
  h.check("store: 'Đồng bộ ngay' updates the status", /Lần cuối: \d/.test(st) && !/Lỗi/.test(st), st.split("\n")[0]);

  const [dl] = await Promise.all([opt.waitForEvent("download", { timeout: 5000 }).catch(() => null), opt.click('[data-store="export"]')]);
  h.check("store: export button downloads a JSON file", dl && /^lens-hub-\d{4}-\d\d-\d\d\.json$/.test(dl.suggestedFilename()), dl?.suggestedFilename());

  await opt.setInputFiles('[data-store="import-file"]', { name: "backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(doc)) });
  await opt.waitForSelector('[data-store="preview"] table', { timeout: 5000 }).catch(() => {});
  const prev = await opt.$eval('[data-store="preview"]', (e) => e.innerText).catch(() => "");
  h.check("store: import shows a preview of counts", /highlight\.items\s+2/.test(prev), prev.replace(/\s+/g, " ").slice(0, 160));
  await opt.click('[data-store="import"]');
  await opt.waitForFunction(() => /Đã gộp/.test(document.querySelector('[data-store="import-out"]')?.innerText ?? ""), null, { timeout: 5000 }).catch(() => {});
  const out = await opt.$eval('[data-store="import-out"]', (e) => e.innerText).catch(() => "");
  h.check("store: import from the file picker merges", /Đã gộp: áp dụng \d+/.test(out), out);

  // ---- upgrade: a v1 database (before sync existed) keeps its rows and they get pushed ----
  await wipeLocal();
  await opt.evaluate(
    () =>
      new Promise((ok, no) => {
        const req = indexedDB.open("lens-hub", 1);
        req.onupgradeneeded = () => {
          const os = req.result.createObjectStore("records", { keyPath: ["collection", "id"] });
          os.createIndex("byCollection", "collection");
          os.createIndex("byKey", ["collection", "key"]);
          os.createIndex("byUpdated", "updatedAt");
          os.put({ collection: "highlight.items", id: "old", text: "v1 row", createdAt: 1, updatedAt: Date.now() - 1000, deleted: false });
        };
        req.onsuccess = () => (req.result.close(), ok());
        req.onerror = () => no(req.error);
      }),
  );
  const old = await call("get", { collection: "highlight.items", id: "old" });
  await call("syncNow", { id: "google" });
  const pushed = (await decodeSync()).some((r) => r.id === "old" && r.text === "v1 row");
  h.check("store: v1 → v2 upgrade keeps rows and syncs them", old?.text === "v1 row" && old.localAt > 0 && pushed, JSON.stringify(old));

  // ---- WebDAV channel against in-process mock servers (never a real server) ----
  const davPort = Number(process.env.E2E_PORT ?? 8731) + 10;
  const nc = fakeDav({ root: "/remote.php/dav/files/u" }); // Nextcloud-like: strong ETag + If-Match
  const al = fakeDav({ etag: false, cacheMs: 300 }); // Alist-like: no ETag, cached reads
  const ncSrv = await nc.listen(davPort);
  const alSrv = await al.listen(davPort + 1);
  try {
    const server = `http://127.0.0.1:${davPort}`;
    const cfg = { preset: "nextcloud", server, user: "u" };
    const ch = await call("saveChannel", { channel: { type: "webdav", name: "NC test", config: cfg }, secret: { password: "wrong" } });
    const bad = await call("testChannel", { id: ch.id }).catch((e) => e.message);
    h.check("store: WebDAV wrong password → clear error", /Sai tên đăng nhập hoặc mật khẩu \(401\)/.test(bad), bad);
    await call("saveChannel", { channel: { id: ch.id, type: "webdav" }, secret: { password: "p" } });
    const ok = await call("testChannel", { id: ch.id });
    h.check(
      "store: WebDAV test = real round trip, ETag detected",
      /ghi\/đọc\/xoá file thử thành công\. ETag\/If-Match: có/.test(ok) && ![...nc.files.keys()].some((k) => k.includes(".probe-")),
      ok,
    );

    await call("put", { collection: "highlight.items", record: { id: "dav1", text: "from extension" } });
    const s1 = await call("syncNow", { id: ch.id });
    const dir = "/remote.php/dav/files/u/LensHub/default";
    const manifest = JSON.parse(nc.files.get(`${dir}/manifest.json`)?.body ?? "null");
    const onServer = manifest ? Object.values(manifest.b).flatMap((i) => JSON.parse(gunzipSync(nc.files.get(`${dir}/${i.f}`).body))) : [];
    h.check(
      "store: WebDAV sync writes manifest + gzip buckets in the profile folder",
      !s1[ch.id]?.lastError && manifest?.rev >= 1 && onServer.some((r) => r.id === "dav1") && onServer.every((r) => !("localAt" in r)),
      `${s1[ch.id]?.lastError ?? "ok"}; ${onServer.length} records, rev ${manifest?.rev}`,
    );

    // a second device (Node, same provider code) syncs through the same server
    const clk = clock(Date.now() + 1000);
    const other = memLocal(clk);
    let st = {};
    const otherSync = async () => {
      const r = await syncChannel({ local: other, provider: webdav, cfg, secret: { password: "p" }, st, extra: { device: "node", profile: "default" } });
      st = { cursor: r.cursor, state: r.state, fullAt: r.fullAt };
      return r;
    };
    await otherSync();
    clk.tick(5000);
    other.put("highlight.items", { id: "dav1", text: "edited on the other device" });
    other.put("highlight.items", { id: "dav2", text: "new on the other device" });
    await otherSync();
    await call("syncNow", { id: ch.id });
    await call("remove", { collection: "highlight.items", id: "dav2" });
    await call("syncNow", { id: ch.id });
    await otherSync();
    const fmt = (r) => `${r.id}:${r.deleted ? "x" : r.text}`;
    const extSide = (await call("list", { collection: "highlight.items", includeDeleted: true })).map(fmt).sort((a, b) => Number(a > b) - Number(a < b));
    const otherSide = other.snapshot().filter((r) => r.collection === "highlight.items").map(fmt).sort((a, b) => Number(a > b) - Number(a < b));
    h.check(
      "store: WebDAV — two devices converge (edit, add, delete)",
      extSide.join() === otherSide.join() && extSide.includes("dav1:edited on the other device") && extSide.includes("dav2:x"),
      `${extSide.join(" | ")} ## ${otherSide.join(" | ")}`,
    );

    // Alist-like server: weak ETag + cache → detected, hinted in the channel row, sync still works
    const alCh = await call("saveChannel", {
      channel: { type: "webdav", name: "Alist test", config: { preset: "alist", server: `http://127.0.0.1:${davPort + 1}`, path: "/local/LensHub", user: "u" } },
      secret: { password: "p" },
    });
    const alOk = await call("testChannel", { id: alCh.id });
    const alSync = await call("syncNow", { id: alCh.id });
    await opt.reload();
    await opt.waitForSelector(`[data-store="note-${alCh.id}"]`, { timeout: 10000 }).catch(() => {});
    const note = await opt.$eval(`[data-store="note-${alCh.id}"]`, (e) => e.textContent).catch(() => "");
    const usage = await opt.$eval(`[data-store="status-${ch.id}"]`, (e) => e.innerText).catch(() => "");
    h.check(
      "store: Alist-like server detected → hint in the channel row, sync works",
      /không có ETag tin cậy/.test(alOk) && /Alist: tắt cache cho ổ này/.test(note) && !alSync[alCh.id]?.lastError && al.files.has("/dav/local/LensHub/default/manifest.json"),
      note,
    );
    h.check("store: WebDAV row shows bytes stored on the server", /Trên máy chủ: [\d.]+ KB \(\d+ file\) · còn trống/.test(usage), usage.split("\n").find((l) => l.includes("máy chủ")));

    // preset forms
    await opt.click('[data-store="add"] summary');
    const form = {};
    for (const v of ["webdav:nextcloud", "webdav:alist", "webdav:webdav"]) {
      await opt.selectOption('[data-store="add-type"]', v);
      form[v] = await opt.evaluate(() => ({
        fields: [...document.querySelectorAll('[data-store="add-fields"] [data-field]')].map((i) => `${i.dataset.field}:${i.type}`),
        hint: document.querySelector('[data-store="add-hint"]')?.textContent ?? "",
      }));
    }
    h.check(
      "store: WebDAV preset forms (Nextcloud / Alist / other)",
      form["webdav:nextcloud"].fields.join() === "name:text,server:url,user:text,password:password,folder:text" &&
        /Thiết bị & phiên/.test(form["webdav:nextcloud"].hint) &&
        form["webdav:alist"].fields.join() === "name:text,server:url,path:text,user:text,password:password" &&
        /Cache expiration = 0/.test(form["webdav:alist"].hint) &&
        form["webdav:webdav"].fields.join() === "name:text,url:url,user:text,password:password",
      JSON.stringify(Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.fields.join(" ")]))),
    );

    // add through the form, then "Kiểm tra" from the row
    await opt.selectOption('[data-store="add-type"]', "webdav:webdav");
    await opt.fill('[data-store="add-fields"] [data-field="name"]', "Form DAV");
    await opt.fill('[data-store="add-fields"] [data-field="url"]', `http://127.0.0.1:${davPort}/remote.php/dav/files/u/FormDAV/`);
    await opt.fill('[data-store="add-fields"] [data-field="user"]', "u");
    await opt.fill('[data-store="add-fields"] [data-field="password"]', "p");
    await opt.click('[data-store="add-save"]');
    await opt.waitForFunction(() => /Đã thêm "Form DAV"/.test(document.querySelector('[data-store="out"]')?.innerText ?? ""), null, { timeout: 5000 }).catch(() => {});
    const added = (await call("info")).channels.find((c) => c.name === "Form DAV");
    await opt.click(`[data-store="test-${added?.id}"]`).catch(() => {});
    await opt.waitForFunction(() => /OK —|Lỗi|Sai/.test(document.querySelector('[data-store="out"]')?.innerText ?? ""), null, { timeout: 8000 }).catch(() => {});
    const formOut = await opt.$eval('[data-store="out"]', (e) => e.innerText).catch(() => "");
    h.check("store: channel added from the form; 'Kiểm tra' reports from the row", added?.config?.preset === "webdav" && /OK — ghi\/đọc\/xoá/.test(formOut), formOut.slice(0, 120));

    for (const c of [ch, alCh, added].filter(Boolean)) await call("removeChannel", { id: c.id });
  } finally {
    await ncSrv.close();
    await alSrv.close();
  }

  await opt.close();
}
