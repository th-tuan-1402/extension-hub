// Test double for the parts of `chrome` the protocol / satellite runtime use: several fake extensions on one
// bus, external messages delivered like Chrome does (JSON copy, sender.id, async sendResponse), storage with
// onChanged. Node only.

export function createBus() {
  const exts = {};

  function area(name, fire) {
    const data = {};
    const keysOf = (k) => (k == null ? Object.keys(data) : Array.isArray(k) ? k : [k]);
    return {
      data,
      get: async (k) => Object.fromEntries(keysOf(k).filter((x) => x in data).map((x) => [x, structuredClone(data[x])])),
      set: async (obj) => {
        const changes = {};
        for (const [k, v] of Object.entries(obj)) {
          changes[k] = { oldValue: data[k], newValue: structuredClone(v) };
          data[k] = structuredClone(v);
        }
        fire(changes, name);
      },
      remove: async (k) => {
        const changes = {};
        for (const x of keysOf(k)) {
          if (!(x in data)) continue;
          changes[x] = { oldValue: data[x] };
          delete data[x];
        }
        fire(changes, name);
      },
    };
  }

  function makeChrome(extId, { version = "1.0.0", tabs = [], manifest = {} } = {}) {
    const external = [];
    const changeListeners = [];
    const fire = (changes, name) => {
      if (Object.keys(changes).length) for (const l of changeListeners) l(changes, name);
    };
    const chrome = {
      sent: [], // runtime.sendMessage inside this extension
      tabMsgs: [], // tabs.sendMessage
      openedOptions: 0,
      badge: "",
      alarms: {},
      action: {
        setBadgeText: async ({ text }) => {
          chrome.badge = text;
        },
        setBadgeBackgroundColor: async () => {},
      },
      runtime: {
        id: extId,
        getManifest: () => ({ version, ...manifest }),
        sendMessage: (a, b) => {
          if (typeof a === "string") return deliver(a, b, extId);
          chrome.sent.push(a);
          return Promise.resolve(undefined);
        },
        onMessageExternal: {
          addListener: (f) => external.push(f),
          removeListener: (f) => external.splice(external.indexOf(f), 1),
        },
        openOptionsPage: async () => {
          chrome.openedOptions++;
        },
      },
      scripting: { executeScript: async (o) => (chrome.injected.push(o), [{}]) },
      injected: [],
      tabs: {
        query: async () => tabs.map((id) => ({ id })),
        sendMessage: async (tabId, msg, opts) => {
          chrome.tabMsgs.push({ tabId, msg, opts });
          return undefined;
        },
      },
      storage: {
        local: area("local", fire),
        sync: area("sync", fire),
        onChanged: { addListener: (f) => changeListeners.push(f) },
      },
    };
    exts[extId] = { chrome, external, alive: true };
    return chrome;
  }

  function deliver(to, msg, from) {
    const x = exts[to];
    if (!x || !x.alive) return Promise.reject(new Error("Could not establish connection. Receiving end does not exist."));
    return new Promise((resolve) => {
      let async = false;
      let done = false;
      const sendResponse = (r) => {
        if (done) return;
        done = true;
        resolve(r === undefined ? undefined : JSON.parse(JSON.stringify(r)));
      };
      for (const l of [...x.external]) if (l(JSON.parse(JSON.stringify(msg)), { id: from }, sendResponse) === true) async = true;
      if (!async && !done) resolve(undefined);
    });
  }

  return { makeChrome, exts, kill: (id) => (exts[id].alive = false) };
}

export const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
