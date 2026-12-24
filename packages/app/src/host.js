// The `chrome.*` the hub's code sees inside the app (Android / iOS WebView, packages/app/README.md).
// One host lives in the shell document; every document of the app (the background page, the offscreen page, an
// extension page or a reader page in a tab) connects to it and gets its own `chrome` object. No DOM here: the shell
// (shell.js) gives the adapters — so this file runs under `node --test`.
//
// Context kinds:
//   background / offscreen / page   extension contexts: runtime.sendMessage reaches them
//   content                         a reader page running content.js: reached with tabs.sendMessage only

export const NO_RECEIVER = "Could not establish connection. Receiving end does not exist.";
export const APP_ID = "lens-hub-app";

/** What crosses a message or the storage: JSON, like in Chrome. */
export const clone = (v) => {
  const s = JSON.stringify(v);
  return s === undefined ? undefined : JSON.parse(s);
};

// ---------- storage ----------

/**
 * chrome.storage areas over a persistence adapter.
 * @param {{ load(): Promise<Array<[string, string, any]>>, put(area, key, value): void, del(area, key): void }} persist
 *        rows are [area, key, value]; `session` is never persisted
 * @param {(changes: object, area: string) => void} onChanged
 */
export async function createStorage(persist, onChanged) {
  const data = { local: new Map(), sync: new Map(), session: new Map() };
  for (const [area, key, value] of await persist.load()) data[area]?.set(key, value);

  const area = (name) => {
    const map = data[name];
    const keep = name !== "session";
    const pick = (keys) => {
      const out = {};
      if (keys == null) for (const [k, v] of map) out[k] = clone(v);
      else if (typeof keys === "string") map.has(keys) && (out[keys] = clone(map.get(keys)));
      else if (Array.isArray(keys)) for (const k of keys) map.has(k) && (out[k] = clone(map.get(k)));
      else for (const [k, d] of Object.entries(keys)) out[k] = map.has(k) ? clone(map.get(k)) : clone(d);
      return out;
    };
    const report = (changes) => Object.keys(changes).length && onChanged(changes, name);
    return {
      get: async (keys) => pick(keys),
      getKeys: async () => [...map.keys()],
      getBytesInUse: async (keys) => JSON.stringify(pick(keys)).length,
      set: async (items) => {
        const changes = {};
        for (const [k, raw] of Object.entries(items ?? {})) {
          const v = clone(raw);
          if (v === undefined) continue;
          const old = map.get(k);
          if (map.has(k) && JSON.stringify(old) === JSON.stringify(v)) continue;
          map.set(k, v);
          if (keep) persist.put(name, k, v);
          changes[k] = { ...(old !== undefined ? { oldValue: clone(old) } : {}), newValue: clone(v) };
        }
        report(changes);
      },
      remove: async (keys) => {
        const changes = {};
        for (const k of [].concat(keys ?? [])) {
          if (!map.has(k)) continue;
          changes[k] = { oldValue: clone(map.get(k)) };
          map.delete(k);
          if (keep) persist.del(name, k);
        }
        report(changes);
      },
      clear: async () => {
        const changes = {};
        for (const [k, v] of map) {
          changes[k] = { oldValue: clone(v) };
          if (keep) persist.del(name, k);
        }
        map.clear();
        report(changes);
      },
      setAccessLevel: async () => {},
    };
  };
  /**
   * Take what is saved now: another document keeps the same store (Android: the lookup popup is a second web view
   * of the app). Keys that differ are reported as changes; nothing is written.
   */
  const reload = async () => {
    const fresh = { local: new Map(), sync: new Map() };
    for (const [name, key, value] of await persist.load()) fresh[name]?.set(key, value);
    for (const [name, now] of Object.entries(fresh)) {
      const map = data[name];
      const changes = {};
      for (const [k, v] of now) {
        const old = map.get(k);
        if (map.has(k) && JSON.stringify(old) === JSON.stringify(v)) continue;
        map.set(k, v);
        changes[k] = { ...(old !== undefined ? { oldValue: clone(old) } : {}), newValue: clone(v) };
      }
      for (const [k, v] of [...map]) {
        if (now.has(k)) continue;
        map.delete(k);
        changes[k] = { oldValue: clone(v) };
      }
      if (Object.keys(changes).length) onChanged(changes, name);
    }
  };
  return { local: area("local"), sync: area("sync"), session: area("session"), reload };
}

// ---------- host ----------

/**
 * @param {object} o
 * @param {object} o.manifest            the hub's manifest.json
 * @param {string} o.root                URL of the app's web folder, with the trailing slash
 * @param {object} o.storage             createStorage() result (its onChanged must call host.storageChanged)
 * @param {object} o.tabs                shell adapter: list() / get(id) / create({url, active}) / update(id, {url, active}) / remove(id)
 * @param {object} [o.offscreen]         shell adapter: create(url) → Promise, close(), url() → string | null
 * @param {object} [o.ui]                shell adapter: tts(text, opts) / ttsStop() / download({url, filename}) / capture() → data URL /
 *                                       notify({title, message}) / badge(text)
 */
export function createHost({ manifest, root, storage, tabs, offscreen, ui = {} }) {
  const contexts = new Set();
  const alarms = new Map(); // name → { name, scheduledTime, periodInMinutes, timer }
  const netRules = new Map(); // declarativeNetRequest dynamic rules: id → rule
  const origin = (() => {
    try {
      return new URL(root).origin;
    } catch {
      return "";
    }
  })();

  const listenersOf = (ctx, name) => (ctx.listeners[name] ??= new Set());
  const extension = (ctx) => ctx.kind !== "content";
  /** Fire an event in every extension context (or the ones `only` accepts). */
  function emit(name, args, only = extension) {
    for (const ctx of [...contexts]) {
      if (!only(ctx)) continue;
      for (const fn of [...listenersOf(ctx, name)]) {
        try {
          fn(...args.map(clone));
        } catch (e) {
          console.error(`[Lens Hub app] ${name}`, e);
        }
      }
    }
  }

  const senderOf = (ctx) => {
    const tab = ctx.tabId == null ? null : tabs.get(ctx.tabId);
    return { id: APP_ID, origin, url: ctx.url?.() ?? "", ...(tab ? { tab: clone(tab), frameId: 0 } : {}) };
  };

  /** Deliver one message to the runtime.onMessage listeners of `targets`; the first answer wins. */
  function deliver(targets, message, sender) {
    const msg = clone(message);
    return new Promise((resolve, reject) => {
      // a tick later, like a real message: the sender never gets its answer in the same task
      setTimeout(() => {
        let heard = 0;
        let waiting = 0;
        let done = false;
        const respond = (v) => {
          if (done) return;
          done = true;
          resolve(clone(v));
        };
        for (const ctx of targets) {
          for (const fn of [...listenersOf(ctx, "runtime.onMessage")]) {
            heard++;
            let r;
            try {
              r = fn(clone(msg), clone(sender), respond);
            } catch (e) {
              console.error("[Lens Hub app] onMessage", e);
            }
            if (r === true) waiting++;
            else if (r && typeof r.then === "function") {
              waiting++;
              r.then(respond, () => respond(undefined));
            }
          }
        }
        if (!heard) reject(new Error(NO_RECEIVER));
        else if (!waiting && !done) resolve(undefined);
      }, 0);
    });
  }

  /**
   * Where a declarativeNetRequest redirect rule sends this address (the page a tab is about to open), or null.
   * The app has no network layer to hook: the shell asks before it opens a web page (focus: blocked sites).
   * Understood: action redirect (regexSubstitution with \\0–\\9, url, extensionPath) on condition.regexFilter.
   */
  function redirect(address) {
    const rules = [...netRules.values()].sort((a, b) => (b.priority ?? 1) - (a.priority ?? 1));
    for (const rule of rules) {
      const c = rule.condition ?? {};
      if (rule.action?.type !== "redirect" || !c.regexFilter) continue;
      if (c.resourceTypes && !c.resourceTypes.includes("main_frame")) continue;
      let m = null;
      try {
        m = new RegExp(c.regexFilter, c.isUrlFilterCaseSensitive === true ? "" : "i").exec(address);
      } catch {
        /* not a JavaScript regex: the rule does not apply */
      }
      if (!m) continue;
      const to = rule.action.redirect ?? {};
      if (to.regexSubstitution) return to.regexSubstitution.replace(/\\(\d)/g, (_, d) => m[d] ?? "");
      if (to.url) return to.url;
      if (to.extensionPath) return new URL(to.extensionPath.replace(/^\//, ""), root).href;
    }
    return null;
  }

  function schedule(a) {
    clearTimeout(a.timer);
    a.timer = setTimeout(() => {
      if (alarms.get(a.name) !== a) return;
      if (a.periodInMinutes) {
        a.scheduledTime = Date.now() + a.periodInMinutes * 60000;
        schedule(a);
      } else alarms.delete(a.name);
      emit("alarms.onAlarm", [{ name: a.name, scheduledTime: a.scheduledTime, periodInMinutes: a.periodInMinutes }]);
    }, Math.max(0, Math.min(a.scheduledTime - Date.now(), 2 ** 31 - 1)));
    a.timer?.unref?.();
  }
  const alarmOut = (a) => (a ? { name: a.name, scheduledTime: a.scheduledTime, ...(a.periodInMinutes ? { periodInMinutes: a.periodInMinutes } : {}) } : undefined);

  /**
   * A document joins: returns its `chrome` and dispose() (call it when the document goes away).
   * @param {{ kind: "background"|"offscreen"|"page"|"content", tabId?: number|null, url?: () => string }} info
   */
  function connect(info) {
    const ctx = { kind: info.kind, tabId: info.tabId ?? null, url: info.url, listeners: {}, lastError: undefined };
    contexts.add(ctx);

    const event = (name) => ({
      addListener: (fn) => typeof fn === "function" && listenersOf(ctx, name).add(fn),
      removeListener: (fn) => listenersOf(ctx, name).delete(fn),
      hasListener: (fn) => listenersOf(ctx, name).has(fn),
      hasListeners: () => listenersOf(ctx, name).size > 0,
    });
    /** Promise API that also takes Chrome's trailing callback (errors → chrome.runtime.lastError). */
    const api = (fn) => (...args) => {
      const cb = typeof args.at(-1) === "function" ? args.pop() : null;
      let p;
      try {
        p = Promise.resolve(fn(...args));
      } catch (e) {
        p = Promise.reject(e);
      }
      if (!cb) return p;
      p.then(
        (r) => cb(r),
        (e) => {
          ctx.lastError = { message: String(e?.message ?? e) };
          try {
            cb();
          } finally {
            ctx.lastError = undefined;
          }
        },
      );
    };
    const noop = api(async () => {});
    const areaApi = (name) => {
      const a = storage[name];
      return {
        get: api((keys) => a.get(keys)),
        getKeys: api(() => a.getKeys()),
        getBytesInUse: api((keys) => a.getBytesInUse(keys)),
        set: api((items) => a.set(items)),
        remove: api((keys) => a.remove(keys)),
        clear: api(() => a.clear()),
        setAccessLevel: noop,
        onChanged: event(`storage.${name}.onChanged`),
        QUOTA_BYTES: name === "sync" ? 102400 : 10485760,
        ...(name === "sync" ? { QUOTA_BYTES_PER_ITEM: 8192, MAX_ITEMS: 512 } : {}),
      };
    };
    const tabOut = (t) => (t ? clone(t) : undefined);
    const matches = (t, q = {}) =>
      (q.active == null || !!t.active === !!q.active) &&
      (q.url == null || [].concat(q.url).some((u) => t.url === u || (u.endsWith("*") && t.url?.startsWith(u.slice(0, -1)))));
    const url = (path = "") => new URL(String(path).replace(/^\//, ""), root).href;
    const port = () => {
      // no long-lived ports in the app: the port closes at once (aibridge needs a browser tab of the AI site)
      const onDisconnect = new Set();
      setTimeout(() => onDisconnect.forEach((fn) => fn()), 0);
      const ev = (set) => ({ addListener: (fn) => set.add(fn), removeListener: (fn) => set.delete(fn) });
      return { name: "", postMessage() {}, disconnect() {}, onMessage: ev(new Set()), onDisconnect: ev(onDisconnect) };
    };

    const chrome = {
      runtime: {
        id: APP_ID,
        get lastError() {
          return ctx.lastError;
        },
        getURL: url,
        getManifest: () => clone(manifest),
        getPlatformInfo: api(async () => ({ os: "android", arch: "arm64" })),
        // (extensionId?, message, options?) — another extension never exists here
        sendMessage: api((a, b) => {
          if (typeof a === "string" && b !== undefined && typeof b === "object" && !("includeTlsChannelId" in (b ?? {}))) {
            return Promise.reject(new Error(NO_RECEIVER));
          }
          return deliver([...contexts].filter((c) => c !== ctx && extension(c)), a, senderOf(ctx));
        }),
        onMessage: event("runtime.onMessage"),
        onMessageExternal: event("runtime.onMessageExternal"),
        onConnect: event("runtime.onConnect"),
        onConnectExternal: event("runtime.onConnectExternal"),
        onInstalled: event("runtime.onInstalled"),
        onStartup: event("runtime.onStartup"),
        onSuspend: event("runtime.onSuspend"),
        connect: port,
        getContexts: api(async (filter = {}) => {
          const doc = offscreen?.url?.();
          const list = doc ? [{ contextType: "OFFSCREEN_DOCUMENT", documentUrl: doc, tabId: -1, frameId: 0 }] : [];
          return list.filter(
            (c) => (!filter.contextTypes || filter.contextTypes.includes(c.contextType)) && (!filter.documentUrls || filter.documentUrls.includes(c.documentUrl)),
          );
        }),
        openOptionsPage: api(async () => void tabs.create({ url: url("options.html"), active: true })),
        setUninstallURL: noop,
        reload: () => ui.reload?.(),
      },
      storage: {
        local: areaApi("local"),
        sync: areaApi("sync"),
        session: areaApi("session"),
        onChanged: event("storage.onChanged"),
      },
      tabs: {
        // a relative address is a page of the app, like in an extension
        create: api(async (p = {}) => tabOut(tabs.create({ url: new URL(p.url ?? "options.html", root).href, active: p.active !== false }))),
        query: api(async (q) => tabs.list().filter((t) => matches(t, q)).map(tabOut)),
        get: api(async (id) => {
          const t = tabs.get(id);
          if (!t) throw new Error(`No tab with id: ${id}.`);
          return tabOut(t);
        }),
        getCurrent: api(async () => tabOut(ctx.tabId == null ? null : tabs.get(ctx.tabId))),
        update: api(async (id, p) => {
          if (id && typeof id === "object") [id, p] = [tabs.list().find((t) => t.active)?.id, id];
          if (!tabs.get(id)) throw new Error(`No tab with id: ${id}.`);
          return tabOut(tabs.update(id, { ...p, ...(p?.url ? { url: new URL(p.url, root).href } : {}) }));
        }),
        remove: api(async (ids) => [].concat(ids).forEach((id) => tabs.remove(id))),
        reload: api(async (id) => void tabs.update(id ?? ctx.tabId, { reload: true })),
        sendMessage: api((tabId, message, opts) => {
          if (opts?.frameId) return Promise.reject(new Error(NO_RECEIVER));
          return deliver([...contexts].filter((c) => c.kind === "content" && c.tabId === tabId), message, senderOf(ctx));
        }),
        // (windowId?, options?) → data: URL of what the active tab shows
        captureVisibleTab: api(async () => {
          if (!ui.capture) throw new Error("Chụp màn hình: không có trong app");
          return ui.capture();
        }),
        onCreated: event("tabs.onCreated"),
        onUpdated: event("tabs.onUpdated"),
        onRemoved: event("tabs.onRemoved"),
        onActivated: event("tabs.onActivated"),
      },
      windows: {
        WINDOW_ID_CURRENT: -2,
        update: api(async () => ({ id: 1, focused: true })),
        getCurrent: api(async () => ({ id: 1, focused: true })),
        getAll: api(async () => [{ id: 1, focused: true }]),
        onFocusChanged: event("windows.onFocusChanged"),
      },
      scripting: { executeScript: api(async () => []), insertCSS: noop, removeCSS: noop },
      offscreen: {
        createDocument: api(async ({ url: u }) => {
          if (!offscreen) throw new Error("offscreen: không có trong app");
          if (offscreen.url()) throw new Error("Only a single offscreen document may be created.");
          await offscreen.create(url(u));
        }),
        closeDocument: api(async () => offscreen?.close()),
        hasDocument: api(async () => !!offscreen?.url()),
      },
      alarms: {
        create: api(async (name, info) => {
          if (name && typeof name === "object") [name, info] = ["", name];
          const period = info?.periodInMinutes;
          const when = info?.when ?? Date.now() + (info?.delayInMinutes ?? period ?? 0) * 60000;
          clearTimeout(alarms.get(name)?.timer);
          const a = { name: name ?? "", scheduledTime: when, periodInMinutes: period };
          alarms.set(a.name, a);
          schedule(a);
        }),
        get: api(async (name) => alarmOut(alarms.get(name ?? ""))),
        getAll: api(async () => [...alarms.values()].map(alarmOut)),
        clear: api(async (name) => {
          const a = alarms.get(name ?? "");
          clearTimeout(a?.timer);
          return alarms.delete(name ?? "");
        }),
        clearAll: api(async () => {
          for (const a of alarms.values()) clearTimeout(a.timer);
          const had = alarms.size > 0;
          alarms.clear();
          return had;
        }),
        onAlarm: event("alarms.onAlarm"),
      },
      tts: {
        // (text, options?, callback?) — options.onEvent gets { type: "start" | "end" | "error" }
        speak: api(async (text, opts = {}) => {
          if (!ui.tts) {
            opts.onEvent?.({ type: "error", errorMessage: "Giọng đọc của máy chưa dùng được trong app" });
            return;
          }
          ui.tts(String(text ?? ""), { lang: opts.lang, rate: opts.rate, pitch: opts.pitch, voiceName: opts.voiceName }, (e) => opts.onEvent?.(e));
        }),
        stop: () => ui.ttsStop?.(),
        getVoices: api(async () => ui.ttsVoices?.() ?? []),
        isSpeaking: api(async () => !!ui.ttsSpeaking?.()),
      },
      contextMenus: {
        create: (props, cb) => (cb && setTimeout(cb, 0), props?.id ?? 0),
        update: noop,
        remove: noop,
        removeAll: noop,
        onClicked: event("contextMenus.onClicked"),
      },
      commands: { getAll: api(async () => []), onCommand: event("commands.onCommand") },
      action: {
        setBadgeText: api(async ({ text } = {}) => void ui.badge?.(String(text ?? ""))),
        setBadgeBackgroundColor: noop,
        setBadgeTextColor: noop,
        setTitle: noop,
        setIcon: noop,
        onClicked: event("action.onClicked"),
      },
      notifications: {
        create: api(async (id, opts) => {
          if (id && typeof id === "object") [id, opts] = ["", id];
          ui.notify?.({ id, title: opts?.title ?? "", message: opts?.message ?? "" });
          return id ?? "";
        }),
        clear: api(async () => true),
        onClicked: event("notifications.onClicked"),
        onClosed: event("notifications.onClosed"),
      },
      downloads: {
        download: api(async (o) => {
          if (!ui.download) throw new Error("Lưu tệp: không có trong app");
          return ui.download({ url: o?.url, filename: o?.filename });
        }),
      },
      declarativeNetRequest: {
        getDynamicRules: api(async () => [...netRules.values()].map(clone)),
        updateDynamicRules: api(async ({ removeRuleIds = [], addRules = [] } = {}) => {
          for (const id of removeRuleIds) netRules.delete(id);
          for (const r of addRules) netRules.set(r.id, clone(r));
        }),
        getSessionRules: api(async () => []),
        updateSessionRules: noop,
      },
      cookies: { get: api(async () => null), getAll: api(async () => []) },
      extension: { getURL: url, isAllowedFileSchemeAccess: api(async () => false) },
      permissions: { contains: api(async () => true), request: api(async () => true) },
      i18n: {
        getUILanguage: () => globalThis.navigator?.language ?? "vi",
        getMessage: () => "",
        detectLanguage: api(async () => ({ isReliable: false, languages: [] })),
      },
    };
    return {
      chrome,
      dispose: () => contexts.delete(ctx),
    };
  }

  return {
    connect,
    /** Hook for createStorage(): chrome.storage.onChanged in every context (content pages too). */
    storageChanged: (changes, area) => {
      emit("storage.onChanged", [changes, area], () => true);
      emit(`storage.${area}.onChanged`, [changes], () => true);
    },
    /** The shell reports tab life: "onCreated" (tab) · "onUpdated" (id, changeInfo, tab) · "onRemoved" (id, info) · "onActivated" (info). */
    tabEvent: (name, ...args) => emit(`tabs.${name}`, args),
    redirect,
    contextCount: () => contexts.size,
  };
}
