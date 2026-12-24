/* global __LH_APP__ */
export default {
  id: "store",
  title: "Lưu trữ & đồng bộ",
  description: "kho dữ liệu chung (highlight, từ vựng, …) theo profile; đồng bộ qua nhiều kênh, export / import.",
  defaults: {
    enabled: true,
    // Profile = its own local database + its own channel list. Channel definitions live here (they
    // sync with the Chrome profile); per-device state (cursor, last sync, last error) and channel
    // secrets stay in chrome.storage.local.
    active: "default",
    profiles: {
      default: {
        name: "Cá nhân",
        // not in the Android / iOS app: no Chrome profile to sync with (providers/index.js)
        channels: typeof __LH_APP__ !== "undefined" && __LH_APP__ ? [] : [{ id: "google", type: "chrome-sync", name: "Google (Chrome sync)", enabled: true, config: {} }],
      },
    },
    autoSync: true, // sync a few seconds after local writes and when another device pushes
    syncEvery: 15, // minutes between periodic syncs (chrome.alarms)
  },
};
