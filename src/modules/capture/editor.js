// Editor + history page (modules/capture/editor.html).
//   ?id=<capture id>  → editor: crop, annotate, frame, undo/redo, zoom, export PNG / JPG / PDF / clipboard
//   ?view=history     → captures kept on this device (store `capture.history`), open / download / delete
// Bundled by build.mjs (esbuild) into dist/modules/capture/editor.js.
import { call } from "../../core/rpc.js";
import { h } from "../../core/dom.js";
import meta from "./meta.js";
import { emptyDoc, layout, paint, drawOp, drawBase, opBounds, hitTest, moveOp } from "./render.js";
import { exportImages, exportPdf, exportClipboard, loadBase } from "./export.js";
import { buildFilename } from "./filename.js";
import { PAPER_CHOICES } from "./plan.js";

const params = new URLSearchParams(location.search);
const store = (m, p) => call("store", m, p);
const app = document.getElementById("app");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function settings() {
  const k = "m:capture";
  const r = await chrome.storage.sync.get(k);
  return { ...meta.defaults, ...r[k] };
}

let toastTimer = 0;
function toast(text, err = false) {
  document.querySelector(".toast")?.remove();
  const t = h("div", { class: `toast${err ? " err" : ""}`, role: "status" }, text);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), err ? 6000 : 2200);
}

async function loadCapture(id) {
  const rec = await store("get", { collection: "capture.history", id });
  if (!rec) return null;
  const images = await store("list", { collection: "capture.images", key: id });
  if (!images.length) return null;
  return { rec, images, base: await loadBase(rec, images), links: images.find((i) => i.index === 0)?.links ?? [] };
}

async function removeCapture(id) {
  for (const im of await store("list", { collection: "capture.images", key: id })) await store("remove", { collection: "capture.images", id: im.id });
  await store("remove", { collection: "capture.history", id });
}

async function download(blob, filename, s) {
  const url = URL.createObjectURL(blob);
  try {
    return await chrome.downloads.download({ url, filename, saveAs: !!s.saveAs, conflictAction: "uniquify" });
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}

/** Export one capture (editor or history list). kind: png | jpg | pdf | copy. */
async function exportCapture(kind, { rec, base, doc, links, cache, paper }) {
  const s = await settings();
  const name = (ext, part, parts) =>
    buildFilename(s.filename, { url: rec.url, title: rec.title, date: new Date(rec.createdAt), mode: rec.mode }, ext, { dir: s.dir, part, parts });
  if (kind === "png" || kind === "jpg") {
    const blobs = await exportImages(doc, base, { format: kind, quality: s.quality, cache });
    for (let i = 0; i < blobs.length; i++) await download(blobs[i], name(kind, i, blobs.length), s);
    return blobs;
  }
  if (kind === "pdf") {
    const blob = await exportPdf(doc, base, { paper: paper ?? s.pdfPaper, smart: s.pdfSmart, stamp: s.pdfStamp, links: s.pdfLinks ? links : [], quality: s.quality, title: rec.title, cache });
    await download(blob, name("pdf"), s);
    return [blob];
  }
  if (kind === "copy") {
    const blob = await exportClipboard(doc, base, { fit: s.fitCopies, cache });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
    return [blob];
  }
  throw new Error(`unknown export ${kind}`);
}

// =====================================================================================
// Editor
// =====================================================================================

// [id, glyph, tooltip, key, label under the glyph]
const TOOLS = [
  ["select", "↖", "Chọn, di chuyển, kéo đầu mút; Delete xoá, Ctrl+D nhân bản, [ ] đổi lớp", "V", "Chọn"],
  ["crop", "⌗", "Cắt ảnh (Enter áp dụng)", "C", "Cắt"],
  ["arrow", "➚", "Mũi tên (Shift: góc 45°)", "A", "Mũi tên"],
  ["line", "╱", "Đường thẳng (Shift: góc 45°)", "L", "Đường"],
  ["rect", "▭", "Hình chữ nhật (Shift: vuông)", "R", "Chữ nhật"],
  ["ellipse", "◯", "Hình elip (Shift: tròn)", "E", "Elip"],
  ["pen", "✎", "Bút vẽ tự do", "P", "Bút"],
  ["marker", "▮", "Bút dạ quang", "H", "Dạ quang"],
  ["text", "T", "Chữ (bấm chữ có sẵn để sửa)", "T", "Chữ"],
  ["step", "①", "Đánh số thứ tự", "N", "Số"],
  ["emoji", "☺", "Emoji", "J", "Emoji"],
  ["blur", "◌", "Làm mờ", "B", "Làm mờ"],
  ["pixelate", "▦", "Khảm (pixel)", "X", "Khảm"],
  ["spotlight", "◎", "Tiêu điểm (làm tối xung quanh)", "S", "Tiêu điểm"],
];
const COLORS = ["#e5483c", "#f59e0b", "#facc15", "#22c55e", "#3b82f6", "#a855f7", "#111111", "#ffffff"];
const EMOJIS = "👍 👎 👉 👈 👆 👇 ✅ ❌ ⚠️ ❗ ❓ 💡 ⭐ 🔥 🎯 📌 📍 🔍 💬 📝 ✏️ 🔒 🔑 ⏰ 😀 😂 😍 🤔 😮 😢 😡 🙏 👏 💯 ❤️ 🎉 🚀 ⬆️ ➡️ ⬇️".split(" ");
const TWO_POINT = new Set(["arrow", "line", "rect", "ellipse", "blur", "pixelate", "spotlight"]);
const STYLE_KEY = "lens-hub.capture.style";

async function editor(id) {
  app.append(h("p", { class: "empty" }, "Đang mở ảnh…"));
  const loaded = await loadCapture(id).catch((e) => (console.warn(e), null));
  app.replaceChildren();
  if (!loaded) {
    app.append(h("div", { class: "hist" }, h("p", { class: "empty" }, "Không tìm thấy ảnh chụp này (có thể đã bị xoá)."), h("p", { style: { textAlign: "center" } }, h("a", { href: "?view=history" }, "Mở lịch sử"))));
    window.__capture = { ready: false };
    return;
  }
  const { rec, base, links } = loaded;
  const s0 = await settings();
  let doc = rec.doc ? { ...emptyDoc(), ...rec.doc, frame: { ...emptyDoc().frame, ...rec.doc.frame } } : emptyDoc();
  const cache = new Map();
  const undo = [];
  const redo = [];
  let tool = "arrow";
  let selId = null;
  let cropDraft = null; // base rect while the crop tool is active
  let drag = null; // in-progress pointer gesture
  let preview = null; // op being drawn
  let editingId = null; // text op under the textarea
  let zoom = 1;
  let fitMode = "width"; // width | all | null
  let nextId = 1;
  let style = { color: COLORS[0], width: 4, size: 22, fill: false, bold: true, italic: false, bg: false, emoji: "👍" };
  try {
    Object.assign(style, JSON.parse(localStorage.getItem(STYLE_KEY) || "{}"));
  } catch {}
  const S = base.scale || 1;
  const newId = () => `o${Date.now().toString(36)}${nextId++}`;
  const snap = () => JSON.stringify({ ops: doc.ops, crop: doc.crop, frame: doc.frame });
  const restoreSnap = (j) => {
    const o = JSON.parse(j);
    doc = { ...doc, ...o };
  };

  // ---------- DOM ----------
  const toolBtns = {};
  const stage = h("div", { class: "stage", tabindex: "-1" });
  const spacer = h("div", { class: "spacer" });
  const canvas = h("canvas");
  spacer.append(canvas);
  stage.append(spacer);
  const g = canvas.getContext("2d");

  const btn = (label, onclick, attrs = {}) => h("button", { class: "btn", onclick, ...attrs }, label);
  const paperSel = h("select", { title: "Khổ giấy PDF", "aria-label": "Khổ giấy PDF" }, ...PAPER_CHOICES.map(([v, l]) => h("option", { value: v, selected: v === s0.pdfPaper }, l)));
  const zoomLbl = h("span", { class: "lbl", style: { minWidth: "44px", textAlign: "center" } });
  const undoBtn = btn("↶", () => doUndo(), { title: "Hoàn tác (Ctrl+Z)", "aria-label": "Hoàn tác" });
  const redoBtn = btn("↷", () => doRedo(), { title: "Làm lại (Ctrl+Y)", "aria-label": "Làm lại" });
  const cropApply = btn("Áp dụng cắt", () => applyCrop(), { class: "btn primary", hidden: true });
  const cropReset = btn("Bỏ cắt", () => change(() => (doc.crop = null)), { hidden: true });

  const top = h(
    "div",
    { class: "top" },
    h("a", { class: "btn", href: "?view=history", title: "Lịch sử ảnh chụp" }, "☰ Lịch sử"),
    h("span", { class: "title", title: rec.title }, rec.title || rec.url || "Ảnh chụp"),
    h("span", { class: "info", "data-cap": "info" }, `${rec.width} × ${rec.height} px`),
    h("span", { class: "grow" }),
    btn("Mở trang gốc", () => chrome.tabs.create({ url: rec.url }), { disabled: !/^https?:|^file:/.test(rec.url) }),
    btn("Chép URL", async () => {
      await navigator.clipboard.writeText(rec.url).then(() => toast("Đã chép URL"), () => toast("Không chép được URL", true));
    }),
    btn("Xoá", async () => {
      if (!confirm("Xoá ảnh chụp này? Không thể hoàn tác.")) return;
      await removeCapture(id);
      location.href = "?view=history";
    }, { class: "btn danger" }),
    h("span", { class: "sep" }),
    btn("Tải PNG", () => run("png"), { class: "btn primary", "data-cap": "png", title: "Ctrl+S" }),
    btn("Tải JPG", () => run("jpg"), { "data-cap": "jpg" }),
    h("span", { class: "group" }, btn("Tải PDF", () => run("pdf"), { "data-cap": "pdf" }), paperSel),
    btn("Chép ảnh", () => run("copy"), { "data-cap": "copy", title: "Chép vào clipboard (Ctrl+Shift+C)" }),
  );

  const colorInput = h("input", { type: "color", value: style.color, title: "Màu khác", oninput: (e) => setStyle({ color: e.target.value }) });
  const swatches = COLORS.map((c) => h("button", { class: "swatch", style: { background: c }, title: c, "aria-label": `Màu ${c}`, onclick: () => setStyle({ color: c }) }));
  const widthIn = h("input", { type: "range", min: "1", max: "24", value: String(style.width), title: "Độ dày nét", oninput: (e) => setStyle({ width: +e.target.value }) });
  const sizeIn = h("input", { type: "number", min: "8", max: "200", value: String(style.size), style: { width: "58px" }, title: "Cỡ chữ", onchange: (e) => setStyle({ size: Math.max(8, Math.min(200, +e.target.value || 22)) }) });
  const toggle = (label, key, title) => {
    const b = h("button", { class: "tool", title, "aria-pressed": String(!!style[key]), onclick: () => setStyle({ [key]: !style[key] }) }, label);
    b.dataset.key = key;
    return b;
  };
  const fillBtn = toggle("■ Tô kín", "fill", "Tô kín hình chữ nhật / elip");
  const boldBtn = toggle(h("b", {}, "B"), "bold", "Chữ đậm");
  const italicBtn = toggle(h("i", {}, "I"), "italic", "Chữ nghiêng");
  const bgBtn = toggle("▣ Nền chữ", "bg", "Chữ trên nền màu");
  const emojiBtn = h("button", { class: "tool", title: "Chọn emoji", onclick: (e) => emojiPop(e.currentTarget) }, h("span", { class: "g" }, style.emoji));
  const frameBtn = h("button", { class: "tool", title: "Viền, bo góc, dải URL / ngày giờ", onclick: (e) => framePop(e.currentTarget) }, "▢ Khung");

  const tools = h(
    "div",
    { class: "tools", role: "toolbar", "aria-label": "Công cụ" },
    ...TOOLS.map(([tid, glyph, label, key, short]) => {
      const b = h("button", { class: "tool", title: `${label} — phím ${key}`, "aria-label": short, "aria-pressed": "false", dataset: { tool: tid }, onclick: () => setTool(tid) }, h("span", { class: "g" }, glyph), h("span", {}, short));
      toolBtns[tid] = b;
      return b;
    }),
    h("span", { class: "sep" }),
    ...swatches,
    colorInput,
    h("span", { class: "lbl" }, "Nét"),
    widthIn,
    fillBtn,
    h("span", { class: "sep" }),
    h("span", { class: "lbl" }, "Chữ"),
    sizeIn,
    boldBtn,
    italicBtn,
    bgBtn,
    emojiBtn,
    h("span", { class: "sep" }),
    frameBtn,
    cropApply,
    cropReset,
    h("span", { class: "sep" }),
    undoBtn,
    redoBtn,
    h("span", { class: "sep" }),
    btn("−", () => setZoom(zoom / 1.25), { title: "Thu nhỏ (Ctrl+−)", "aria-label": "Thu nhỏ" }),
    zoomLbl,
    btn("+", () => setZoom(zoom * 1.25), { title: "Phóng to (Ctrl+=)", "aria-label": "Phóng to" }),
    btn("Vừa rộng", () => fit("width"), { title: "Vừa chiều rộng (Ctrl+0)" }),
    btn("Toàn bộ", () => fit("all"), { title: "Thấy toàn bộ ảnh" }),
    btn("100%", () => setZoom(1 / (devicePixelRatio || 1)), { title: "Kích thước thật trên màn hình" }),
  );

  app.append(h("div", { class: "ed" }, top, tools, stage));
  document.title = `${rec.title || "Ảnh chụp"} — Lens Hub`;

  // ---------- geometry ----------
  const M = 24; // margin around the image in the view
  const viewDoc = () => (tool === "crop" ? { ...doc, crop: null, frame: { ...doc.frame, pad: 0, stamp: "none", radius: 0 } } : doc);
  function view() {
    const L = layout(viewDoc(), base);
    const cw = stage.clientWidth;
    const ch = stage.clientHeight;
    const offX = Math.max(M, (cw - L.outW * zoom) / 2);
    const offY = Math.max(M, (ch - L.outH * zoom) / 2);
    return { L, cw, ch, offX, offY, sx: stage.scrollLeft, sy: stage.scrollTop };
  }
  /** pointer → base px */
  function toBase(e, V = view()) {
    const r = stage.getBoundingClientRect();
    const ox = (e.clientX - r.left + V.sx - V.offX) / zoom;
    const oy = (e.clientY - r.top + V.sy - V.offY) / zoom;
    return { x: ox - V.L.imgX + V.L.src.x, y: oy - V.L.imgY + V.L.src.y };
  }
  /** base px → client px (relative to stage box) */
  function toClient(p, V = view()) {
    return { x: (p.x - V.L.src.x + V.L.imgX) * zoom + V.offX - V.sx, y: (p.y - V.L.src.y + V.L.imgY) * zoom + V.offY - V.sy };
  }

  // ---------- drawing ----------
  let rafPending = false;
  function draw() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      drawNow();
    });
  }
  function drawNow() {
    const V = view();
    const dpr = devicePixelRatio || 1;
    spacer.style.width = `${Math.max(V.cw, V.L.outW * zoom + 2 * M)}px`;
    spacer.style.height = `${Math.max(V.ch, V.L.outH * zoom + 2 * M)}px`;
    if (canvas.width !== Math.round(V.cw * dpr) || canvas.height !== Math.round(V.ch * dpr)) {
      canvas.width = Math.round(V.cw * dpr);
      canvas.height = Math.round(V.ch * dpr);
      canvas.style.width = `${V.cw}px`;
      canvas.style.height = `${V.ch}px`;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, canvas.width, canvas.height);
    const tx = (V.offX - V.sx) * dpr;
    const ty = (V.offY - V.sy) * dpr;
    g.setTransform(zoom * dpr, 0, 0, zoom * dpr, tx, ty);
    g.save();
    g.shadowColor = "rgb(0 0 0 / .25)";
    g.shadowBlur = 12;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, V.L.outW, V.L.outH);
    g.restore();
    g.imageSmoothingQuality = zoom < 1 ? "high" : "low";
    const clip = { x: (V.sx - V.offX) / zoom, y: (V.sy - V.offY) / zoom, w: V.cw / zoom, h: V.ch / zoom };
    const vd = viewDoc();
    const skip = vd.ops.find((o) => o.id === editingId) ?? null;
    paint(g, vd, base, { clip, cache, skip });
    // overlays in base coords
    g.save();
    g.translate(V.L.imgX - V.L.src.x, V.L.imgY - V.L.src.y);
    if (preview) drawOp(g, preview, base, null);
    const px = 1 / zoom;
    if (tool === "crop") {
      const r = cropDraft ?? doc.crop;
      if (r) {
        g.fillStyle = "rgb(0 0 0 / .45)";
        g.beginPath();
        g.rect(0, 0, base.W, base.H);
        g.rect(r.x + r.w, r.y, -r.w, r.h);
        g.fill();
        g.strokeStyle = "#fff";
        g.lineWidth = 1.5 * px;
        g.setLineDash([6 * px, 4 * px]);
        g.strokeRect(r.x, r.y, r.w, r.h);
      }
    }
    const sel = doc.ops.find((o) => o.id === selId);
    if (sel && tool === "select") {
      const b = opBounds(sel);
      g.strokeStyle = "#1f6fd1";
      g.lineWidth = 1.5 * px;
      g.setLineDash([5 * px, 4 * px]);
      g.strokeRect(b.x - 4 * px, b.y - 4 * px, b.w + 8 * px, b.h + 8 * px);
      g.setLineDash([]);
      if (sel.a) {
        for (const p of [sel.a, sel.b]) {
          g.fillStyle = "#fff";
          g.fillRect(p.x - 5 * px, p.y - 5 * px, 10 * px, 10 * px);
          g.strokeRect(p.x - 5 * px, p.y - 5 * px, 10 * px, 10 * px);
        }
      }
    }
    g.restore();
    zoomLbl.textContent = `${Math.round(zoom * 100)}%`;
    undoBtn.disabled = !undo.length;
    redoBtn.disabled = !redo.length;
  }

  // ---------- state changes ----------
  let saveTimer = 0;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      store("patch", { collection: "capture.history", id, patch: { doc: { ops: doc.ops, crop: doc.crop, frame: doc.frame }, edited: true } }).catch((e) => toast(`Không lưu được: ${e.message}`, true));
    }, 600);
  }
  function change(fn) {
    const before = snap();
    fn();
    const after = snap();
    if (after !== before) {
      undo.push(before);
      if (undo.length > 200) undo.shift();
      redo.length = 0;
      save();
    }
    draw();
  }
  function doUndo() {
    if (!undo.length) return;
    redo.push(snap());
    restoreSnap(undo.pop());
    selId = null;
    save();
    draw();
  }
  function doRedo() {
    if (!redo.length) return;
    undo.push(snap());
    restoreSnap(redo.pop());
    selId = null;
    save();
    draw();
  }
  function setStyle(patch) {
    style = { ...style, ...patch };
    try {
      localStorage.setItem(STYLE_KEY, JSON.stringify(style));
    } catch {}
    colorInput.value = /^#[0-9a-f]{6}$/i.test(style.color) ? style.color : "#e5483c";
    widthIn.value = String(style.width);
    sizeIn.value = String(style.size);
    swatches.forEach((b, i) => b.setAttribute("aria-pressed", String(COLORS[i] === style.color)));
    for (const b of [fillBtn, boldBtn, italicBtn, bgBtn]) b.setAttribute("aria-pressed", String(!!style[b.dataset.key]));
    emojiBtn.firstChild.textContent = style.emoji;
    // restyle the selected op
    const sel = doc.ops.find((o) => o.id === selId);
    if (sel && tool === "select") {
      const keys = Object.keys(patch).filter((k) => k !== "emoji");
      if (keys.length) {
        change(() => {
          doc.ops = doc.ops.map((o) => {
            if (o.id !== selId) return o;
            const n = { ...o };
            if ("color" in patch) n.color = style.color;
            if ("width" in patch && "width" in o && o.type !== "text") n.width = style.width * S;
            if ("size" in patch && (o.type === "text" || o.type === "emoji" || o.type === "step")) n.size = o.type === "text" ? style.size * S : style.size * S * (o.type === "emoji" ? 2 : 1.3);
            for (const k of ["fill", "bold", "italic", "bg"]) if (k in patch && k in o) n[k] = style[k];
            return n;
          });
        });
      }
    }
    draw();
  }
  function setTool(t) {
    commitText();
    if (tool === "crop" && t !== "crop") cropDraft = null;
    tool = t;
    if (t !== "select") selId = null;
    for (const [k, b] of Object.entries(toolBtns)) b.setAttribute("aria-pressed", String(k === t));
    cropApply.hidden = t !== "crop";
    cropReset.hidden = t !== "crop" || !doc.crop;
    stage.style.cursor = t === "select" ? "default" : t === "text" ? "text" : "crosshair";
    if (t === "crop") cropDraft = doc.crop ? { ...doc.crop } : null;
    draw();
  }
  function applyCrop() {
    const r = cropDraft;
    if (!r || r.w < 4 || r.h < 4) return setTool("select");
    const c = { x: Math.max(0, Math.round(r.x)), y: Math.max(0, Math.round(r.y)) };
    c.w = Math.min(base.W - c.x, Math.round(r.w));
    c.h = Math.min(base.H - c.y, Math.round(r.h));
    change(() => (doc.crop = c));
    cropDraft = null;
    setTool("select");
    fit(fitMode ?? "width");
  }

  // ---------- zoom ----------
  function setZoom(z, anchor = null) {
    const V = view();
    const ax = anchor ? anchor.x : V.cw / 2;
    const ay = anchor ? anchor.y : V.ch / 2;
    const ox = (ax + V.sx - V.offX) / zoom; // output point under the anchor
    const oy = (ay + V.sy - V.offY) / zoom;
    zoom = Math.max(0.02, Math.min(8, z));
    fitMode = null;
    drawNow();
    const V2 = view();
    stage.scrollLeft = ox * zoom + V2.offX - ax;
    stage.scrollTop = oy * zoom + V2.offY - ay;
    draw();
  }
  function fit(mode = "width") {
    const L = layout(viewDoc(), base);
    const cw = stage.clientWidth - 2 * M;
    const ch = stage.clientHeight - 2 * M;
    zoom = mode === "all" ? Math.min(cw / L.outW, ch / L.outH) : Math.min(cw / L.outW, 2 / (devicePixelRatio || 1));
    zoom = Math.max(0.02, Math.min(8, zoom));
    fitMode = mode;
    drawNow();
    draw();
  }

  // ---------- text editing ----------
  let ta = null;
  function openText(p, op = null) {
    commitText();
    const size = op ? op.size : style.size * S;
    const V = view();
    const c = toClient(op ? { x: op.x, y: op.y } : p, V);
    editingId = op?.id ?? null;
    ta = h("textarea", { class: "txt", spellcheck: false, value: op?.text ?? "", "aria-label": "Nội dung chữ" });
    const st = op ?? style;
    Object.assign(ta.style, {
      left: `${c.x + V.sx}px`,
      top: `${c.y + V.sy}px`,
      font: `${st.italic ? "italic " : ""}${st.bold ? "bold " : ""}${size * zoom}px system-ui, "Segoe UI", sans-serif`,
      color: op?.color ?? style.color,
    });
    const resize = () => {
      ta.style.height = "auto";
      ta.style.width = "auto";
      ta.style.height = `${ta.scrollHeight + 2}px`;
      ta.style.width = `${Math.max(60, ta.scrollWidth + 12)}px`;
    };
    ta.addEventListener("input", resize);
    ta.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Escape") {
        ta.value = op?.text ?? "";
        commitText();
      } else if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        commitText();
      }
    });
    ta.addEventListener("blur", () => setTimeout(commitText, 0));
    ta._at = op ? null : p;
    ta._op = op;
    spacer.append(ta);
    resize();
    setTimeout(() => ta?.focus(), 0);
    draw();
  }
  function commitText() {
    if (!ta) return;
    const t = ta;
    ta = null;
    const text = t.value.replace(/\s+$/, "");
    t.remove();
    const op = t._op;
    editingId = null;
    change(() => {
      if (op) {
        doc.ops = text ? doc.ops.map((o) => (o.id === op.id ? { ...o, text } : o)) : doc.ops.filter((o) => o.id !== op.id);
      } else if (text) {
        doc.ops = [...doc.ops, { id: newId(), type: "text", x: t._at.x, y: t._at.y, text, size: style.size * S, color: style.color, bold: style.bold, italic: style.italic, bg: style.bg }];
      }
    });
  }

  // ---------- pointer ----------
  const topHit = (p) => {
    for (let i = doc.ops.length - 1; i >= 0; i--) if (hitTest(doc.ops[i], p, 6 / zoom)) return doc.ops[i];
    return null;
  };
  const snap45 = (a, b) => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
    const len = Math.hypot(dx, dy);
    return { x: a.x + len * Math.cos(ang), y: a.y + len * Math.sin(ang) };
  };
  const square = (a, b) => {
    const d = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
    return { x: a.x + Math.sign(b.x - a.x || 1) * d, y: a.y + Math.sign(b.y - a.y || 1) * d };
  };

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if (ta) return commitText();
    const p = toBase(e);
    canvas.setPointerCapture(e.pointerId);
    if (tool === "select") {
      const sel = doc.ops.find((o) => o.id === selId);
      const near = (q) => q && Math.hypot(q.x - p.x, q.y - p.y) <= 8 / zoom;
      if (sel?.a && (near(sel.a) || near(sel.b))) {
        drag = { kind: "handle", end: near(sel.a) ? "a" : "b", before: snap() };
        return;
      }
      const hit = topHit(p);
      selId = hit?.id ?? null;
      if (hit) drag = { kind: "move", from: p, orig: hit, before: snap(), moved: false };
      draw();
      return;
    }
    if (tool === "crop") {
      drag = { kind: "crop", from: p };
      cropDraft = { x: p.x, y: p.y, w: 0, h: 0 };
      draw();
      return;
    }
    if (tool === "text") {
      const hit = topHit(p);
      if (hit?.type === "text") openText(p, hit);
      else openText(p);
      return;
    }
    if (tool === "step") {
      const n = Math.max(0, ...doc.ops.filter((o) => o.type === "step").map((o) => o.n)) + 1;
      change(() => (doc.ops = [...doc.ops, { id: newId(), type: "step", x: p.x, y: p.y, n, size: style.size * S * 1.3, color: style.color }]));
      return;
    }
    if (tool === "emoji") {
      change(() => (doc.ops = [...doc.ops, { id: newId(), type: "emoji", x: p.x, y: p.y, text: style.emoji, size: style.size * S * 2 }]));
      return;
    }
    const common = { id: newId(), color: style.color, width: style.width * S };
    if (tool === "pen" || tool === "marker") {
      preview = { ...common, type: tool, points: [p], width: (tool === "marker" ? Math.max(style.width * 3, 14) : style.width) * S, color: tool === "marker" && style.color === COLORS[0] ? "#facc15" : style.color };
    } else if (TWO_POINT.has(tool)) {
      preview = { ...common, type: tool, a: p, b: p, fill: (tool === "rect" || tool === "ellipse") && style.fill };
    }
    drag = { kind: "draw", from: p };
    draw();
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!drag) {
      if (tool === "select") {
        const p = toBase(e);
        const sel = doc.ops.find((o) => o.id === selId);
        const onHandle = sel?.a && [sel.a, sel.b].some((q) => Math.hypot(q.x - p.x, q.y - p.y) <= 8 / zoom);
        stage.style.cursor = onHandle ? "crosshair" : topHit(p) ? "move" : "default";
      }
      return;
    }
    let p = toBase(e);
    if (drag.kind === "draw" && preview) {
      if (preview.points) {
        if (e.shiftKey) preview = { ...preview, points: [preview.points[0], p] };
        else preview.points.push(p);
      } else {
        if (e.shiftKey) p = preview.type === "line" || preview.type === "arrow" ? snap45(preview.a, p) : square(preview.a, p);
        preview = { ...preview, b: p };
      }
    } else if (drag.kind === "crop") {
      cropDraft = { x: Math.min(drag.from.x, p.x), y: Math.min(drag.from.y, p.y), w: Math.abs(p.x - drag.from.x), h: Math.abs(p.y - drag.from.y) };
      cropDraft.x = Math.max(0, cropDraft.x);
      cropDraft.y = Math.max(0, cropDraft.y);
      cropDraft.w = Math.min(base.W - cropDraft.x, cropDraft.w);
      cropDraft.h = Math.min(base.H - cropDraft.y, cropDraft.h);
    } else if (drag.kind === "move") {
      const dx = p.x - drag.from.x;
      const dy = p.y - drag.from.y;
      drag.moved ||= Math.hypot(dx, dy) > 1;
      doc.ops = doc.ops.map((o) => (o.id === drag.orig.id ? moveOp(drag.orig, dx, dy) : o));
    } else if (drag.kind === "handle") {
      doc.ops = doc.ops.map((o) => (o.id === selId ? { ...o, [drag.end]: p } : o));
    }
    draw();
  });

  const endDrag = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (d.kind === "draw" && preview) {
      const op = preview;
      preview = null;
      const b = opBounds(op);
      const tiny = op.points ? false : b.w < 3 && b.h < 3;
      if (!tiny) change(() => (doc.ops = [...doc.ops, op]));
    } else if (d.kind === "move" || d.kind === "handle") {
      const after = snap();
      if (after !== d.before) {
        undo.push(d.before);
        redo.length = 0;
        save();
      }
    } else if (d.kind === "crop" && cropDraft && (cropDraft.w < 4 || cropDraft.h < 4)) {
      cropDraft = null;
    }
    draw();
  };
  canvas.addEventListener("pointerup", endDrag);
  canvas.addEventListener("pointercancel", endDrag);
  canvas.addEventListener("dblclick", (e) => {
    const hit = topHit(toBase(e));
    if (hit?.type === "text") openText(null, hit);
  });
  stage.addEventListener("scroll", () => {
    if (ta) commitText();
    draw();
  });
  stage.addEventListener(
    "wheel",
    (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const r = stage.getBoundingClientRect();
      setZoom(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), { x: e.clientX - r.left, y: e.clientY - r.top });
    },
    { passive: false },
  );
  new ResizeObserver(() => (fitMode ? fit(fitMode) : draw())).observe(stage);

  // ---------- keyboard ----------
  document.addEventListener("keydown", (e) => {
    if (e.target.closest?.("input, textarea, select")) return;
    const k = e.key;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && (k === "z" || k === "Z") && !e.shiftKey) return e.preventDefault(), doUndo();
    if (ctrl && (k === "y" || ((k === "z" || k === "Z") && e.shiftKey))) return e.preventDefault(), doRedo();
    if (ctrl && k === "s") return e.preventDefault(), run("png");
    if (ctrl && e.shiftKey && (k === "C" || k === "c")) return e.preventDefault(), run("copy");
    if (ctrl && (k === "=" || k === "+")) return e.preventDefault(), setZoom(zoom * 1.25);
    if (ctrl && k === "-") return e.preventDefault(), setZoom(zoom / 1.25);
    if (ctrl && k === "0") return e.preventDefault(), fit("width");
    const sel = doc.ops.find((o) => o.id === selId);
    if (sel && (k === "Delete" || k === "Backspace")) return e.preventDefault(), change(() => ((doc.ops = doc.ops.filter((o) => o.id !== selId)), (selId = null)));
    if (sel && ctrl && (k === "d" || k === "D")) {
      e.preventDefault();
      const copy = { ...moveOp(sel, 12 * S, 12 * S), id: newId() };
      change(() => (doc.ops = [...doc.ops, copy]));
      selId = copy.id;
      return draw();
    }
    if (sel && (k === "]" || k === "[")) {
      const i = doc.ops.indexOf(sel);
      const j = k === "]" ? Math.min(doc.ops.length - 1, i + 1) : Math.max(0, i - 1);
      return change(() => {
        const ops = [...doc.ops];
        ops.splice(i, 1);
        ops.splice(j, 0, sel);
        doc.ops = ops;
      });
    }
    if (sel && k.startsWith("Arrow")) {
      e.preventDefault();
      const step = (e.shiftKey ? 10 : 1) * S;
      const dx = k === "ArrowLeft" ? -step : k === "ArrowRight" ? step : 0;
      const dy = k === "ArrowUp" ? -step : k === "ArrowDown" ? step : 0;
      return change(() => (doc.ops = doc.ops.map((o) => (o.id === selId ? moveOp(o, dx, dy) : o))));
    }
    if (k === "Enter" && tool === "crop") return applyCrop();
    if (k === "Escape") {
      if (tool === "crop") return setTool("select");
      selId = null;
      return draw();
    }
    if (ctrl || e.altKey) return;
    const t = TOOLS.find((x) => x[3] === k.toUpperCase());
    if (t) setTool(t[0]);
  });

  // ---------- popovers ----------
  let pop = null;
  function openPop(anchor, content) {
    pop?.remove();
    const r = anchor.getBoundingClientRect();
    pop = h("div", { class: "pop", style: { left: `${Math.min(r.left, innerWidth - 340)}px`, top: `${r.bottom + 6}px`, position: "fixed" } }, content);
    document.body.append(pop);
    const close = (e) => {
      if (pop && !pop.contains(e.target) && e.target !== anchor) {
        pop.remove();
        pop = null;
        document.removeEventListener("mousedown", close, true);
      }
    };
    setTimeout(() => document.addEventListener("mousedown", close, true), 0);
  }
  function emojiPop(anchor) {
    openPop(
      anchor,
      h("div", { class: "emojis" }, ...EMOJIS.map((em) => h("button", { title: em, onclick: () => (setStyle({ emoji: em }), setTool("emoji"), pop?.remove(), (pop = null)) }, em))),
    );
  }
  function framePop(anchor) {
    const f = doc.frame;
    const set = (patch) => {
      change(() => (doc.frame = { ...doc.frame, ...patch }));
      if (fitMode) fit(fitMode);
    };
    openPop(
      anchor,
      h(
        "div",
        { class: "frame-pop" },
        h("span", {}, "Viền (px)"),
        h("input", { type: "number", min: "0", max: "400", value: String(f.pad), style: { width: "70px" }, onchange: (e) => set({ pad: Math.max(0, Math.min(400, +e.target.value || 0)) }) }),
        h("span", {}, "Màu viền"),
        h("input", { type: "color", value: f.padColor, oninput: (e) => set({ padColor: e.target.value }) }),
        h("span", {}, "Bo góc (px)"),
        h("input", { type: "number", min: "0", max: "200", value: String(f.radius), style: { width: "70px" }, onchange: (e) => set({ radius: Math.max(0, Math.min(200, +e.target.value || 0)) }) }),
        h("span", {}, "URL & ngày giờ"),
        h(
          "select",
          { onchange: (e) => set({ stamp: e.target.value }) },
          ...[["none", "Không"], ["top", "Dải trên"], ["bottom", "Dải dưới"]].map(([v, l]) => h("option", { value: v, selected: f.stamp === v }, l)),
        ),
      ),
    );
  }

  // ---------- export ----------
  let running = false;
  async function run(kind) {
    if (running) return null;
    commitText();
    running = true;
    document.body.classList.add("busy");
    try {
      const out = await exportCapture(kind, { rec, base, doc, links, cache, paper: paperSel.value });
      toast(kind === "copy" ? "Đã chép ảnh vào clipboard" : kind === "pdf" ? "Đã tạo PDF" : `Đã tải ${out.length > 1 ? out.length + " ảnh" : "ảnh"}`);
      return out;
    } catch (e) {
      toast(`${kind === "copy" ? "Không chép được ảnh" : "Xuất lỗi"}: ${e.message}`, true);
      throw e;
    } finally {
      running = false;
      document.body.classList.remove("busy");
    }
  }

  setStyle({});
  setTool("arrow");
  fit("width");

  // test / automation hook
  window.__capture = {
    ready: true,
    id,
    record: () => ({ ...rec, thumb: undefined }),
    size: () => {
      const L = layout(doc, base);
      return { baseW: base.W, baseH: base.H, outW: L.outW, outH: L.outH, parts: base.parts.length };
    },
    /** RGBA of the stitched base image at (x, y) base px. */
    pixel(x, y) {
      const c = new OffscreenCanvas(1, 1);
      const cg = c.getContext("2d");
      drawBase(cg, base, x, y, 1, 1, 0, 0, 1, 1);
      return [...cg.getImageData(0, 0, 1, 1).data];
    },
    doc: () => JSON.parse(snap()),
    setDoc: (d) => change(() => Object.assign(doc, d)),
    addOp: (op) => change(() => (doc.ops = [...doc.ops, { id: newId(), ...op }])),
    undo: doUndo,
    redo: doRedo,
    setTool,
    /** Build an export without downloading → { type, size, head } (head = first bytes as text). */
    async render(kind, opts = {}) {
      const s = await settings();
      const blobs =
        kind === "pdf"
          ? [await exportPdf(doc, base, { paper: opts.paper ?? s.pdfPaper, smart: s.pdfSmart, stamp: s.pdfStamp, links: s.pdfLinks ? links : [], quality: s.quality, title: rec.title, cache })]
          : [await (await exportImages(doc, base, { format: kind, quality: s.quality, cache }))[0]];
      const b = blobs[0];
      const bytes = new Uint8Array(await b.arrayBuffer());
      const text = new TextDecoder("latin1").decode(bytes);
      return {
        type: b.type,
        size: b.size,
        head: text.slice(0, 8),
        pages: (text.match(/\/Type \/Page\b/g) ?? []).length,
        links: (text.match(/\/Subtype \/Link/g) ?? []).length,
        tail: text.slice(-6),
      };
    },
    download: (kind) => run(kind).then((o) => o?.length ?? 0),
  };
}

// =====================================================================================
// History
// =====================================================================================

async function historyPage() {
  document.title = "Lịch sử ảnh chụp — Lens Hub";
  const selected = new Set();
  let rows = [];
  const q = h("input", { type: "search", placeholder: "Tìm theo tiêu đề / URL…", "aria-label": "Tìm ảnh chụp", oninput: () => render() });
  const grid = h("div", { class: "grid" });
  const count = h("span", { class: "lbl" });
  const delSel = h("button", { class: "btn danger", disabled: true, onclick: () => removeMany([...selected]) }, "Xoá đã chọn");
  const dlSel = h("button", { class: "btn", disabled: true, onclick: () => downloadMany([...selected]) }, "Tải đã chọn");
  const all = h("button", { class: "btn", onclick: () => toggleAll() }, "Chọn tất cả");
  app.replaceChildren(
    h(
      "div",
      { class: "hist" },
      h("h1", {}, "Ảnh đã chụp"),
      h("p", { class: "lbl" }, "Lưu riêng trên máy này (không đồng bộ). Bấm vào ảnh để mở trình chỉnh sửa."),
      h("div", { class: "bar" }, q, all, dlSel, delSel, h("span", { style: { flex: 1 } }), count, h("button", { class: "btn", onclick: () => call("core", "openOptions", { tab: "capture" }) }, "Cài đặt")),
      grid,
    ),
  );

  const fmt = (t) => new Date(t).toLocaleString("vi-VN");
  const host = (u) => {
    try {
      return new URL(u).host || u;
    } catch {
      return u;
    }
  };
  function syncBar() {
    delSel.disabled = dlSel.disabled = !selected.size;
    delSel.textContent = selected.size ? `Xoá ${selected.size} ảnh` : "Xoá đã chọn";
    dlSel.textContent = selected.size ? `Tải ${selected.size} ảnh` : "Tải đã chọn";
  }
  function render() {
    const term = q.value.trim().toLowerCase();
    const list = rows.filter((r) => !term || `${r.title} ${r.url}`.toLowerCase().includes(term));
    count.textContent = `${list.length} / ${rows.length} ảnh`;
    grid.replaceChildren(
      ...(list.length
        ? list.map((r) => {
            const open = () => (location.href = `?id=${encodeURIComponent(r.id)}`);
            const cb = h("input", {
              type: "checkbox",
              checked: selected.has(r.id),
              "aria-label": "Chọn ảnh",
              onclick: (e) => e.stopPropagation(),
              onchange: (e) => {
                e.target.checked ? selected.add(r.id) : selected.delete(r.id);
                card.classList.toggle("sel", e.target.checked);
                syncBar();
              },
            });
            const card = h(
              "div",
              { class: `card${selected.has(r.id) ? " sel" : ""}`, dataset: { id: r.id } },
              h("div", { class: "th", style: { backgroundImage: r.thumb ? `url("${r.thumb}")` : "" }, onclick: open, title: "Mở trình chỉnh sửa" }, cb),
              h(
                "div",
                { class: "meta" },
                h("div", { class: "t", title: r.title }, r.title || "(không tiêu đề)"),
                h("div", { class: "u", title: r.url }, host(r.url)),
                h("div", { class: "d" }, `${fmt(r.createdAt)} · ${r.width}×${r.height}${r.edited ? " · đã sửa" : ""}`),
              ),
              h(
                "div",
                { class: "acts" },
                h("button", { class: "btn", onclick: open }, "Mở"),
                h("button", { class: "btn", onclick: () => downloadOne(r.id, r.format || "png") }, "Tải"),
                h("button", { class: "btn", onclick: () => downloadOne(r.id, "pdf") }, "PDF"),
                h("button", { class: "btn danger", onclick: () => removeMany([r.id]) }, "Xoá"),
              ),
            );
            return card;
          })
        : [h("p", { class: "empty" }, rows.length ? "Không có ảnh khớp." : "Chưa có ảnh chụp nào. Bấm nút Lens Hub › Chụp cả trang để bắt đầu.")]),
    );
    syncBar();
  }
  async function load() {
    rows = (await store("list", { collection: "capture.history" })).sort((a, b) => b.createdAt - a.createdAt);
    for (const id of [...selected]) if (!rows.some((r) => r.id === id)) selected.delete(id);
    render();
  }
  function toggleAll() {
    const term = q.value.trim().toLowerCase();
    const list = rows.filter((r) => !term || `${r.title} ${r.url}`.toLowerCase().includes(term));
    const every = list.every((r) => selected.has(r.id));
    for (const r of list) every ? selected.delete(r.id) : selected.add(r.id);
    render();
  }
  async function removeMany(ids) {
    if (!ids.length) return;
    if (!confirm(ids.length === 1 ? "Xoá ảnh chụp này? Không thể hoàn tác." : `Xoá ${ids.length} ảnh chụp? Không thể hoàn tác.`)) return;
    let failed = 0;
    for (const id of ids) await removeCapture(id).catch(() => failed++);
    ids.forEach((id) => selected.delete(id));
    toast(failed ? `${failed} ảnh không xoá được` : `Đã xoá ${ids.length - failed} ảnh`, !!failed);
    await load();
  }
  async function downloadOne(id, kind) {
    const c = await loadCapture(id);
    if (!c) return toast("Không tìm thấy ảnh", true);
    const doc = c.rec.doc ? { ...emptyDoc(), ...c.rec.doc } : emptyDoc();
    await exportCapture(kind, { rec: c.rec, base: c.base, doc, links: c.links, cache: new Map() }).then(
      () => toast("Đã tải về"),
      (e) => toast(`Tải lỗi: ${e.message}`, true),
    );
  }
  async function downloadMany(ids) {
    for (const id of ids) {
      const r = rows.find((x) => x.id === id);
      await downloadOne(id, r?.format || "png");
      await sleep(300);
    }
  }
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.hub === "event" && msg.type === "store:changed" && msg.payload?.collection === "capture.history") load();
    return false;
  });
  await load();
  window.__capture = { ready: true, history: true, count: () => rows.length };
}

if (params.get("id")) editor(params.get("id"));
else historyPage();
