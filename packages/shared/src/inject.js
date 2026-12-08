// Content scripts for tabs that were already open when an extension was installed, updated or reloaded
// (Chrome injects manifest content scripts only into pages loaded afterwards), and the clean-up of the copies
// a previous version left behind (orphans: their `chrome.runtime.id` is gone, their DOM is still in the page).

const STORE = /^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)(\/|$)/i;

/** Pages an extension may script: http(s), not the Web Store. */
export const injectable = (url) => /^https?:\/\//i.test(String(url ?? "")) && !STORE.test(String(url));

/**
 * Run `files` in every eligible open tab. Pages that refuse (error pages, policy-blocked hosts, discarded tabs)
 * are skipped. Returns the number of tabs injected.
 */
export async function injectIntoOpenTabs(chrome, { files, allFrames = false }) {
  if (!chrome.scripting?.executeScript) return 0;
  const tabs = await chrome.tabs.query({});
  let n = 0;
  await Promise.all(
    tabs.map(async (t) => {
      if (t.discarded || !injectable(t.url)) return;
      try {
        await chrome.scripting.executeScript({ target: { tabId: t.id, allFrames }, files });
        n++;
      } catch {
        /* the page refused: skip it */
      }
    }),
  );
  return n;
}

/** Is this content script's extension still there? false = an orphan of a reloaded / updated / removed version. */
export function contextAlive(c = globalThis.chrome) {
  try {
    return !!c?.runtime?.id;
  } catch {
    return false;
  }
}

/**
 * Double-init guard that survives an extension reload: `key` on globalThis holds the running instance; a new copy
 * starts only when there is none or the existing one is an orphan (it is torn down first).
 * Returns the new instance { alive, teardown, onTeardown(fn) } or null when a live copy already runs.
 */
export function claimInstance(key, c = globalThis.chrome) {
  const cur = globalThis[key];
  if (cur && typeof cur === "object" && cur.alive?.()) return null;
  if (cur && typeof cur === "object") {
    try {
      cur.teardown?.();
    } catch {
      /* already half gone */
    }
  }
  const downs = [];
  let gone = false;
  const inst = {
    alive: () => !gone && contextAlive(c),
    onTeardown: (fn) => downs.push(fn),
    teardown() {
      if (gone) return;
      gone = true;
      for (const fn of downs.splice(0).reverse()) {
        try {
          fn();
        } catch {
          /* best effort */
        }
      }
    },
  };
  globalThis[key] = inst;
  return inst;
}

const ownId = (c) => {
  try {
    return c?.runtime?.id ?? "";
  } catch {
    return "";
  }
};

/** Create a UI host stamped with this extension's ID, so a later copy of the same extension can find its leftovers. */
export function ownedHost(tag, doc = globalThis.document, c = globalThis.chrome) {
  const el = doc.createElement(tag);
  el.setAttribute("data-lh-owner", ownId(c));
  return el;
}

/**
 * Remove UI hosts a previous copy of this extension left in this document. Hosts of another live extension using
 * the same tags (a second hub install) stay; unstamped hosts come from a version before the stamp and go.
 */
export function removeStaleHosts(tags, doc = globalThis.document, c = globalThis.chrome) {
  const me = ownId(c);
  let n = 0;
  for (const tag of tags) {
    for (const el of doc?.querySelectorAll?.(tag) ?? []) {
      const owner = el.getAttribute?.("data-lh-owner");
      if (owner && owner !== me) continue;
      el.remove();
      n++;
    }
  }
  return n;
}

/**
 * Watch for this copy becoming an orphan (the extension was reloaded / updated / removed): checked on user
 * activity and when the tab becomes visible, cheap (no timer). Calls inst.teardown() once.
 */
export function watchOrphan(inst, c = globalThis.chrome, win = globalThis) {
  const check = () => {
    if (!contextAlive(c)) {
      for (const [ev, fn] of events) win.removeEventListener?.(ev, fn, true);
      inst.teardown();
    }
  };
  const events = ["pointerdown", "keydown", "focus", "visibilitychange"].map((ev) => [ev, check]);
  for (const [ev, fn] of events) win.addEventListener?.(ev, fn, true);
  return check;
}
