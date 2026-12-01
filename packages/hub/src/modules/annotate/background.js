// Service-worker side of the annotate module:
//  - per-tab on/off, Alt+Shift+F (manifest command "toggle-furigana")
//  - `run`: one batch of texts of one language → every requested layer (other modules' background
//    handlers, in-process) → notebook density filter (vocab) → merged units
//  - pages excluded in m:annotate.exclude (settings / context menu): off unless switched on in the tab
//  - one-time migration of the legacy furigana / vocab settings (at service-worker start)
//  - a "layers changed" event when another module's settings change (e.g. a layer owner switched
//    off) → content re-annotates
// Layer descriptors come from the caller (content / options read every module's meta.annotationLayers).
import { getSettings, mirrorOf, SAT_REGISTRY } from "../../core/settings.js";
import { mergeLayers } from "./layers.js";
import { migrate } from "./migrate.js";
import { isExcluded, matching, toggleExclusion } from "./exclude.js";

let hub = null;

const TAB = (tabId) => `annotate:tab:${tabId}`;
const LEGACY_TAB = "furigana:tab:";
const LAYER_TIMEOUT = 15000;
const session = chrome.storage.session;

// ---------- migration (once, at start; idempotent: m:annotate.migrated) ----------

let migrating = null;
function runMigration() {
  const job = (migrating ?? Promise.resolve()).then(async () => {
    const r = await chrome.storage.sync.get(["m:furigana", "m:vocab", "m:annotate"]);
    const m = migrate({ furigana: r["m:furigana"], vocab: r["m:vocab"], annotate: r["m:annotate"] });
    if (!m.changed) return false;
    const write = { "m:annotate": m.annotate };
    if (m.furigana) write["m:furigana"] = m.furigana;
    if (m.vocab) write["m:vocab"] = m.vocab;
    await chrome.storage.sync.set(write);
    return true;
  });
  migrating = job.catch((e) => console.warn("[Lens Hub/annotate] migration", e));
  return job;
}
const ready = () => (migrating ?? Promise.resolve()).catch(() => {});

async function migrateTabState() {
  const all = await session.get(null);
  const write = {};
  const drop = [];
  for (const [k, v] of Object.entries(all)) {
    if (!k.startsWith(LEGACY_TAB)) continue;
    const id = k.slice(LEGACY_TAB.length);
    if (!(TAB(id) in all)) write[TAB(id)] = v;
    drop.push(k);
  }
  if (Object.keys(write).length) await session.set(write);
  if (drop.length) await session.remove(drop);
}

// ---------- per-tab state ----------

const tabUrl = async (tabId) => (await chrome.tabs.get(tabId).catch(() => null))?.url ?? "";

/** Explicit choice in this tab (button / Alt+Shift+F) → it; excluded page → off; else autoStart. */
async function isOn(tabId, url) {
  await ready();
  const k = TAB(tabId);
  const r = await session.get(k);
  if (k in r) return r[k];
  const s = await hub.getSettings();
  if (s.exclude?.length && isExcluded(url ?? (await tabUrl(tabId)), s.exclude)) return false;
  return s.autoStart !== false;
}

async function setOn(tabId, on) {
  await session.set({ [TAB(tabId)]: on });
  await hub.sendTab(tabId, "set", { on }).catch(() => {});
  if (on) await hub.injectContent(tabId); // frames without the content script yet
  return on;
}

const toggle = async (tabId) => setOn(tabId, !(await isOn(tabId)));

// ---------- excluded pages: context menu ----------

const MENUS = [
  { id: "lh-an-site", scope: "site", title: "Không chú thích trang web này" },
  { id: "lh-an-page", scope: "page", title: "Không chú thích trang này" },
];
const PAGES = ["http://*/*", "https://*/*", "file:///*"];
const quiet = () => void chrome.runtime.lastError;

async function syncMenus() {
  if (!chrome.contextMenus) return;
  const want = (await hub.getSettings()).enabled !== false;
  for (const m of MENUS) {
    await new Promise((ok) => chrome.contextMenus.remove(m.id, () => (quiet(), ok())));
    if (want) chrome.contextMenus.create({ id: m.id, title: m.title, type: "checkbox", contexts: ["page", "frame"], documentUrlPatterns: PAGES }, quiet);
  }
  await refreshMenus();
}

/** Tick the menu items for the page of the active tab. */
async function refreshMenus(url) {
  if (!chrome.contextMenus) return;
  if (url == null) url = (await chrome.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => []))[0]?.url ?? "";
  const m = matching(url, (await hub.getSettings()).exclude);
  for (const x of MENUS) chrome.contextMenus.update(x.id, { checked: m[x.scope].length > 0 }, quiet);
}

/** Exclude / include this site or page; the tab's own on/off choice is dropped so the list decides. */
async function setExcluded({ url, scope, on }, tabId) {
  if (!url || !["site", "page"].includes(scope)) return false;
  const s = await hub.getSettings();
  const next = toggleExclusion(s.exclude ?? [], url, scope, !!on);
  if (tabId != null) await session.remove(TAB(tabId));
  if (next) await hub.setSettings({ exclude: next });
  if (on === false && tabId != null && (await isOn(tabId, url))) await hub.injectContent(tabId);
  return isExcluded(url, next ?? s.exclude ?? []);
}

function onMenu(info, tab) {
  const m = MENUS.find((x) => x.id === info.menuItemId);
  if (!m || tab?.id == null) return;
  setExcluded({ url: tab.url, scope: m.scope, on: info.checked }, tab.id)
    .then(() => refreshMenus(tab.url))
    .catch((e) => console.warn("[Lens Hub/annotate] exclude", e));
}

// ---------- layers ----------

const moduleOn = async (mod) => (await getSettings(mod)).enabled !== false; // unbuilt modules are stubbed with enabled: false

async function notebookAny(lang, statuses) {
  if (!(await moduleOn("vocab"))) return false;
  return !!(await hub.callModule("vocab", "notebookAny", { lang, statuses }).catch(() => false));
}

/** layers: [{ id, module, lang, on, notebook, statuses }] → is the tab on + ids active (module switch, notebook). */
async function plan({ layers = [] } = {}, sender) {
  const tabId = sender?.tab?.id;
  const on = tabId != null ? await isOn(tabId, sender.tab.url) : true;
  const active = [];
  for (const l of layers) {
    if (!l.on) continue;
    if (!(await moduleOn(l.module))) continue;
    if (l.notebook && !(await notebookAny(l.lang, l.statuses))) continue;
    active.push(l.id);
  }
  return { on, active };
}

const withTimeout = (p, ms) => {
  let t;
  return Promise.race([p, new Promise((_, bad) => (t = setTimeout(() => bad(new Error("timeout")), ms)))]).finally(() => clearTimeout(t));
};

/** Drop the annotations of words that are not in the notebook with the wanted statuses. */
async function filterNotebook(lang, segsList, statuses) {
  const words = [];
  const index = new Map();
  for (const segs of segsList)
    for (const s of segs ?? [])
      if (s?.ann) {
        const k = `${s.key ?? ""}\u0000${s.text}`;
        if (!index.has(k)) {
          index.set(k, words.length);
          words.push({ key: s.key ?? "", surface: s.text });
        }
      }
  if (!words.length) return segsList;
  let keep = [];
  if (await moduleOn("vocab")) keep = await hub.callModule("vocab", "notebookMatch", { lang, statuses, words }).catch(() => []);
  return segsList.map((segs) =>
    segs?.map((s) => (s?.ann && !keep[index.get(`${s.key ?? ""}\u0000${s.text}`)] ? { text: s.text } : s)),
  );
}

/**
 * { lang, texts, layers: [{ id, module, method, opts, notebook, statuses }] }
 * → { units: per text mergeLayers() output, partial } — `partial`: a layer is still loading data
 * (e.g. Hán Việt from Mazii); calling again later gives more.
 */
async function run({ lang, texts = [], layers = [] } = {}) {
  let partial = false;
  const results = await Promise.all(
    layers.map(async (l) => {
      let r = null;
      try {
        r = await withTimeout(Promise.resolve(hub.callModule(l.module, l.method, { texts, lang, opts: l.opts ?? {}, filter: l.notebook ? { statuses: l.statuses ?? null } : null })), LAYER_TIMEOUT);
      } catch (e) {
        console.debug(`[Lens Hub/annotate] layer ${l.id}`, e);
        return null;
      }
      if (!r?.segs) return null;
      if (r.partial) partial = true;
      return l.notebook ? filterNotebook(lang, r.segs, l.statuses) : r.segs;
    }),
  );
  return { units: texts.map((t, i) => mergeLayers(t, results.map((segs) => segs?.[i] ?? null))), partial };
}

export default {
  init(h) {
    hub = h;
    runMigration().catch(() => {});
    migrateTabState().catch(() => {});
    chrome.tabs.onUpdated.addListener((tabId, info) => {
      if (info.status === "loading") session.remove(TAB(tabId));
    });
    chrome.tabs.onRemoved.addListener((tabId) => session.remove(TAB(tabId)));
    chrome.contextMenus?.onClicked.addListener(onMenu);
    syncMenus().catch(() => {});
    chrome.tabs.onActivated.addListener(() => refreshMenus().catch(() => {}));
    chrome.windows?.onFocusChanged.addListener(() => refreshMenus().catch(() => {}));
    chrome.tabs.onUpdated.addListener((_id, info, tab) => {
      if (info.url && tab.active) refreshMenus(info.url).catch(() => {});
    });
    chrome.storage.onChanged.addListener((changes, area) => {
      const c = area === "sync" && changes["m:annotate"];
      if (!c) return;
      const en = (v) => v?.enabled !== false;
      (en(c.oldValue) !== en(c.newValue) ? syncMenus() : refreshMenus()).catch(() => {});
    });
    chrome.commands.onCommand.addListener(async (command, tab) => {
      if (command === "toggle-furigana" && tab?.id != null) await toggle(tab.id);
    });
    // Another module's settings changed (a layer owner / vocab switched on or off) → content re-annotates.
    const changed = new Set();
    let timer = 0;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[SAT_REGISTRY]) {
        // a module in a satellite: installed / paired / switched on or off, or its settings changed
        const was = Object.values(changes[SAT_REGISTRY].oldValue ?? {});
        const now = Object.values(changes[SAT_REGISTRY].newValue ?? {});
        for (const id of new Set(now.flatMap((x) => x?.mods ?? Object.keys(x?.modules ?? {})).filter(Boolean)))
          if (JSON.stringify(mirrorOf(id, was)) !== JSON.stringify(mirrorOf(id, now))) changed.add(id);
      } else if (area === "sync") {
        for (const k of Object.keys(changes)) {
          if (!k.startsWith("m:") || k === "m:annotate" || k === "m:core") continue;
          changed.add(k.slice(2));
        }
      }
      if (!changed.size) return;
      clearTimeout(timer);
      timer = setTimeout(() => {
        const modules = [...changed];
        changed.clear();
        hub.broadcast("annotate:layers", { modules }).catch(() => {});
      }, 120);
    });
  },
  handlers: {
    state: (_p, sender) => (sender.tab ? isOn(sender.tab.id, sender.tab.url) : false),
    /** { url, scope: "site"|"page", on } → is the URL excluded now (sender's tab, if any, follows the list). */
    exclude: (p = {}, sender) => setExcluded({ ...p, url: p.url ?? sender?.tab?.url }, sender?.tab?.id),
    /** { url } → { site: [...], page: [...] } entries that exclude it. */
    excludedBy: ({ url } = {}, sender) => hub.getSettings().then((s) => matching(url ?? sender?.tab?.url ?? "", s.exclude)),
    setOn: ({ on }, sender) => setOn(sender.tab.id, !!on),
    toggle: (_p, sender) => toggle(sender.tab.id),
    plan,
    run,
    /** Options preview: same as run, never filtered by the notebook. */
    preview: ({ lang, texts, layers = [] } = {}) => run({ lang, texts, layers: layers.map((l) => ({ ...l, notebook: false })) }),
    /** Tests / maintenance: run the one-time legacy-settings migration now → true when something moved. */
    migrate: () => runMigration(),
  },
};
