import { test } from "node:test";
import assert from "node:assert/strict";
import { syncChannel } from "./sync.js";
import googleSync from "./providers/chrome-sync.js";
import http from "./providers/http.js";
import { clock, memLocal, fakeArea, fakeHttp } from "./fakes.mjs";

/** A device = local replica + per-channel state, like background.js keeps in chrome.storage.local. */
function device(name, clk) {
  const local = memLocal(clk);
  const st = {};
  return {
    name,
    local,
    async sync(provider, extra = {}, cfg = {}, secret = {}) {
      const key = provider.type;
      const r = await syncChannel({ local, provider, cfg, secret, st: st[key] ?? {}, extra: { device: name, ...extra } });
      st[key] = { cursor: r.cursor, state: r.state };
      return r;
    },
  };
}

const visible = (d) => d.local.snapshot().filter((r) => !r.syncExclude);

test("two devices converge through Google sync (adds, edits, deletes, concurrent edits)", async () => {
  const clk = clock();
  const area = fakeArea();
  const A = device("A", clk);
  const B = device("B", clk);
  const g = { area };

  A.local.put("highlight.items", { id: "h1", text: "one" });
  A.local.put("highlight.items", { id: "h2", text: "two" });
  A.local.put("capture.history", { id: "big", blob: "x".repeat(50000), syncExclude: true });
  let r = await A.sync(googleSync, g);
  assert.deepEqual([r.pulled, r.pushed], [0, 2], "syncExclude stays local");

  clk.tick();
  B.local.put("vocab.words", { id: "w1", word: "勉強" });
  r = await B.sync(googleSync, g);
  assert.deepEqual([r.pulled, r.pushed], [2, 1], "pulled records are not echoed back");

  // concurrent: A edits h1, B deletes h1 later; A deletes h2, B edits h2 earlier
  clk.tick();
  A.local.put("highlight.items", { id: "h1", text: "one (edited on A)" });
  B.local.remove("highlight.items", "h2");
  clk.tick();
  B.local.remove("highlight.items", "h1");
  A.local.put("highlight.items", { id: "h2", text: "two (edited on A after B deleted)" });

  for (let i = 0; i < 2; i++) {
    await A.sync(googleSync, g);
    await B.sync(googleSync, g);
  }
  assert.deepEqual(visible(A), visible(B));
  const h1 = A.local.rows.get("highlight.items\u0000h1");
  const h2 = A.local.rows.get("highlight.items\u0000h2");
  assert.equal(h1.deleted, true, "later delete wins");
  assert.equal(h2.text, "two (edited on A after B deleted)", "later edit wins over earlier delete");
  assert.equal(B.local.rows.get("vocab.words\u0000w1").word, "勉強");
  assert.equal(B.local.rows.has("capture.history\u0000big"), false);

  // idle sync = no writes to chrome.storage.sync
  const w = area.writes;
  const idle = await A.sync(googleSync, g);
  assert.deepEqual([idle.pulled, idle.pushed, area.writes], [0, 0, w]);
});

test("HTTP provider: protocol, paging, auth error; relays between channels", async () => {
  const clk = clock();
  const srv = fakeHttp();
  const area = fakeArea();
  const cfg = { endpoint: "https://sync.example.dev/" };
  const secret = { token: "t0k" };
  const A = device("A", clk); // Google + HTTP
  const B = device("B", clk); // Google only
  const C = device("C", clk); // HTTP only

  await assert.rejects(http.test({ cfg, secret: { token: "bad" }, fetch: srv.fetch }), /401.*sai token/);
  await assert.rejects(http.test({ cfg: {}, secret, fetch: srv.fetch }), /endpoint/);
  assert.match(await http.test({ cfg, secret, fetch: srv.fetch }), /OK/);

  for (let i = 0; i < 1200; i++) C.local.put("vocab.words", { id: `w${i}`, word: `từ ${i}` }); // > 2 pages
  await C.sync(http, { fetch: srv.fetch }, cfg, secret);
  assert.equal(srv.recs.size, 1200);

  B.local.put("highlight.items", { id: "fromB", text: "B" });
  await B.sync(googleSync, { area });

  // A bridges: Google → A → HTTP and HTTP → A → Google
  const a1 = await A.sync(googleSync, { area });
  const a2 = await A.sync(http, { fetch: srv.fetch }, cfg, secret);
  assert.equal(a2.pulled, 1200);
  assert.equal(a2.pushed, 1, "record pulled from Google flows on to HTTP");
  await A.sync(googleSync, { area }); // pushes the 1200 words to Google
  await B.sync(googleSync, { area });
  await C.sync(http, { fetch: srv.fetch }, cfg, secret);
  assert.equal(a1.pulled, 1);
  assert.deepEqual(visible(B), visible(C));
  assert.equal(visible(B).length, 1201);
});
