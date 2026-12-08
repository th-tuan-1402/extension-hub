import { test } from "node:test";
import assert from "node:assert/strict";
import webdav, { baseUrl, profileUrl, parseMultistatus, planPush, changedBuckets, retry412, DavError } from "./providers/webdav.js";
import { syncChannel } from "./sync.js";
import { clock, memLocal } from "./fakes.mjs";
import { fakeDav } from "./fakedav.mjs";

test("webdav: URL building for the presets", () => {
  assert.equal(baseUrl({ preset: "nextcloud", server: "https://cloud.ex.com/", user: "an@ex.com" }), "https://cloud.ex.com/remote.php/dav/files/an%40ex.com/LensHub/");
  assert.equal(baseUrl({ preset: "nextcloud", server: "https://ex.com/nc", user: "tu", folder: "Sync/Lens Hub" }), "https://ex.com/nc/remote.php/dav/files/tu/Sync/Lens%20Hub/");
  assert.equal(baseUrl({ preset: "alist", server: "http://nas:5244", path: "/local/Dữ liệu/LensHub/" }), "http://nas:5244/dav/local/D%E1%BB%AF%20li%E1%BB%87u/LensHub/");
  assert.equal(baseUrl({ preset: "alist", server: "http://nas:5244", path: "local/My%20Docs" }), "http://nas:5244/dav/local/My%20Docs/", "already-encoded path not double-encoded");
  assert.equal(baseUrl({ preset: "webdav", url: "https://dav.ex.com/f//" }), "https://dav.ex.com/f/");
  assert.equal(profileUrl({ url: "https://dav.ex.com/f" }, "work"), "https://dav.ex.com/f/work/");
  assert.throws(() => baseUrl({ preset: "nextcloud", server: "cloud.ex.com", user: "u" }), /http\(s\)/);
  assert.throws(() => baseUrl({ preset: "nextcloud", server: "https://x" }), /tên người dùng/);
  assert.throws(() => baseUrl({ preset: "alist", server: "https://x" }), /đường dẫn/);
});

test("webdav: PROPFIND parsing (Nextcloud d:, Apache D:/lp1:, failed propstat ignored)", () => {
  const nc = `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns"><d:response><d:href>/remote.php/dav/files/u/LensHub/default/</d:href><d:propstat><d:prop><d:resourcetype><d:collection/></d:resourcetype><d:quota-available-bytes>5000</d:quota-available-bytes></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat><d:propstat><d:prop><d:getcontentlength/></d:prop><d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response><d:response><d:href>/remote.php/dav/files/u/LensHub/default/b03-abc.json.gz</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontentlength>123</d:getcontentlength><d:getetag>&quot;e1&quot;</d:getetag><d:getlastmodified>Thu, 12 Nov 2026 01:00:00 GMT</d:getlastmodified></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`;
  const [dir, file] = parseMultistatus(nc);
  assert.deepEqual([dir.dir, dir.free, dir.name], [true, 5000, "default"]);
  assert.deepEqual([file.dir, file.size, file.etag, file.name, file.modified], [false, 123, '"e1"', "b03-abc.json.gz", Date.parse("Thu, 12 Nov 2026 01:00:00 GMT")]);
  const apache = `<D:multistatus xmlns:D="DAV:"><D:response xmlns:lp1="DAV:"><D:href>/dav/x%20y.txt</D:href><D:propstat><D:prop><lp1:resourcetype/><lp1:getcontentlength>7</lp1:getcontentlength><lp1:getetag>"a-b"</lp1:getetag></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response></D:multistatus>`;
  const [a] = parseMultistatus(apache);
  assert.deepEqual([a.name, a.size, a.etag, a.dir], ["x y.txt", 7, '"a-b"', false]);
});

const rec = (id, updatedAt, extra = {}) => ({ collection: "hl", id, createdAt: 1, updatedAt, ...extra });

test("webdav: manifest diff + bucket merge plan", async () => {
  const base = { v: 1, n: 4, rev: 0, b: {} };
  const p1 = await planPush(base, [rec("a", 10), rec("b", 10), rec("c", 10)], async () => []);
  assert.ok(p1.files.length >= 1 && p1.replaced.length === 0);
  const store = new Map(p1.files.map(([f, json]) => [f, JSON.parse(json)]));
  const load = async (info) => store.get(info.f);
  // nothing newer → no files, same manifest
  const same = await planPush(p1.next, [rec("a", 10), rec("b", 5)], load);
  assert.equal(same.files.length, 0);
  assert.equal(same.next, p1.next);
  // one newer record → exactly its bucket rewritten, old file replaced
  const p2 = await planPush(p1.next, [rec("a", 11, { text: "new" })], load);
  assert.equal(p2.files.length, 1);
  assert.equal(p2.replaced.length, 1);
  const changed = changedBuckets(p2.next, Object.fromEntries(Object.entries(p1.next.b).map(([b, i]) => [b, i.h])));
  assert.equal(changed.length, 1, "pull only fetches the changed bucket");
  const merged = JSON.parse(p2.files[0][1]);
  assert.equal(merged.find((r) => r.id === "a").text, "new");
  assert.equal(changedBuckets(p2.next, {}).length, Object.keys(p2.next.b).length);
});

test("webdav: retry412 retries conflicts with backoff, gives up clearly, rethrows other errors", async () => {
  const sleeps = [];
  const sleep = async (ms) => sleeps.push(ms);
  let calls = 0;
  assert.equal(await retry412(async () => (++calls < 3 ? Promise.reject(new DavError(412, "x")) : "ok"), { sleep }), "ok");
  assert.deepEqual([calls, sleeps.length], [3, 2]);
  assert.ok(sleeps[1] > sleeps[0] * 0.5);
  await assert.rejects(retry412(async () => Promise.reject(new DavError(412, "x")), { sleep, tries: 4 }), /máy khác đang ghi liên tục/);
  let n = 0;
  await assert.rejects(retry412(async () => (n++, Promise.reject(new DavError(401, "auth"))), { sleep }), /auth/);
  assert.equal(n, 1);
});

/** A device syncing one WebDAV channel (state kept like background.js does). */
function device(name, clk, dav, url) {
  const local = memLocal(clk);
  let st = {};
  const ctx = (fetch) => ({ cfg: { preset: "webdav", url, user: "u" }, secret: { password: "p" }, extra: { device: name, profile: "default", fetch: fetch ?? dav.fetch } });
  return {
    local,
    async sync(fetch) {
      const { cfg, secret, extra } = ctx(fetch);
      const r = await syncChannel({ local, provider: webdav, cfg, secret, st, extra });
      st = { cursor: r.cursor, state: r.state, fullAt: r.fullAt };
      return r;
    },
    get state() {
      return st.state;
    },
  };
}
const live = (d) => d.local.snapshot();

test("webdav: two devices converge (ETag server); pull fetches only changed buckets; usage", async () => {
  const clk = clock();
  const dav = fakeDav({ root: "/remote.php/dav/files/u" });
  const url = "https://t1.example/remote.php/dav/files/u/LensHub";
  const A = device("A", clk, dav, url);
  const B = device("B", clk, dav, url);
  for (let i = 0; i < 40; i++) A.local.put("hl", { id: `a${i}`, text: `A ${i}` });
  await A.sync();
  assert.equal(A.state.caps.etag, true);
  assert.ok(dav.files.has("/remote.php/dav/files/u/LensHub/default/manifest.json"));
  clk.tick();
  B.local.put("vocab", { id: "w", word: "勉強" });
  const rb = await B.sync();
  assert.equal(rb.pulled, 40);
  clk.tick();
  A.local.put("hl", { id: "a1", text: "edited" });
  B.local.remove("hl", "a2");
  await A.sync();
  await B.sync();
  dav.log.length = 0;
  await A.sync();
  const gets = dav.log.filter((l) => l.startsWith("GET") && l.includes(".json.gz")).length;
  assert.ok(gets >= 1 && gets <= 2, `A pulled ${gets} bucket file(s) for B's one change`);
  assert.deepEqual(live(A), live(B));
  assert.equal(A.local.rows.get("hl\u0000a2").deleted, true);
  assert.equal(B.local.rows.get("hl\u0000a1").text, "edited");
  // idle: conditional GET of the manifest → 304, no writes
  dav.log.length = 0;
  await B.sync();
  await B.sync();
  assert.ok(!dav.log.some((l) => l.startsWith("PUT")), dav.log.join());
  const u = await webdav.usage({ cfg: { url, user: "u" }, secret: { password: "p" }, fetch: dav.fetch, profile: "default" });
  assert.ok(u.ours > 0 && u.files >= 2 && u.free === 1073741824, JSON.stringify(u));
});

test("webdav: concurrent commits → 412 → retry; nothing lost", async () => {
  const clk = clock();
  const dav = fakeDav();
  const url = "https://t2.example/dav/LensHub";
  const A = device("A", clk, dav, url);
  const B = device("B", clk, dav, url);
  A.local.put("hl", { id: "seed" });
  await A.sync();
  await B.sync();
  A.local.put("hl", { id: "fromA" });
  B.local.put("hl", { id: "fromB" });
  // A is about to commit its manifest when B commits first
  let raced = false;
  let conflicts = 0;
  const racyFetch = async (u, init = {}) => {
    if (!raced && init.method === "PUT" && String(u).endsWith("manifest.json")) {
      raced = true;
      await B.sync();
    }
    const res = await dav.fetch(u, init);
    if (res.status === 412 && String(u).endsWith("manifest.json")) conflicts++;
    return res;
  };
  await A.sync(racyFetch);
  await A.sync(); // A pulled before B committed → picks B's record up now
  await B.sync();
  assert.equal(conflicts, 1);
  assert.deepEqual(live(A), live(B));
  assert.deepEqual(live(A).map((r) => r.id).sort((a, b) => Number(a > b) - Number(a < b)), ["fromA", "fromB", "seed"]);
});

test("webdav: weak server (no ETag, cached reads) is detected, hinted and still converges", async () => {
  const clk = clock();
  const dav = fakeDav({ etag: false, cacheMs: 60 });
  const url = "https://t3.example/dav/local/LensHub";
  const r = await webdav.test({ cfg: { preset: "alist", server: "https://t3.example", path: "/local/LensHub", user: "u" }, secret: { password: "p" }, fetch: dav.fetch, device: "T", profile: "default" });
  assert.equal(r.state.caps.etag, false);
  assert.equal(r.state.caps.cache, true);
  assert.match(r.message, /không có ETag tin cậy/);
  assert.match(r.message, /Alist: tắt cache/);
  assert.equal(webdav.fullEvery(r.state), 3600e3);
  assert.ok(![...dav.files.keys()].some((k) => k.includes(".probe-")), "probe file removed");

  const A = device("A", clk, dav, url);
  const B = device("B", clk, dav, url);
  A.local.put("hl", { id: "x", text: "A" });
  await A.sync();
  await new Promise((ok) => setTimeout(ok, 80)); // cache expires
  B.local.put("hl", { id: "y", text: "B" });
  await B.sync();
  await new Promise((ok) => setTimeout(ok, 80));
  await A.sync();
  assert.deepEqual(live(A), live(B));
  assert.equal(live(A).length, 2);
});

test("webdav: wrong password and bad URL give precise messages", async () => {
  const dav = fakeDav();
  const ctx = { cfg: { preset: "webdav", url: "https://t4.example/dav/LensHub", user: "u" }, secret: { password: "nope" }, fetch: dav.fetch, profile: "default" };
  await assert.rejects(webdav.test(ctx), /Sai tên đăng nhập hoặc mật khẩu \(401\)/);
  const down = async () => {
    throw new TypeError("fetch failed");
  };
  await assert.rejects(webdav.test({ ...ctx, secret: { password: "p" }, fetch: down }), /Không kết nối được.*TLS.*CORS không liên quan/);
  const ok = await webdav.test({ ...ctx, cfg: { ...ctx.cfg, url: "http://t4.example/dav/LensHub" }, secret: { password: "p" } });
  assert.match(ok.message, /OK — ghi\/đọc\/xoá file thử thành công\. ETag\/If-Match: có/);
  assert.match(ok.message, /http:\/\/ — mật khẩu/);
});
