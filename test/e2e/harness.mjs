// Shared E2E harness: launches Chromium with dist/ loaded, serves test pages on two origins.
import { chromium } from "playwright-core";
import { createServer } from "node:http";
import { readdirSync, existsSync, mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir, tmpdir } from "node:os";

// E2E_PORT lets parallel runs (one per worktree) avoid each other.
export const PORT_A = Number(process.env.E2E_PORT ?? 8731); // http://localhost:PORT_A   (main origin)
export const PORT_B = PORT_A + 1; //                            http://127.0.0.1:PORT_B  (cross origin)

function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const base = join(homedir(), "AppData/Local/ms-playwright");
  const dirs = existsSync(base) ? readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse() : [];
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
 * h.ctx, h.sw, h.extId                   Playwright context, service worker, extension id
 * h.check(name, ok, detail)              record a result
 * h.popupText(frame)                     innerText of the lookup popup in a frame (or null)
 */
export async function createHarness({ headed = false } = {}) {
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
  // E2E_TMP = folder for the temporary Chrome profile (e.g. another drive when C: is short of space)
  const tmpBase = process.env.E2E_TMP || tmpdir();
  mkdirSync(tmpBase, { recursive: true });
  const profile = mkdtempSync(join(tmpBase, "lens-hub-e2e-")); // removed again in close()
  const ctx = await chromium.launchPersistentContext(profile, {
    executablePath: findChromium(),
    headless: false,
    viewport: { width: 1280, height: 800 },
    args: [...(headed ? [] : ["--headless=new"]), `--disable-extensions-except=${dist}`, `--load-extension=${dist}`],
  });
  let [sw] = ctx.serviceWorkers();
  sw ??= await ctx.waitForEvent("serviceworker");
  const extId = new URL(sw.url()).host;
  await new Promise((r) => setTimeout(r, 500));
  for (const p of ctx.pages()) if (p.url().startsWith("chrome-extension://")) await p.close();

  const results = [];
  return {
    ctx,
    sw,
    extId,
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
    /** Set a module's settings from the SW (same storage layout as src/core/settings.js). */
    setSettings: (id, patch) =>
      sw.evaluate(
        async ([k, p]) => {
          const cur = (await chrome.storage.sync.get(k))[k] ?? {};
          await chrome.storage.sync.set({ [k]: { ...cur, ...p } });
        },
        [`m:${id}`, patch],
      ),
    async close() {
      await ctx.close();
      servers.forEach((s) => s.close());
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); // a profile is ~100+ MB
    },
  };
}
