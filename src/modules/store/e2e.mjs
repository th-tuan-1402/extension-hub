// Store: data API through messaging, Google (chrome.storage.sync) channel, fresh-device pull,
// export → wipe → import, options tab (channels, quota, counts, export download, import preview).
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
  const remoteIds = remote.map((r) => r.id).sort();
  h.check(
    "store: Google sync writes compressed chunks to chrome.storage.sync",
    !res.google?.lastError && items["st:m"]?.v === 1 && Object.keys(items).every((k) => k === "st:m" || /^st:\d+\.\d+$/.test(k)),
    `${Object.keys(items).length} keys; ${res.google?.lastError ?? "ok"}`,
  );
  h.check(
    "store: synced records = live + tombstones, no syncExclude, no local fields",
    remoteIds.join() === [a.id, "fixed", "gone"].sort().join() && remote.find((r) => r.id === "gone").deleted && remote.every((r) => !("localAt" in r)),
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

  await opt.close();
}
