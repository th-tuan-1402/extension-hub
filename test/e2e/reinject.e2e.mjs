// Tabs opened before an extension is installed or updated get its content script without F5 (onInstalled →
// executeScript), the orphaned copy of the old version takes its DOM out (never two pigs), and injecting again does
// not start a second copy. Install / update are real ones (CDP Extensions.loadUnpacked, see harness.mjs).
import { startBridge } from "../../packages/sat-ai/src/aibridge/bridge/server.mjs";
import { CHAT } from "../../packages/sat-ai/src/aibridge/e2e.mjs";
import { PORT_A } from "./harness.mjs";

export const harness = { deferHub: true };

export default async function (h) {
  const until = async (fn, ms = 10000) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 150))) {
      const v = await fn().catch(() => null);
      if (v) return v;
    }
    return null;
  };
  h.route("/plain", "<!doctype html><meta charset=utf-8><title>plain</title><body style='font:16px sans-serif'>trang mở trước");
  const pg = await h.ctx.newPage();
  await pg.goto(h.urlA("/plain"));
  await pg.waitForTimeout(800);
  const fabs = () => pg.evaluate(() => [...document.querySelectorAll("lens-hub-fab")].map((e) => (e.dataset.e2eOld ? "old" : "new")));
  h.check("before install: no pig on the open tab", (await fabs()).length === 0);

  // ---- install while the tab is open ----
  await h.installHub();
  const installed = await until(async () => ((await fabs()).length === 1 ? true : null));
  h.check("hub install: the tab opened before gets the pig without F5", !!installed, JSON.stringify(await fabs()));
  const btn = await h.menuButton(pg, "core:options").catch(() => null);
  h.check("hub install: its menu works", !!(await btn?.evaluate((e) => !!e).catch(() => false)));
  await pg.keyboard.press("Escape").catch(() => {});

  // ---- update (reload) while the tab is open: the old pig goes, the new one comes ----
  await pg.evaluate(() => (document.querySelector("lens-hub-fab").dataset.e2eOld = "1"));
  await h.reloadExtension(h.extId);
  const one = await until(async () => {
    const f = await fabs();
    return f.length === 1 && f[0] === "new" ? f : null;
  });
  h.check("hub update: exactly one pig, the new copy's (no F5)", !!one, JSON.stringify(await fabs()));
  const tabId = await h.sw.evaluate(async (u) => (await chrome.tabs.query({})).find((t) => t.url === u)?.id, h.urlA("/plain"));
  const answer = await h.sw.evaluate((id) => chrome.tabs.sendMessage(id, { hub: "tab", mod: "core", method: "openPanel" }, { frameId: 0 }).then((r) => r ?? "none", (e) => `error: ${e.message}`), tabId);
  h.check("hub update: the new copy answers the service worker", typeof answer === "object" || answer === "none", String(answer));

  // ---- injecting once more: the guard holds ----
  await h.sw.evaluate((id) => chrome.scripting.executeScript({ target: { tabId: id, allFrames: true }, files: ["content.js"] }), tabId);
  await pg.waitForTimeout(800);
  h.check("injecting again does not start a second copy", (await fabs()).length === 1, JSON.stringify(await fabs()));

  // ---- satellite updated while a chat page is open: its session comes back without F5 ----
  const sat = h.sats.aibridge;
  if (sat) {
    const bridge = await startBridge({ port: PORT_A + 9, token: "e2e-re" });
    const sessions = async () => (await (await fetch(`http://127.0.0.1:${bridge.port}/sessions`, { headers: { "x-lh-token": "e2e-re" } })).json());
    try {
      h.route("/fake-gemini", CHAT);
      await h.setSettings("aibridge", { bridgeUrl: `ws://127.0.0.1:${bridge.port}/ext`, hosts: { gemini: [`localhost:${PORT_A}`] }, settleMs: 700 });
      await sat.sw.evaluate(() => chrome.storage.local.set({ "s:aibridge": { connect: true } }));
      const chat = await h.ctx.newPage();
      await chat.goto(h.urlA("/fake-gemini"));
      const chatSession = async () => (await sessions()).filter((s) => s.url.endsWith("/fake-gemini"));
      const first = await until(async () => (await chatSession())[0]);
      h.check("satellite: the chat page has a session", !!first);
      await h.reloadExtension(sat.extId);
      const again = await until(async () => {
        const s = await chatSession();
        return s.length === 1 && s[0].sid !== first?.sid ? s[0] : null;
      }, 15000);
      h.check("satellite update: the open chat page gets a new session without F5 (old one gone)", !!again, JSON.stringify(await chatSession()));
      const paired = await until(async () => ((await sat.sw.evaluate(async () => (await chrome.storage.local.get("sat:hub"))["sat:hub"])) === h.extId ? true : null));
      h.check("satellite: paired with the hub that was installed after it", !!paired);
      await sat.sw.evaluate(() => chrome.storage.local.set({ "s:aibridge": { connect: false } }));
      await chat.close();
    } finally {
      await bridge.close();
    }
  }
  await pg.close();
}
