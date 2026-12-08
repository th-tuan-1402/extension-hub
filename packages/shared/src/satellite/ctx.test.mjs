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
  assert.deepEqual(Object.keys(ctx).sort((a, b) => Number(a > b) - Number(a < b)), [...CTX_KEYS].sort((a, b) => Number(a > b) - Number(a < b)));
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

test("v1.1: menu / lookup / drop / shortcuts are declared to the hub as plain data; functions stay here", async () => {
  const { ctx, calls, tabHandlers } = make();
  let on = false;
  let ran = 0;
  ctx.menu.add({ id: "t", label: "T", type: "toggle", order: 5, get: () => on, set: (v) => (on = v), run: () => ran++ });
  ctx.lookup.provide({ id: "dict", label: "Dict", langs: ["ja"], css: ".x{}", lookup: async (q) => ["b", {}, q.surface] });
  ctx.drop.provide({ id: "img", label: "Img", accepts: (types) => types.includes("Files"), drop: async (p) => p.files.length });
  ctx.shortcuts.on("go", () => ran++);
  assert.throws(() => ctx.lookup.provide({ lookup() {} }), /needs an id/);
  const decls = calls.filter((c) => c.method === "declare").flatMap((c) => c.payload.decls);
  assert.deepEqual(decls, [
    { kind: "menu", item: { id: "t", label: "T", icon: undefined, short: undefined, type: "toggle", order: 5 } },
    { kind: "lookup", item: { id: "dict", label: "Dict", langs: ["ja"], css: ".x{}" } },
    { kind: "drop", item: { id: "img", label: "Img", types: ["Files"] } },
    { kind: "shortcut", item: { id: "go" } },
  ]);
  assert.ok(calls.every((c) => c.mod === INTERNAL));
  assert.equal(JSON.stringify(tabHandlers.__declarations()), JSON.stringify(decls), "the hub may pull them again");
  // the hub invokes them by id
  await tabHandlers.__invoke({ kind: "menu", id: "t", op: "set", arg: true });
  assert.equal(await tabHandlers.__invoke({ kind: "menu", id: "t", op: "get" }), true);
  await tabHandlers.__invoke({ kind: "menu", id: "t", op: "run" });
  await tabHandlers.__invoke({ kind: "shortcut", id: "go" });
  assert.equal(ran, 2);
  assert.deepEqual(await tabHandlers.__invoke({ kind: "lookup", id: "dict", arg: { surface: "猫" } }), ["b", {}, "猫"]);
  await assert.rejects(tabHandlers.__invoke({ kind: "menu", id: "nope" }), /no menu nope/);
});

test("v1.1: menu and drop live in the hub's top frame only; lookup and shortcuts in every frame", () => {
  const { ctx, calls } = make(false);
  ctx.menu.add({ id: "m", run() {} });
  ctx.drop.provide({ id: "d", accepts: () => true, drop() {} });
  ctx.lookup.provide({ id: "l", lookup() {} });
  ctx.shortcuts.on("s", () => {});
  assert.deepEqual(calls.flatMap((c) => c.payload.decls.map((d) => d.kind)), ["lookup", "shortcut"]);
});

test("v1.1: a drop's files arrive as data URLs and are rebuilt as File objects", async () => {
  const { bytesOf } = await import("./ctx.js");
  assert.deepEqual([...bytesOf("data:image/png;base64,AAEC/w==")], [0, 1, 2, 255]);
  assert.equal(new TextDecoder().decode(bytesOf("data:text/plain,a%20b")), "a b");
  const { ctx, tabHandlers } = make();
  let got = null;
  ctx.drop.provide({ id: "img", accepts: () => true, drop: async (p) => (got = p) });
  await tabHandlers.__invoke({ kind: "drop", id: "img", arg: { uris: ["u"], files: [{ name: "a.png", type: "image/png", lastModified: 1, dataUrl: "data:image/png;base64,AAEC" }] } });
  assert.equal(got.files[0].name, "a.png");
  assert.equal(got.files[0].type, "image/png");
  assert.deepEqual([...new Uint8Array(await got.files[0].arrayBuffer())], [0, 1, 2]);
  assert.deepEqual(got.uris, ["u"]);
});
