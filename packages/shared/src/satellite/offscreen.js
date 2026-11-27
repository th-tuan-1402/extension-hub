// Satellite offscreen document: hosts the module's offscreen handlers (only built into use when
// meta.offscreenReasons is set).
import meta from "lh:module/meta";
import module from "lh:module/offscreen";
import { serve } from "../rpc.js";

try {
  module.init?.();
} catch (e) {
  console.error(`[Lens Hub ${meta.id}] offscreen init`, e);
}
serve("off", (mod, method) => (mod === meta.id ? module.handlers?.[method] : undefined));
