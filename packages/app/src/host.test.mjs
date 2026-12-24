import test from "node:test";
import assert from "node:assert/strict";
import { createHost, createStorage, NO_RECEIVER } from "./host.js";
import { parseInput } from "./input.js";
import { charsetOf, decode } from "./sanitize.js";

const memory = (rows = []) => {
  const kept = new Map(rows.map(([a, k, v]) => [`${a}/${k}`, v]));
  return { kept, load: async () => rows, put: (a, k, v) => kept.set(`${a}/${k}`, v), del: (a, k) => kept.delete(`${a}/${k}`) };
};

async function setup(rows) {
  const persist = memory(rows);
  let host;
  const storage = await createStorage(persist, (c, a) => host.storageChanged(c, a));
  const tabs = new Map([[7, { id: 7, url: "https://example.com/a", active: true }]]);
  let off = null;
  host = createHost({
    manifest: { version: "1.2.3" },
    root: "https://localhost/",
    storage,
    tabs: { list: () => [...tabs.values()], get: (id) => tabs.get(id), create: (p) => ({ id: 8, ...p }), update: (id, p) => ({ ...tabs.get(id), ...p }), remove: (id) => tabs.delete(id) },
    offscreen: { url: () => off, create: async (u) => void (off = u), close: () => void (off = null) },
  });
  return { host, persist, storage };
}

test("storage: get forms, defaults, change events, persistence", async () => {
  const { host, persist } = await setup([["sync", "m:core", { a: 1 }]]);
  const a = host.connect({ kind: "background" }).chrome;
  const b = host.connect({ kind: "content", tabId: 7 }).chrome;
  assert.deepEqual(await a.storage.sync.get("m:core"), { "m:core": { a: 1 } });
  assert.deepEqual(await a.storage.local.get({ x: 5 }), { x: 5 });
  const seen = [];
  b.storage.onChanged.addListener((c, area) => seen.push([area, c]));
  await a.storage.local.set({ x: { n: 1 }, gone: undefined });
  await a.storage.local.set({ x: { n: 1 } }); // same value: no event
  await a.storage.local.remove("x");
  assert.deepEqual(seen, [
    ["local", { x: { newValue: { n: 1 } } }],
    ["local", { x: { oldValue: { n: 1 } } }],
  ]);
  assert.equal(persist.kept.has("local/x"), false);
  await a.storage.session.set({ s: 1 });
  assert.equal(persist.kept.has("session/s"), false, "session is never persisted");
  assert.deepEqual(await a.storage.local.get(null), {});
});

test("storage: reload takes what another document saved", async () => {
  const rows = [["sync", "a", 1], ["local", "old", { n: 1 }]];
  const persist = { load: async () => rows, put: () => {}, del: () => {} };
  const seen = [];
  const storage = await createStorage(persist, (c, area) => seen.push([area, c]));
  await storage.session.set({ s: 1 });
  seen.length = 0;
  rows.splice(0, rows.length, ["sync", "a", 2], ["local", "new", "x"]);
  await storage.reload();
  assert.deepEqual(await storage.sync.get(null), { a: 2 });
  assert.deepEqual(await storage.local.get(null), { new: "x" });
  assert.deepEqual(await storage.session.get(null), { s: 1 }); // never saved: untouched
  assert.deepEqual(seen, [
    ["local", { new: { newValue: "x" }, old: { oldValue: { n: 1 } } }],
    ["sync", { a: { oldValue: 1, newValue: 2 } }],
  ]);
  seen.length = 0;
  await storage.reload();
  assert.deepEqual(seen, []);
});

test("storage: a stored value is a copy", async () => {
  const { host } = await setup();
  const c = host.connect({ kind: "page" }).chrome;
  const v = { list: [1] };
  await c.storage.local.set({ v });
  v.list.push(2);
  const got = (await c.storage.local.get("v")).v;
  got.list.push(3);
  assert.deepEqual((await c.storage.local.get("v")).v, { list: [1] });
});

test("runtime.sendMessage: extension contexts only, not the sender; async answers; sender.tab", async () => {
  const { host } = await setup();
  const bg = host.connect({ kind: "background" }).chrome;
  const page = host.connect({ kind: "page" }).chrome;
  const content = host.connect({ kind: "content", tabId: 7, url: () => "https://example.com/a" }).chrome;
  await assert.rejects(bg.runtime.sendMessage({ x: 1 }), new RegExp(NO_RECEIVER));
  let contentHeard = 0;
  content.runtime.onMessage.addListener(() => void contentHeard++);
  page.runtime.onMessage.addListener(() => false); // listens, does not answer
  assert.equal(await bg.runtime.sendMessage({ x: 1 }), undefined);
  bg.runtime.onMessage.addListener((msg, sender, respond) => {
    setTimeout(() => respond({ echo: msg, tab: sender.tab?.id, url: sender.url }), 5);
    return true;
  });
  assert.deepEqual(await content.runtime.sendMessage({ hub: "call" }), { echo: { hub: "call" }, tab: 7, url: "https://example.com/a" });
  assert.deepEqual(await page.runtime.sendMessage({ q: 2 }), { echo: { q: 2 }, url: "" }); // no tab: an app page outside a tab
  assert.equal(contentHeard, 0, "a content page never hears runtime.sendMessage");
  // another extension does not exist
  await assert.rejects(bg.runtime.sendMessage("abcdefghijklmnop", { hello: 1 }), new RegExp(NO_RECEIVER));
});

test("tabs.sendMessage reaches the content page of that tab; a closed page is gone", async () => {
  const { host } = await setup();
  const bg = host.connect({ kind: "background" }).chrome;
  const link = host.connect({ kind: "content", tabId: 7 });
  link.chrome.runtime.onMessage.addListener((msg, _s, respond) => (respond({ result: msg.method }), false));
  assert.deepEqual(await bg.tabs.sendMessage(7, { hub: "tab", method: "openPanel" }, { frameId: 0 }), { result: "openPanel" });
  await assert.rejects(bg.tabs.sendMessage(9, { hub: "tab" }), new RegExp(NO_RECEIVER));
  await assert.rejects(bg.tabs.sendMessage(7, { hub: "tab" }, { frameId: 3 }), new RegExp(NO_RECEIVER));
  link.dispose();
  await assert.rejects(bg.tabs.sendMessage(7, { hub: "tab" }), new RegExp(NO_RECEIVER));
});

test("callback style: result, and lastError on failure", async () => {
  const { host } = await setup();
  const c = host.connect({ kind: "background" }).chrome;
  const got = await new Promise((ok) => c.storage.local.get({ d: 1 }, ok));
  assert.deepEqual(got, { d: 1 });
  const err = await new Promise((ok) => c.tabs.get(99, () => ok(c.runtime.lastError?.message)));
  assert.match(err, /No tab with id: 99/);
  assert.equal(c.runtime.lastError, undefined);
});

test("offscreen document, getContexts, getURL, manifest", async () => {
  const { host } = await setup();
  const c = host.connect({ kind: "background" }).chrome;
  assert.equal(c.runtime.getURL("offscreen.html"), "https://localhost/offscreen.html");
  assert.equal(c.runtime.getManifest().version, "1.2.3");
  assert.deepEqual(await c.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] }), []);
  await c.offscreen.createDocument({ url: "offscreen.html", reasons: ["WORKERS"], justification: "x" });
  const ctx = await c.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: ["https://localhost/offscreen.html"] });
  assert.equal(ctx.length, 1);
  await assert.rejects(c.offscreen.createDocument({ url: "offscreen.html" }), /single offscreen/);
});

test("alarms fire, repeat and clear", async () => {
  const { host } = await setup();
  const c = host.connect({ kind: "background" }).chrome;
  const fired = [];
  c.alarms.onAlarm.addListener((a) => fired.push(a.name));
  await c.alarms.create("once", { when: Date.now() + 10 });
  await c.alarms.create("tick", { periodInMinutes: 0.0003 }); // 18 ms
  assert.equal((await c.alarms.get("tick")).periodInMinutes, 0.0003);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(fired.filter((n) => n === "once").length, 1);
  assert.ok(fired.filter((n) => n === "tick").length >= 2);
  assert.equal(await c.alarms.get("once"), undefined);
  assert.equal(await c.alarms.clear("tick"), true);
  const n = fired.length;
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(fired.length, n);
});

test("tab events reach extension contexts", async () => {
  const { host } = await setup();
  const bg = host.connect({ kind: "background" }).chrome;
  const seen = [];
  bg.tabs.onUpdated.addListener((id, change) => seen.push([id, change]));
  host.tabEvent("onUpdated", 7, { status: "complete" }, { id: 7 });
  assert.deepEqual(seen, [[7, { status: "complete" }]]);
  assert.equal((await bg.tabs.query({ active: true }))[0].id, 7);
});

test("declarativeNetRequest redirect rules route the pages a tab opens (focus: blocked sites)", async () => {
  const { host } = await setup();
  const c = host.connect({ kind: "background" }).chrome;
  assert.equal(host.redirect("https://www.facebook.com/x"), null);
  await c.declarativeNetRequest.updateDynamicRules({
    addRules: [
      {
        id: 7000,
        priority: 1,
        action: { type: "redirect", redirect: { regexSubstitution: "https://localhost/modules/focus/blocked.html#\\0" } },
        condition: { regexFilter: "^https?://([^/?#]*\\.)?facebook\\.com(:[0-9]+)?([/?#].*)?$", isUrlFilterCaseSensitive: false, resourceTypes: ["main_frame"] },
      },
      { id: 7001, action: { type: "redirect", redirect: { extensionPath: "/options.html" } }, condition: { regexFilter: "^https://sub\\.example\\.org/", resourceTypes: ["image"] } },
    ],
  });
  assert.equal((await c.declarativeNetRequest.getDynamicRules()).length, 2);
  assert.equal(host.redirect("https://www.Facebook.com/x?y=1"), "https://localhost/modules/focus/blocked.html#https://www.Facebook.com/x?y=1");
  assert.equal(host.redirect("https://notfacebook.com/"), null);
  assert.equal(host.redirect("https://sub.example.org/a"), null, "a rule for images does not move a page");
  await c.declarativeNetRequest.updateDynamicRules({ removeRuleIds: [7000] });
  assert.equal(host.redirect("https://www.facebook.com/x"), null);
});

test("capture and downloads go to the shell", async () => {
  const persist = memory();
  const calls = [];
  const storage = await createStorage(persist, () => {});
  const host = createHost({
    manifest: {},
    root: "https://localhost/",
    storage,
    tabs: { list: () => [], get: () => undefined },
    ui: { capture: async () => "data:image/png;base64,AAAA", download: (o) => (calls.push(o), 1) },
  });
  const c = host.connect({ kind: "background" }).chrome;
  assert.equal(await c.tabs.captureVisibleTab(1, { format: "png" }), "data:image/png;base64,AAAA");
  assert.equal(await c.downloads.download({ url: "blob:x", filename: "a/b.png", saveAs: false }), 1);
  assert.deepEqual(calls, [{ url: "blob:x", filename: "a/b.png" }]);
});

test("home input: an address or a text", () => {
  assert.deepEqual(parseInput(" https://example.com/a?b=1 "), { url: "https://example.com/a?b=1" });
  assert.deepEqual(parseInput("www3.nhk.or.jp/news/easy"), { url: "https://www3.nhk.or.jp/news/easy" });
  assert.deepEqual(parseInput("日本語を勉強する。"), { text: "日本語を勉強する。" });
  assert.deepEqual(parseInput("see https://example.com for more"), { text: "see https://example.com for more" });
  assert.deepEqual(parseInput("e.g. this"), { text: "e.g. this" });
  assert.equal(parseInput("  "), null);
});

test("reader: charset of a page", () => {
  const bytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
  assert.equal(charsetOf("text/html; charset=Shift_JIS", bytes("")), "shift_jis");
  assert.equal(charsetOf("text/html", bytes('<html><head><meta charset="EUC-JP">')), "euc-jp");
  assert.equal(charsetOf("text/html", bytes('<meta http-equiv="Content-Type" content="text/html; charset=shift_jis">')), "shift_jis");
  assert.equal(charsetOf("", bytes("<p>x")), "utf-8");
  assert.equal(decode(Uint8Array.from([0x93, 0xfa, 0x96, 0x7b]), "shift_jis"), "日本");
  assert.equal(decode(new TextEncoder().encode("日本"), "no-such-charset"), "日本");
});
