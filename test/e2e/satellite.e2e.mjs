// Hub ⇄ satellite pairing and messaging (docs/adr/0001-satellite-extensions.md), fresh install of the hub and every
// built satellite: they pair by themselves (trust on first use), nothing to click.
export const harness = { pair: false };

export default async function (h) {
  const ids = Object.keys(h.sats);
  if (!h.sw || !ids.length) {
    console.log("skip: no separate satellite in this build (all-in-one)");
    return;
  }
  const mod = ids.includes("aibridge") ? "aibridge" : ids[0];
  const sat = h.sats[mod];
  const until = async (fn, ms = 10000) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 150))) {
      const v = await fn();
      if (v) return v;
    }
    return null;
  };
  const registry = () => h.sw.evaluate(async () => (await chrome.storage.local.get("core:satellites"))["core:satellites"] ?? {});
  const satLocal = (k) => sat.sw.evaluate(async (key) => (await chrome.storage.local.get(key))[key] ?? null, k);
  const badge = () => sat.sw.evaluate(() => chrome.action.getBadgeText({}));
  const call = (from, to, msg) => from.evaluate(([id, m]) => chrome.runtime.sendMessage(id, m).catch((e) => ({ thrown: String(e.message) })), [to, msg]);

  // ---- fresh install: the hub's first hello pairs the satellite (TOFU) ----
  const auto = await until(async () => ((await satLocal("sat:hub")) === h.extId && (await registry())[sat.extId]?.paired ? true : null));
  h.check("satellite: paired automatically with the first hub on a fresh install", !!auto && (await satLocal("sat:pendingHub")) === null && (await badge()) === "");
  const reg = (await registry())[sat.extId];
  h.check("hub: registry has the satellite as paired, with its meta and version", reg?.id === mod && !!reg.modules?.[mod]?.meta?.title && /^\d+\.\d+\.\d+$/.test(reg.version), JSON.stringify(reg)?.slice(0, 200));

  // ---- hub options › Module: connected, opens the satellite's page ----
  const opt = await h.ctx.newPage();
  await opt.goto(`chrome-extension://${h.extId}/options.html#modules`);
  const btn = await opt.waitForSelector(`[data-sat-mods~="${mod}"]`, { timeout: 8000 }).catch(() => null);
  h.check("hub options: the satellite shows as connected", (await btn?.getAttribute("data-sat-state")) === "open");
  // installed → its modules have their page in the hub's options
  const tabs = await opt.evaluate((list) => list.filter((id) => document.getElementById(`tab-${id}`)), ids);
  h.check("hub options: every module of an installed satellite has its page", tabs.length === ids.filter((id) => id !== "furigana").length, tabs.join(","));
  const icon = await opt.$eval(`[data-sat-icon="${mod}"]`, (e) => e.complete && e.naturalWidth === 48).catch(() => false);
  h.check("hub options: the satellite's own icon is shown on its row", icon === true);
  // the satellite's toolbar icon is its own picture, not the hub's
  const bytes = (ext) => opt.evaluate(async (u) => new Uint8Array(await (await fetch(u)).arrayBuffer()).join(","), `chrome-extension://${ext}/icons/active-16.png`).catch(() => "x");
  const ownIcon = await sat.sw.evaluate(async () => new Uint8Array(await (await fetch(chrome.runtime.getURL(chrome.runtime.getManifest().action.default_icon["16"]))).arrayBuffer()).join(","));
  h.check("satellite: its toolbar action has its own icon (differs from the hub's)", ownIcon.length > 100 && ownIcon !== (await bytes(h.extId)), String(ownIcon.length));
  const opened = h.ctx.waitForEvent("page", { timeout: 8000 }).catch(() => null);
  await btn?.click();
  const satPage = await opened;
  await satPage?.waitForLoadState();
  h.check("hub options: “Mở cài đặt” opens the satellite's options page", !!satPage?.url().startsWith(`chrome-extension://${sat.extId}/options.html`), satPage?.url());
  const link = await until(() => satPage.$eval('[data-sat="link"]', (e) => (e.textContent.startsWith("Đã kết nối") ? e.textContent : null)).catch(() => null));
  h.check("satellite options: shows the paired hub ID and “Hủy ghép nối”", !!link && link.includes(h.extId) && !!(await satPage.$('[data-sat="unpair"]')), String(link));

  // ---- messages both ways once paired ----
  const fromSat = await call(sat.sw, h.extId, { lh: 1, t: "call", mod: "core", method: "ping" });
  h.check("satellite → hub module call", fromSat?.result === "pong", JSON.stringify(fromSat));
  const viaHub = await opt.evaluate((m) => chrome.runtime.sendMessage({ hub: "call", mod: m, method: "status" }), mod).catch((e) => ({ error: e.message }));
  h.check("hub → satellite module call (routed by the hub's service worker)", viaHub?.result !== undefined && !viaHub.error, JSON.stringify(viaHub)?.slice(0, 200));
  const wrong = await call(sat.sw, h.extId, { lh: 99, t: "call", mod: "core", method: "ping" });
  h.check("protocol mismatch is refused", wrong?.code === "protocol", JSON.stringify(wrong));

  // ---- Hủy ghép nối: refused at once; the hub's next hello waits for the user's OK (badge) ----
  await satPage.click('[data-sat="unpair"]');
  await until(() => satPage.$eval('[data-sat="link"]', (e) => (e.textContent.startsWith("Chưa ghép nối") ? 1 : null)));
  const after = await call(h.sw, sat.extId, { lh: 1, t: "call", mod, method: "status" });
  h.check("satellite options: unpair → the hub is refused", after?.code === "not-paired", JSON.stringify(after));
  await opt.click("[data-sats-refresh]"); // the hub says hello again
  const waiting = await until(async () => ((await satLocal("sat:pendingHub")) === h.extId && (await badge()) === "!" ? true : null));
  h.check("after unpair the hub is only pending (no automatic re-pairing) and the icon shows “!”", !!waiting && (await satLocal("sat:hub")) === null);
  await satPage.reload();
  await satPage.waitForSelector('[data-sat="accept"]', { timeout: 8000 }).catch(() => {});
  await satPage.click('[data-sat="accept"]').catch(() => {});
  const back = await until(async () => ((await satLocal("sat:hub")) === h.extId && (await badge()) === "" ? true : null));
  h.check("“Chấp nhận” pairs again and clears the badge", !!back);
  await satPage.close();
  await opt.close();
}
