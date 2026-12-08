// Notes (SilverBullet export) E2E against an in-process mock SilverBullet (node:http, port E2E_PORT+20):
// options tab, wrong token, export of seeded highlights + vocab, incremental rewrite, user edit →
// conflict (+ force), user text outside the markers kept, orphan deletion, debounced auto export
// after a store change, floating-menu item.
import { createServer } from "node:http";

const SB_PORT = Number(process.env.E2E_PORT ?? 8731) + 20;
const TOKEN = "good-token";

function mockSilverBullet() {
  const files = new Map(); // "path.md" → { text, lastModified }
  const log = []; // "PUT path" / "DELETE path" / "GET path" / "LIST"
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    if (req.headers.authorization !== `Bearer ${TOKEN}`) {
      res.statusCode = 401;
      return res.end("Unauthorized");
    }
    if (!url.pathname.startsWith("/.fs")) {
      res.statusCode = 404;
      return res.end();
    }
    const path = url.pathname.slice(5).split("/").map(decodeURIComponent).join("/");
    if (!path) {
      if (req.method !== "GET") return (res.statusCode = 405), res.end();
      log.push("LIST");
      res.setHeader("content-type", "application/json");
      return res.end(JSON.stringify([...files].map(([name, f]) => ({ name, lastModified: f.lastModified, size: Buffer.byteLength(f.text), contentType: "text/markdown", perm: "rw" }))));
    }
    if (req.method === "GET") {
      log.push(`GET ${path}`);
      const f = files.get(path);
      if (!f) return (res.statusCode = 404), res.end("Not found");
      res.setHeader("content-type", "text/markdown");
      res.setHeader("x-last-modified", String(f.lastModified));
      return res.end(f.text);
    }
    if (req.method === "PUT") {
      let body = "";
      for await (const c of req) body += c;
      log.push(`PUT ${path}`);
      files.set(path, { text: body, lastModified: Date.now() });
      return res.end("OK");
    }
    if (req.method === "DELETE") {
      log.push(`DELETE ${path}`);
      files.delete(path);
      return res.end("OK");
    }
    res.statusCode = 405;
    res.end();
  });
  return {
    files,
    log,
    text: (page) => files.get(`${page}.md`)?.text ?? null,
    put: (page, text) => files.set(`${page}.md`, { text, lastModified: Date.now() }),
    writes: (from = 0) => log.slice(from).filter((l) => /^(PUT|DELETE) /.test(l)),
    start: () => new Promise((ok) => server.listen(SB_PORT, "127.0.0.1", ok)),
    // close() waits for every open connection: drop the extension's (keep-alive / unanswered) ones first, or it can hang
    stop: () => new Promise((ok) => {
      server.close(() => ok());
      server.closeAllConnections();
    }),
  };
}

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>notes test</title></head><body style="padding:80px"><p>Lens Hub notes export test page.</p></body></html>`;

export default async function (h) {
  const sb = mockSilverBullet();
  await sb.start();
  try {
    await suite(h, sb);
  } finally {
    await sb.stop();
  }
}

async function suite(h, sb) {
  const opt = await h.ctx.newPage();
  opt.on("dialog", (d) => d.accept());
  await opt.goto(h.optionsUrl("notes"));
  await opt.waitForSelector('[data-notes="export"]', { timeout: 10000 });

  const call = (mod, method, payload = {}) =>
    opt.evaluate(
      async ([mod, method, payload]) => {
        const res = await chrome.runtime.sendMessage({ hub: "call", mod, method, payload });
        if (res?.error) throw new Error(res.error);
        return res?.result;
      },
      [mod, method, payload],
    );
  const put = (collection, record) => call("store", "put", { collection, record });
  const patch = (collection, id, p) => call("store", "patch", { collection, id, patch: p });
  const setField = async (sel, value) => {
    await opt.fill(`[data-notes="${sel}"]`, value);
    await opt.dispatchEvent(`[data-notes="${sel}"]`, "change");
    await opt.waitForTimeout(200);
  };
  const lastRunAt = () => call("notes", "status").then((s) => s.last?.at ?? 0);
  async function clickExport(sel = "export") {
    const before = await lastRunAt();
    await opt.click(`[data-notes="${sel}"]`);
    await opt.waitForFunction(() => !document.querySelector('[data-notes="export"]').disabled && !document.querySelector('[data-notes="export-full"]').disabled, null, { timeout: 15000 });
    for (let i = 0; i < 50 && (await lastRunAt()) === before; i++) await opt.waitForTimeout(100);
    await opt.waitForTimeout(300); // status redraw after the notes:status event
  }
  const statusText = () => opt.$eval('[data-notes="status"]', (e) => e.innerText);

  // ---- options tab ----
  const tab = await opt.evaluate(() => ({
    cards: [...document.querySelectorAll(".card h2")].map((x) => x.textContent),
    test: !!document.querySelector('[data-notes="test"]'),
    url: !!document.querySelector('[data-notes="url"]'),
    token: document.querySelector('[data-notes="token"]')?.type,
    status: document.querySelector('[data-notes="status"]')?.innerText ?? "",
  }));
  h.check(
    "notes: options tab renders (target, content, timing, export)",
    tab.cards.includes("SilverBullet") && tab.cards.includes("Nội dung xuất") && tab.cards.includes("Khi nào xuất") && tab.test && tab.url && tab.token === "password" && /Nhập địa chỉ/.test(tab.status),
    JSON.stringify(tab),
  );

  // ---- seed data through the store ----
  const T0 = Date.UTC(2026, 10, 1);
  await put("highlight.pages", { id: "https://ex.com/a", key: "https://ex.com/a", url: "https://ex.com/a", title: "Bài A: thử | nghiệm", site: "ex.com", bookmarked: true, tags: ["đọc sau"], note: "ghi chú trang A" });
  await put("highlight.items", { id: "a1", key: "https://ex.com/a", url: "https://ex.com/a", title: "Bài A", kind: "text", text: "câu thứ nhất", color: "#ffe066", start: 1, tags: ["ý chính"], note: "" });
  await put("highlight.items", { id: "a2", key: "https://ex.com/a", url: "https://ex.com/a", title: "Bài A", kind: "text", text: "câu thứ hai", color: "#9fd3ff", start: 20, tags: [], note: "ghi chú a2" });
  await put("highlight.items", { id: "b1", key: "https://news.org/b", url: "https://news.org/b", title: "Tin B", kind: "text", text: "trích dẫn B", color: "#a6f4a6", start: 0, tags: [] });
  await put("highlight.items", { id: "c1", key: "https://blog.net/c", url: "https://blog.net/c", title: "Blog C", kind: "text", text: "trích dẫn C", color: "#ffb3d9", start: 0, tags: [] });
  await put("vocab.items", { id: "ja:食べる", lang: "ja", text: "食べる", reading: "たべる", hanviet: "THỰC", meaning: "ăn", status: "learning", tags: ["N5"], rules: [], url: "https://nhk.or.jp/x", sentence: "ご飯を食べる。", firstSeen: T0 });
  await put("vocab.items", { id: "en:serendipity", lang: "en", text: "serendipity", ipa: "/ˌserənˈdɪpəti/", meaning: "sự tình cờ", status: "new", tags: ["N5"], firstSeen: T0 + 1 });

  // ---- configure with a wrong token ----
  await setField("url", `http://127.0.0.1:${SB_PORT}`);
  await setField("token", "wrong-token");
  await opt.click('[data-notes="test"]');
  await opt.waitForFunction(() => document.querySelector('[data-notes="test-out"]')?.innerText.trim(), null, { timeout: 10000 });
  const badTest = await opt.$eval('[data-notes="test-out"]', (e) => e.innerText);
  await clickExport();
  const badRun = await statusText();
  h.check("notes: wrong token → clear error (test + export), nothing written", /token/i.test(badTest) && /401/.test(badTest) && /Lỗi: .*token/i.test(badRun) && sb.writes().length === 0, `${badTest} | ${badRun}`);

  // ---- right token: test + first export ----
  await setField("token", TOKEN);
  await opt.evaluate(() => (document.querySelector('[data-notes="test-out"]').textContent = ""));
  await opt.click('[data-notes="test"]');
  await opt.waitForFunction(() => document.querySelector('[data-notes="test-out"]')?.innerText.trim(), null, { timeout: 10000 });
  const okTest = await opt.$eval('[data-notes="test-out"]', (e) => e.innerText);
  h.check("notes: connection test (read-only) succeeds", /Kết nối được/.test(okTest) && sb.writes().length === 0 && sb.log.includes("LIST"), okTest);

  await clickExport();
  const pageA = "LensHub/Highlights/ex.com/Bài A thử nghiệm";
  const pageB = "LensHub/Highlights/news.org/Tin B";
  const pageC = "LensHub/Highlights/blog.net/Blog C";
  const expected = ["LensHub", "LensHub/Highlights", pageA, pageB, pageC, "LensHub/Sổ từ", "LensHub/Sổ từ/Đang học", "LensHub/Sổ từ/Mới", "LensHub/Sổ từ/thẻ/N5"];
  const have = [...sb.files.keys()].map((k) => k.slice(0, -3)).sort((a, b) => Number(a > b) - Number(a < b));
  h.check("notes: first export writes the expected pages", JSON.stringify(have) === JSON.stringify([...expected].sort((a, b) => Number(a > b) - Number(a < b))), have.join(", "));
  const a = sb.text(pageA) ?? "";
  h.check(
    "notes: highlight page content (frontmatter, quotes, color, note, tags)",
    a.startsWith("---\ntags:\n- lenshub/highlight\n- đọc_sau\nurl: \"https://ex.com/a\"") &&
      /bookmarked: true/.test(a) &&
      a.includes("<!-- lens-hub:start -->") &&
      a.includes("## Ghi chú trang\n\nghi chú trang A") &&
      a.includes("> câu thứ nhất\n\n🟨 vàng · #ý_chính") &&
      a.includes("> câu thứ hai\n\n🟦 xanh dương") &&
      a.includes("**Ghi chú:** ghi chú a2"),
    a.slice(0, 400).replace(/\n/g, "⏎"),
  );
  const learning = sb.text("LensHub/Sổ từ/Đang học") ?? "";
  const idx = sb.text("LensHub/Highlights") ?? "";
  h.check(
    "notes: vocab table + indexes",
    learning.includes("| **食べる** | たべる | THỰC | ăn | ご飯を食べる。 | [nhk.or.jp](https://nhk.or.jp/x) |") &&
      (sb.text("LensHub/Sổ từ/thẻ/N5") ?? "").includes("serendipity") &&
      idx.includes(`[[${pageA}|`) &&
      (sb.text("LensHub/Sổ từ") ?? "").includes("[[LensHub/Sổ từ/Mới|Mới]] — 1"),
    learning.slice(-300).replace(/\n/g, "⏎"),
  );
  const st1 = await statusText();
  h.check("notes: status shows last run and counts", /Lần cuối/.test(st1) && /9 trang · ghi 9 \(mới 9\)/.test(st1), st1.split("\n").slice(0, 2).join(" | "));

  // ---- change one highlight → only its page rewritten ----
  let mark = sb.log.length;
  await patch("highlight.items", "a2", { note: "ghi chú đã sửa" });
  await call("notes", "exportNow");
  h.check("notes: incremental — only the changed page is rewritten", JSON.stringify(sb.writes(mark)) === JSON.stringify([`PUT ${pageA}.md`]) && sb.text(pageA).includes("ghi chú đã sửa"), sb.writes(mark).join(", "));
  mark = sb.log.length;
  const noop = await call("notes", "exportNow");
  h.check("notes: nothing changed → no requests at all", sb.log.length === mark && noop.counts.unchanged === 9, `${sb.log.slice(mark).join(", ")} · ${JSON.stringify(noop.counts)}`);

  // ---- user edits on SilverBullet ----
  const bEdited = sb.text(pageB).replace("trích dẫn B", "trích dẫn B (tôi sửa)");
  sb.put(pageB, bEdited);
  sb.put(pageA, sb.text(pageA) + "\n## Suy nghĩ của tôi\nđoạn tôi tự viết\n");
  await patch("highlight.items", "b1", { note: "note B" });
  await patch("highlight.items", "a1", { color: "#ffc285" });
  mark = sb.log.length;
  await clickExport();
  const st2 = await statusText();
  const conflictRow = await opt.$(`[data-conflict="${pageB}"]`);
  h.check(
    "notes: page edited on SilverBullet → not overwritten, conflict reported",
    sb.text(pageB) === bEdited && !sb.writes(mark).includes(`PUT ${pageB}.md`) && !!conflictRow && /xung đột 1/.test(st2),
    st2.split("\n").slice(0, 3).join(" | "),
  );
  h.check(
    "notes: user text outside the lens-hub markers is kept on rewrite",
    sb.text(pageA).includes("🟧 cam") && sb.text(pageA).endsWith("## Suy nghĩ của tôi\nđoạn tôi tự viết\n"),
    sb.text(pageA).slice(-120).replace(/\n/g, "⏎"),
  );
  // force from the conflict row
  await opt.click(`[data-conflict="${pageB}"] [data-notes="force"]`);
  for (let i = 0; i < 50 && !(sb.text(pageB) ?? "").includes("note B"); i++) await opt.waitForTimeout(100);
  h.check("notes: “Ghi đè” overwrites the hub section of a conflicting page", sb.text(pageB).includes("note B") && !sb.text(pageB).includes("(tôi sửa)"), "");

  // ---- source deleted → orphan page deleted (untouched) / kept (edited) ----
  sb.put(pageA, sb.text(pageA)); // unchanged content, still has user text
  await call("store", "remove", { collection: "highlight.items", id: "c1" });
  await call("store", "remove", { collection: "highlight.items", id: "a1" });
  await call("store", "remove", { collection: "highlight.items", id: "a2" });
  await call("store", "remove", { collection: "highlight.pages", id: "https://ex.com/a" });
  const del = await call("notes", "exportNow");
  h.check(
    "notes: deleted source → untouched page deleted, page with user text kept + reported",
    sb.text(pageC) === null && sb.text(pageA) !== null && del.deleted.includes(pageC) && del.kept.some((k) => k.path === pageA && k.reason === "user-text"),
    JSON.stringify({ deleted: del.deleted, kept: del.kept }),
  );

  // ---- auto export after a store change (content script forwards store:changed) ----
  await h.setSettings("notes", { autoExport: true, debounceSec: 2 });
  h.route("/notes-page", PAGE);
  const web = await h.ctx.newPage();
  await web.goto(h.urlA("/notes-page"));
  await web.waitForFunction(() => !!document.querySelector("lens-hub-fab"), null, { timeout: 10000 });
  await web.waitForTimeout(500);
  await put("vocab.items", { id: "en:ephemeral", lang: "en", text: "ephemeral", meaning: "phù du", status: "new", tags: [], firstSeen: T0 + 2 });
  let auto = false;
  for (let i = 0; i < 100 && !auto; i++) {
    await web.waitForTimeout(150);
    auto = (sb.text("LensHub/Sổ từ/Mới") ?? "").includes("ephemeral");
  }
  const autoSt = await call("notes", "status");
  h.check("notes: debounced auto export after store:changed", auto && autoSt.last?.reason === "auto", JSON.stringify(autoSt.last?.counts));

  // ---- floating menu item → export + toast ----
  await h.setSettings("notes", { autoExport: false });
  await patch("vocab.items", "en:ephemeral", { meaning: "phù du, chóng tàn" });
  const btn = await h.menuButton(web, "notes:export");
  const hasBtn = await btn.evaluate((b) => !!b).catch(() => false);
  if (hasBtn) await btn.click();
  let toast = "";
  for (let i = 0; i < 60 && !/Đã xuất/.test(toast); i++) {
    await web.waitForTimeout(150);
    toast = await web.evaluate(() => document.querySelector("lens-hub-notes-toast")?.shadowRoot?.textContent ?? "");
  }
  h.check("notes: menu item “Xuất SB” exports and shows a summary", hasBtn && /Đã xuất sang SilverBullet: ghi 1/.test(toast) && (sb.text("LensHub/Sổ từ/Mới") ?? "").includes("chóng tàn"), toast);

  // ---- full re-export: recreates a page deleted on SilverBullet ----
  sb.files.delete("LensHub/Sổ từ/thẻ/N5.md");
  await clickExport("export-full");
  h.check("notes: “Xuất lại toàn bộ” recreates a page removed on SilverBullet", (sb.text("LensHub/Sổ từ/thẻ/N5") ?? "").includes("食べる"), "");
  // on CI a page close has hung here (twice, both builds): don't wait past 10 s, the harness closes the browser anyway
  const closeSoon = (pg) => Promise.race([pg.close().catch(() => {}), new Promise((r) => setTimeout(r, 10000))]);
  await closeSoon(web);
  await closeSoon(opt);
}
