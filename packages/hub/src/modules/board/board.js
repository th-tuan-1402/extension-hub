// Board page (extension page modules/board/board.html, bundled by build.mjs): one cork board per "case" — cards for
// highlights, pages, words, screenshots, free notes and frames, tied with red strings (board.links, shared with the
// in-page strings). Pan / zoom, drag cards (a frame takes its cards along), drag a card's pushpin onto another card to
// tie a string, inspector for a card / a string / the board, "list" view, live updates from the store.
// Narrow window / phone (board.css, max-width 760px): "Thêm thẻ" slides over the board, the inspector is a sheet at the
// bottom that opens / folds; two fingers on the board zoom it.
import { call } from "../../core/rpc.js";
import { h } from "../../core/dom.js";
import { KINDS, TYPE_LABEL, cardLabel, kindOf, pinRef, refKey } from "./model.js";
import { arrowPath, sagControl, sagPath } from "./geometry.js";
import { bounds, centerOn, fit, inFrame, sizeOf, toWorld, zoomAt } from "./layout.js";
import { VIEWS, TOOLS } from "./board-views.js";

const $ = (id) => document.getElementById(id);
const bg = (method, payload) => call("board", method, payload);
const WATCH = new Set(["board.links", "board.pins", "board.boards", "highlight.items", "highlight.pages", "vocab.items", "capture.history"]);
const NOTE_COLORS = ["#fff3a3", "#ffd6e0", "#d4f5d4", "#d6e9ff", "#ffe0b8", "#ece0ff"];
const TYPE_ICON = { quote: "❝", image: "▣", page: "▤", word: "あ", shot: "▣", note: "✎", frame: "▢", missing: "?" };
const TYPES = [["", "Tất cả"], ["quote", "Trích dẫn"], ["image", "Ảnh"], ["page", "Trang"], ["word", "Từ"], ["shot", "Ảnh chụp"], ["note", "Ghi chú"]];

export const st = {
  boards: [],
  board: null,
  items: [], // [{ pin, card }]
  byPin: new Map(),
  links: [], // links between cards of this board (+ pa, pb pin ids)
  outside: {}, // pin id → [link ids leaving the board]
  view: { x: 60, y: 60, z: 1 },
  sel: null, // { pin } | { link }
  mode: "board",
  linkFrom: null, // keyboard "L": next card clicked is the other end
  drag: null,
  type: "",
};

// ---------- helpers ----------

function toast(text) {
  $("toast").textContent = text;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => ($("toast").textContent = ""), 2600);
}
const hash32 = (s) => [...String(s)].reduce((a, c) => (Math.imul(a, 31) + c.charCodeAt(0)) | 0, 7);
const rotOf = (id) => ((hash32(id) % 300) / 100).toFixed(2); // −3…3 → ±1.5°
const anchorOf = (p) => ({ x: (p.x ?? 0) + (p.w || sizeOf("quote").w) / 2, y: (p.y ?? 0) + 2 });
const isEditable = (el) => !!el?.closest?.("input,textarea,select,[contenteditable]");
const pinEl = (id) => document.querySelector(`[data-pin="${CSS.escape(id)}"]`);
function rectOf(p) {
  const el = pinEl(p.id);
  return { x: p.x ?? 0, y: p.y ?? 0, w: p.w || el?.offsetWidth || 240, h: p.kind === "frame" || p.kind === "note" ? p.h || 150 : el?.offsetHeight || 150 };
}
const viewKey = (id) => `board:view:${id}`;

// ---------- panels: the drawer ("Thêm thẻ") and the inspector ("Chi tiết") open / fold ----------

const narrow = matchMedia("(max-width: 760px)");
function setDrawer(open) {
  $("drawer").hidden = !open;
  $("drawerBtn").setAttribute("aria-pressed", String(open));
}
function setInsp(open) {
  $("side").classList.toggle("open", open);
  $("inspBtn").setAttribute("aria-pressed", String(open));
  $("inspHandle").setAttribute("aria-expanded", String(open));
}
/** A wide window shows both; a narrow one starts with the board alone. */
function resetPanels() {
  setDrawer(!narrow.matches);
  setInsp(!narrow.matches);
}
narrow.addEventListener("change", resetPanels);
resetPanels();
// the sheet's handle names what the inspector shows (its heading)
new MutationObserver(() => ($("inspTitle").textContent = $("insp").querySelector("h2")?.textContent || "Chi tiết")).observe($("insp"), { childList: true });

// ---------- view ----------

function applyView() {
  const v = st.view;
  $("world").style.transform = `translate(${v.x}px, ${v.y}px) scale(${v.z})`;
  $("world").style.setProperty("--inv", String(1 / v.z)); // strings stay visible when zoomed out
  $("zoomVal").textContent = `${Math.round(v.z * 100)}%`;
  const vp = $("vp");
  if (!vp.classList.contains("cork")) {
    vp.style.backgroundSize = `${24 * v.z}px ${24 * v.z}px`;
    vp.style.backgroundPosition = `${v.x}px ${v.y}px`;
  } else {
    vp.style.backgroundSize = "";
    vp.style.backgroundPosition = `${v.x}px ${v.y}px, ${v.x + 3}px ${v.y + 5}px, ${v.x + 9}px ${v.y + 2}px`;
  }
  clearTimeout(applyView.t);
  applyView.t = setTimeout(() => st.board && localStorage.setItem(viewKey(st.board.id), JSON.stringify(st.view)), 400);
}
function fitAll() {
  const vp = $("vp");
  st.view = fit(bounds(st.items.map((it) => rectOf(it.pin))), vp.clientWidth, vp.clientHeight);
  applyView();
}
const vpPoint = (e) => {
  const r = $("vp").getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
};
const worldAt = (e) => {
  const p = vpPoint(e);
  return toWorld(st.view, p.x, p.y);
};
function center() {
  const vp = $("vp");
  return toWorld(st.view, vp.clientWidth / 2, vp.clientHeight / 2);
}

// ---------- load ----------

async function loadBoards(wantId) {
  st.boards = await bg("boards");
  if (!st.boards.length) st.boards = [await bg("activeBoard")];
  let id = wantId;
  if (!id || !st.boards.some((b) => b.id === id)) id = (await bg("activeBoard")).id;
  st.board = st.boards.find((b) => b.id === id) ?? st.boards[0];
  const sel = $("boardSel");
  sel.replaceChildren(...st.boards.map((b) => h("option", { value: b.id, selected: b.id === st.board.id }, `${b.title} (${b.pins})`)));
}

async function load({ keepView = true } = {}) {
  const id = st.board.id;
  const [items, links] = await Promise.all([bg("pins", { boardId: id }), bg("boardLinks", { boardId: id })]);
  if (st.board?.id !== id) return;
  st.items = items;
  st.byPin = new Map(items.map((it) => [it.pin.id, it]));
  st.links = links.links;
  st.outside = links.outside;
  if (st.sel?.pin && !st.byPin.has(st.sel.pin)) st.sel = null;
  const reveal = st.reveal && st.byPin.has(st.reveal) ? st.reveal : null;
  if (reveal) st.reveal = null;
  if (st.sel?.link && !st.links.some((l) => l.id === st.sel.link) && !st.sel.keep) st.sel = null;
  render();
  if (reveal) ensureVisible(reveal);
  if (!keepView) {
    const saved = localStorage.getItem(viewKey(id));
    if (saved) {
      st.view = JSON.parse(saved);
      applyView();
    } else fitAll();
  }
}

let reloadT = 0;
function reloadSoon() {
  clearTimeout(reloadT);
  reloadT = setTimeout(async () => {
    if (st.drag) return reloadSoon();
    const b = await bg("boards").catch(() => null);
    if (b) {
      st.boards = b;
      const cur = b.find((x) => x.id === st.board?.id);
      if (!cur) return openBoard(null);
      st.board = cur;
      $("boardSel").replaceChildren(...b.map((x) => h("option", { value: x.id, selected: x.id === cur.id }, `${x.title} (${x.pins})`)));
    }
    await load();
  }, 200);
}

async function openBoard(id, { pin } = {}) {
  await loadBoards(id);
  await bg("setActive", { id: st.board.id });
  st.sel = pin ? { pin } : null;
  $("vp").className = `vp ${st.board.bg || "cork"}`;
  await load({ keepView: false });
  if (pin && st.byPin.has(pin)) focusPin(pin);
  if (location.hash.slice(1) !== `b=${st.board.id}`) history.replaceState(null, "", `#b=${encodeURIComponent(st.board.id)}`);
}

/** Pan (no zoom change) so a card is in view, when it is not. */
function ensureVisible(id) {
  const it = st.byPin.get(id);
  if (!it) return;
  const r = rectOf(it.pin);
  const vp = $("vp");
  const v = st.view;
  const sx = r.x * v.z + v.x;
  const sy = r.y * v.z + v.y;
  if (sx >= 0 && sy >= 0 && sx + r.w * v.z <= vp.clientWidth && sy + r.h * v.z <= vp.clientHeight) return;
  st.view = centerOn(v, r.x + r.w / 2, r.y + r.h / 2, vp.clientWidth, vp.clientHeight);
  applyView();
}

function focusPin(id) {
  const it = st.byPin.get(id);
  if (!it) return;
  const r = rectOf(it.pin);
  const vp = $("vp");
  st.view = centerOn({ ...st.view, z: Math.max(st.view.z, 0.8) }, r.x + r.w / 2, r.y + r.h / 2, vp.clientWidth, vp.clientHeight);
  applyView();
  select({ pin: id });
}

// ---------- render: cards, frames, strings ----------

function cardBody(card, pin) {
  const ty = h("div", { class: "ty" }, `${TYPE_ICON[card.type] ?? ""} ${TYPE_LABEL[card.type] ?? ""}`);
  const out = (st.outside[pin.id] ?? []).length;
  if (out) ty.append(h("span", { class: "n", title: `${out} sợi chỉ ra ngoài bảng này — bấm để xem`, onclick: (e) => (e.stopPropagation(), select({ pin: pin.id })) }, `+${out}`));
  switch (card.type) {
    case "quote":
      return [ty, h("div", { class: "tx" }, card.text), card.note ? h("div", { class: "nt" }, card.note) : null, h("div", { class: "ft" }, `${card.site ? `${card.site} · ` : ""}${card.title}`)];
    case "image":
    case "shot":
      return [ty, card.image ? h("img", { src: card.image, alt: card.text || card.title, draggable: false, loading: "lazy" }) : null, h("div", { class: "ft" }, card.text || card.title)];
    case "page":
      return [ty, h("div", { class: "tx", style: { fontWeight: "600" } }, card.title), card.text ? h("div", { class: "nt" }, card.text) : null, h("div", { class: "ft" }, card.site)];
    case "word":
      return [ty, h("div", { class: "wd" }, card.title), card.sub ? h("div", { class: "rd" }, card.sub) : null, card.text ? h("div", { class: "tx" }, card.text) : null, card.note ? h("div", { class: "nt" }, card.note) : null];
    default:
      return [ty, h("div", { class: "tx" }, card.title || card.text || "(đã xoá)")];
  }
}

function noteBody(pin) {
  const ta = h("textarea", { placeholder: "Ghi chú…", "aria-label": "Ghi chú", dataset: { field: "note" } });
  ta.value = pin.text ?? "";
  let t = 0;
  ta.addEventListener("input", () => {
    clearTimeout(t);
    t = setTimeout(() => bg("updatePin", { id: pin.id, patch: { text: ta.value } }).catch(() => {}), 500);
  });
  ta.addEventListener("blur", () => {
    clearTimeout(t);
    if (ta.value !== (pin.text ?? "")) bg("updatePin", { id: pin.id, patch: { text: ta.value } }).catch(() => {});
  });
  return ta;
}

function render() {
  $("empty").hidden = st.items.length > 0;
  const frames = [];
  const cards = [];
  for (const { pin, card } of st.items) {
    const selected = st.sel?.pin === pin.id;
    if (pin.kind === "frame") {
      const title = h("input", { type: "text", value: pin.text ?? "", placeholder: "Tên khung…", "aria-label": "Tên khung", dataset: { field: "frame" } });
      title.addEventListener("change", () => bg("updatePin", { id: pin.id, patch: { text: title.value } }));
      const f = h("div", { class: `frame${selected ? " sel" : ""}`, dataset: { pin: pin.id } }, title, h("span", { class: "rs", title: "Kéo để đổi cỡ" }));
      Object.assign(f.style, { left: `${pin.x}px`, top: `${pin.y}px`, width: `${pin.w}px`, height: `${pin.h}px` });
      frames.push(f);
      continue;
    }
    const type = pin.ref ? card.type : "note";
    const el = h(
      "div",
      { class: `card ${type}${card.stale ? " stale" : ""}${selected ? " sel" : ""}`, dataset: { pin: pin.id, type } },
      h("button", { class: "pp", type: "button", title: "Kéo sang thẻ khác để nối sợi chỉ", "aria-label": "Nối sợi chỉ" }),
      ...(pin.ref ? cardBody(card, pin) : [noteBody(pin)]),
      !pin.ref ? h("span", { class: "rs", title: "Kéo để đổi cỡ" }) : null,
    );
    el.style.setProperty("--rot", `${rotOf(pin.id)}deg`);
    if (card.color) el.style.setProperty("--hc", card.color);
    if (!pin.ref) el.style.setProperty("--nc", pin.color || NOTE_COLORS[0]);
    Object.assign(el.style, { left: `${pin.x}px`, top: `${pin.y}px`, width: `${pin.w}px` });
    if (!pin.ref) el.style.height = `${pin.h || 150}px`;
    cards.push(el);
  }
  $("frames").replaceChildren(...frames);
  $("cards").replaceChildren(...cards);
  drawStrings();
  renderInspector();
  renderAlt();
  applyView();
}

function drawStrings() {
  const svg = $("strings");
  const temp = $("temp");
  for (const g of [...svg.querySelectorAll("g.s")]) g.remove();
  const labels = [];
  const selId = st.sel?.link;
  // a selected card with strings on the board: the others fade
  const selPin = st.sel?.pin && st.links.some((l) => l.pa === st.sel.pin || l.pb === st.sel.pin) ? st.sel.pin : null;
  for (const l of st.links) {
    const A = st.byPin.get(l.pa)?.pin;
    const B = st.byPin.get(l.pb)?.pin;
    if (!A || !B) continue;
    const a = anchorOf(A);
    const b = anchorOf(B);
    const k = kindOf(l.kind);
    const d = sagPath(a.x, a.y, b.x, b.y, 0.12, 140);
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g");
    const dim = selPin && l.pa !== selPin && l.pb !== selPin;
    g.setAttribute("class", `s${selId === l.id ? " sel" : ""}${dim ? " dim" : ""}`);
    g.style.setProperty("--k", k.color);
    g.dataset.link = l.id;
    const mk = (cls, dd) => {
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("class", cls);
      p.setAttribute("d", dd);
      return p;
    };
    g.append(mk("line", d), mk("arrow", l.dir ? arrowPath(a.x, a.y, b.x, b.y, 12, 0.12, 140) : ""), mk("hit", d));
    g.querySelector(".hit").addEventListener("click", (e) => (e.stopPropagation(), select({ link: l.id })));
    svg.insertBefore(g, temp);
    if (l.label) {
      const c = sagControl(a.x, a.y, b.x, b.y, 0.12, 140);
      const mid = { x: 0.25 * a.x + 0.5 * c.x + 0.25 * b.x, y: 0.25 * a.y + 0.5 * c.y + 0.25 * b.y };
      const lb = h("div", { class: "lbl", style: `--k:${k.color};background:${k.color}`, dataset: { link: l.id }, title: l.note || l.label }, l.label);
      lb.style.left = `${mid.x}px`;
      lb.style.top = `${mid.y}px`;
      lb.addEventListener("click", (e) => (e.stopPropagation(), select({ link: l.id })));
      labels.push(lb);
    }
  }
  $("labels").replaceChildren(...labels);
}

// ---------- selection & inspector ----------

function select(sel) {
  st.sel = sel;
  for (const el of document.querySelectorAll(".card.sel,.frame.sel")) el.classList.remove("sel");
  if (sel?.pin) pinEl(sel.pin)?.classList.add("sel");
  drawStrings();
  renderInspector();
}

const kindChips = (cur, onPick) =>
  h(
    "div",
    { class: "chips" },
    ...KINDS.map((k) => h("button", { class: "chip", type: "button", style: `--k:${k.color}`, "aria-pressed": String(k.id === cur), dataset: { kind: k.id }, onclick: () => onPick(k.id) }, h("i"), k.label)),
  );

async function renderInspector() {
  const box = $("insp");
  const sel = st.sel;
  const token = (renderInspector.n = (renderInspector.n ?? 0) + 1);
  if (sel?.link) {
    const l = st.links.find((x) => x.id === sel.link);
    if (!l) return box.replaceChildren(h("p", { class: "muted" }, "Sợi chỉ không còn."));
    const A = st.byPin.get(l.pa);
    const B = st.byPin.get(l.pb);
    const label = h("input", { type: "text", value: l.label ?? "", placeholder: "Nhãn ngắn", dataset: { field: "label" } });
    const note = h("textarea", { placeholder: "Vì sao nối hai thẻ này?", dataset: { field: "note" } });
    note.value = l.note ?? "";
    const save = (patch) => bg("updateLink", { id: l.id, patch }).catch((e) => toast(e.message));
    label.addEventListener("change", () => save({ label: label.value }));
    note.addEventListener("change", () => save({ note: note.value }));
    box.replaceChildren(
      h("h2", {}, "🧵 Sợi chỉ"),
      h("div", { class: "item", onclick: () => focusPin(l.pa) }, h("div", { class: "k" }, "Từ"), cardLabel(A?.card)),
      h("div", { class: "item", onclick: () => focusPin(l.pb) }, h("div", { class: "k" }, l.dir ? "Dẫn tới" : "Đến"), cardLabel(B?.card)),
      h("h3", {}, "Loại"),
      kindChips(l.kind, (kind) => save({ kind })),
      h("h3", {}, "Nhãn"),
      label,
      h("h3", {}, "Ghi chú"),
      note,
      h(
        "div",
        { class: "acts" },
        h("button", { class: "btn", type: "button", onclick: () => save({ swap: true }) }, "⇄ Đổi chiều"),
        h("button", { class: "btn", type: "button", onclick: () => save({ dir: !l.dir }) }, l.dir ? "Bỏ mũi tên" : "Thêm mũi tên"),
        h("button", { class: "btn warn", type: "button", dataset: { act: "unlink" }, onclick: async () => (await bg("removeLink", { id: l.id }), select(null)) }, "Xoá sợi chỉ"),
      ),
    );
    return;
  }
  if (sel?.pin) {
    const it = st.byPin.get(sel.pin);
    if (!it) return box.replaceChildren();
    const { pin, card } = it;
    const ref = pinRef(pin);
    const parts = [
      h("h2", {}, `${TYPE_ICON[card.type] ?? ""} ${TYPE_LABEL[pin.ref ? card.type : pin.kind] ?? ""}`),
      card.stale ? h("p", { class: "hint" }, "Nguồn không có trên máy này (xoá rồi, hoặc chưa đồng bộ): đang hiện bản lưu trong thẻ.") : null,
    ];
    if (pin.ref) {
      parts.push(
        card.type === "word" ? h("div", {}, h("b", {}, card.title), card.sub ? ` (${card.sub})` : "") : null,
        card.text ? h("div", { class: "body" }, card.text) : null,
        card.note ? h("div", { class: "body muted" }, card.note) : null,
        card.url ? h("div", { class: "src muted" }, card.title && card.type !== "page" ? `${card.title} — ` : "", h("a", { href: card.url, target: "_blank", rel: "noopener" }, card.site || card.url)) : null,
        h(
          "div",
          { class: "acts" },
          h("button", { class: "btn primary", type: "button", dataset: { act: "open" }, onclick: () => bg("follow", { ref: pin.ref, newTab: true }).then((r) => !r?.ok && toast("Không mở được nguồn.")) }, "Mở nguồn ↗"),
          h("button", { class: "btn", type: "button", onclick: () => startLink(pin.id) }, "🧵 Nối (L)"),
          h("button", { class: "btn warn", type: "button", dataset: { act: "unpin" }, onclick: () => removeSel() }, "Bỏ khỏi bảng"),
        ),
      );
    } else {
      parts.push(
        pin.kind === "note"
          ? h("div", { class: "swatches" }, ...NOTE_COLORS.map((c) => h("button", { type: "button", style: { background: c }, title: c, onclick: () => bg("updatePin", { id: pin.id, patch: { color: c } }) })))
          : null,
        h(
          "div",
          { class: "acts" },
          h("button", { class: "btn", type: "button", onclick: () => startLink(pin.id) }, "🧵 Nối (L)"),
          h("button", { class: "btn warn", type: "button", dataset: { act: "unpin" }, onclick: () => removeSel() }, pin.kind === "frame" ? "Xoá khung" : "Xoá ghi chú"),
        ),
      );
    }
    const strings = h("div", { class: "strings-list" }, h("p", { class: "muted" }, "…"));
    const extra = h("div", { class: "extra" });
    parts.push(h("h3", {}, "Sợi chỉ"), strings, extra);
    box.replaceChildren(...parts.filter(Boolean));
    const all = await bg("linksOf", { ref }).catch(() => []);
    if (token !== renderInspector.n) return;
    const onBoard = new Map(st.items.map((x) => [refKey(pinRef(x.pin)), x.pin.id]));
    strings.replaceChildren(
      ...(all.length
        ? all.map((l) => {
            const k = kindOf(l.kind);
            const there = onBoard.get(l.other.key);
            return h(
              "div",
              { class: "item", style: `--k:${k.color}`, dataset: { link: l.id }, onclick: () => (there ? select({ link: l.id }) : null) },
              h("div", { class: "k" }, h("i"), `${k.label}${l.dir === "out" ? " →" : l.dir === "in" ? " ←" : ""}${l.label ? ` · ${l.label}` : ""}`, there ? null : h("span", {}, " · ngoài bảng")),
              cardLabel(l.other),
              there
                ? null
                : h(
                    "div",
                    { class: "acts", style: { marginTop: "4px" } },
                    l.other.type !== "missing" && l.other.type !== "note" && l.other.type !== "frame"
                      ? h("button", { class: "btn", type: "button", dataset: { act: "bring" }, onclick: (e) => (e.stopPropagation(), bring(l.other.ref, pin)) }, "＋ Đưa lên bảng")
                      : null,
                    h("button", { class: "btn", type: "button", onclick: (e) => (e.stopPropagation(), bg("follow", { ref: l.other.ref, newTab: true })) }, "Mở ↗"),
                  ),
            );
          })
        : [h("p", { class: "muted" }, "Chưa có. Kéo đinh ghim đỏ của thẻ sang thẻ khác để nối.")]),
    );
    for (const t of TOOLS) t.inspector?.({ st, bg, it, box: extra, h, select, bring, toast });
    return;
  }
  // the board itself
  const b = st.board;
  if (!b) return box.replaceChildren();
  const title = h("input", { type: "text", value: b.title, "aria-label": "Tên bảng", dataset: { field: "title" } });
  title.addEventListener("change", () => bg("updateBoard", { id: b.id, patch: { title: title.value } }));
  const note = h("textarea", { placeholder: "Ghi chú cho bảng (vụ này là gì, đang tìm gì…)", dataset: { field: "boardNote" } });
  note.value = b.note ?? "";
  note.addEventListener("change", () => bg("updateBoard", { id: b.id, patch: { note: note.value } }));
  const bgSel = h(
    "select",
    { "aria-label": "Nền", onchange: (e) => bg("updateBoard", { id: b.id, patch: { bg: e.target.value } }).then(() => (($("vp").className = `vp ${e.target.value}`), applyView())) },
    ...[["cork", "Bần (bảng ghim)"], ["plain", "Trơn sáng"], ["dark", "Trơn tối"]].map(([v, l]) => h("option", { value: v, selected: (b.bg || "cork") === v }, l)),
  );
  box.replaceChildren(
    h("h2", {}, "Bảng"),
    title,
    note,
    h("h3", {}, "Nền"),
    bgSel,
    h("p", { class: "hint" }, `${st.items.length} thẻ · ${st.links.length} sợi chỉ trên bảng.`),
    h("p", { class: "hint" }, "Nhấp đúp chỗ trống: ghi chú mới · kéo đinh ghim đỏ sang thẻ khác: nối · Delete: bỏ thẻ / sợi chỉ đang chọn · F: vừa khung · Ctrl + lăn chuột: thu phóng."),
    h("div", { class: "acts" }, h("button", { class: "btn warn", type: "button", dataset: { act: "deleteBoard" }, onclick: deleteBoard }, "Xoá bảng")),
  );
  for (const t of TOOLS) t.boardInspector?.({ st, bg, box, h, toast });
}

async function bring(ref, near) {
  const r = rectOf(near);
  const res = await bg("pin", { boardId: st.board.id, ref, near: { x: r.x + r.w + 60, y: r.y } }).catch((e) => toast(e.message));
  if (res?.pin) toast(res.created ? "Đã đưa lên bảng." : "Thẻ này đã có trên bảng.");
}

async function removeSel() {
  const sel = st.sel;
  if (sel?.link) {
    await bg("removeLink", { id: sel.link });
  } else if (sel?.pin) {
    const it = st.byPin.get(sel.pin);
    if (!it) return;
    if (!it.pin.ref && it.pin.kind === "note" && (it.pin.text ?? "").trim() && !confirm("Xoá ghi chú này?")) return;
    await bg("unpin", { id: sel.pin });
  }
  select(null);
}

async function deleteBoard() {
  if (!confirm(`Xoá bảng "${st.board.title}" và mọi ghi chú / khung trên đó? (Highlight, trang, từ vựng gốc vẫn giữ nguyên.)`)) return;
  await bg("removeBoard", { id: st.board.id });
  await openBoard(null);
}

// ---------- alternative views (list, timeline…) ----------

function renderViews() {
  $("views").replaceChildren(
    ...VIEWS.map((v) => h("button", { type: "button", "aria-pressed": String(st.mode === v.id), dataset: { view: v.id }, onclick: () => ((st.mode = v.id), renderViews(), renderAlt()) }, v.label)),
  );
}
function renderAlt() {
  const alt = $("alt");
  const v = VIEWS.find((x) => x.id === st.mode);
  const isBoard = !v?.render;
  $("vp").hidden = !isBoard;
  alt.hidden = isBoard;
  if (!isBoard) v.render(alt, { st, h, focus: (id) => ((st.mode = "board"), renderViews(), renderAlt(), focusPin(id)), rectOf, bg, toast });
}

// ---------- pointer: pan, drag cards / frames, resize, tie strings ----------

function framed(frame) {
  const f = rectOf(frame);
  return st.items.filter((it) => it.pin.kind !== "frame" && inFrame(f, rectOf(it.pin))).map((it) => it.pin);
}

$("vp").addEventListener("pointerdown", (e) => {
  if (e.button !== 0 && e.button !== 1) return;
  if (st.drag) {
    // a second finger: joins a pan (two fingers zoom), and never starts a second drag
    if (st.drag.kind === "pan" && e.pointerType === "touch") st.drag.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    return void e.preventDefault();
  }
  const t = e.target;
  if (t.closest(".pp")) return startTie(e, t.closest("[data-pin]").dataset.pin);
  if (t.closest(".rs")) return startResize(e, t.closest("[data-pin]").dataset.pin);
  const host = t.closest("[data-pin]");
  if (host && e.button === 0 && !isEditable(t) && !t.closest("button,a")) return startMove(e, host.dataset.pin);
  if (!host && !t.closest(".lbl,.s")) return startPan(e);
});

function track(onMove, onUp) {
  const mv = (e) => onMove(e);
  const up = (e) => {
    removeEventListener("pointermove", mv, true);
    removeEventListener("pointerup", up, true);
    removeEventListener("pointercancel", up, true);
    st.drag = null;
    onUp(e);
  };
  addEventListener("pointermove", mv, true);
  addEventListener("pointerup", up, true);
  addEventListener("pointercancel", up, true);
}

/** One pointer drags the board; a second finger (added by the pointerdown above) zooms it around the two. */
function startPan(e) {
  e.preventDefault();
  const p0 = { x: e.clientX, y: e.clientY };
  const pts = new Map([[e.pointerId, p0]]); // pointer id → where it was last
  let moved = false;
  st.drag = { kind: "pan", pts };
  $("vp").classList.add("panning");
  const two = () => {
    const [a, b] = [...pts.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
  };
  track(
    (ev) => {
      const last = pts.get(ev.pointerId);
      if (!last) return;
      const now = { x: ev.clientX, y: ev.clientY };
      if (pts.size > 1) {
        const before = two();
        pts.set(ev.pointerId, now);
        const after = two();
        const r = $("vp").getBoundingClientRect();
        const v = zoomAt(st.view, after.d / Math.max(before.d, 1), before.x - r.left, before.y - r.top);
        st.view = { ...v, x: v.x + after.x - before.x, y: v.y + after.y - before.y };
        moved = true;
      } else {
        pts.set(ev.pointerId, now);
        moved ||= Math.hypot(now.x - p0.x, now.y - p0.y) > 3;
        st.view = { ...st.view, x: st.view.x + now.x - last.x, y: st.view.y + now.y - last.y };
      }
      applyView();
    },
    () => {
      $("vp").classList.remove("panning");
      if (!moved) select(null);
    },
  );
}

function startMove(e, id) {
  const it = st.byPin.get(id);
  if (!it) return;
  if (st.linkFrom) return finishLink(id);
  e.preventDefault();
  const w0 = worldAt(e);
  const group = [it.pin, ...(it.pin.kind === "frame" ? framed(it.pin) : [])];
  const start = new Map(group.map((p) => [p.id, { x: p.x, y: p.y }]));
  let moved = false;
  st.drag = { kind: "move" };
  pinEl(id)?.classList.add("drag");
  track(
    (ev) => {
      const w = worldAt(ev);
      const dx = w.x - w0.x;
      const dy = w.y - w0.y;
      moved ||= Math.hypot(dx, dy) * st.view.z > 3;
      if (!moved) return;
      for (const p of group) {
        const s0 = start.get(p.id);
        p.x = Math.round(s0.x + dx);
        p.y = Math.round(s0.y + dy);
        const el = pinEl(p.id);
        if (el) Object.assign(el.style, { left: `${p.x}px`, top: `${p.y}px` });
      }
      drawStrings();
    },
    async () => {
      pinEl(id)?.classList.remove("drag");
      if (!moved) return select({ pin: id });
      await bg("movePins", { moves: group.map((p) => ({ id: p.id, x: p.x, y: p.y })) }).catch((err) => toast(err.message));
      select({ pin: id });
    },
  );
}

function startResize(e, id) {
  const it = st.byPin.get(id);
  if (!it) return;
  e.preventDefault();
  e.stopPropagation();
  const w0 = worldAt(e);
  const s0 = rectOf(it.pin);
  st.drag = { kind: "resize" };
  track(
    (ev) => {
      const w = worldAt(ev);
      it.pin.w = Math.max(120, Math.round(s0.w + w.x - w0.x));
      it.pin.h = Math.max(80, Math.round(s0.h + w.y - w0.y));
      const el = pinEl(id);
      if (el) Object.assign(el.style, { width: `${it.pin.w}px`, height: `${it.pin.h}px` });
      drawStrings();
    },
    () => bg("updatePin", { id, patch: { w: it.pin.w, h: it.pin.h } }).catch((err) => toast(err.message)),
  );
}

function startTie(e, fromId) {
  e.preventDefault();
  e.stopPropagation();
  const from = st.byPin.get(fromId)?.pin;
  if (!from) return;
  const a = anchorOf(from);
  st.drag = { kind: "tie" };
  let over = null;
  track(
    (ev) => {
      const w = worldAt(ev);
      $("temp").setAttribute("d", sagPath(a.x, a.y, w.x, w.y, 0.12, 140));
      const el = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.("[data-pin]");
      if (over && over !== el) over.classList.remove("conn-target");
      over = el && el.dataset.pin !== fromId ? el : null;
      over?.classList.add("conn-target");
    },
    async () => {
      $("temp").setAttribute("d", "");
      over?.classList.remove("conn-target");
      if (over) await tie(fromId, over.dataset.pin);
    },
  );
}

async function tie(aId, bId) {
  const A = st.byPin.get(aId)?.pin;
  const B = st.byPin.get(bId)?.pin;
  if (!A || !B || aId === bId) return;
  const r = await bg("connect", { a: pinRef(A), b: pinRef(B) }).catch((err) => (toast(err.message), null));
  if (!r?.link) return;
  toast(r.created ? "Đã nối sợi chỉ 🧵 — chọn loại ở phần Chi tiết." : "Hai thẻ này đã được nối.");
  st.sel = { link: r.link.id, keep: true };
  if (r.created) setInsp(true);
}

function startLink(id) {
  st.linkFrom = id;
  toast("Bấm vào thẻ cần nối (Esc để huỷ).");
}
async function finishLink(id) {
  const from = st.linkFrom;
  st.linkFrom = null;
  if (from && from !== id) await tie(from, id);
}

$("vp").addEventListener("dblclick", async (e) => {
  if (e.target.closest("[data-pin],.lbl")) return;
  const w = worldAt(e);
  const r = await bg("pin", { boardId: st.board.id, kind: "note", x: w.x - 100, y: w.y - 20 });
  st.sel = { pin: r.pin.id };
  setTimeout(() => pinEl(r.pin.id)?.querySelector("textarea")?.focus(), 350);
});

$("vp").addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const p = vpPoint(e);
      st.view = zoomAt(st.view, Math.exp(-e.deltaY * 0.0022), p.x, p.y);
    } else st.view = { ...st.view, x: st.view.x - e.deltaX, y: st.view.y - e.deltaY };
    applyView();
  },
  { passive: false },
);

// drop a search result from the drawer
$("vp").addEventListener("dragover", (e) => {
  if (e.dataTransfer.types.includes("application/x-lh-ref")) e.preventDefault();
});
$("vp").addEventListener("drop", async (e) => {
  const raw = e.dataTransfer.getData("application/x-lh-ref");
  if (!raw) return;
  e.preventDefault();
  const w = worldAt(e);
  const r = await bg("pin", { boardId: st.board.id, ref: JSON.parse(raw), x: w.x - 110, y: w.y - 20 }).catch((err) => toast(err.message));
  if (r && !r.created) toast("Thẻ này đã có trên bảng.");
});

// ---------- drawer: search sources ----------

async function search() {
  const q = $("q").value;
  const n = (search.seq = (search.seq ?? 0) + 1);
  const list = await bg("search", { q, limit: 60, types: st.type ? [st.type] : null }).catch(() => []);
  if (n !== search.seq) return; // a later query is on its way
  const on = new Set(st.items.map((it) => refKey(pinRef(it.pin))));
  $("results").replaceChildren(
    ...(list.length
      ? list.map((c) => {
          const el = h(
            "div",
            { class: `res${on.has(c.key) ? " on" : ""}`, draggable: "true", dataset: { key: c.key }, title: on.has(c.key) ? "Đã có trên bảng" : "Kéo vào bảng" },
            h("div", { class: "k" }, `${TYPE_ICON[c.type] ?? ""} ${TYPE_LABEL[c.type] ?? ""}${c.site ? ` · ${c.site}` : ""}`),
            h("div", { class: "t" }, cardLabel(c)),
            c.image && (c.type === "shot" || c.type === "image") ? h("img", { src: c.image, alt: "", loading: "lazy", draggable: false }) : null,
            h("button", { class: "add", type: "button", title: "Đưa lên bảng", "aria-label": "Đưa lên bảng", onclick: () => addFromDrawer(c, el) }, "＋"),
          );
          el.addEventListener("dragstart", (e) => {
            e.dataTransfer.setData("application/x-lh-ref", JSON.stringify(c.ref));
            e.dataTransfer.effectAllowed = "copy";
          });
          return el;
        })
      : [h("p", { class: "hint" }, "Không thấy gì. Highlight, lưu trang (bookmark), lưu từ hoặc chụp màn hình trước đã.")]),
  );
}
async function addFromDrawer(c, el) {
  const at = center();
  const r = await bg("pin", { boardId: st.board.id, ref: c.ref, near: { x: at.x - 260, y: at.y - 100 }, cols: 3 }).catch((e) => toast(e.message));
  if (r && !r.created) {
    toast("Thẻ này đã có trên bảng.");
    focusPin(r.pin.id);
  } else if (r) {
    st.reveal = r.pin.id;
    el?.classList.add("on");
    if (narrow.matches) toast("Đã đưa lên bảng."); // the drawer covers the board there
  }
}

// ---------- keyboard ----------

document.addEventListener("keydown", (e) => {
  if (isEditable(e.target)) {
    if (e.key === "Escape") e.target.blur();
    return;
  }
  if (e.key === "Escape") {
    st.linkFrom = null;
    if (narrow.matches && !$("drawer").hidden) return setDrawer(false);
    select(null);
  } else if ((e.key === "Delete" || e.key === "Backspace") && st.sel) {
    e.preventDefault();
    removeSel();
  } else if (e.key === "f" || e.key === "F") fitAll();
  else if (e.key === "n" || e.key === "N") $("addNote").click();
  else if ((e.key === "l" || e.key === "L") && st.sel?.pin) startLink(st.sel.pin);
  else if (e.key === "+" || e.key === "=") $("zoomIn").click();
  else if (e.key === "-") $("zoomOut").click();
});

// ---------- header ----------

$("boardSel").addEventListener("change", (e) => openBoard(e.target.value));
$("newBoard").addEventListener("click", async () => {
  const title = prompt("Tên bảng mới (vụ / chủ đề):", "");
  if (title == null) return;
  const b = await bg("createBoard", { title });
  await openBoard(b.id);
});
$("addNote").addEventListener("click", async () => {
  const c = center();
  const r = await bg("pin", { boardId: st.board.id, kind: "note", x: c.x - 100, y: c.y - 70 });
  st.sel = { pin: r.pin.id };
  setTimeout(() => pinEl(r.pin.id)?.querySelector("textarea")?.focus(), 350);
});
$("addFrame").addEventListener("click", async () => {
  const c = center();
  const r = await bg("pin", { boardId: st.board.id, kind: "frame", text: "Khung mới", x: c.x - 280, y: c.y - 190 });
  st.sel = { pin: r.pin.id };
});
const zoomBy = (f) => {
  const vp = $("vp");
  st.view = zoomAt(st.view, f, vp.clientWidth / 2, vp.clientHeight / 2);
  applyView();
};
$("zoomIn").addEventListener("click", () => zoomBy(1.2));
$("zoomOut").addEventListener("click", () => zoomBy(1 / 1.2));
$("fitBtn").addEventListener("click", fitAll);
$("drawerBtn").addEventListener("click", () => setDrawer($("drawer").hidden));
$("scrim").addEventListener("click", () => setDrawer(false));
for (const id of ["inspBtn", "inspHandle"]) $(id).addEventListener("click", () => setInsp(!$("side").classList.contains("open")));
$("types").replaceChildren(
  ...TYPES.map(([v, l]) =>
    h("button", { class: "chip", type: "button", "aria-pressed": String(st.type === v), dataset: { type: v }, onclick: (e) => {
      st.type = v;
      for (const b of $("types").children) b.setAttribute("aria-pressed", String(b.dataset.type === v));
      search();
    } }, l),
  ),
);
let qT = 0;
$("q").addEventListener("input", () => (clearTimeout(qT), (qT = setTimeout(search, 160))));
for (const t of TOOLS) t.header?.({ st, bg, h, box: $("tools"), toast, rectOf });

// ---------- live updates ----------

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.hub !== "event" || msg.type !== "store:changed") return false;
  const c = msg.payload?.collection;
  if (c == null || WATCH.has(c)) {
    reloadSoon();
    if (c !== "board.pins" && c !== "board.links") clearTimeout(search.t), (search.t = setTimeout(search, 400));
  }
  return false;
});

function fromHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  return { b: p.get("b"), pin: p.get("pin") };
}
addEventListener("hashchange", () => {
  const { b, pin } = fromHash();
  if (b && (b !== st.board?.id || pin)) openBoard(b, { pin });
});

const { b: startB, pin: startPin } = fromHash();
renderViews();
openBoard(startB, { pin: startPin }).then(search);
