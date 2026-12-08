// Satellite service worker entry. `lh:bundle/*` = the modules of this satellite bundle (scripts/build.mjs): metas in
// load order, and { <module id>: background export }.
/* global __LH_HUB_ID__, __LH_BUNDLE__ */
import metas from "lh:bundle/meta";
import backgrounds from "lh:bundle/background";
import { serve } from "../rpc.js";
import { actionTarget, createSatellite } from "./runtime.js";
import { injectIntoOpenTabs } from "../inject.js";

// Pages already open when the satellite is installed / updated / paired get its content script now (no F5).
// Same frames as the manifest's content script (top only, or all for a module with a lookup provider); the guard in
// content.js prevents a second copy.
const allFrames = !!chrome.runtime.getManifest().content_scripts?.[0]?.all_frames;
const hasContent = !!chrome.runtime.getManifest().content_scripts?.length;
const injectOpenTabs = () => (hasContent ? injectIntoOpenTabs(chrome, { files: ["content.js"], allFrames }) : undefined);
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install" || reason === "update") injectOpenTabs();
});

// ---------- one offscreen document for every module of the bundle ----------

const OFFSCREEN_URL = "offscreen.html";
const REASONS = [...new Set(metas.flatMap((m) => m.offscreenReasons ?? []))];
let creating = null;

async function offscreen(mod, method, payload) {
  const docs = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"], documentUrls: [chrome.runtime.getURL(OFFSCREEN_URL)] });
  if (!docs.length) {
    creating ??= chrome.offscreen
      .createDocument({ url: OFFSCREEN_URL, reasons: REASONS.length ? REASONS : ["WORKERS"], justification: `Lens Hub ${metas.map((m) => m.id).join(", ")}` })
      .finally(() => (creating = null));
    await creating;
  }
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await chrome.runtime.sendMessage({ hub: "off", mod, method, payload });
      if (res === undefined) throw new Error(`offscreen ${mod}.${method}: no response`);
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
  modules: metas.map((meta) => ({ meta, module: backgrounds[meta.id] })),
  bundle: typeof __LH_BUNDLE__ === "string" ? __LH_BUNDLE__ : "",
  offscreen: REASONS.length ? offscreen : null,
  hubId: typeof __LH_HUB_ID__ === "string" ? __LH_HUB_ID__ : "",
  onPaired: () => injectOpenTabs(), // the pig of every open page can react from now on
});

serve("call", (mod, method) => sat.route(mod, method));

// The toolbar icon opens the page a module names in meta.actionPage (Learning-JP: the review page), else the
// satellite's options page (pairing state, settings). It shows "!" when a hub waits; then it always opens the options
// page (the OK is there).
chrome.action?.onClicked.addListener(async () => {
  await sat.ready;
  const page = actionTarget(metas, { paired: sat.paired, pending: sat.pending });
  if (page) chrome.tabs.create({ url: chrome.runtime.getURL(page) });
  else chrome.runtime.openOptionsPage();
});
