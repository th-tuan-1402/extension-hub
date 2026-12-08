// A satellite installed without Lens Hub still does its own job (docs/adr/0001-satellite-extensions.md):
// here aibridge reports the chat and answers an ask; hub features (pig) are skipped silently.
import { startBridge } from "../../packages/sat-ai/src/aibridge/bridge/server.mjs";
import { CHAT } from "../../packages/sat-ai/src/aibridge/e2e.mjs";
import { PORT_A } from "./harness.mjs";

export const harness = { hub: false, sats: ["aibridge"] };

export default async function (h) {
  const sat = h.sats.aibridge;
  if (!sat) {
    console.log("skip: aibridge is not a separate satellite in this build");
    return;
  }
  const bridge = await startBridge({ port: PORT_A + 8, token: "e2e-alone" });
  const api = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${bridge.port}${path}`, { method, headers: { "x-lh-token": "e2e-alone" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
  const until = async (fn, ms = 8000) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 150))) {
      const v = await fn();
      if (v) return v;
    }
    return null;
  };
  const errors = [];
  try {
    h.check("satellite alone: no hub loaded", h.sw === null && !!sat.sw);
    h.route("/fake-gemini", CHAT);
    await h.setSettings("aibridge", { bridgeUrl: `ws://127.0.0.1:${bridge.port}/ext`, hosts: { gemini: [`localhost:${PORT_A}`] }, settleMs: 700 });
    await sat.sw.evaluate(() => chrome.storage.local.set({ "s:aibridge": { connect: true } }));
    const pg = await h.ctx.newPage();
    pg.on("pageerror", (e) => errors.push(e.message));
    await pg.goto(h.urlA("/fake-gemini"));
    const s = await until(async () => (await api("GET", "/sessions")).json[0]);
    h.check("satellite alone: the chat is reported to the bridge", s?.title === "Fake Gemini" && s.ready === true, JSON.stringify(s));
    const st = (await api("GET", "/status")).json;
    h.check("satellite alone: the satellite itself said hello", st.extensions[0]?.ext === sat.extId, JSON.stringify(st));
    const r = await api("POST", "/ask", { text: "một mình", timeoutSec: 20 });
    h.check("satellite alone: ask works (pig reactions have nowhere to go, nothing breaks)", r.status === 200 && r.json.answer === "Echo: một mình", JSON.stringify(r.json).slice(0, 200));
    h.check("satellite alone: no floating pig (that is the hub's)", (await pg.evaluate(() => !!document.querySelector("lens-hub-fab"))) === false && errors.length === 0, errors.join(" | "));
    const opt = await h.ctx.newPage();
    await opt.goto(h.optionsUrl("aibridge"));
    const link = await opt.waitForSelector('[data-sat="link"]', { timeout: 8000 }).then((e) => e.textContent()).catch(() => "");
    const aib = await opt.waitForSelector('[data-aib="status"]', { timeout: 8000 }).then(() => true).catch(() => false);
    h.check("satellite alone: its options page works (not paired, module page rendered)", link.startsWith("Chưa ghép nối") && aib, link);
    await opt.close();
    await sat.sw.evaluate(() => chrome.storage.local.set({ "s:aibridge": { connect: false } }));
    await pg.close();
  } finally {
    await bridge.close();
  }
}
