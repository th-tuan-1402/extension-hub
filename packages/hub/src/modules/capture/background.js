// Service-worker side of capture: drives the page (prepare / scroll / finish in the top frame),
// takes frames with captureVisibleTab (≤ 2 calls/s), stitches them on OffscreenCanvas, saves the
// result to the store (through the offscreen page — the SW can't message itself) and runs the
// after-capture action (editor / download / copy).
import { planCapture, frameDraws, partHeight, pickScrollFrame } from "./plan.js";
import { buildFilename } from "./filename.js";
import { exportPdf, exportClipboard, blobToDataUrl, dataUrlToBlob, loadBase } from "./export.js";
import { emptyDoc } from "./render.js";

const EDITOR = "modules/capture/editor.html";
const MIN_GAP = 520; // ms between captureVisibleTab calls (Chrome allows 2 per second)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let hub = null;
let lastShot = 0;
let running = false;
const probes = new Map(); // token → frame reports

const store = (method, payload) => hub.offscreen("store", { method, payload });

async function shoot(windowId) {
  for (let attempt = 0; ; attempt++) {
    const wait = lastShot + MIN_GAP - Date.now();
    if (wait > 0) await sleep(wait);
    lastShot = Date.now();
    try {
      return await chrome.tabs.captureVisibleTab(windowId, { format: "png" });
    } catch (e) {
      if (/MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND|quota/i.test(e?.message) && attempt < 5) {
        await sleep(700);
        continue;
      }
      throw e;
    }
  }
}

async function explain(e, tab) {
  const msg = String(e?.message ?? e);
  if (tab?.url?.startsWith("file:") && !(await chrome.extension.isAllowedFileSchemeAccess())) {
    return "Không chụp được file cục bộ: bật “Cho phép truy cập URL tệp” cho Lens Hub trong chrome://extensions.";
  }
  if (/cannot be scripted|cannot access|chrome:\/\/|permission|activeTab/i.test(msg)) return `Chrome không cho chụp trang này. (${msg})`;
  return `Chụp lỗi: ${msg}`;
}

async function badge(tabId, text, color = "#4c8bf5") {
  try {
    await chrome.action.setBadgeBackgroundColor({ tabId, color });
    await chrome.action.setBadgeText({ tabId, text });
  } catch {}
}

const bitmapOf = async (dataUrl) => createImageBitmap(dataUrlToBlob(dataUrl));

async function encode(canvas, s) {
  const type = s.format === "jpg" ? "image/jpeg" : "image/png";
  return canvas.convertToBlob({ type, quality: (s.quality ?? 92) / 100 });
}

async function thumbOf(canvas) {
  const k = Math.min(1, 320 / canvas.width);
  const w = Math.max(1, Math.round(canvas.width * k));
  const h = Math.max(1, Math.min(400, Math.round(canvas.height * k)));
  const t = new OffscreenCanvas(w, h);
  const g = t.getContext("2d");
  g.fillStyle = "#fff";
  g.fillRect(0, 0, w, h);
  g.drawImage(canvas, 0, 0, w / k, h / k, 0, 0, w, h);
  return blobToDataUrl(await t.convertToBlob({ type: "image/jpeg", quality: 0.72 }));
}

/** Ask every frame for its scroll extent + child iframes. → [{ frameId, top, url, vw, vh, hidden, frames }] */
async function probeFrames(tabId) {
  const token = crypto.randomUUID();
  probes.set(token, []);
  hub.sendTab(tabId, "probe", { token }).catch(() => {});
  await sleep(400);
  const out = probes.get(token);
  probes.delete(token);
  return out;
}

/** Scroll + stitch. Returns { blobs: [Blob], heights, outW, scale, thumb }. */
async function stitch(tab, info, s) {
  const send = (m, p) => hub.sendTab(tab.id, m, p, info.frameId ?? 0);
  if (info.kind === "visible") {
    const bmp = await bitmapOf(await shoot(tab.windowId));
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    c.getContext("2d").drawImage(bmp, 0, 0);
    bmp.close();
    return { blobs: [await encode(c, s)], heights: [c.height], outW: c.width, scale: c.width / info.innerWidth, thumb: await thumbOf(c) };
  }

  let args = { region: info.region, view: info.view, maxScroll: info.maxScroll, cur: info.cur };
  let positions = planCapture({ ...args, scale: info.dpr ?? 1 }).positions;
  let plan = null;
  let scale = 1;
  let canvases = [];
  const blobs = [];
  const heights = [];
  let thumb = null;
  let doneParts = 0;
  const finalize = async (upTo) => {
    while (doneParts < plan.parts.length && (upTo == null || info.region.y + plan.parts[doneParts].y1 <= upTo)) {
      const c = canvases[doneParts];
      if (doneParts === 0) thumb = await thumbOf(c);
      blobs.push(await encode(c, s));
      heights.push(c.height);
      canvases[doneParts] = null; // free memory as we go
      doneParts++;
    }
  };

  for (let i = 0; i < positions.length; i++) {
    const n = positions.length;
    const phase = n === 1 ? "only" : i === 0 ? "first" : i === n - 1 ? "last" : "mid";
    const at = await send("scroll", { x: positions[i].x, y: positions[i].y, phase, expectH: info.grow ? args.region.y + args.region.h : 0 });
    const bmp = await bitmapOf(await shoot(tab.windowId));
    if (i === 0) {
      scale = bmp.width / info.innerWidth;
      plan = planCapture({ ...args, scale });
      canvases = plan.parts.map((p) => new OffscreenCanvas(plan.outW, partHeight(p, scale)));
    }
    const draws = frameDraws({ region: plan.region, view: info.view, origin: info.origin, scale, parts: plan.parts, sx: at.x, sy: at.y, imgW: bmp.width, imgH: bmp.height });
    for (const d of draws) canvases[d.part]?.getContext("2d").drawImage(bmp, d.sx, d.sy, d.w, d.h, d.dx, d.dy, d.w, d.h);
    bmp.close();
    // page grew while scrolling (lazy / infinite loading) → extend the plan, up to maxHeight
    const grown = info.grow ? Math.min(at.extent ?? 0, info.maxHeight ?? Infinity) : 0;
    if (grown > args.region.y + args.region.h + 1) {
      const next = growPlan({ args, plan, positions, i, extent: at.extent, h: grown, scale, canvases, doneParts });
      ({ args, plan, positions, canvases } = next);
    }
    badge(tab.id, `${Math.round(((i + 1) / positions.length) * 100)}%`);
    const rowEnds = i === positions.length - 1 || positions[i + 1].y !== positions[i].y;
    if (rowEnds && i < positions.length - 1) await finalize(at.y + info.view.h);
  }
  await finalize(null);
  return { blobs, heights, outW: plan.outW, scale, thumb };
}

/**
 * Re-plan after the content got taller: positions already taken stay, later ones follow the new plan; the
 * last unfinished part's canvas grows (old pixels copied), new parts get fresh canvases.
 */
function growPlan({ args, plan, positions, i, extent, h, scale, canvases, doneParts }) {
  const nargs = { ...args, region: { ...args.region, h: h - args.region.y }, maxScroll: { ...args.maxScroll, y: Math.max(0, extent - args.view.h) } };
  const np = planCapture({ ...nargs, scale });
  const cur = positions[i];
  const rest = np.positions.filter((p) => p.y > cur.y || (p.y === cur.y && p.x > cur.x));
  const nc = np.parts.map((p, k) => {
    if (k < doneParts) return null;
    const old = canvases[k];
    const ph = partHeight(p, scale);
    if (old && old.height === ph) return old;
    const c = new OffscreenCanvas(np.outW, ph);
    if (old) c.getContext("2d").drawImage(old, 0, 0);
    return c;
  });
  return { args: nargs, plan: np, positions: [...positions.slice(0, i + 1), ...rest], canvases: nc };
}

async function prune(keep) {
  const all = await store("list", { collection: "capture.history" });
  if (all.length <= keep) return;
  all.sort((a, b) => b.createdAt - a.createdAt);
  for (const r of all.slice(Math.max(0, keep))) await removeCapture(r.id);
}

async function removeCapture(id) {
  for (const im of await store("list", { collection: "capture.images", key: id })) await store("remove", { collection: "capture.images", id: im.id });
  await store("remove", { collection: "capture.history", id });
}

async function download(blob, filename, s) {
  const dataUrl = await blobToDataUrl(blob);
  const url = await hub.offscreen("blobUrl", { dataUrl }); // data: URLs over 2 MB can't be downloaded
  return chrome.downloads.download({ url, filename, saveAs: !!s.saveAs, conflictAction: "uniquify" });
}

async function capture({ mode = "full", rect = null } = {}, sender) {
  const tab = sender?.tab;
  if (!tab) throw new Error("capture: no tab");
  if (running) throw new Error("Đang chụp, đợi xong đã…");
  running = true;
  // captureVisibleTab grabs the window's ACTIVE tab — make sure that's the one asking
  try {
    const cur = await chrome.tabs.get(tab.id);
    if (!cur.active) {
      await chrome.tabs.update(tab.id, { active: true });
      await sleep(250);
    }
  } catch {}
  const s = await hub.getSettings();
  const send = (m, p) => hub.sendTab(tab.id, m, p, 0);
  let shot;
  let info;
  let frame = null;
  const opts = { hideFixed: s.hideFixed, advScroll: s.advScroll, maxHeight: s.maxHeight, delay: s.delay };
  try {
    // the page's content may scroll inside an iframe (viewers, embedded docs) → scroll that frame instead
    if (mode === "full" && s.advScroll !== false) frame = pickScrollFrame(await probeFrames(tab.id));
    if (frame) {
      const host = await send("prepare", { mode: "host" });
      if (!host) throw new Error("trang chưa sẵn sàng");
      const sub = await hub.sendTab(tab.id, "prepare", { mode, ...opts }, frame.frameId);
      if (!sub) throw new Error("khung trang chưa sẵn sàng");
      const origin = { x: frame.x + sub.origin.x, y: frame.y + sub.origin.y };
      const view = { w: Math.max(1, Math.min(sub.view.w, frame.clip.x1 - origin.x)), h: Math.max(1, Math.min(sub.view.h, frame.clip.y1 - origin.y)) };
      info = { ...sub, innerWidth: host.innerWidth, dpr: host.dpr, url: host.url, title: host.title, origin, view, frameId: frame.frameId };
    } else {
      info = await send("prepare", { mode, rect, ...opts });
    }
    if (!info) throw new Error("trang chưa sẵn sàng");
    shot = await stitch(tab, info, s);
  } catch (e) {
    badge(tab.id, "!", "#d93025");
    setTimeout(() => badge(tab.id, ""), 4000);
    throw new Error(await explain(e, tab));
  } finally {
    if (frame) await hub.sendTab(tab.id, "finish", undefined, frame.frameId).catch(() => {});
    await send("finish").catch(() => {});
    running = false;
  }
  badge(tab.id, "");

  // ---- save to history (store, never synced) ----
  const id = crypto.randomUUID();
  const createdAt = Date.now();
  const record = {
    id,
    title: info.title || tab.title || "",
    url: info.url || tab.url || "",
    mode,
    createdAt,
    width: shot.outW,
    height: shot.heights.reduce((a, b) => a + b, 0),
    scale: shot.scale,
    format: s.format === "jpg" ? "jpg" : "png",
    parts: shot.blobs.length,
    thumb: shot.thumb,
    doc: null,
    syncExclude: true,
  };
  const dataUrls = [];
  for (let i = 0; i < shot.blobs.length; i++) {
    const dataUrl = await blobToDataUrl(shot.blobs[i]);
    dataUrls.push(dataUrl);
    await store("put", {
      collection: "capture.images",
      record: { id: `${id}:${i}`, key: id, index: i, dataUrl, h: shot.heights[i], links: i === 0 ? info.links ?? [] : undefined, syncExclude: true },
    });
  }
  await store("put", { collection: "capture.history", record });
  await prune(Math.max(1, Number(s.historySize) || 50)).catch(() => {});

  // ---- after-capture action ----
  const fname = (ext, part = 0, parts = 1) =>
    buildFilename(s.filename, { url: record.url, title: record.title, date: new Date(createdAt), mode }, ext, { dir: s.dir, part, parts });
  if (s.after === "download") {
    for (let i = 0; i < shot.blobs.length; i++) await download(shot.blobs[i], fname(record.format, i, shot.blobs.length), s);
    return { id, message: "Đã tải ảnh về" };
  }
  if (s.after === "pdf") {
    const base = await loadBase(record, dataUrls.map((dataUrl, index) => ({ dataUrl, index })));
    const pdf = await exportPdf(emptyDoc(), base, { paper: s.pdfPaper, smart: s.pdfSmart, stamp: s.pdfStamp, links: s.pdfLinks ? info.links : [], quality: s.quality, title: record.title });
    await download(pdf, fname("pdf"), s);
    return { id, message: "Đã tải PDF về" };
  }
  if (s.after === "copy") {
    try {
      let blob = shot.blobs[0];
      if (shot.blobs.length > 1 || record.format !== "png" || (s.fitCopies && record.width * record.height > 25_000_000)) {
        const base = await loadBase(record, dataUrls.map((dataUrl, index) => ({ dataUrl, index })));
        blob = await exportClipboard(emptyDoc(), base, { fit: s.fitCopies });
      }
      await send("copy", { dataUrl: await blobToDataUrl(blob) });
      return { id, message: "Đã chép ảnh vào clipboard" };
    } catch (e) {
      await openEditor(id, tab);
      return { id, message: `Không chép được (${e.message}) — đã mở trình chỉnh sửa` };
    }
  }
  await openEditor(id, tab);
  return { id };
}

function openEditor(id, tab) {
  return chrome.tabs.create({
    url: chrome.runtime.getURL(`${EDITOR}?id=${encodeURIComponent(id)}`),
    ...(tab ? { index: tab.index + 1, openerTabId: tab.id, windowId: tab.windowId } : {}),
  });
}

export default {
  init(h) {
    hub = h;
  },
  handlers: {
    capture,
    /** A frame's answer to "probe" (every frame reports through here). */
    frameInfo: (p, sender) => {
      probes.get(p?.token)?.push({ ...p, frameId: sender?.frameId ?? -1 });
      return true;
    },
    /** Shortcut pressed inside an iframe → run the flow in the top frame. */
    start: ({ mode }, sender) => hub.sendTab(sender.tab.id, "start", { mode }, 0),
    openHistory: (_, sender) =>
      chrome.tabs.create({ url: chrome.runtime.getURL(`${EDITOR}?view=history`), ...(sender?.tab ? { index: sender.tab.index + 1 } : {}) }).then(() => true),
    openEditor: ({ id }, sender) => openEditor(id, sender?.tab).then(() => true),
    remove: ({ id }) => removeCapture(id).then(() => true),
    prune: ({ keep }) => prune(keep).then(() => true),
  },
};
