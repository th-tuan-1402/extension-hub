import { test } from "node:test";
import assert from "node:assert/strict";
import { createRemoteCtx } from "./ctx.js";
import { INTERNAL } from "./runtime.js";

// The ctx members of docs/MODULES.md › Content. The in-process ctx is built in packages/hub/src/core/content.js.
const CTX_KEYS = ["id", "isTop", "settings", "core", "meta", "onSettings", "call", "callModule", "onMessage", "onEvent", "menu", "drop", "pig", "lookup", "shortcuts"];

function make(isTop = true) {
  const calls = [];
  const warns = [];
  const watchers = [];
  const tabHandlers = {};
  const eventSubs = {};
  const ctx = createRemoteCtx({
    id: "demo",
    meta: { id: "demo" },
    isTop,
    settings: { enabled: true },
    call: async (mod, method, payload) => (calls.push({ mod, method, payload }), "r"),
    watchSettings: (cb) => watchers.push(cb),
    tabHandlers,
    eventSubs,
    warn: (m) => warns.push(m),
  });
  return { ctx, calls, warns, watchers, tabHandlers, eventSubs };
}

test("remote ctx has every member of the module contract", () => {
  const { ctx } = make();
  assert.deepEqual(Object.keys(ctx).sort(), [...CTX_KEYS].sort());
});

test("call / callModule / onMessage / onEvent / onSettings use the satellite's own runtime", async () => {
  const { ctx, calls, watchers, tabHandlers, eventSubs } = make();
  await ctx.call("status", 1);
  await ctx.callModule("store", "list", 2);
  assert.deepEqual(calls, [{ mod: "demo", method: "status", payload: 1 }, { mod: "store", method: "list", payload: 2 }]);
  const fn = () => {};
  ctx.onMessage("ping", fn);
  ctx.onEvent("x", fn);
  assert.equal(tabHandlers.ping, fn);
  assert.deepEqual(eventSubs.x, [fn]);
  let got;
  ctx.onSettings((s) => (got = s));
  watchers[0]({ enabled: true, y: 1 });
  assert.deepEqual(got, { enabled: true, y: 1 });
  assert.deepEqual(ctx.settings, { enabled: true, y: 1 });
});

test("pig.react goes to the service worker with an increasing seq, top frame only", async () => {
  const top = make(true);
  await top.ctx.pig.react({ pose: "thinking" });
  await top.ctx.pig.react(null);
  const inst = top.calls[0]?.payload.inst;
  assert.ok(inst, "an ID of this content-script copy");
  assert.deepEqual(top.calls, [
    { mod: INTERNAL, method: "pig", payload: { r: { pose: "thinking" }, seq: 1, inst } },
    { mod: INTERNAL, method: "pig", payload: { r: null, seq: 2, inst } },
  ]);
  const sub = make(false);
  assert.equal(sub.ctx.pig.react({ pose: "thinking" }), undefined);
  assert.equal(sub.calls.length, 0);
});

test("menu / lookup / drop / shortcuts are not in protocol v1: one warning each, nothing else", () => {
  const { ctx, warns, calls } = make();
  ctx.menu.add({ id: "a" });
  ctx.menu.add({ id: "b" });
  ctx.lookup.provide({});
  ctx.drop.provide({});
  ctx.shortcuts.on("x", () => {});
  assert.equal(warns.length, 4);
  assert.equal(calls.length, 0);
});
