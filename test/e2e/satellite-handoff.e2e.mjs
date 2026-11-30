// A module that moved to a satellite: the settings / secret an older hub kept for it are handed to the satellite
// when it pairs, and the hub deletes its copy (docs/adr/0001-satellite-extensions.md §4c).
export const harness = { sats: ["furigana"] };

export default async function (h) {
  const sat = h.sats.furigana;
  if (!sat?.sw) {
    console.log("skip: furigana is built into the hub (all-in-one)");
    return;
  }
  // what a hub before the split left behind
  await h.sw.evaluate(() =>
    Promise.all([chrome.storage.sync.set({ "m:furigana": { enabled: true, legacy: 1 } }), chrome.storage.local.set({ "s:furigana": { token: "old-token" } })]),
  );
  // the satellite already has its own secret: it must win
  await sat.sw.evaluate(() => chrome.storage.local.set({ "s:furigana": { token: "own" } }));

  // a hub service-worker start (update) → first hello with the paired satellite → handoff
  const sw = await h.reloadExtension(h.extId);
  let hub = null;
  for (let i = 0; i < 100; i++) {
    hub = await sw.evaluate(async () => ({ sync: (await chrome.storage.sync.get("m:furigana"))["m:furigana"] ?? null, local: (await chrome.storage.local.get("s:furigana"))["s:furigana"] ?? null })).catch(() => null);
    if (hub && !hub.sync && !hub.local) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const satNow = await sat.sw.evaluate(async () => ({ sync: (await chrome.storage.sync.get("m:furigana"))["m:furigana"] ?? null, local: (await chrome.storage.local.get("s:furigana"))["s:furigana"] ?? null }));
  h.check("handoff: the hub's old settings / secret are gone from the hub", hub && !hub.sync && !hub.local, JSON.stringify(hub));
  h.check("handoff: the satellite took the settings", satNow.sync?.legacy === 1, JSON.stringify(satNow.sync));
  h.check("handoff: the satellite's own secret wins over the hub's old one", satNow.local?.token === "own", JSON.stringify(satNow.local));
  await sat.sw.evaluate(() => Promise.all([chrome.storage.sync.remove("m:furigana"), chrome.storage.local.remove("s:furigana")]));
}
