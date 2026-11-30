// Satellite service worker entry. `lh:module/*` is the module folder of this satellite (scripts/build.mjs).
/* global __LH_HUB_ID__ */
import meta from "lh:module/meta";
import module from "lh:module/background";
import { serve } from "../rpc.js";
import { actionTarget, createSatellite } from "./runtime.js";
import { injectIntoOpenTabs } from "../inject.js";

// Pages already open when the satellite is installed / updated / paired get its content script now (no F5).
// Same frames as the manifest's content script (top only, or all for a module with a lookup provider); the guard in
// content.js prevents a second copy.
const allFrames = !!chrome.runtime.getManifest().content_scripts?.[0]?.all_frames;
const injectOpenTabs = () => injectIntoOpenTabs(chrome, { files: ["content.js"], allFrames });
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install" || reason === "update") injectOpenTabs();
});

const OFFSCREEN_URL = "offscreen.html";
let creating = null;

async function offscreen(method, payload) {
  const docs = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)] });
  if (!docs.length) {
    creating ??= chrome.offscreen
      .createDocument({ url: OFFSCREEN_URL, reasons: meta.offscreenReasons?.length ? meta.offscreenReasons : ["WORKERS"], justification: `Lens Hub ${meta.id}` })
      .finally(() => (creating = null));
    await creating;
  }
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await chrome.runtime.sendMessage({ hub: "off", mod: meta.id, method, payload });
      if (res === undefined) throw new Error(`offscreen ${meta.id}.${method}: no response`);
      if (res.error) throw new Error(res.error);
      return res.result;
    } catch (e) {
      if (attempt >= 20 || !/Receiving end does not exist/.test(String(e?.message))) throw e;
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}

const sat = createSatellite({
  chrome,
  meta,
  module,
  offscreen: meta.offscreenReasons?.length ? offscreen : null,
  hubId: typeof __LH_HUB_ID__ === "string" ? __LH_HUB_ID__ : "",
  onPaired: () => injectOpenTabs(), // the pig of every open page can react from now on
});

serve("call", (mod, method) => sat.route(mod, method));

// The toolbar icon opens the module's own page when meta.actionPage names one (review), else the satellite's options
// page (pairing state, settings). It shows "!" when a hub waits; then it always opens the options page (the OK is there).
chrome.action?.onClicked.addListener(async () => {
  await sat.ready;
  const page = actionTarget(meta, { paired: sat.paired, pending: sat.pending });
  if (page) chrome.tabs.create({ url: chrome.runtime.getURL(page) });
  else chrome.runtime.openOptionsPage();
});
