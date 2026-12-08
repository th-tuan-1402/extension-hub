import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMessages, parseReply, endpointOf, headersOf } from "./ai.js";

test("endpointOf joins base + path, accepts absolute path", () => {
  assert.equal(endpointOf({ aiBaseUrl: "https://x.ai/v1/", aiPath: "/chat/completions" }), "https://x.ai/v1/chat/completions");
  assert.equal(endpointOf({ aiBaseUrl: "http://localhost:11434/v1", aiPath: "chat/completions" }), "http://localhost:11434/v1/chat/completions");
  assert.equal(endpointOf({ aiBaseUrl: "x", aiPath: "https://other/api" }), "https://other/api");
});

test("headersOf adds bearer + extra JSON headers, ignores bad JSON", () => {
  assert.deepEqual(headersOf({ aiHeaders: '{"X-Title":"Lens"}' }, "k"), { "content-type": "application/json", authorization: "Bearer k", "x-title": "Lens" });
  assert.deepEqual(headersOf({ aiHeaders: "{bad" }, ""), { "content-type": "application/json" });
});

test("buildMessages: page text truncated, language substituted", () => {
  const m = buildMessages({ kind: "page", title: "T", url: "u", text: "x".repeat(100) }, { aiMaxChars: 10, aiLanguage: "English" });
  assert.equal(m[0].role, "system");
  assert.match(m[0].content, /English/);
  assert.ok(m[1].content.endsWith("x".repeat(10)));
  assert.ok(!m[1].content.includes("x".repeat(11)));
});

test("buildMessages: highlights list with notes", () => {
  const m = buildMessages({ kind: "highlights", title: "T", highlights: [{ text: "a" }, { text: "b", note: "n" }] }, {});
  assert.match(m[1].content, /1\. a\n2\. b\n {3}\(ghi chú: n\)/);
});

test("parseReply", () => {
  assert.equal(parseReply('{"choices":[{"message":{"content":" hi "}}]}'), "hi");
  assert.equal(parseReply('{"choices":[{"text":"legacy"}]}'), "legacy");
  assert.throws(() => parseReply('{"error":{"message":"bad key"}}'), /bad key/);
  assert.throws(() => parseReply("<html>"), /JSON/);
});
