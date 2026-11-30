import { test } from "node:test";
import assert from "node:assert/strict";
import { acceptKey, decodeFrame, encodeFrame } from "./ws.mjs";
import { createHub } from "./hub.mjs";
import { startBridge } from "./server.mjs";
import { hostMatches } from "../gemini.js";

/** A client → server frame (masked), as a browser sends it. */
function clientFrame(text, { fin = true, opcode = 1 } = {}) {
  const data = Buffer.from(text, "utf8");
  const mask = Buffer.from([1, 2, 3, 4]);
  const n = data.length;
  const head = n < 126 ? Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | n]) : Buffer.from([(fin ? 0x80 : 0) | opcode, 0x80 | 126, n >> 8, n & 255]);
  const body = Buffer.from(data.map((b, i) => b ^ mask[i & 3]));
  return Buffer.concat([head, mask, body]);
}

test("ws: handshake key from RFC 6455", () => {
  assert.equal(acceptKey("dGhlIHNhbXBsZSBub25jZQ=="), "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=");
});

test("ws: masked client frames decode, incomplete frames wait", () => {
  const f = clientFrame("xin chào Gemini");
  assert.equal(decodeFrame(f.subarray(0, f.length - 1)), null);
  const d = decodeFrame(Buffer.concat([f, Buffer.from([0x81])]));
  assert.equal(d.payload.toString("utf8"), "xin chào Gemini");
  assert.equal(d.size, f.length);
  const long = "ă".repeat(300); // 600 bytes → 16-bit length
  assert.equal(decodeFrame(clientFrame(long)).payload.toString("utf8"), long);
});

test("ws: server frames round-trip through the decoder", () => {
  for (const n of [0, 5, 125, 126, 70000]) {
    const d = decodeFrame(encodeFrame(1, "a".repeat(n)));
    assert.equal(d.payload.length, n);
    assert.equal(d.opcode, 1);
    assert.equal(d.fin, true);
  }
});

test("gemini: host matching by hostname or host:port", () => {
  assert.equal(hostMatches(["gemini.google.com"], { hostname: "gemini.google.com", host: "gemini.google.com" }), true);
  assert.equal(hostMatches(["localhost:8731"], { hostname: "localhost", host: "localhost:8731" }), true);
  assert.equal(hostMatches(["gemini.google.com"], { hostname: "evil-gemini.google.com.example", host: "x" }), false);
  assert.equal(hostMatches(undefined, { hostname: "a", host: "a" }), false);
});

/** A hub with one fake extension whose chat answers `ask` after a few state changes. */
function fakeChat() {
  const hub = createHub();
  const sent = [];
  let responses = 0;
  hub.attach("c1", (msg) => {
    sent.push(msg);
    if (msg.method !== "ask") return hub.onMessage("c1", { t: "result", rid: msg.rid, ok: false, error: "nope" });
    hub.onMessage("c1", { t: "result", rid: msg.rid, ok: true, value: { via: "button" } });
    const state = (s) => hub.onMessage("c1", { t: "state", sid: msg.sid, s: { kind: "glic", ready: true, ...s } });
    setTimeout(() => state({ responses, busy: true, settled: false }), 5);
    setTimeout(() => state({ responses: ++responses, busy: true, settled: false }), 10);
    setTimeout(() => state({ responses, busy: false, settled: true, last: `answer to ${msg.payload.text}` }), 20);
  });
  hub.onMessage("c1", { t: "hello", ext: "abc", version: "1" });
  return { hub, sent };
}

test("hub: ask waits for the settled state after the new answer", async () => {
  const { hub, sent } = fakeChat();
  hub.onMessage("c1", { t: "state", sid: "aaaa1111", tabId: 7, s: { kind: "glic", ready: true, responses: 0, busy: false, settled: true, last: "" } });
  const r = await hub.ask({ text: "một câu hỏi", timeoutMs: 1000 });
  assert.equal(r.answer, "answer to một câu hỏi");
  assert.equal(r.sid, "aaaa1111");
  assert.deepEqual(sent[0], { t: "cmd", rid: "r1", sid: "aaaa1111", method: "ask", payload: { text: "một câu hỏi", force: false } });
  const again = await hub.ask({ text: "hai", session: "aaaa", timeoutMs: 1000 }); // id prefix
  assert.equal(again.state.responses, 2);
});

test("hub: session choice, text hidden in lists, errors", async () => {
  const { hub } = fakeChat();
  await assert.rejects(hub.ask({ text: "x", timeoutMs: 50 }), /no ready chat session/);
  hub.onMessage("c1", { t: "state", sid: "app00001", s: { kind: "app", ready: true, responses: 3, last: "secret text", lastQuery: "q" } });
  hub.onMessage("c1", { t: "state", sid: "glic0001", s: { kind: "glic", ready: false, responses: 0 } });
  assert.equal(hub.sessions()[0].last, undefined);
  assert.equal(hub.sessions({ text: true })[0].last, "secret text");
  assert.equal(hub.session("app0").lastQuery, "q");
  await assert.rejects(hub.ask({ text: "x", kind: "glic", timeoutMs: 50 }), /no ready glic/);
  await assert.rejects(hub.cmd("zzz", "ping"), /no session zzz/);
  await assert.rejects(hub.cmd("app00001", "newChat"), /nope/);
  hub.detach("c1");
  assert.equal(hub.sessions().length, 0);
  const ev = await hub.eventsSince(0);
  assert.deepEqual(ev.map((e) => e.type), ["ext", "session", "session", "gone", "gone"]);
});

test("hub: ask times out with how far it got", async () => {
  const hub = createHub();
  hub.attach("c1", (msg) => hub.onMessage("c1", { t: "result", rid: msg.rid, ok: true, value: { via: "enter" } }));
  hub.onMessage("c1", { t: "state", sid: "s1", s: { ready: true, responses: 2, busy: false } });
  await assert.rejects(hub.ask({ text: "x", timeoutMs: 40 }), /timeout waiting for the answer \(sent via enter; responses 2 → 2/);
});

test("server: token, web-page requests refused, extension-only WebSocket", async () => {
  const bridge = await startBridge({ port: 0, token: "t0ken" });
  const base = `http://127.0.0.1:${bridge.port}`;
  try {
    assert.equal((await fetch(`${base}/status`)).status, 401);
    assert.equal((await fetch(`${base}/status`, { headers: { "x-lh-token": "t0ken", origin: "https://evil.example" } })).status, 403);
    const ok = await fetch(`${base}/status`, { headers: { "x-lh-token": "t0ken" } });
    assert.deepEqual(await ok.json(), { extensions: [], sessions: 0, seq: 0 });
    const ask = await fetch(`${base}/ask`, { method: "POST", headers: { "x-lh-token": "t0ken" }, body: JSON.stringify({ text: "hi" }) });
    assert.equal(ask.status, 400);
    assert.match((await ask.json()).error, /no ready chat session/);
    // a page (http origin) may not open the extension socket
    const refused = await new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${bridge.port}/ext`);
      ws.onopen = () => resolve("open");
      ws.onerror = () => resolve("refused");
    });
    assert.equal(refused, "refused");
  } finally {
    await bridge.close();
  }
});
