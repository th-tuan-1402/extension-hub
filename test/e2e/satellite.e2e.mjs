// Hub ⇄ satellite pairing and messaging (docs/adr/0001-satellite-extensions.md), with every built satellite
// loaded and NOT paired at start: the user pairs from the hub's "Module" page → the satellite's options page.
export const harness = { pair: false };

export default async function (h) {
  const ids = Object.keys(h.sats);
  if (!h.sw || !ids.length) {
    h.check("satellite: needs the hub and at least one built satellite (npm run build)", false, `sats: ${ids.join(",")}`);
    return;
  }
  const mod = ids.includes("aibridge") ? "aibridge" : ids[0];
  const sat = h.sats[mod];
  const until = async (fn, ms = 8000) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 150))) {
      const v = await fn();
      if (v) return v;
    }
    return null;
  };
  const registry = () => h.sw.evaluate(async () => (await chrome.storage.local.get("core:satellites"))["core:satellites"] ?? {});
  const satLocal = (k) => sat.sw.evaluate(async (key) => (await chrome.storage.local.get(key))[key] ?? null, k);

  // ---- the hub said hello on start: the satellite only remembers it as pending ----
  const pending = await until(async () => (await satLocal("sat:pendingHub")) === h.extId);
  h.check("satellite: first hello from the hub is pending, not trusted", pending && (await satLocal("sat:hub")) === null);
  const call = (from, to, msg) => from.evaluate(([id, m]) => chrome.runtime.sendMessage(id, m).catch((e) => ({ thrown: String(e.message) })), [to, msg]);
  const refused = await call(h.sw, sat.extId, { lh: 1, t: "call", mod, method: "status" });
  h.check("satellite: an unpaired hub cannot call the module", refused?.code === "not-paired", JSON.stringify(refused));

  // ---- hub options › Module lists the satellite, installed but not paired ----
  const opt = await h.ctx.newPage();
  await opt.goto(`chrome-extension://${h.extId}/options.html#modules`);
  const btn = await opt.waitForSelector(`[data-sat-options="${mod}"]`, { timeout: 8000 }).catch(() => null);
  const state = await btn?.getAttribute("data-sat-state");
  h.check("hub options: satellite listed as installed, waiting for pairing", state === "pending", String(state));

  // ---- "Mở cài đặt" opens the satellite's own page, where the user accepts ----
  const opened = h.ctx.waitForEvent("page", { timeout: 8000 }).catch(() => null);
  await btn?.click();
  const sp = await opened;
  await sp?.waitForLoadState();
  h.check("hub options: the button opens the satellite's options page", sp?.url().startsWith(`chrome-extension://${sat.extId}/options.html`), sp?.url());
  const satPage = sp ?? (await h.ctx.newPage());
  if (!sp) await satPage.goto(h.optionsUrl(mod));
  await satPage.waitForSelector('[data-sat="accept"]', { timeout: 8000 }).catch(() => {});
  const pendingText = await satPage.$eval('[data-sat="pending"]', (e) => e.textContent).catch(() => "");
  h.check("satellite options: shows which hub asks to connect", pendingText.includes(h.extId), pendingText);
  await satPage.click('[data-sat="accept"]');
  const linked = await until(() => satPage.$eval('[data-sat="link"]', (e) => e.textContent).then((t) => (t.startsWith("Đã kết nối") ? t : null)));
  h.check("satellite options: accept → connected to this hub", !!linked && linked.includes(h.extId), String(linked));
  const reg = await until(async () => ((await registry())[sat.extId]?.paired ? (await registry())[sat.extId] : null));
  h.check("hub: registry has the satellite as paired, with its meta and version", reg?.id === mod && !!reg.meta?.title && /^\d+\.\d+\.\d+$/.test(reg.version), JSON.stringify(reg)?.slice(0, 200));

  await opt.click("[data-sats-refresh]");
  const open = await until(() => opt.$eval(`[data-sat-options="${mod}"]`, (e) => (e.dataset.satState === "open" ? e.dataset.satState : null)));
  h.check("hub options: after pairing the satellite shows as connected", open === "open");

  // ---- messages both ways once paired ----
  const fromSat = await call(sat.sw, h.extId, { lh: 1, t: "call", mod: "core", method: "ping" });
  h.check("satellite → hub module call", fromSat?.result === "pong", JSON.stringify(fromSat));
  // from a hub page, like ctx.callModule / api.callModule: the hub's service worker forwards it to the satellite
  const viaHub = await opt.evaluate((m) => chrome.runtime.sendMessage({ hub: "call", mod: m, method: "status" }), mod).catch((e) => ({ error: e.message }));
  h.check("hub → satellite module call (routed by the hub's service worker)", viaHub?.result !== undefined && !viaHub.error, JSON.stringify(viaHub)?.slice(0, 200));
  const wrong = await call(sat.sw, h.extId, { lh: 99, t: "call", mod: "core", method: "ping" });
  h.check("protocol mismatch is refused", wrong?.code === "protocol", JSON.stringify(wrong));

  // ---- unpair from the satellite page ----
  await satPage.click('[data-sat="unpair"]');
  const none = await until(() => satPage.$eval('[data-sat="link"]', (e) => (e.textContent.startsWith("Chưa ghép nối") ? e.textContent : null)));
  const after = await call(h.sw, sat.extId, { lh: 1, t: "call", mod, method: "status" });
  h.check("satellite options: unpair → the hub is refused again", !!none && after?.code === "not-paired", `${none} | ${JSON.stringify(after)}`);
  await satPage.close();
  await opt.close();
}
