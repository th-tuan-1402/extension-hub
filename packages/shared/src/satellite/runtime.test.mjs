// Satellite runtime ⇄ hub link (packages/hub/src/core/satellites.js) over a fake Chrome bus.
import { test } from "node:test";
import assert from "node:assert/strict";
import { actionTarget, createSatellite, HUB_KEY, PENDING_KEY, INTERNAL } from "./runtime.js";
import { createSatelliteLink, REGISTRY_KEY } from "../../../hub/src/core/satellites.js";
import { createBus, tick } from "../test/fake-chrome.mjs";

const HUB = "hubhubhubhubhubhubhubhubhubhubhu";
const SAT = "satsatsatsatsatsatsatsatsatsatsa";
const PAGE = { url: `chrome-extension://${SAT}/options.html`, tab: { id: 9 } }; // the options page, shown in a tab
const meta = {
  id: "demo",
  title: "Demo",
  defaults: { enabled: true, x: 1 },
  subscribe: ["store:changed"],
  annotationLayers: [{ id: "ja.demo", options: [{ type: "legend", items: () => [] }] }],
};

/** @param {{ hubId?: string, pairNow?: boolean, satTabs?: object[], content?: boolean | "all" }} [opts] */
function setup({ hubId = "", pairNow = true, satTabs = [], content = false } = {}) {
  const bus = createBus();
  const hubChrome = bus.makeChrome(HUB, { version: "0.13.0" });
  const satChrome = bus.makeChrome(SAT, { version: "1.2.3", tabs: satTabs, manifest: content ? { content_scripts: [{ js: ["content.js"], all_frames: content === "all" }] } : {} });
  const hubCalls = [];
  const hubBroadcasts = [];
  const hubModules = {
    store: { list: (p, sender) => (hubCalls.push({ p, sender }), [{ id: 1, collection: p.collection }]) },
    core: { coreSettings: () => ({ lookupEnabled: true }) },
  };
  const link = createSatelliteLink({
    chrome: hubChrome,
    satellites: { demo: SAT },
    handler: (mod, method) => hubModules[mod]?.[method],
    broadcast: async (type, payload) => hubBroadcasts.push({ type, payload }),
    version: "0.13.0",
    timeoutMs: 500,
  });
  const satCalls = [];
  let hubObj = null;
  const module = {
    init: (h) => (hubObj = h),
    handlers: { status: (p, sender) => (satCalls.push({ p, sender }), { ok: true, p }) },
  };
  const onPaired = [];
  const sat = createSatellite({ chrome: satChrome, meta, module, hubId, timeoutMs: 500, onPaired: (h) => onPaired.push(h) });
  return { bus, hubChrome, satChrome, link, sat, hubObj: () => hubObj, hubCalls, hubBroadcasts, satCalls, pairNow, onPaired };
}

async function paired(s) {
  await s.link.greetAll(); // the first hub to say hello is paired at once (trust on first use)
  await tick(5);
}

const OTHER = "othrothrothrothrothrothrothrothr";
const evilPage = { tab: { id: 3 }, url: "https://evil.example/" };

test("first hello from a hub pairs automatically (TOFU); onPaired runs; no badge", async () => {
  const s = setup();
  const [r] = await s.link.greetAll();
  assert.equal(r.installed, true);
  assert.equal(r.paired, true);
  assert.equal(s.satChrome.storage.local.data[HUB_KEY], HUB);
  assert.equal(s.satChrome.storage.local.data[PENDING_KEY], undefined);
  assert.deepEqual(s.onPaired, [HUB]);
  assert.equal(s.satChrome.badge, "");
  const st = await s.sat.internal.status();
  assert.deepEqual([st.hub, st.pending, st.link, st.auto], [HUB, null, "open", true]);
});

test("paired: meta reaches the hub without functions", async () => {
  const s = setup();
  await paired(s);
  const reg = s.hubChrome.storage.local.data[REGISTRY_KEY][SAT];
  assert.equal(reg.paired, true);
  assert.equal(reg.id, "demo");
  assert.equal(reg.title, "Demo");
  assert.equal(reg.version, "1.2.3");
  assert.deepEqual(reg.subscribe, ["store:changed"]);
  assert.deepEqual(reg.mods, ["demo"]);
  assert.deepEqual(reg.modules.demo.meta.annotationLayers[0].options[0], { type: "legend" });
  assert.deepEqual(reg.modules.demo.settings, { enabled: true, x: 1 });
});

test("a second hub never replaces the paired one silently: pending + badge, the user accepts on the page", async () => {
  const s = setup();
  await paired(s);
  const other = s.bus.makeChrome(OTHER);
  const res = await other.runtime.sendMessage(SAT, { lh: 1, t: "hello", role: "hub" });
  assert.equal(res.code, "not-paired");
  assert.equal(s.satChrome.storage.local.data[HUB_KEY], HUB, "still the first hub");
  assert.equal(s.satChrome.storage.local.data[PENDING_KEY], OTHER);
  assert.equal(s.satChrome.badge, "!");
  assert.equal((await s.sat.internal.status()).pending, OTHER);
  // only the options page may switch
  await assert.rejects(s.sat.internal.accept(undefined, evilPage), /options page/);
  await s.sat.internal.accept(undefined, PAGE);
  assert.equal(s.satChrome.storage.local.data[HUB_KEY], OTHER);
  assert.equal(s.satChrome.badge, "");
  assert.equal((await s.sat.internal.status()).pending, null);
});

test("Hủy ghép nối: the next hub is pending (no automatic pairing until the user accepts)", async () => {
  const s = setup();
  await paired(s);
  await assert.rejects(s.sat.internal.unpair(undefined, evilPage), /options page/);
  await s.sat.internal.unpair(undefined, PAGE);
  assert.equal(s.satChrome.storage.local.data[HUB_KEY], undefined);
  assert.equal((await s.sat.internal.status()).auto, false);
  const [r] = await s.link.greetAll();
  assert.equal(r.paired, false);
  assert.equal(r.installed, true);
  assert.equal(s.satChrome.storage.local.data[PENDING_KEY], HUB);
  assert.equal(s.satChrome.badge, "!");
  await s.sat.internal.accept(undefined, PAGE);
  assert.equal((await s.sat.internal.status()).auto, true);
  assert.equal((await s.link.greetAll())[0].paired, true);
});

test("two hubs racing on a fresh install: exactly one is paired, the other pending", async () => {
  const s = setup();
  const other = s.bus.makeChrome(OTHER);
  const [a, b] = await Promise.all([s.link.greetAll(), other.runtime.sendMessage(SAT, { lh: 1, t: "hello", role: "hub" })]);
  const pairedHub = s.satChrome.storage.local.data[HUB_KEY];
  assert.ok(pairedHub === HUB || pairedHub === OTHER);
  assert.equal(s.satChrome.storage.local.data[PENDING_KEY], pairedHub === HUB ? OTHER : HUB);
  assert.equal(a[0].paired === true, pairedHub === HUB);
  assert.equal(b.code === "not-paired", pairedHub === HUB);
});

test("two hubs racing with slow storage: the hub that became pending while the pairing was written stays stored", async () => {
  const s = setup();
  const other = s.bus.makeChrome(OTHER);
  const local = s.satChrome.storage.local;
  const set = local.set;
  // the paired hub's ID is written slowly (a busy machine): the other hello lands in between
  local.set = async (obj) => {
    if (HUB_KEY in obj) await new Promise((r) => setTimeout(r, 30));
    return set(obj);
  };
  await Promise.all([s.link.greetAll(), other.runtime.sendMessage(SAT, { lh: 1, t: "hello", role: "hub" })]);
  await new Promise((r) => setTimeout(r, 60));
  const pairedHub = local.data[HUB_KEY];
  assert.ok(pairedHub === HUB || pairedHub === OTHER);
  assert.equal(local.data[PENDING_KEY], pairedHub === HUB ? OTHER : HUB, "pending hub still in storage");
  assert.equal((await s.sat.internal.status()).pending, local.data[PENDING_KEY]);
});

test("satellite → hub module (hub.callModule and the content route) and hub → satellite module", async () => {
  const s = setup();
  await paired(s);
  assert.deepEqual(await s.hubObj().callModule("store", "list", { collection: "x" }), [{ id: 1, collection: "x" }]);
  assert.equal(s.hubCalls[0].sender.external, SAT);
  assert.equal(s.hubCalls[0].sender.module, "demo");
  assert.deepEqual(await s.sat.route("store", "list")({ collection: "y" }), [{ id: 1, collection: "y" }]);
  await assert.rejects(s.hubObj().callModule("nothere", "x"), (e) => e.code === "no-handler");
  // own module: in-process, no hop
  assert.deepEqual(await s.hubObj().callModule("demo", "status", 1), { ok: true, p: 1 });
  // hub → satellite
  assert.deepEqual(await s.link.call("demo", "status", { a: 1 }), { ok: true, p: { a: 1 } });
  assert.deepEqual(s.satCalls.at(-1).sender, { external: HUB });
});

test("broadcast from the satellite reaches its own contexts and the hub", async () => {
  const s = setup({ satTabs: [7] });
  await paired(s);
  await s.hubObj().broadcast("demo:activity", { phase: "sent" });
  await tick(5);
  assert.deepEqual(s.satChrome.sent.at(-1), { hub: "event", type: "demo:activity", payload: { phase: "sent" } });
  assert.equal(s.satChrome.tabMsgs.at(-1).tabId, 7);
  assert.deepEqual(s.hubBroadcasts, [{ type: "demo:activity", payload: { phase: "sent" } }]);
});

test("pig: a reaction goes to the hub content of that tab (top frame); an older one is dropped", async () => {
  const s = setup();
  await paired(s);
  assert.equal(await s.sat.internal.pig({ r: { pose: "thinking" }, seq: 2 }, { tab: { id: 5 } }), true);
  assert.deepEqual(s.hubChrome.tabMsgs.at(-1), { tabId: 5, msg: { hub: "tab", mod: "core", method: "pigReact", payload: { pose: "thinking" } }, opts: { frameId: 0 } });
  const before = s.hubChrome.tabMsgs.length;
  await s.sat.internal.pig({ r: { pose: null }, seq: 1 }, { tab: { id: 5 } });
  assert.equal(s.hubChrome.tabMsgs.length, before, "seq 1 after seq 2 is stale");
  assert.equal(await s.sat.internal.pig({ r: null }, {}), false, "no tab → nothing");
});

test("hub events reach a satellite only for subscribed types", async () => {
  const s = setup({ satTabs: [] });
  await paired(s);
  s.link.forward("store:changed", { ids: [1] });
  s.link.forward("other:thing", {});
  await tick(10);
  const events = s.satChrome.sent.filter((m) => m.hub === "event");
  assert.deepEqual(events, [{ hub: "event", type: "store:changed", payload: { ids: [1] } }]);
});

test("without a hub the satellite still runs: own calls work, hub features fail softly", async () => {
  const bus = createBus();
  const satChrome = bus.makeChrome(SAT);
  let hub;
  const sat = createSatellite({ chrome: satChrome, meta, module: { init: (h) => (hub = h), handlers: { status: () => "ok" } }, timeoutMs: 100 });
  await sat.ready;
  assert.equal(await hub.callModule("demo", "status"), "ok");
  await assert.rejects(hub.callModule("store", "list", {}), (e) => e.code === "no-peer");
  await hub.broadcast("demo:activity", {}); // no throw
  assert.equal(await sat.internal.pig({ r: {} }, { tab: { id: 1 } }), false);
  assert.equal((await sat.internal.status()).link, "none");
  assert.deepEqual(await hub.getSettings(), { enabled: true, x: 1 });
  await hub.setSettings({ x: 2 });
  assert.deepEqual(satChrome.storage.sync.data["m:demo"], { x: 2 }, "only the diff is stored");
  await hub.setSecret({ token: "t" });
  assert.deepEqual(satChrome.storage.local.data["s:demo"], { token: "t" });
});

test("a paired hub that went away: calls fail with no-peer, status says unreachable", async () => {
  const s = setup();
  await paired(s);
  s.bus.kill(HUB);
  await assert.rejects(s.hubObj().callModule("store", "list", {}), (e) => e.code === "no-peer");
  assert.equal((await s.sat.internal.status()).link, "unreachable");
});

test("strangers are refused on both sides", async () => {
  const s = setup();
  await paired(s);
  const evil = s.bus.makeChrome("evilevilevilevilevilevilevilevil");
  assert.equal((await evil.runtime.sendMessage(SAT, { lh: 1, t: "call", mod: "demo", method: "status" })).code, "not-paired");
  assert.equal((await evil.runtime.sendMessage(HUB, { lh: 1, t: "call", mod: "store", method: "list" })).code, "not-paired");
  assert.equal((await evil.runtime.sendMessage(HUB, { lh: 1, t: "pig", tabId: 1, r: {} })).code, "not-paired");
  assert.equal(s.satCalls.length, 0);
  assert.equal(s.hubCalls.length, 0);
  // a second hub saying hello does not take over a paired satellite
  const other = s.bus.makeChrome("otherhubotherhubotherhubotherhub");
  assert.equal((await other.runtime.sendMessage(SAT, { lh: 1, t: "hello", role: "hub" })).code, "not-paired");
  assert.equal(s.satChrome.storage.local.data[HUB_KEY], HUB);
});

test("HUB_ID fixed at build time: paired without asking, other hubs refused, cannot be unpaired", async () => {
  const s = setup({ hubId: HUB });
  await s.sat.ready;
  const [r] = await s.link.greetAll();
  assert.equal(r.paired, true);
  assert.equal(s.satChrome.storage.local.data[PENDING_KEY], undefined);
  await assert.rejects(s.sat.internal.unpair(undefined, PAGE), /cố định/);
});

test("the hub can open the satellite's options page; routes of the runtime itself", async () => {
  const s = setup();
  await paired(s);
  await s.link.openOptions("demo");
  assert.equal(s.satChrome.openedOptions, 1);
  assert.equal(typeof s.sat.route(INTERNAL, "status"), "function");
  assert.equal(s.sat.route("demo", "nope"), undefined);
  const list = await s.link.list();
  assert.equal(list[0].mod, "demo");
  assert.equal(list[0].ext, SAT);
});

test("an incompatible hub's hello is refused without using up the automatic pairing", async () => {
  const s = setup();
  const old = s.bus.makeChrome(OTHER);
  const res = await old.runtime.sendMessage(SAT, { lh: 99, t: "hello", role: "hub" });
  assert.equal(res.code, "protocol");
  assert.equal(s.satChrome.storage.local.data[HUB_KEY], undefined, "not paired");
  assert.equal(s.satChrome.storage.local.data[PENDING_KEY], undefined, "not pending either");
  await paired(s);
  assert.equal(s.satChrome.storage.local.data[HUB_KEY], HUB, "the compatible hub still pairs by itself");
});

test("pig: a reloaded page (new content-script copy) counts its reactions from 1 again", async () => {
  const s = setup();
  await paired(s);
  const tab = { tab: { id: 5 } };
  for (const seq of [1, 2, 3]) await s.sat.internal.pig({ r: { n: seq }, seq, inst: "a" }, tab);
  const before = s.hubChrome.tabMsgs.length;
  await s.sat.internal.pig({ r: { n: "b1" }, seq: 1, inst: "b" }, tab);
  await s.sat.internal.pig({ r: { n: "b2" }, seq: 2, inst: "b" }, tab);
  assert.equal(s.hubChrome.tabMsgs.length, before + 2);
  assert.deepEqual(s.hubChrome.tabMsgs.at(-1).msg.payload, { n: "b2" });
});

test("v1.1: declarations reach the hub content of the same tab and frame; the hub invokes and pulls them", async () => {
  const s = setup({ content: "all" });
  await paired(s);
  const decls = [{ kind: "menu", item: { id: "t", label: "T" } }];
  assert.equal(await s.sat.internal.declare({ decls }, { tab: { id: 4 }, frameId: 2 }), true);
  assert.deepEqual(s.hubChrome.tabMsgs.at(-1), { tabId: 4, msg: { hub: "tab", mod: "core", method: "remoteDeclare", payload: { mod: "demo", decls } }, opts: { frameId: 2 } });
  assert.equal(await s.sat.internal.declare({ decls }, {}), false, "no tab → nothing");

  // the satellite's content script answers __invoke / __declarations
  const seen = [];
  s.satChrome.tabs.sendMessage = async (tabId, msg, opts) => {
    seen.push({ tabId, msg, opts });
    if (msg.method === "__invoke") return { result: { echo: msg.payload } };
    if (msg.method === "__declarations") return { result: decls.map((d) => ({ ...d, mod: "demo" })) };
  };
  const r = await s.link.invoke("demo", { tabId: 4, frameId: 2, kind: "menu", id: "t", op: "run" });
  assert.deepEqual(r, { echo: { kind: "menu", id: "t", op: "run" } });
  assert.equal(JSON.stringify(seen.at(-1)), JSON.stringify({ tabId: 4, msg: { hub: "tab", mod: "demo", method: "__invoke", payload: { kind: "menu", id: "t", op: "run" } }, opts: { frameId: 2 } }));
  assert.deepEqual(await s.link.pull(4, 2), [{ kind: "menu", item: { id: "t", label: "T" }, mod: "demo" }]);

  // no content script in that frame: invoke fails with no-handler, pull gives nothing
  s.satChrome.tabs.sendMessage = async () => {
    throw new Error("Could not establish connection. Receiving end does not exist.");
  };
  await assert.rejects(s.link.invoke("demo", { tabId: 4, kind: "menu", id: "t", op: "run" }), (e) => e.code === "no-handler");
  assert.deepEqual(await s.link.pull(4, 0), []);

  // a top-frame-only content script is not asked for a sub-frame
  const t = setup({ content: "top" });
  await paired(t);
  t.satChrome.tabs.sendMessage = async () => assert.fail("asked for a sub-frame");
  assert.deepEqual(await t.link.pull(4, 3), []);

  // a satellite without a content script is not asked
  const n = setup();
  await paired(n);
  n.satChrome.tabs.sendMessage = async () => assert.fail("asked");
  assert.deepEqual(await n.link.pull(4, 0), []);
});

test("v1.1: ctx.core of a satellite's content script comes from the hub; {} without one", async () => {
  const s = setup();
  assert.deepEqual(await s.sat.internal.core(), {}, "not paired yet");
  await paired(s);
  assert.deepEqual(await s.sat.internal.core(), { lookupEnabled: true });
});

test("handoff: the satellite takes the hub's old settings / secret / listed local keys unless it has its own", async () => {
  const s = setup();
  meta.handoff = { local: ["demo:cache"] };
  try {
    await paired(s);
    await s.satChrome.storage.local.set({ "s:demo": { token: "own" } });
    const r = await s.link.handoff("demo", { settings: { x: 5 }, secret: { token: "old" }, local: { "demo:cache": { a: 1 }, "other:key": 1 } });
    assert.deepEqual(r, { settings: true, secret: true, local: ["demo:cache"] });
    assert.deepEqual(s.satChrome.storage.sync.data["m:demo"], { x: 5 });
    assert.deepEqual(s.satChrome.storage.local.data["s:demo"], { token: "own" }, "the satellite's own secret wins");
    assert.deepEqual(s.satChrome.storage.local.data["demo:cache"], { a: 1 });
    assert.equal(s.satChrome.storage.local.data["other:key"], undefined, "only keys its meta lists");
  } finally {
    delete meta.handoff;
  }
});

test("onPaired runs once per hub worker for each satellite that answers as paired", async () => {
  const bus = createBus();
  const hubChrome = bus.makeChrome(HUB);
  const satChrome = bus.makeChrome(SAT);
  const seen = [];
  const link = createSatelliteLink({ chrome: hubChrome, satellites: { demo: SAT }, handler: () => undefined, broadcast: async () => {}, version: "1", timeoutMs: 500, onPaired: (m) => seen.push(m) });
  createSatellite({ chrome: satChrome, meta, module: { handlers: {} }, timeoutMs: 500 });
  await link.greetAll();
  await link.greetAll();
  await tick(5);
  assert.deepEqual(seen, ["demo"]);
});

test("actionTarget: the module's page when it names one, the options page while another hub waits", () => {
  assert.equal(actionTarget({ actionPage: "modules/review/review.html" }, { paired: HUB }), "modules/review/review.html");
  assert.equal(actionTarget({ actionPage: "modules/review/review.html" }, { paired: HUB, pending: OTHER }), null);
  assert.equal(actionTarget({ actionPage: "modules/review/review.html" }, { paired: HUB, pending: HUB }), "modules/review/review.html");
  assert.equal(actionTarget({}, { paired: HUB }), null);
});

test("bundle: one extension hosts several modules — hello lists them, calls / settings / handoff per module", async () => {
  const bus = createBus();
  const hubChrome = bus.makeChrome(HUB);
  const satChrome = bus.makeChrome(SAT, { version: "0.1.0", manifest: { name: "Lens Hub · Bundle" } });
  const paired = [];
  const link = createSatelliteLink({ chrome: hubChrome, satellites: { a: SAT, b: SAT }, handler: () => undefined, broadcast: async () => {}, version: "1", timeoutMs: 500, onPaired: (m) => paired.push(m) });
  let hubA = null;
  const sat = createSatellite({
    chrome: satChrome,
    bundle: "duo",
    timeoutMs: 500,
    modules: [
      { meta: { id: "a", title: "A", defaults: { enabled: true, n: 1 }, subscribe: ["store:changed"] }, module: { init: (h) => (hubA = h), handlers: { ping: () => "a" } } },
      { meta: { id: "b", title: "B", defaults: { enabled: true, m: 2 }, handoff: { local: ["b:cache"] } }, module: { handlers: { ping: (p) => `b${p ?? ""}` } } },
    ],
  });
  await link.greetAll();
  await tick(5);
  const reg = hubChrome.storage.local.data[REGISTRY_KEY][SAT];
  assert.deepEqual(reg.mods, ["a", "b"]);
  assert.deepEqual(Object.keys(reg.modules), ["a", "b"]);
  assert.equal(reg.name, "Lens Hub · Bundle");
  assert.equal(reg.bundle, "duo");
  assert.deepEqual(reg.subscribe, ["store:changed"]);
  assert.deepEqual(paired.sort((a, b) => Number(a > b) - Number(a < b)), ["a", "b"], "onPaired once per module");
  // hub → each module
  assert.equal(await link.call("a", "ping"), "a");
  assert.equal(await link.call("b", "ping", 7), "b7");
  // a module calls another module of its own bundle in-process (no hub round trip)
  assert.equal(await hubA.callModule("b", "ping", 1), "b1");
  // settings per module
  assert.deepEqual(await link.setSettings("b", { m: 5 }), { enabled: true, m: 5 });
  assert.deepEqual(satChrome.storage.sync.data["m:b"], { m: 5 });
  assert.equal(satChrome.storage.sync.data["m:a"], undefined);
  assert.equal(hubChrome.storage.local.data[REGISTRY_KEY][SAT].modules.b.settings.m, 5);
  // handoff per module, with that module's listed local keys
  const r = await link.handoff("b", { secret: { t: 1 }, local: { "b:cache": 3 } });
  assert.deepEqual(r, { settings: false, secret: true, local: ["b:cache"] });
  assert.deepEqual(satChrome.storage.local.data["s:b"], { t: 1 });
  assert.equal(satChrome.storage.local.data["s:a"], undefined);
  // routes: own modules here, others to the hub
  assert.equal(sat.route("b", "ping")(), "b");
  assert.deepEqual(sat.ids, ["a", "b"]);
});

test("bundle: declarations name their module; a module the extension does not host is refused", async () => {
  const bus = createBus();
  const hubChrome = bus.makeChrome(HUB);
  const satChrome = bus.makeChrome(SAT, { manifest: { content_scripts: [{ js: ["content.js"], all_frames: true }] } });
  const link = createSatelliteLink({ chrome: hubChrome, satellites: { a: SAT, b: SAT }, handler: () => undefined, broadcast: async () => {}, version: "1", timeoutMs: 500 });
  const sat = createSatellite({ chrome: satChrome, timeoutMs: 500, modules: [{ meta: { id: "a", defaults: {} } }, { meta: { id: "b", defaults: {} } }] });
  await link.greetAll();
  await tick(5);
  assert.equal(await sat.internal.declare({ mod: "b", decls: [{ kind: "menu", item: { id: "x" } }] }, { tab: { id: 1 }, frameId: 0 }), true);
  assert.deepEqual(hubChrome.tabMsgs.at(-1).msg.payload, { mod: "b", decls: [{ kind: "menu", item: { id: "x" } }] });
  assert.equal(await sat.internal.declare({ mod: "zzz", decls: [] }, { tab: { id: 1 } }), false);
  satChrome.tabs.sendMessage = async (tabId, msg) =>
    msg.mod === INTERNAL && msg.method === "__declarations" ? { result: [{ mod: "a", kind: "lookup", item: { id: "l" } }, { mod: "evil", kind: "menu", item: { id: "m" } }] } : { result: msg };
  assert.deepEqual(await link.pull(1, 3), [{ mod: "a", kind: "lookup", item: { id: "l" } }]);
  const inv = await link.invoke("b", { tabId: 1, kind: "menu", id: "x", op: "run" });
  assert.equal(inv.mod, "b");
});

test("bundle: a v1.1 single-module satellite (hello with meta / settings at the top) is still understood", async () => {
  const bus = createBus();
  const hubChrome = bus.makeChrome(HUB);
  const link = createSatelliteLink({ chrome: hubChrome, satellites: { solo: SAT }, handler: () => undefined, broadcast: async () => {}, version: "1", timeoutMs: 500 });
  const satChrome = bus.makeChrome(SAT);
  satChrome.runtime.onMessageExternal.addListener((msg, sender, reply) => {
    reply({ result: { role: "satellite", protocol: 1, version: "0.1.0", meta: { id: "solo", title: "Solo" }, settings: { enabled: false }, capabilities: { subscribe: [] } } });
    return true;
  });
  await link.greetAll();
  const reg = hubChrome.storage.local.data[REGISTRY_KEY][SAT];
  assert.deepEqual(reg.modules.solo.settings, { enabled: false });
  assert.equal(reg.title, "Solo");
});
