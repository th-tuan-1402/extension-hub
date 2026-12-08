// Upgrade from a hub that kept every module's data itself (v0.16 – v0.22 with no satellite ever paired): after the
// regroup into bundles (docs/adr/0001-satellite-extensions.md §4c, §6) each module's data ends up with its owner —
// furigana / mazii / review in Learning-JP, ipa in Learning-EN (handed over, then deleted from the hub), notes and
// imagelink still in the hub (built in, untouched). A value a satellite already has wins over the hub's old one.
export const harness = { sats: ["learning-jp", "learning-en"] };

const MOVED = {
  furigana: { sync: { legacy: 1 } },
  mazii: { sync: { maxWords: 3 }, secret: { token: "mz-token", secret: "mz-header" }, local: { "mazii:hanviet": { 学: "HỌC" } } },
  review: { sync: { sessionSize: 12 } },
  ipa: { sync: { rhotic: "ɹ" } },
};
const KEPT = {
  notes: { sync: { baseUrl: "https://sb.example", root: "Notes" }, secret: { token: "sb-token" }, local: { "notes:state": { sig: "x", pages: {} }, "notes:last": { at: 1 } } },
  imagelink: { sync: { copyAs: "markdown" }, secret: { "src.imgbb": { key: "ib-key" } } },
};

/** JSON with sorted keys (storage may hand objects back in another key order) */
const canon = (v) => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort((a, b) => Number(a > b) - Number(a < b)).map((y) => [y, x[y]])) : x));
const seedOf = (all) => {
  const sync = {};
  const local = {};
  for (const [id, d] of Object.entries(all)) {
    if (d.sync) sync[`m:${id}`] = d.sync;
    if (d.secret) local[`s:${id}`] = d.secret;
    Object.assign(local, d.local ?? {});
  }
  return { sync, local };
};

export default async function (h) {
  const jp = h.sats.mazii;
  const en = h.sats.ipa;
  if (!jp?.sw || !en?.sw) {
    console.log("skip: the learning satellites are built into the hub (all-in-one)");
    return;
  }
  // what the older hub kept; Learning-JP already has its own Mazii token (e.g. set on its page): it must win
  const seed = seedOf({ ...MOVED, ...KEPT });
  await h.sw.evaluate(([s, l]) => Promise.all([chrome.storage.sync.set(s), chrome.storage.local.set(l)]), [seed.sync, seed.local]);
  await jp.sw.evaluate(() => chrome.storage.local.set({ "s:mazii": { token: "own-token" } }));

  // a hub service-worker start (the update) → first hello with each paired satellite → handoff per module
  const sw = await h.reloadExtension(h.extId);
  const hubKeys = async () =>
    sw.evaluate(async ([syncKeys, localKeys]) => ({ sync: await chrome.storage.sync.get(syncKeys), local: await chrome.storage.local.get(localKeys) }), [Object.keys(seed.sync), Object.keys(seed.local)]);
  const movedSync = Object.keys(MOVED).map((id) => `m:${id}`);
  let hub = null;
  for (let i = 0; i < 100; i++) {
    hub = await hubKeys().catch(() => null);
    if (hub && movedSync.every((k) => !(k in hub.sync)) && !("s:mazii" in hub.local) && !("mazii:hanviet" in hub.local)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  h.check("handoff: the moved modules' data is gone from the hub (furigana, mazii, review, ipa)", movedSync.every((k) => !(k in hub.sync)) && !("s:mazii" in hub.local) && !("mazii:hanviet" in hub.local), JSON.stringify(hub));
  const keptOk = Object.keys(seedOf(KEPT).sync).every((k) => canon(hub.sync[k]) === canon(seed.sync[k])) && Object.keys(seedOf(KEPT).local).every((k) => canon(hub.local[k]) === canon(seed.local[k]));
  h.check("handoff: notes / imagelink (built into the hub) keep their settings, secrets and state untouched", keptOk, JSON.stringify(hub));

  const read = (w, keys) => w.evaluate(async ([s, l]) => ({ sync: await chrome.storage.sync.get(s), local: await chrome.storage.local.get(l) }), keys);
  const jpGot = await read(jp.sw, [["m:furigana", "m:mazii", "m:review"], ["s:mazii", "mazii:hanviet"]]);
  h.check(
    "handoff: Learning-JP took furigana / mazii / review settings and the Hán Việt cache",
    jpGot.sync["m:furigana"]?.legacy === 1 && jpGot.sync["m:mazii"]?.maxWords === 3 && jpGot.sync["m:review"]?.sessionSize === 12 && jpGot.local["mazii:hanviet"]?.["学"] === "HỌC",
    JSON.stringify(jpGot),
  );
  h.check("handoff: a secret the satellite already had wins over the hub's old one", jpGot.local["s:mazii"]?.token === "own-token", JSON.stringify(jpGot.local["s:mazii"]));
  const enGot = await read(en.sw, [["m:ipa"], []]);
  h.check("handoff: Learning-EN took ipa's settings", enGot.sync["m:ipa"]?.rhotic === "ɹ", JSON.stringify(enGot));
  // the modules read them: mirror in the hub, settings in the satellite
  const mirror = await sw.evaluate(async () => Object.values((await chrome.storage.local.get("core:satellites"))["core:satellites"] ?? {}).flatMap((e) => Object.entries(e.modules ?? {}).map(([id, m]) => [id, m.settings])));
  const m = Object.fromEntries(mirror);
  h.check("handoff: the hub's settings mirror shows the moved values", m.mazii?.maxWords === 3 && m.review?.sessionSize === 12 && m.ipa?.rhotic === "ɹ", JSON.stringify(m).slice(0, 200));

  // clean up
  await sw.evaluate(([s, l]) => Promise.all([chrome.storage.sync.remove(s), chrome.storage.local.remove(l)]), [Object.keys(seed.sync), Object.keys(seed.local)]);
  await jp.sw.evaluate(() => Promise.all([chrome.storage.sync.remove(["m:furigana", "m:mazii", "m:review"]), chrome.storage.local.remove(["s:mazii", "mazii:hanviet"])]));
  await en.sw.evaluate(() => chrome.storage.sync.remove("m:ipa"));
}
