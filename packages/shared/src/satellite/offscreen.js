// Satellite offscreen document: hosts the offscreen handlers of every module of the bundle (only created when a
// module sets meta.offscreenReasons). Messages: { hub: "off", mod, method, payload }.
import metas from "lh:bundle/meta";
import offscreens from "lh:bundle/offscreen";
import { serve } from "../rpc.js";

for (const meta of metas) {
  try {
    offscreens[meta.id]?.init?.();
  } catch (e) {
    console.error(`[Lens Hub ${meta.id}] offscreen init`, e);
  }
}
serve("off", (mod, method) => offscreens[mod]?.handlers?.[method]);
