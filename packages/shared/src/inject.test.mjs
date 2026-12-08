import { test } from "node:test";
import assert from "node:assert/strict";
import { injectable, injectIntoOpenTabs, claimInstance, removeStaleHosts, ownedHost, watchOrphan, contextAlive } from "./inject.js";

test("injectable: http(s) pages only, never the Web Store", () => {
  assert.equal(injectable("https://example.com/a"), true);
  assert.equal(injectable("http://localhost:8731/x"), true);
  for (const u of ["chrome://extensions", "chrome-extension://abc/options.html", "about:blank", "file:///C:/x.html", "https://chromewebstore.google.com/detail/x", "https://chrome.google.com/webstore/category", undefined, ""])
    assert.equal(injectable(u), false, String(u));
});

test("injectIntoOpenTabs: every eligible tab, skips refused / discarded / chrome pages", async () => {
  const calls = [];
  const chrome = {
    tabs: { query: async () => [{ id: 1, url: "https://a.com" }, { id: 2, url: "chrome://newtab" }, { id: 3, url: "https://b.com", discarded: true }, { id: 4, url: "https://refuse.com" }, { id: 5 }] },
    scripting: {
      executeScript: async (o) => {
        if (o.target.tabId === 4) throw new Error("Cannot access contents of the page");
        calls.push(o);
      },
    },
  };
  assert.equal(await injectIntoOpenTabs(chrome, { files: ["content.js"], allFrames: true }), 1);
  assert.deepEqual(calls, [{ target: { tabId: 1, allFrames: true }, files: ["content.js"] }]);
  assert.equal(await injectIntoOpenTabs({ tabs: chrome.tabs }, { files: ["x"] }), 0, "no scripting permission → nothing");
});

test("claimInstance: one live copy; a new copy replaces an orphan and tears it down", () => {
  const key = `__test${Math.random()}`;
  const live = { runtime: { id: "ext" } };
  const a = claimInstance(key, live);
  assert.ok(a);
  assert.equal(claimInstance(key, live), null, "second injection while alive → no second copy");
  let downs = 0;
  a.onTeardown(() => downs++);
  delete live.runtime.id; // extension reloaded: this copy is an orphan
  const fresh = { runtime: { id: "ext" } };
  const b = claimInstance(key, fresh);
  assert.ok(b && b !== a);
  assert.equal(downs, 1);
  assert.equal(a.alive(), false);
  assert.equal(b.alive(), true);
  // legacy guard value (true) from an older version does not block a new copy
  globalThis[key] = true;
  assert.ok(claimInstance(key, fresh));
  delete globalThis[key];
});

test("teardown runs once, last registered first", () => {
  const inst = claimInstance(`__t${Math.random()}`, { runtime: { id: "x" } });
  const order = [];
  inst.onTeardown(() => order.push(1));
  inst.onTeardown(() => order.push(2));
  inst.teardown();
  inst.teardown();
  assert.deepEqual(order, [2, 1]);
  assert.equal(inst.alive(), false);
});

test("removeStaleHosts removes every element of the given tags", () => {
  const removed = [];
  const el = (t) => ({ remove: () => removed.push(t) });
  const doc = { querySelectorAll: (t) => (t === "lens-hub-fab" ? [el("fab1"), el("fab2")] : []) };
  assert.equal(removeStaleHosts(["lens-hub-fab", "lens-hub-popup"], doc), 2);
  assert.deepEqual(removed, ["fab1", "fab2"]);
});

test("watchOrphan: the first user event after the extension is gone tears the copy down and unhooks", () => {
  const listeners = {};
  const win = {
    addEventListener: (ev, fn) => (listeners[ev] = fn),
    removeEventListener: (ev) => delete listeners[ev],
  };
  const c = { runtime: { id: "x" } };
  const inst = claimInstance(`__w${Math.random()}`, c);
  let down = 0;
  inst.onTeardown(() => down++);
  watchOrphan(inst, c, win);
  listeners.pointerdown();
  assert.equal(down, 0, "still alive");
  delete c.runtime.id;
  listeners.keydown();
  assert.equal(down, 1);
  assert.deepEqual(Object.keys(listeners), []);
  assert.equal(contextAlive({}), false);
});

test("removeStaleHosts keeps the hosts of another live extension (a second hub), removes its own and unstamped ones", () => {
  const removed = [];
  const el = (name, owner) => ({ getAttribute: (a) => (a === "data-lh-owner" ? owner : null), remove: () => removed.push(name) });
  const doc = { querySelectorAll: (t) => (t === "lens-hub-fab" ? [el("mine", "me"), el("other", "hub2"), el("old", null)] : []) };
  assert.equal(removeStaleHosts(["lens-hub-fab"], doc, { runtime: { id: "me" } }), 2);
  assert.deepEqual(removed, ["mine", "old"]);
});

test("ownedHost stamps the element with this extension's ID", () => {
  const attrs = {};
  const doc = { createElement: (tag) => ({ tag, setAttribute: (k, v) => (attrs[k] = v) }) };
  assert.equal(ownedHost("lens-hub-fab", doc, { runtime: { id: "me" } }).tag, "lens-hub-fab");
  assert.deepEqual(attrs, { "data-lh-owner": "me" });
});
