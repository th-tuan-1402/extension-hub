import { test } from "node:test";
import assert from "node:assert/strict";
import { PROTOCOL, PeerError, sendExternal, serveExternal, isEnvelope, plain } from "./protocol.js";
import { createBus } from "./test/fake-chrome.mjs";

function pair() {
  const bus = createBus();
  const a = bus.makeChrome("aaaa");
  const b = bus.makeChrome("bbbb");
  return { bus, a, b };
}

test("sendExternal → serveExternal: result comes back, envelope carries the protocol", async () => {
  const { a, b } = pair();
  let seen;
  serveExternal(b, { accept: (id) => id === "aaaa", handlers: { echo: (msg, sender) => ((seen = { msg, sender }), { got: msg.x }) } });
  assert.deepEqual(await sendExternal(a, "bbbb", { t: "echo", x: 7 }), { got: 7 });
  assert.equal(seen.msg.lh, PROTOCOL);
  assert.equal(seen.sender.id, "aaaa");
});

test("a sender that is not accepted gets not-paired, and the handler never runs", async () => {
  const { a, b } = pair();
  let ran = false;
  serveExternal(b, { accept: () => false, handlers: { echo: () => (ran = true) } });
  await assert.rejects(sendExternal(a, "bbbb", { t: "echo" }), (e) => e instanceof PeerError && e.code === "not-paired");
  assert.equal(ran, false);
});

test("protocol major mismatch → code protocol", async () => {
  const { a, b } = pair();
  serveExternal(b, { accept: () => true, handlers: { echo: () => 1 } });
  const res = await a.runtime.sendMessage("bbbb", { lh: PROTOCOL + 1, t: "echo" });
  assert.equal(res.code, "protocol");
});

test("unknown message type → no-handler; a thrown error keeps its message", async () => {
  const { a, b } = pair();
  serveExternal(b, {
    accept: () => true,
    handlers: {
      boom: () => {
        throw new Error("kaput");
      },
    },
  });
  await assert.rejects(sendExternal(a, "bbbb", { t: "nope" }), (e) => e.code === "no-handler");
  await assert.rejects(sendExternal(a, "bbbb", { t: "boom" }), (e) => e.code === "error" && e.message === "kaput");
});

test("peer not installed → no-peer; peer that never answers → timeout", async () => {
  const { a, b } = pair();
  await assert.rejects(sendExternal(a, "zzzz", { t: "x" }), (e) => e.code === "no-peer");
  serveExternal(b, { accept: () => true, handlers: { slow: () => new Promise(() => {}) } });
  await assert.rejects(sendExternal(a, "bbbb", { t: "slow" }, { timeoutMs: 50 }), (e) => e.code === "timeout");
  await assert.rejects(sendExternal(a, "", { t: "x" }), (e) => e.code === "no-peer");
});

test("messages that are not envelopes are left to other listeners", async () => {
  const { a, b } = pair();
  serveExternal(b, { accept: () => true, handlers: {} });
  assert.equal(await a.runtime.sendMessage("bbbb", { hello: 1 }), undefined);
  assert.equal(isEnvelope({ lh: 1, t: "x" }), true);
  assert.equal(isEnvelope({ lh: "1", t: "x" }), false);
});

test("plain() drops functions (meta with legend callbacks)", () => {
  assert.deepEqual(plain({ a: 1, f: () => 1, n: [{ items: () => [] }] }), { a: 1, n: [{}] });
});
