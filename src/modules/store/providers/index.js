// Sync channel providers. Adding a backend = one file here + one line in PROVIDERS.
//
// Provider = {
//   type, label, description?
//   configSchema: [{ key, label, type: "text" | "url" | "secret", placeholder?, hint? }]
//                 ("secret" fields go to this device's secrets, the rest to the synced channel config)
//   limits?:      { bytes?, perItem?, items?, … }                  informational, shown in options
//   test(ctx)            → short OK text | throws (Vietnamese message)
//   pull(ctx)            → { records, state }   records changed remotely since ctx.state
//   push(records, ctx)   → state                 upsert by last-write-wins (updatedAt) on the remote
//   usage?(ctx)          → { ours, free, quota, … }                  optional quota display
// }
// ctx = { cfg, secret, state, device, prefix?, fetch?, area? } — state is the provider's own opaque
// cursor, saved per device after each successful sync. Records arrive without device-local fields.
import chromeSync from "./chrome-sync.js";
import http from "./http.js";

export const PROVIDERS = Object.fromEntries([chromeSync, http].map((p) => [p.type, p]));

/** Plain description for the options page (functions stripped). */
export const describe = () =>
  Object.values(PROVIDERS).map(({ type, label, description, configSchema, limits }) => ({ type, label, description, configSchema, limits }));
