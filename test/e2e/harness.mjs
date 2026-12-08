// Shared E2E harness: launches Chromium with the hub (dist/) and the built satellites (dist-sat-<id>/) loaded,
// serves test pages on two origins.
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readdirSync, existsSync, mkdtempSync, mkdirSync, rmSync, readFileSync, cpSync } from "node:fs";
import { listBundles, bundleOfModule } from "../../scripts/bundles.mjs";
import { join, resolve } from "node:path";
import { homedir, tmpdir } from "node:os";

// E2E_PORT lets parallel runs (one per worktree) avoid each other.
export const PORT_A = Number(process.env.E2E_PORT ?? 8731); // http://localhost:PORT_A   (main origin)
export const PORT_B = PORT_A + 1; //                            http://127.0.0.1:PORT_B  (cross origin)

function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const base = join(homedir(), "AppData/Local/ms-playwright");
  const dirs = existsSync(base) ? readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9))) : [];
  for (const d of dirs) {
    for (const sub of ["chrome-win64/chrome.exe", "chrome-win/chrome.exe", "chrome-linux/chrome"]) {
      const p = join(base, d, sub);
      if (existsSync(p)) return p;
    }
  }
  throw new Error("Chromium not found; set CHROMIUM=/path/to/chrome");
}

/**
 * h.route(path, html | (url, req) => html | { status?, type?, body })   register a page / mock API on both origins
 * h.body(req)                            request body as a string (POST mocks)
 * h.urlA(path) / h.urlB(path)            absolute URLs
 * h.ctx, h.sw, h.extId                   Playwright context, the hub's service worker and extension id (null without hub)
 * h.sats                                 { <module id>: { sw, extId } } satellites loaded (built dist-sat-<id>/)
 * h.swOf(mod), h.extIdOf(mod)            service worker / extension id that owns a module (its satellite, else the hub)
 * h.optionsUrl(mod)                      the options page of a module (hub page #mod, or the satellite's own page)
 * h.check(name, ok, detail)              record a result
 * h.popupText(frame)                     innerText of the lookup popup in a frame (or null)
 */
/**
 * @param {object} [o]
 * @param {boolean} [o.headed]
 * @param {boolean} [o.hub=true]     load the hub (false: satellites alone)
 * @param {string[]} [o.sats]        satellites to load (default: env E2E_SATS "a,b" | "none", else every built one)
 * @param {boolean} [o.pair=true]    wait until every satellite has paired itself with the hub (first hello, TOFU)
 * @param {boolean} [o.extraHub]     also load a copy of the hub (another extension ID): h.hubs = [{ sw, extId }, …]
 * @param {boolean} [o.deferHub]     start without the hub; h.installHub() installs it later (into open tabs)
 */
export async function createHarness({ headed = false, hub = true, sats, pair = true, extraHub = false, deferHub = false } = {}) {
  const routes = new Map();
  const handler = async (req, res) => {
    const url = new URL(req.url, "http://x");
    const r = routes.get(url.pathname);
    if (!r) {
      res.statusCode = 404;
      return res.end("not found");
    }
    // a route function gets (url, req) and may be async; it returns html, or { status?, type?, body } (mock APIs)
    const out = typeof r === "function" ? await r(url, req) : r;
    const o = out && typeof out === "object" && !Buffer.isBuffer(out) ? out : { body: out };
    res.statusCode = o.status ?? 200;
    res.setHeader("content-type", o.type ?? "text/html; charset=utf-8");
    res.end(o.body ?? "");
  };
  const servers = await Promise.all(
    [PORT_A, PORT_B].map((p) => new Promise((ok) => {
      const s = createServer(handler);
      s.listen(p, "127.0.0.1", () => ok(s));
    })),
  );

  const dist = resolve(process.env.HUB_OUT || "dist"); // same env as scripts/build.mjs
  // satellites are bundles (packages/sat-<bundle>, one extension hosting one or more modules); `sats` / E2E_SATS may
  // name bundles or module ids
  const bundles = listBundles();
  const bOf = bundleOfModule(bundles);
  const envSats = process.env.E2E_SATS === "none" ? [] : process.env.E2E_SATS?.split(",").map((s) => s.trim()).filter(Boolean);
  const wanted = sats ?? envSats ?? bundles.map((b) => b.id);
  const satList = [...new Set(wanted.map((n) => (bundles.some((b) => b.id === n) ? n : bOf[n]?.id)).filter(Boolean))].filter((id) =>
    existsSync(`${dist}-sat-${id}/manifest.json`),
  );
  const satDirs = Object.fromEntries(satList.map((id) => [id, `${dist}-sat-${id}`]));
  const satExt = Object.fromEntries(satList.map((id) => [id, bundles.find((b) => b.id === id).extId]));
  // E2E_TMP = folder for the temporary Chrome profile (e.g. another drive when C: is short of space)
  const tmpBase = process.env.E2E_TMP || tmpdir();
  mkdirSync(tmpBase, { recursive: true });
  const profile = mkdtempSync(join(tmpBase, "lens-hub-e2e-")); // removed again in close()
  const hub2 = extraHub && hub ? join(profile, "hub2") : null; // same build, other folder → other extension ID
  if (hub2) cpSync(dist, hub2, { recursive: true });
  const atStart = hub && !deferHub;
  const load = [...(atStart ? [dist] : []), ...(hub2 ? [hub2] : []), ...Object.values(satDirs)].join(",");
  const ctx = await chromium.launchPersistentContext(profile, {
    executablePath: findChromium(),
    headless: false,
    viewport: { width: 1280, height: 800 },
    // extensions stay enabled (Playwright passes --disable-extensions by default) so CDP Extensions.loadUnpacked can
    // install / update one while tabs are open (h.installHub, h.reloadExtension)
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [...(headed ? [] : ["--headless=new"]), "--enable-unsafe-extension-debugging", ...(load ? [`--load-extension=${load}`] : [])],
  });
  const hostOf = (w) => new URL(w.url()).host;
  const satIds = new Set(Object.values(satExt));
  // Chromium may run service workers of its own component extensions too (no chrome.storage there): a hub is a
  // worker of an extension named "Lens Hub" that is none of the satellites. Wait for every expected one.
  const isHub = async (w) =>
    !satIds.has(hostOf(w)) && (await w.evaluate(() => !!chrome.storage && chrome.runtime.getManifest().name === "Lens Hub").catch(() => false));
  const wantHubs = (atStart ? 1 : 0) + (hub2 ? 1 : 0);
  let hubWorkers = [];
  for (let i = 0; ; i++) {
    hubWorkers = [];
    for (const w of ctx.serviceWorkers()) if (await isHub(w)) hubWorkers.push(w);
    const satsUp = [...satIds].every((id) => ctx.serviceWorkers().some((w) => hostOf(w) === id));
    if (hubWorkers.length >= wantHubs && satsUp) break;
    if (i > 150) throw new Error(`extensions did not start: ${hubWorkers.length}/${wantHubs} hubs, satellites ${satsUp ? "up" : "missing"}`);
    await ctx.waitForEvent("serviceworker", { timeout: 200 }).catch(() => {});
  }
  const hubs = hubWorkers.map((w) => ({ sw: w, extId: hostOf(w) }));
  let sw = hubs[0]?.sw ?? null;
  let extId = sw ? hostOf(sw) : null;
  // one object per bundle, reachable by each of its module ids (h.sats.mazii === h.sats.review)
  const satsLoaded = {};
  for (const id of satList) {
    const s = { bundle: id, extId: satExt[id], sw: ctx.serviceWorkers().find((w) => hostOf(w) === satExt[id]) };
    for (const m of bundles.find((b) => b.id === id).modules) satsLoaded[m] = s;
  }
  await new Promise((r) => setTimeout(r, 500));
  for (const p of ctx.pages()) if (p.url().startsWith("chrome-extension://")) await p.close();
  if (atStart && pair && !hub2) {
    // nothing to click: the hub greets on start and a satellite pairs itself with the first hub (TOFU)
    for (let i = 0; i < 150 && satList.length; i++) {
      // the hub's worker may be restarting at this moment: take a fresh handle, retry on a failed evaluate
      const w = ctx.serviceWorkers().find((x) => hostOf(x) === extId) ?? sw;
      const reg = await w.evaluate(async () => (await chrome.storage?.local.get("core:satellites"))?.["core:satellites"] ?? {}).catch(() => ({}));
      if (Object.values(satExt).every((x) => reg[x]?.paired)) {
        sw = w;
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  const swOf = (mod) => satsLoaded[mod]?.sw ?? api.sw;
  const extIdOf = (mod) => satsLoaded[mod]?.extId ?? api.extId;

  // CDP Extensions.loadUnpacked: installs a folder, or updates (reloads) the extension already loaded from it —
  // onInstalled fires with "install" / "update" like for a real install or update.
  let cdp = null;
  const loadUnpacked = async (path) => {
    cdp ??= await ctx.browser().newBrowserCDPSession();
    return (await cdp.send("Extensions.loadUnpacked", { path })).id;
  };
  const freshWorker = async (id, old) => {
    for (let i = 0; i < 200; i++) {
      const w = ctx.serviceWorkers().find((x) => hostOf(x) === id && x !== old);
      if (w && (await w.evaluate(() => !!chrome.runtime?.id).catch(() => false))) return w;
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`no service worker for ${id}`);
  };

  /** Install the hub now (deferHub): open tabs get its content script without F5. */
  async function installHub() {
    const id = await loadUnpacked(dist);
    api.sw = sw = await freshWorker(id, null);
    api.extId = extId = id;
    return api.sw;
  }

  /** Update (reload) one extension from its folder; returns its new worker. */
  async function reloadExtension(id) {
    const old = ctx.serviceWorkers().find((w) => hostOf(w) === id);
    const path = id === api.extId ? dist : satDirs[Object.keys(satExt).find((k) => satExt[k] === id)];
    await loadUnpacked(path);
    const w = await freshWorker(id, old);
    if (id === api.extId) api.sw = sw = w;
    for (const s of new Set(Object.values(satsLoaded))) if (s.extId === id) s.sw = w;
    await new Promise((r) => setTimeout(r, 300));
    return w;
  }

  const results = [];
  const api = {
    ctx,
    sw,
    extId,
    hubs,
    reloadExtension,
    installHub,
    sats: satsLoaded,
    swOf,
    extIdOf,
    optionsUrl: (mod) => (satsLoaded[mod] ? `chrome-extension://${satsLoaded[mod].extId}/options.html#${mod}` : `chrome-extension://${extId}/options.html#${mod}`),
    results,
    route: (path, html) => routes.set(path, html),
    body: (req) =>
      new Promise((ok, no) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => ok(Buffer.concat(chunks).toString("latin1")));
        req.on("error", no);
      }),
    urlA: (path) => `http://localhost:${PORT_A}${path}`,
    urlB: (path) => `http://127.0.0.1:${PORT_B}${path}`,
    check(name, ok, detail = "") {
      results.push({ name, ok: !!ok });
      console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
    },
    popupText: (frame) =>
      frame.evaluate(() => {
        const box = document.querySelector("lens-hub-popup")?.shadowRoot?.querySelector(".pop");
        return box && !box.hidden ? box.innerText : null;
      }),
    /** Open the floating round menu (top frame) and return the handle of item `<module>:<id>`'s button. */
    async menuButton(page, itemId) {
      await page.evaluate(() => {
        const fab = document.querySelector("lens-hub-fab").shadowRoot.querySelector(".fab");
        if (fab.closest(".wrap").classList.contains("open")) return;
        fab.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1 }));
        fab.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1 }));
      });
      await page.waitForTimeout(250);
      // grouped items live in the module's arc: open the group first
      const found = await page.evaluate((id) => {
        const root = document.querySelector("lens-hub-fab").shadowRoot;
        if (root.querySelector(`[data-id="${id}"] .ib`)) return true;
        const grp = root.querySelector(`.menu [data-group="${id.split(":")[0]}"] .ib`);
        if (!grp) return false;
        if (root.querySelector(".sub")?.dataset.group !== id.split(":")[0] || root.querySelector(".sub").hidden) grp.click();
        return true;
      }, itemId);
      if (found) await page.waitForTimeout(150);
      return page.evaluateHandle(
        (id) => document.querySelector("lens-hub-fab").shadowRoot.querySelector(`[data-id="${id}"] .ib`),
        itemId,
      );
    },
    /** Set a module's settings from the SW that owns it (same storage layout as core/settings.js); no owner → no-op. */
    setSettings: async (id, patch) =>
      swOf(id)?.evaluate(
        async ([k, p]) => {
          const cur = (await chrome.storage.sync.get(k))[k] ?? {};
          await chrome.storage.sync.set({ [k]: { ...cur, ...p } });
        },
        [`m:${id}`, patch],
      ),
    async close() {
      // the browser sometimes never finishes closing (seen on CI): give up after 20 s, but always free the ports
      let t;
      const closed = await Promise.race([ctx.close().then(() => true), new Promise((r) => (t = setTimeout(() => r(false), 20000)))]);
      clearTimeout(t);
      if (!closed) console.log("WARN  browser did not close within 20 s");
      servers.forEach((s) => {
        s.closeAllConnections?.();
        s.close();
      });
      try {
        rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); // a profile is ~100+ MB
      } catch (e) {
        console.log(`WARN  profile not removed: ${e.message}`);
      }
    },
  };
  return api;
}
