// Content side of the focus module (top frame only): menu items + shortcuts, the small timer pill
// shown on pages during a session, the reading ruler (line / paragraph spotlight) and the reader
// switch (the reader itself — Readability + view — is injected on demand: reader.js).
import { ownedHost } from "../../../../shared/src/inject.js";

const STATE = "focus:state";
const svg = (b) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${b}</svg>`;
const I_TREE = svg('<path d="M12 22v-6"/><path d="M12 3c-3 3-6 6-6 9a6 6 0 0 0 12 0c0-3-3-6-6-9z"/><path d="M9 15l3 2 3-3"/>');
const I_BOOK = svg('<path d="M4 5a2 2 0 0 1 2-2h5v17H6a2 2 0 0 0-2 2z"/><path d="M20 5a2 2 0 0 0-2-2h-5v17h5a2 2 0 0 1 2 2z"/>');
const I_RULER = svg('<rect x="2" y="9" width="20" height="6" rx="1.5"/><path d="M2 5h20M2 19h20" opacity=".5"/>');
const LABEL = { work: "Tập trung", short: "Nghỉ ngắn", long: "Nghỉ dài", ready: "Chờ bắt đầu" };

let ctxRef = null;
let st = null;

// ---------- pill ----------

let pill = null;
let pillTimer = 0;
let pillHidden = false;

const fmt = (ms) => {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};

function drawPill() {
  const want = ctxRef?.settings.pill && st && st.phase && st.phase !== "idle" && !pillHidden;
  if (!want) {
    pill?.remove();
    pill = null;
    clearInterval(pillTimer);
    pillTimer = 0;
    return;
  }
  if (!pill) {
    pill = ownedHost("lens-hub-focus-pill");
    pill.dataset.lhUi = "";
    const root = pill.attachShadow({ mode: "open" });
    root.innerHTML = `<style>
      .p{position:fixed;z-index:2147483646;top:12px;right:12px;display:flex;align-items:center;gap:6px;padding:4px 6px 4px 10px;border-radius:999px;
        font:600 13px/1.2 system-ui,"Segoe UI",sans-serif;color:#fff;background:#1f1f1fe6;box-shadow:0 3px 12px #0003;user-select:none}
      .dot{width:9px;height:9px;border-radius:50%;background:var(--c,#888)}
      .t{cursor:pointer;font-variant-numeric:tabular-nums} .t:hover{text-decoration:underline}
      button{all:unset;cursor:pointer;width:22px;height:22px;display:grid;place-items:center;border-radius:50%;font-size:12px;color:#ddd}
      button:hover{background:#ffffff26;color:#fff} button:focus-visible{outline:2px solid #6aa8ff}
    </style><div class="p" role="status"><span class="dot"></span><span class="t" data-act="open" title="Mở trang Tập trung"></span>
      <button data-act="toggle" title="Tạm dừng / tiếp tục"></button><button data-act="hide" title="Ẩn trên trang này">✕</button></div>`;
    root.addEventListener("click", (e) => {
      const a = e.target.closest("[data-act]")?.dataset.act;
      if (a === "open") ctxRef.call("openPage").catch(() => {});
      if (a === "toggle") ctxRef.call(st?.phase === "ready" ? "start" : "toggle").catch(() => {});
      if (a === "hide") {
        pillHidden = true;
        drawPill();
      }
    });
    document.documentElement.append(pill);
  }
  const root = pill.shadowRoot;
  const left = st.paused ? st.left ?? 0 : Math.max(0, (st.endsAt ?? 0) - Date.now());
  const color = st.phase === "work" ? "#3fb36b" : st.phase === "ready" ? "#999" : "#5b9cf0";
  root.querySelector(".p").style.setProperty("--c", st.paused ? "#e8a23a" : color);
  root.querySelector(".t").textContent = st.phase === "ready" ? (st.next === "work" ? "Hết giờ nghỉ" : "Xong phiên — nghỉ thôi") : `${st.paused ? "Tạm dừng" : LABEL[st.phase]} ${fmt(left)}`;
  root.querySelector("[data-act=toggle]").textContent = st.phase === "ready" ? "▶" : st.paused ? "▶" : "❚❚";
  if (!pillTimer && st.phase !== "ready") pillTimer = setInterval(drawPill, 1000);
  if (st.phase === "ready" || st.paused) {
    clearInterval(pillTimer);
    pillTimer = 0;
  }
}

// ---------- reading ruler ----------

let ruler = null; // { host, band, onMove, onKey, onScroll }
let lastXY = null;
const BLOCKS = "p,li,h1,h2,h3,h4,h5,h6,blockquote,pre,dd,dt,figcaption,td,th";

function placeBand() {
  if (!ruler || !lastXY) return;
  const cfg = ctxRef.settings.ruler ?? {};
  const [x, y] = lastXY;
  const b = ruler.band;
  const el = document.elementFromPoint(x, y);
  if (cfg.mode === "paragraph") {
    const blk = el?.closest?.(BLOCKS);
    if (blk && !blk.closest("[data-lh-ui]")) {
      const r = blk.getBoundingClientRect();
      Object.assign(b.style, { top: `${r.top - 6}px`, left: `${r.left - 8}px`, width: `${r.width + 16}px`, height: `${r.height + 12}px` });
      return;
    }
  }
  const lh = el ? parseFloat(getComputedStyle(el).lineHeight) || parseFloat(getComputedStyle(el).fontSize) * 1.4 || 24 : 24;
  const hgt = Math.max(16, Math.min(400, lh * (Number(cfg.lines) || 3)));
  Object.assign(b.style, { top: `${y - hgt / 2}px`, left: "0px", width: "100vw", height: `${hgt}px` });
}

function rulerOn() {
  if (ruler) return;
  const host = ownedHost("lens-hub-focus-ruler");
  host.dataset.lhUi = "";
  const root = host.attachShadow({ mode: "open" });
  const dim = Math.max(0.15, Math.min(0.9, Number(ctxRef.settings.ruler?.dim) || 0.55));
  root.innerHTML = `<style>
    .b{position:fixed;z-index:2147483645;pointer-events:none;top:-9999px;left:0;width:100vw;height:72px;border-radius:6px;
      box-shadow:0 0 0 200vmax rgba(10,12,16,${dim});outline:2px solid rgba(106,168,255,.55);transition:top .06s linear,height .1s,left .1s,width .1s}
  </style><div class="b" data-ruler-band></div>`;
  document.documentElement.append(host);
  const band = root.querySelector(".b");
  const onMove = (e) => {
    lastXY = [e.clientX, e.clientY];
    requestAnimationFrame(placeBand);
  };
  const onScroll = () => requestAnimationFrame(placeBand);
  const onKey = (e) => {
    if (e.key === "Escape") rulerOff();
  };
  addEventListener("pointermove", onMove, { passive: true });
  addEventListener("scroll", onScroll, { passive: true, capture: true });
  addEventListener("keydown", onKey, true);
  ruler = { host, band, onMove, onScroll, onKey };
  lastXY ??= [innerWidth / 2, innerHeight / 3];
  placeBand();
}

function rulerOff() {
  if (!ruler) return;
  removeEventListener("pointermove", ruler.onMove);
  removeEventListener("scroll", ruler.onScroll, { capture: true });
  removeEventListener("keydown", ruler.onKey, true);
  ruler.host.remove();
  ruler = null;
}

// ---------- reader ----------

async function readerToggle(on) {
  if (on === false && !globalThis.__lhReader?.isOpen()) return;
  if (!globalThis.__lhReader) await ctxRef.call("injectReader");
  globalThis.__lhReader?.toggle(ctxRef.settings.reader ?? {}, (patch) => ctxRef.call("saveReader", patch).catch(() => {}), on);
}

// ---------- wiring ----------

const onStorage = (changes, area) => {
  if (area === "local" && changes[STATE]) {
    st = changes[STATE].newValue ?? null;
    if (st?.phase === "idle") pillHidden = false;
    drawPill();
  }
};

export default {
  init(ctx) {
    if (!ctx.isTop) return;
    ctxRef = ctx;
    chrome.storage.local.get(STATE).then((r) => {
      st = r[STATE] ?? null;
      drawPill();
    });
    chrome.storage.onChanged.addListener(onStorage);
    ctx.onSettings(() => {
      drawPill();
      if (ruler) {
        rulerOff();
        rulerOn();
      }
    });
    ctx.onMessage("ruler", ({ on } = {}) => ((on ?? !ruler) ? rulerOn() : rulerOff(), !!ruler));
    ctx.onMessage("reader", ({ on } = {}) => readerToggle(on).then(() => !!globalThis.__lhReader?.isOpen()));
    ctx.shortcuts.on("page", () => ctx.call("openPage"));
    ctx.shortcuts.on("toggle", () => ctx.call(st?.phase === "ready" ? "start" : "toggle"));
    ctx.shortcuts.on("reader", () => readerToggle());
    ctx.shortcuts.on("ruler", () => (ruler ? rulerOff() : rulerOn()));
    ctx.menu.add({ id: "page", label: "Tập trung (Pomodoro, chặn trang, âm thanh)", short: "Tập trung", icon: I_TREE, type: "action", order: 70, run: () => ctx.call("openPage") });
    ctx.menu.add({
      id: "reader",
      label: "Chế độ đọc",
      short: "Đọc",
      icon: I_BOOK,
      type: "toggle",
      order: 71,
      get: () => !!globalThis.__lhReader?.isOpen(),
      set: (on) => readerToggle(on),
    });
    ctx.menu.add({ id: "ruler", label: "Thước đọc", short: "Thước", icon: I_RULER, type: "toggle", order: 72, get: () => !!ruler, set: (on) => (on ? rulerOn() : rulerOff()) });
  },
  destroy() {
    chrome.storage.onChanged.removeListener(onStorage);
    clearInterval(pillTimer);
    pill?.remove();
    pill = null;
    rulerOff();
    globalThis.__lhReader?.isOpen() && globalThis.__lhReader.toggle({}, () => {}, false);
  },
};
