import { test } from "node:test";
import assert from "node:assert/strict";
import { chain, orderOf, uploadChain, formatLink, fileName, PROVIDERS } from "./providers.js";

const S = {
  order: ["catbox", "imgbb", "dataurl"],
  off: [],
  catboxMode: "catbox",
  litterTime: "72h",
  imgbbExpire: 0,
  catboxUrl: "https://c/api",
  litterboxUrl: "https://l/api",
  imgbbUrl: "https://i/upload",
};
const file = (size = 10) => ({ blob: new Blob(["x".repeat(size)], { type: "image/png" }), name: "a.png", type: "image/png", size, dataUrl: async () => "data:image/png;base64,eA==" });
const res = (status, body) => ({ ok: status < 400, status, text: async () => body });

test("chain: zero config = Catbox then base64 (ImgBB waits for a key)", () => {
  assert.deepEqual(chain(S, {}), ["catbox", "dataurl"]);
  assert.deepEqual(chain(S, { imgbbKey: "k" }), ["catbox", "imgbb", "dataurl"]);
  assert.deepEqual(chain({ ...S, order: ["dataurl", "catbox"], off: ["catbox"] }, {}), ["dataurl"]);
  assert.deepEqual(orderOf({ order: ["imgbb", "nope"] }), ["imgbb", "catbox", "dataurl"]); // unknown dropped, new appended
  assert.deepEqual(chain({ ...S, order: undefined }, {}), ["catbox", "dataurl"]);
});

test("catbox: permanent / litterbox form and result", async () => {
  const calls = [];
  const fetch = async (url, init) => (calls.push({ url, form: Object.fromEntries([...init.body.entries()].map(([k, v]) => [k, typeof v === "string" ? v : v.name])) }), res(200, "https://files.catbox.moe/abc.png\n"));
  const r = await PROVIDERS.catbox.upload(file(), { s: S, secret: { catboxHash: "h" }, fetch });
  assert.equal(r.url, "https://files.catbox.moe/abc.png");
  assert.deepEqual(calls[0], { url: "https://c/api", form: { reqtype: "fileupload", userhash: "h", fileToUpload: "a.png" } });
  const r2 = await PROVIDERS.catbox.upload(file(), { s: { ...S, catboxMode: "litterbox", litterTime: "12h" }, secret: {}, fetch });
  assert.equal(calls[1].url, "https://l/api");
  assert.equal(calls[1].form.time, "12h");
  assert.ok(r2.expiresAt > Date.now() + 11 * 3600_000);
  await assert.rejects(PROVIDERS.catbox.upload(file(), { s: S, secret: {}, fetch: async () => res(200, "Something went wrong") }), /Something went wrong/);
  await assert.rejects(PROVIDERS.catbox.upload(file(), { s: S, secret: {}, fetch: async () => res(412, "") }), /HTTP 412/);
});

test("imgbb: key + expiration in the query, delete link kept", async () => {
  let seen;
  const fetch = async (url) => ((seen = url), res(200, JSON.stringify({ success: true, data: { url: "https://i.ibb.co/x/a.png", delete_url: "https://ibb.co/x/del" } })));
  const r = await PROVIDERS.imgbb.upload(file(), { s: { ...S, imgbbExpire: 86400 }, secret: { imgbbKey: "K" }, fetch });
  assert.equal(seen, "https://i/upload?key=K&expiration=86400");
  assert.deepEqual([r.url, r.deleteUrl], ["https://i.ibb.co/x/a.png", "https://ibb.co/x/del"]);
  await assert.rejects(PROVIDERS.imgbb.upload(file(), { s: S, secret: { imgbbKey: "bad" }, fetch: async () => res(400, JSON.stringify({ error: { message: "Invalid API v1 key." } })) }), /Invalid API v1 key/);
});

test("uploadChain: falls through to the next provider, reports every failure", async () => {
  const fetch = async () => {
    throw new Error("network down");
  };
  const r = await uploadChain(file(), { s: S, secret: {}, fetch });
  assert.equal(r.provider, "dataurl");
  assert.equal(r.url, "data:image/png;base64,eA==");
  assert.deepEqual(r.tried, [{ id: "catbox", error: "network down" }]);
  await assert.rejects(uploadChain(file(), { s: { ...S, off: ["dataurl"] }, secret: {}, fetch }), /Catbox: network down/);
  await assert.rejects(uploadChain(file(), { s: S, secret: {}, fetch }, []), /chưa bật nguồn nào/);
  const big = await uploadChain(file(40 * 1048576), { s: S, secret: { imgbbKey: "k" }, fetch: async () => res(500, "") }, ["imgbb", "dataurl"]);
  assert.equal(big.tried[0].error, "ảnh lớn hơn 32 MB");
});

test("formatLink / fileName", () => {
  assert.equal(formatLink("https://x/a.png"), "https://x/a.png");
  assert.equal(formatLink("https://x/a.png", "markdown", "chụp [1].png"), "![chụp 1](https://x/a.png)");
  assert.equal(formatLink('https://x/"a', "html", "a<b>.png"), '<img src="https://x/&quot;a" alt="ab">');
  assert.equal(fileName("C:\\fake\\shot.PNG", "image/png"), "shot.PNG");
  assert.equal(fileName("https://site/img/photo.jpg?w=200", "image/jpeg"), "photo.jpg");
  assert.equal(fileName("", "image/webp", new Date("2026-11-17T08:09:10Z")), "image-20261117-080910.webp");
});
