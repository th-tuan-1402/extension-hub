import { test } from "node:test";
import assert from "node:assert/strict";
import { explainHttp, TYPES, sourcesOf, chain, addable, newSource, missing, skipReason, uploadChain, formatLink, fileName } from "./providers.js";

const file = (size = 10) => ({ blob: new Blob(["x".repeat(size)], { type: "image/png" }), name: "a.png", type: "image/png", size, dataUrl: async (kb) => `data:image/png;base64,eA==#${kb}` });
const res = (status, body) => ({ ok: status < 400, status, text: async () => body });
const CAT = { id: "catbox", type: "catbox" };
const IMG = (id, extra = {}) => ({ id, type: "imgbb", ...extra });

test("zero config: Base64 only, first", () => {
  assert.deepEqual(sourcesOf({}).map((x) => x.id), ["dataurl"]);
  assert.deepEqual(chain({}, {}).map((x) => x.id), ["dataurl"]);
  // Base64 can't disappear: put back first when a stored list lost it
  assert.deepEqual(sourcesOf({ sources: [CAT] }).map((x) => x.id), ["dataurl", "catbox"]);
  // defaults filled in, unknown types / duplicate single types dropped
  const l = sourcesOf({ sources: [{ id: "dataurl", type: "dataurl" }, CAT, { id: "c2", type: "catbox" }, { id: "x", type: "nope" }] });
  assert.deepEqual(l.map((x) => x.id), ["dataurl", "catbox"]);
  assert.equal(l[1].url, "https://catbox.moe/user/api.php");
  assert.equal(l[1].name, "Catbox");
});

test("sources added one by one: key types several times, single types once", () => {
  const s0 = {};
  assert.deepEqual(addable(s0), ["catbox", "imgbb", "custom"]);
  const a = newSource("imgbb", s0);
  assert.deepEqual([a.id, a.name, a.expire], ["imgbb", "ImgBB", "0"]);
  const s1 = { sources: [{ id: "dataurl", type: "dataurl" }, a, CAT] };
  assert.deepEqual(addable(s1), ["imgbb", "custom"]); // Catbox already there
  const b = newSource("imgbb", s1, () => "k2");
  assert.deepEqual([b.id, b.name], ["imgbb-k2", "ImgBB 2"]);
  assert.deepEqual(missing(b, {}), ["API key"]);
  assert.deepEqual(missing(b, { key: "K" }), []);
});

test("chain: user order; off and key-less sources skipped (with the reason)", () => {
  const s = { sources: [IMG("i1"), CAT, { id: "dataurl", type: "dataurl" }, IMG("i2", { off: true })] };
  const sec = { "src.i1": { key: "A" }, "src.i2": { key: "B" } };
  assert.deepEqual(chain(s, sec).map((x) => x.id), ["i1", "catbox", "dataurl"]);
  assert.deepEqual(chain(s, {}).map((x) => x.id), ["catbox", "dataurl"]);
  assert.equal(skipReason(sourcesOf(s)[0], {}), "cần API key");
  assert.equal(skipReason(sourcesOf(s)[3], sec), "Tắt");
});

test("catbox: permanent / litterbox form and result", async () => {
  const calls = [];
  const fetch = async (url, init) => (calls.push({ url, form: Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === "string" ? v : v.name])) }), res(200, "https://files.catbox.moe/abc.png\n"));
  const [cfg] = sourcesOf({ sources: [CAT] }).slice(1);
  const r = await TYPES.catbox.upload(file(), { cfg, secret: { userhash: "h" }, fetch });
  assert.equal(r.url, "https://files.catbox.moe/abc.png");
  assert.deepEqual(calls[0], { url: "https://catbox.moe/user/api.php", form: { reqtype: "fileupload", userhash: "h", fileToUpload: "a.png" } });
  const r2 = await TYPES.catbox.upload(file(), { cfg: { ...cfg, mode: "litterbox", litterTime: "12h" }, secret: {}, fetch });
  assert.equal(calls[1].url, cfg.litterUrl);
  assert.equal(calls[1].form.time, "12h");
  assert.ok(r2.expiresAt > Date.now() + 11 * 3600_000);
  await assert.rejects(TYPES.catbox.upload(file(), { cfg, secret: {}, fetch: async () => res(200, "Something went wrong") }), /Something went wrong/);
  await assert.rejects(TYPES.catbox.upload(file(), { cfg, secret: {}, fetch: async () => res(412, "") }), /HTTP 412/);
});

test("imgbb: key + expiration in the query, delete link kept", async () => {
  let seen;
  const fetch = async (url) => ((seen = url), res(200, JSON.stringify({ success: true, data: { url: "https://i.ibb.co/x/a.png", delete_url: "https://ibb.co/x/del" } })));
  const cfg = { ...TYPES.imgbb.defaults, expire: "86400" };
  const r = await TYPES.imgbb.upload(file(), { cfg, secret: { key: "K" }, fetch });
  assert.equal(seen, "https://api.imgbb.com/1/upload?key=K&expiration=86400");
  assert.deepEqual([r.url, r.deleteUrl], ["https://i.ibb.co/x/a.png", "https://ibb.co/x/del"]);
  await assert.rejects(TYPES.imgbb.upload(file(), { cfg, secret: { key: "bad" }, fetch: async () => res(400, JSON.stringify({ error: { message: "Invalid API v1 key." } })) }), /Invalid API v1 key/);
});

test("uploadChain: an account out of quota → the next key, then the next type", async () => {
  const s = { sources: [IMG("i1", { name: "ImgBB chính" }), IMG("i2", { name: "ImgBB phụ" }), { id: "dataurl", type: "dataurl" }] };
  const secrets = { "src.i1": { key: "A" }, "src.i2": { key: "B" } };
  const fetch = async (url) =>
    url.includes("key=A")
      ? res(429, JSON.stringify({ error: { message: "Rate limit reached" } }))
      : res(200, JSON.stringify({ data: { url: "https://i.ibb.co/b.png" } }));
  const r = await uploadChain(file(), { sources: chain(s, secrets), secrets, fetch });
  assert.equal(r.source.id, "i2");
  assert.deepEqual(r.tried, [{ id: "i1", name: "ImgBB chính", error: "Rate limit reached (HTTP 429)" }]);
  const down = async () => {
    throw new Error("network down");
  };
  const r2 = await uploadChain(file(), { sources: chain(s, secrets), secrets, fetch: down });
  assert.equal(r2.source.id, "dataurl");
  assert.equal(r2.url, "data:image/png;base64,eA==#300"); // the source's maxKB reaches the data URL
  await assert.rejects(uploadChain(file(), { sources: chain(s, secrets).slice(0, 2), secrets, fetch: down }), /ImgBB chính: network down · ImgBB phụ: network down/);
  await assert.rejects(uploadChain(file(), { sources: [], secrets, fetch }), /chưa bật nguồn nào/);
  const big = await uploadChain(file(40 * 1048576), { sources: chain(s, secrets), secrets, fetch });
  assert.equal(big.tried[0].error, "ảnh lớn hơn 32 MB");
  assert.equal(big.source.id, "dataurl");
});

test("formatLink / fileName", () => {
  assert.equal(formatLink("https://x/a.png"), "https://x/a.png");
  assert.equal(formatLink("https://x/a.png", "markdown", "chụp [1].png"), "![chụp 1](https://x/a.png)");
  assert.equal(formatLink('https://x/"a', "html", "a<b>.png"), '<img src="https://x/&quot;a" alt="ab">');
  assert.equal(fileName("C:\\fake\\shot.PNG", "image/png"), "shot.PNG");
  assert.equal(fileName("https://site/img/photo.jpg?w=200", "image/jpeg"), "photo.jpg");
  assert.equal(fileName("", "image/webp", new Date("2026-11-17T08:09:10Z")), "image-20261117-080910.webp");
});

test("errors: firewall / ban pages explained instead of raw HTML", async () => {
  const forti = '<!DOCTYPE html>\n<html lang="en"><head><title>Web Filter Violation</title></head><body><h1>FortiGuard Intrusion Prevention - Access Blocked</h1></body></html>';
  assert.match(explainHttp(403, forti), /^mạng bạn đang dùng chặn trang này \(Web Filter Violation — FortiGuard Intrusion Prevention - Access Blocked, HTTP 403\)/);
  assert.equal(explainHttp(500, "<html><head><title>Oops</title></head></html>"), "HTTP 500 (trang lỗi: Oops)");
  assert.equal(explainHttp(412, "No file"), "HTTP 412: No file");
  const [cfg] = sourcesOf({ sources: [CAT] }).slice(1);
  await assert.rejects(TYPES.catbox.upload(file(), { cfg, secret: {}, fetch: async () => res(403, forti) }), /mạng bạn đang dùng chặn trang này/);
  const ban = async () => res(403, JSON.stringify({ status_code: 403, error: { message: "You have been forbidden to use this website.", code: 403 } }));
  await assert.rejects(TYPES.imgbb.upload(file(), { cfg: TYPES.imgbb.defaults, secret: { key: "K" }, fetch: ban }), /forbidden to use this website\. \(HTTP 403, mã 403\) — ImgBB chặn địa chỉ IP này hoặc tài khoản của key/);
});
