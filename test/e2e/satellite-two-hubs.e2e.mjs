// Two Lens Hub installs (two extension IDs) and one satellite: the first hub to greet is paired, the other one never
// takes over silently — it stays pending until the user accepts it on the satellite's page (badge "!" meanwhile).
export const harness = { pair: false, extraHub: true, sats: ["aibridge"] };

export default async function (h) {
  const sat = h.sats.aibridge;
  if (!sat) {
    console.log("skip: aibridge is not a separate satellite in this build");
    return;
  }
  if (h.hubs.length !== 2) {
    h.check("two hubs: needs two hub installs and dist-sat-ai", false, `${h.hubs.length} hubs`);
    return;
  }
  const until = async (fn, ms = 15000) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 150))) {
      const v = await fn();
      if (v) return v;
    }
    return null;
  };
  const satLocal = (k) => sat.sw.evaluate(async (key) => (await chrome.storage.local.get(key))[key] ?? null, k);
  const ids = h.hubs.map((x) => x.extId);
  // both hubs greet on start (and again 2 s / 8 s later, then every minute while not paired): one wins, the other must
  // end up pending — on a busy machine the loser may only get through with the 1-minute re-greeting
  const state = await until(async () => {
    const [hub, pending] = [await satLocal("sat:hub"), await satLocal("sat:pendingHub")];
    return hub && pending ? { hub, pending } : null;
  }, 75000);
  h.check("two hubs: exactly one is paired, the other is pending", !!state && ids.includes(state.hub) && ids.includes(state.pending) && state.hub !== state.pending, JSON.stringify(state));
  h.check("two hubs: the satellite icon shows “!”", (await sat.sw.evaluate(() => chrome.action.getBadgeText({}))) === "!");
  const loser = h.hubs.find((x) => x.extId === state?.pending);
  const refused = await loser?.sw.evaluate((id) => chrome.runtime.sendMessage(id, { lh: 1, t: "call", mod: "aibridge", method: "status" }), sat.extId);
  h.check("two hubs: the pending hub cannot call the satellite", refused?.code === "not-paired", JSON.stringify(refused));

  const page = await h.ctx.newPage();
  await page.goto(h.optionsUrl("aibridge"));
  const pendingText = await page.waitForSelector('[data-sat="pending"]', { timeout: 8000 }).then((e) => e.textContent()).catch(() => "");
  h.check("two hubs: the satellite page names the other hub and asks", pendingText.includes(state?.pending) && pendingText.includes("khác"), pendingText);
  await page.click('[data-sat="accept"]');
  const switched = await until(async () => ((await satLocal("sat:hub")) === state?.pending ? true : null));
  h.check("two hubs: “Chấp nhận” switches to the other hub and clears the badge", !!switched && (await sat.sw.evaluate(() => chrome.action.getBadgeText({}))) === "");
  await page.close();
}
