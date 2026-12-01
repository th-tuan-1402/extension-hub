import { test } from "node:test";
import assert from "node:assert/strict";
import { createActivity } from "./activity.js";

const idle = { responses: 1, images: 0, busy: false, settled: true };

test("sent → working → done", () => {
  const a = createActivity();
  assert.deepEqual(a.ask("s1", "r1", idle), { phase: "sent", sid: "s1" });
  assert.equal(a.result("r1", true), null);
  assert.equal(a.state("s1", { ...idle, settled: false }), null, "the old answer's state is not activity");
  assert.deepEqual(a.state("s1", { responses: 2, busy: true, settled: false }), { phase: "working", sid: "s1" });
  assert.equal(a.state("s1", { responses: 2, busy: true, settled: false }), null, "working only once");
  assert.equal(a.state("s1", { responses: 2, busy: false, settled: false }), null, "not settled yet");
  assert.deepEqual(a.state("s1", { responses: 2, busy: false, settled: true }), { phase: "done", sid: "s1" });
  assert.equal(a.state("s1", { responses: 2, busy: false, settled: true }), null, "done only once");
});

test("busy alone starts working; a settled old answer does not finish the ask", () => {
  const a = createActivity();
  a.ask("s1", "r1", idle);
  assert.equal(a.state("s1", { ...idle, settled: true }), null);
  assert.deepEqual(a.state("s1", { ...idle, busy: true, settled: false }), { phase: "working", sid: "s1" });
  assert.equal(a.state("s1", { ...idle, busy: false, settled: true }), null, "no new response yet: still waiting");
});

test("picture-only answer counts as done", () => {
  const a = createActivity();
  a.ask("s1", "r1", { responses: 1, images: 0 });
  assert.deepEqual(a.state("s1", { responses: 2, images: 1, settled: true }), { phase: "done", sid: "s1" });
});

test("a settled state that already carries the new answer jumps straight to done", () => {
  const a = createActivity();
  a.ask("s1", "r1", { responses: 0 });
  assert.deepEqual(a.state("s1", { responses: 1, busy: false, settled: true }), { phase: "done", sid: "s1" });
});

test("error: failed result, session gone mid-ask", () => {
  const a = createActivity();
  a.ask("s1", "r1", idle);
  assert.deepEqual(a.result("r1", false), { phase: "error", sid: "s1" });
  assert.equal(a.state("s1", { responses: 5, settled: true }), null, "ask is closed after an error");
  a.ask("s2", "r2", idle);
  assert.deepEqual(a.gone("s2"), { phase: "error", sid: "s2" });
  assert.equal(a.gone("s2"), null);
  assert.equal(a.result("nope", false), null);
});

test("hand-typed chats are ignored", () => {
  const a = createActivity();
  assert.equal(a.state("s1", { responses: 3, busy: true, settled: false }), null);
  assert.equal(a.state("s1", { responses: 3, busy: false, settled: true }), null);
  assert.equal(a.gone("s1"), null);
});

test("an ask finished earlier no longer reacts to the user typing by hand", () => {
  const a = createActivity();
  a.ask("s1", "r1", idle);
  a.state("s1", { responses: 2, settled: true });
  assert.equal(a.state("s1", { responses: 3, busy: true, settled: false }), null);
});

test("two sessions at once stay independent", () => {
  const a = createActivity();
  a.ask("s1", "r1", { responses: 0 });
  a.ask("s2", "r2", { responses: 4 });
  assert.deepEqual(a.state("s2", { responses: 5, busy: true }), { phase: "working", sid: "s2" });
  assert.equal(a.state("s1", { responses: 0, busy: false }), null);
  assert.deepEqual(a.result("r1", false), { phase: "error", sid: "s1" });
  assert.deepEqual(a.state("s2", { responses: 5, settled: true }), { phase: "done", sid: "s2" });
});

test("goneAll reports every pending ask once", () => {
  const a = createActivity();
  a.ask("s1", "r1", idle);
  a.ask("s2", "r2", idle);
  assert.deepEqual(a.goneAll(), [{ phase: "error", sid: "s1" }, { phase: "error", sid: "s2" }]);
  assert.deepEqual(a.goneAll(), []);
});
