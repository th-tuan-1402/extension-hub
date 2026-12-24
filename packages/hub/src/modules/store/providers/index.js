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
//   usage?(ctx)          → { ours, free?, files?, quota?, … }        optional storage display
//   check?(cfg)          throws when a config can't work (on save)
//   note?(state, cfg)    → short hint for the channel row (detected server quirks) | null
//   fullEvery?(state)    → ms between full re-pushes (anti-entropy for servers without compare-and-swap)
//   presets?:            [{ id, label, description, link?, fields }]  — one add-form entry each,
//                        saved as config.preset (e.g. WebDAV: Nextcloud / Alist / other)
// }
// test(ctx) may also return { message, state } to remember what it learned (e.g. server caps).
// ctx = { cfg, secret, state, device, prefix?, fetch?, area? } — state is the provider's own opaque
// cursor, saved per device after each successful sync. Records arrive without device-local fields.
import chromeSync from "./chrome-sync.js";
import http from "./http.js";
import webdav from "./webdav.js";

/* global __LH_APP__ */
/** The Android / iOS app (packages/app) has no Chrome profile: its chrome.storage.sync is plain local storage, so a
 *  "Google" channel would sync with nothing. */
export const IN_APP = typeof __LH_APP__ !== "undefined" && !!__LH_APP__;

export const PROVIDERS = Object.fromEntries([...(IN_APP ? [] : [chromeSync]), webdav, http].map((p) => [p.type, p]));

/** Plain description for the options page (functions stripped). */
export const describe = () =>
  Object.values(PROVIDERS).map(({ type, label, description, configSchema, limits, presets }) => ({ type, label, description, configSchema, limits, presets }));
