// Offscreen document: hosts module workers that need a DOM-ish page (tokenizer, audio…).
import { OFFSCREEN } from "./registry.offscreen.js";
import { serve } from "./rpc.js";

for (const [id, m] of Object.entries(OFFSCREEN)) {
  try {
    m.init?.();
  } catch (e) {
    console.error(`[Lens Hub] offscreen init ${id}`, e);
  }
}

serve("off", (mod, method) => OFFSCREEN[mod]?.handlers?.[method]);
