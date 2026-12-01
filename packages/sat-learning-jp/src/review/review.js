// Review page (modules/review/review.html, bundled by build.mjs). Home (due / new / levels / streak) →
// session (flip, multiple choice, typing, listening; FSRS rating buttons with the next interval;
// learning cards come back within the session; undo) → summary. Scheduling happens in background.js.
import { call } from "../../../shared/src/rpc.js";
import { h } from "../../../shared/src/dom.js";
import { GRADES, LEVELS, Rating, checkAnswer, cloze, fmtInterval, pickMode, suggestGrade } from "./srs.js";

const $ = (id) => document.getElementById(id);
const LANG = { ja: "Nhật", en: "Anh", zh: "Trung", ko: "Hàn", vi: "Việt" };
const TTS_LANG = { ja: "ja-JP", en: "en-US", zh: "zh-CN", ko: "ko-KR", vi: "vi-VN" };
const REQUEUE_MS = 20 * 60000; // a card due again within this time comes back in the same session

let ids = null; // review exactly these words (#ids=…)
let mode = "mix";
let autoSpeak = false;
let queue = [];
let pos = 0;
let uid = 0;
let done = []; // [{ entry, grade, ok, undo, requeued, levelFrom, levelTo }]
let cur = null; // { entry, phase: "prompt"|"answer", t0, suggested, hinted, picked, result }
let busy = false;
let sessionCounts = null;

function toast(text) {
  $("toast").textContent = text;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => ($("toast").textContent = ""), 2600);
}

async function speak(it) {
  try {
    await call("translate", "speak", { text: it.text, lang: it.lang });
  } catch {
    try {
      chrome.tts.speak(it.text, { lang: TTS_LANG[it.lang] ?? it.lang });
    } catch {}
  }
}

const levelChip = (n) => h("span", { class: "lv", dataset: { lv: String(n) }, title: `Cấp ${n}: ${LEVELS[n - 1].label}` }, `Cấp ${n} · ${LEVELS[n - 1].label}`);

function drawCounts(c) {
  const pills = [];
  if (c) {
    pills.push(h("span", { class: "pill due", "data-count": "due" }, `Đến hạn ${c.due}`));
    pills.push(h("span", { class: "pill new", "data-count": "new" }, `Mới hôm nay ${Math.min(c.fresh, c.newLeft)}`));
  }
  $("counts").replaceChildren(...pills);
}

// ---------- home ----------

async function home() {
  cur = null;
  const [c, st] = await Promise.all([call("review", "counts"), call("review", "stats", { days: 14 })]);
  drawCounts(c);
  const total = c.due + Math.min(c.fresh, c.newLeft);
  const max = Math.max(1, ...st.levels);
  const levels = h(
    "div",
    { class: "levels", "data-levels": "" },
    ...st.levels.map((n, i) =>
      h(
        "div",
        { class: "lrow" },
        h("span", { class: "lname" }, `${i + 1}. ${LEVELS[i].label}`),
        h("span", { class: "ltrack" }, h("span", { class: "lbar", dataset: { lv: String(i + 1) }, style: { width: `${(n / max) * 100}%` } })),
        h("span", { class: "lnum" }, String(n)),
      ),
    ),
  );
  const daily = h(
    "div",
    { class: "spark", "aria-label": "Lượt ôn 14 ngày qua" },
    ...st.daily.map((d) => {
      const peak = Math.max(1, ...st.daily.map((x) => x.n));
      return h("span", { class: "sbar", title: `${new Date(d.day).toLocaleDateString("vi-VN")}: ${d.n} lượt, nhớ ${d.ok}`, style: { height: `${Math.max(d.n ? 6 : 2, (d.n / peak) * 100)}%` } });
    }),
  );
  const startBtn = h(
    "button",
    { class: "btn primary big", "data-act": "start", disabled: !total && !ids, onclick: () => start() },
    ids ? `Ôn ${ids.length} từ đã chọn` : total ? `Bắt đầu ôn (${total} thẻ)` : "Chưa có thẻ nào cần ôn",
  );
  const more = !ids && !c.due && c.fresh > c.newLeft
    ? h("button", { class: "btn", "data-act": "more-new", onclick: () => start({ extraNew: true }) }, "Học thêm từ mới")
    : null;
  $("main").replaceChildren(
    h(
      "section",
      { class: "home" },
      h(
        "div",
        { class: "tiles" },
        tile(c.due, "Từ đến hạn", "due"),
        tile(Math.min(c.fresh, c.newLeft), `Từ mới hôm nay (còn ${c.fresh} từ chưa học)`, "new"),
        tile(st.dueTomorrow, "Đến hạn ngày mai", "tomorrow"),
        tile(st.streak, "Ngày ôn liên tiếp", "streak"),
        tile(st.accuracy == null ? "–" : `${Math.round(st.accuracy * 100)}%`, "Nhớ đúng (14 ngày)", "acc"),
      ),
      h("div", { class: "startrow" }, startBtn, more),
      c.total ? null : h("p", { class: "muted" }, "Sổ từ đang trống: lưu vài từ khi đọc (popup tra từ → Lưu) rồi quay lại đây."),
      h("h2", {}, "Cấp ghi nhớ"),
      levels,
      h("h2", {}, "Lượt ôn 14 ngày qua"),
      daily,
      h("p", { class: "hint" }, "Phím tắt khi ôn: Space hiện đáp án · 1–4 chấm điểm (Quên / Khó / Nhớ / Dễ) · Enter chọn mức gợi ý · S nghe · U hoàn tác."),
    ),
  );
  if (total || ids) startBtn.focus();
}

const tile = (v, label, k) => h("div", { class: "tile", dataset: { tile: k } }, h("b", {}, String(v)), h("span", {}, label));

// ---------- session ----------

async function start({ extraNew = false } = {}) {
  const r = await call("review", "session", { ids, ...(extraNew ? { extraNew: true } : {}) });
  if (extraNew && !r.cards.length) {
    // allowance used up: take the next new words anyway
    const more = await call("review", "session", { ids: null, limit: 10, extraNew: true });
    r.cards = more.cards;
  }
  sessionCounts = r.counts;
  autoSpeak = r.autoSpeak;
  queue = r.cards.map((c) => ({ ...c, uid: ++uid }));
  pos = 0;
  done = [];
  if (!queue.length) {
    toast("Không còn thẻ nào để ôn.");
    return home();
  }
  show();
}

function show() {
  if (pos >= queue.length) return summary();
  const entry = queue[pos];
  const m = pickMode(mode, entry.modes, { fresh: entry.fresh && !entry.seen });
  cur = { entry, mode: m, phase: "prompt", t0: performance.now(), suggested: null, hinted: false, picked: null, result: null };
  draw();
  if (m === "listen" || (autoSpeak && m === "flip")) speak(entry.item);
}

function progress() {
  const n = queue.length;
  return h(
    "div",
    { class: "prog" },
    h("span", { class: "ptrack" }, h("span", { class: "pbar", style: { width: `${(pos / Math.max(1, n)) * 100}%` } })),
    h("span", { class: "muted", "data-progress": "" }, `${pos + 1} / ${n}`),
  );
}

function wordHead(it, level, { hideWord = false } = {}) {
  return h(
    "div",
    { class: "whead" },
    hideWord ? h("span", { class: "word hidden-word" }, "？") : h("span", { class: "word", lang: it.lang, "data-word": "" }, it.text),
    h("span", { class: "lang" }, LANG[it.lang] ?? it.lang),
    levelChip(level),
    h("button", { class: "icon", title: "Nghe (S)", "aria-label": "Nghe", onclick: () => speak(it) }, "🔊"),
  );
}

function sentenceNode(entry, { blank = false } = {}) {
  const it = entry.item;
  if (!entry.sentence) return null;
  const c = cloze(entry.sentence, it);
  if (!c) return blank ? null : h("p", { class: "sent", lang: it.lang }, entry.sentence);
  return h("p", { class: "sent", lang: it.lang }, c.before, h(blank ? "span" : "mark", { class: blank ? "blank" : "hit" }, blank ? "＿＿＿" : c.blank), c.after);
}

function backNode(entry, { meaning = true } = {}) {
  const it = entry.item;
  const sub = [it.reading, it.ipa, it.hanviet].filter(Boolean).join(" · ");
  const src = entry.url
    ? h("a", { class: "src", href: entry.url, target: "_blank", rel: "noopener" }, entry.title || (() => {
        try {
          return new URL(entry.url).hostname;
        } catch {
          return entry.url;
        }
      })())
    : null;
  return h(
    "div",
    { class: "back", "data-back": "" },
    sub ? h("p", { class: "sub", lang: it.lang }, sub) : null,
    !meaning ? null : h("p", { class: "meaning" }, it.meaning || h("span", { class: "muted" }, "(chưa có nghĩa — thêm trong sổ từ)")),
    sentenceNode(entry),
    it.note ? h("p", { class: "note" }, it.note) : null,
    src ? h("p", { class: "muted small" }, "Gặp ở: ", src) : null,
  );
}

function rateBar() {
  const prev = cur.entry.preview ?? {};
  return h(
    "div",
    { class: "rate", role: "group", "aria-label": "Chấm điểm" },
    ...GRADES.map((g) =>
      h(
        "button",
        {
          class: `grade g${g.g}${cur.suggested === g.g ? " sug" : ""}`,
          dataset: { grade: String(g.g) },
          title: `Phím ${g.key}`,
          onclick: () => rate(g.g),
        },
        h("b", {}, g.label),
        h("span", {}, prev[g.g] ? fmtInterval(prev[g.g]) : ""),
      ),
    ),
  );
}

function draw() {
  const { entry, mode: m, phase } = cur;
  const it = entry.item;
  const body = [];
  const answer = phase === "answer";
  if (m === "flip") {
    body.push(wordHead(it, entry.level));
    if (!answer) body.push(h("button", { class: "btn primary reveal", "data-act": "reveal", onclick: reveal }, "Hiện đáp án (Space)"));
  } else if (m === "choice") {
    body.push(wordHead(it, entry.level));
    body.push(
      h(
        "div",
        { class: "choices" },
        ...entry.choices.options.map((o, i) =>
          h(
            "button",
            {
              class: `choice${answer && i === entry.choices.answer ? " right" : ""}${answer && i === cur.picked && i !== entry.choices.answer ? " wrong" : ""}`,
              dataset: { choice: String(i) },
              disabled: answer,
              onclick: () => choose(i),
            },
            h("kbd", {}, String(i + 1)),
            o,
          ),
        ),
      ),
    );
  } else {
    // type / listen
    const listen = m === "listen";
    if (answer) body.push(wordHead(it, entry.level));
    else {
      body.push(
        h(
          "div",
          { class: "whead" },
          h("span", { class: "lang" }, LANG[it.lang] ?? it.lang),
          levelChip(entry.level),
          listen ? h("button", { class: "btn", "data-act": "replay", onclick: () => speak(it) }, "🔊 Nghe lại (S)") : null,
        ),
      );
      if (!listen) {
        if (it.meaning) body.push(h("p", { class: "meaning prompt" }, it.meaning));
        const s = sentenceNode(entry, { blank: true });
        if (s) body.push(s);
      } else body.push(h("p", { class: "muted" }, "Nghe rồi gõ lại từ."));
    }
    const input = h("input", {
      type: "text",
      class: "answer",
      "data-answer": "",
      lang: it.lang,
      autocomplete: "off",
      spellcheck: "false",
      placeholder: it.lang === "ja" ? "Gõ từ (chữ Hán hoặc kana)" : "Gõ từ",
      disabled: answer,
      value: cur.typed ?? "",
      onkeydown: (e) => {
        if (e.key === "Enter" && !e.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          submit(input.value);
        }
      },
    });
    body.push(h("div", { class: "typerow" }, input, !answer ? h("button", { class: "btn", "data-act": "check", onclick: () => submit(input.value) }, "Kiểm tra") : null));
    if (!answer) {
      body.push(
        h(
          "div",
          { class: "helps" },
          h("button", { class: "lnk", "data-act": "hint", onclick: hint }, "Gợi ý"),
          h("button", { class: "lnk", "data-act": "giveup", onclick: () => submit("") }, "Không nhớ"),
          cur.hinted ? h("span", { class: "muted", "data-hint": "" }, hintText(it)) : null,
        ),
      );
    }
    if (answer && cur.result) {
      body.push(
        h(
          "p",
          { class: `verdict ${cur.result.ok ? "ok" : "bad"}`, "data-verdict": cur.result.ok ? "ok" : "bad" },
          cur.result.ok ? (cur.result.close ? "Gần đúng (sai một chữ)" : "Đúng") : cur.typed ? `Chưa đúng — bạn gõ “${cur.typed}”` : "Đáp án",
        ),
      );
    }
    queueMicrotask(() => !answer && input.focus());
  }
  if (answer) {
    body.push(backNode(entry, { meaning: m !== "choice" }));
    body.push(rateBar());
    body.push(h("p", { class: "hint" }, cur.suggested ? "Enter = mức gợi ý (viền đậm) · 1–4 để chọn mức khác" : "1 Quên · 2 Khó · 3 Nhớ · 4 Dễ"));
  }
  $("main").replaceChildren(
    progress(),
    h("section", { class: `card mode-${m}`, dataset: { mode: m, phase } }, ...body),
    h(
      "div",
      { class: "sesacts" },
      h("button", { class: "lnk", "data-act": "undo", disabled: !done.length || busy, onclick: undo }, "Hoàn tác (U)"),
      h("button", { class: "lnk", "data-act": "end", onclick: summary }, "Kết thúc phiên"),
    ),
  );
}

const hintText = (it) => {
  const first = [...it.text][0];
  const len = [...it.text].length;
  return it.lang === "ja" && it.reading ? `Cách đọc: ${it.reading}` : `Bắt đầu bằng “${first}”, ${len} chữ`;
};

function hint() {
  cur.hinted = true;
  cur.typed = document.querySelector("[data-answer]")?.value ?? "";
  draw();
}

function reveal() {
  if (cur?.phase !== "prompt") return;
  cur.phase = "answer";
  draw();
  if (autoSpeak) speak(cur.entry.item);
}

function choose(i) {
  if (cur?.phase !== "prompt" || cur.mode !== "choice") return;
  cur.picked = i;
  const ok = i === cur.entry.choices.answer;
  cur.suggested = suggestGrade({ ok, ms: performance.now() - cur.t0 });
  cur.phase = "answer";
  draw();
}

function submit(text) {
  if (cur?.phase !== "prompt") return;
  cur.typed = text.trim();
  const r = checkAnswer(cur.typed, cur.entry.item);
  cur.result = r;
  cur.suggested = suggestGrade({ ok: r.ok, close: r.close, hinted: cur.hinted, ms: performance.now() - cur.t0 });
  cur.phase = "answer";
  draw();
  speak(cur.entry.item);
}

async function rate(grade) {
  if (busy || cur?.phase !== "answer") return;
  busy = true;
  const entry = cur.entry;
  try {
    const r = await call("review", "rate", { id: entry.item.id, grade, ms: performance.now() - cur.t0, mode: cur.mode });
    const rec = { entry, grade, ok: grade > Rating.Again, undo: r.undo, levelFrom: entry.level, levelTo: r.level, requeued: null };
    if (r.rec.due - Date.now() < REQUEUE_MS) {
      const again = { ...entry, rec: r.rec, level: r.level, preview: r.preview, fresh: false, seen: true, uid: ++uid };
      queue.splice(Math.min(queue.length, pos + 4), 0, again);
      rec.requeued = again.uid;
    }
    done.push(rec);
    pos++;
  } catch (e) {
    toast(`Không lưu được: ${e.message}`);
  } finally {
    busy = false;
  }
  show();
}

async function undo() {
  if (busy || !done.length) return;
  busy = true;
  const last = done.pop();
  try {
    await call("review", "undo", last.undo);
    if (last.requeued) queue = queue.filter((e) => e.uid !== last.requeued);
    pos = Math.max(0, pos - 1);
    queue[pos] = last.entry;
    toast("Đã hoàn tác lần chấm điểm vừa rồi.");
  } catch (e) {
    done.push(last);
    toast(`Không hoàn tác được: ${e.message}`);
  } finally {
    busy = false;
  }
  show();
}

async function summary() {
  cur = null;
  const n = done.length;
  const ok = done.filter((d) => d.ok).length;
  const words = new Map();
  for (const d of done) words.set(d.entry.item.id, d);
  const up = [...words.values()].filter((d) => d.levelTo > d.levelFrom).length;
  const c = await call("review", "counts").catch(() => null);
  drawCounts(c);
  const left = c ? c.due + Math.min(c.fresh, c.newLeft) : 0;
  $("main").replaceChildren(
    h(
      "section",
      { class: "home done", "data-summary": "" },
      h("h2", {}, n ? "Xong phiên ôn" : "Chưa chấm thẻ nào"),
      h(
        "div",
        { class: "tiles" },
        tile(words.size, "Từ đã ôn", "words"),
        tile(n, "Lượt chấm", "reviews"),
        tile(n ? `${Math.round((ok / n) * 100)}%` : "–", "Nhớ đúng", "acc"),
        tile(up, "Từ lên cấp", "up"),
      ),
      h(
        "div",
        { class: "startrow" },
        left && !ids ? h("button", { class: "btn primary big", "data-act": "again", onclick: () => start() }, `Ôn tiếp (${left} thẻ)`) : null,
        h("button", { class: "btn", "data-act": "home", onclick: () => ((ids = null), (location.hash = ""), home()) }, "Về trang ôn tập"),
      ),
      done.length
        ? h(
            "ul",
            { class: "log" },
            ...[...words.values()].map((d) =>
              h("li", {}, h("b", { lang: d.entry.item.lang }, d.entry.item.text), " — ", d.entry.item.meaning ?? "", " ", levelChip(d.levelTo)),
            ),
          )
        : null,
    ),
  );
}

// ---------- keys ----------

document.addEventListener("keydown", (e) => {
  if (!cur || e.ctrlKey && e.key.toLowerCase() !== "z" || e.altKey || e.metaKey) return;
  const typing = e.target instanceof HTMLInputElement && !e.target.disabled;
  if (typing) return; // Enter handled by the input
  const k = e.key.toLowerCase();
  if (k === "u" || (e.ctrlKey && k === "z")) {
    e.preventDefault();
    return undo();
  }
  if (k === "s") return speak(cur.entry.item);
  if (cur.phase === "prompt") {
    if (cur.mode === "choice" && /^[1-4]$/.test(k)) return choose(Number(k) - 1);
    if (cur.mode === "flip" && (k === " " || k === "enter")) {
      e.preventDefault();
      return reveal();
    }
    return;
  }
  if (/^[1-4]$/.test(k)) return rate(Number(k));
  if ((k === "enter" || k === " ") && cur.suggested) {
    e.preventDefault();
    return rate(cur.suggested);
  }
  if (k === " " && !cur.suggested) e.preventDefault();
});

// ---------- boot ----------

async function boot() {
  const m = location.hash.match(/ids=([^&]+)/);
  ids = m ? decodeURIComponent(m[1]).split("\n").filter(Boolean) : null;
  const s = (await chrome.storage.sync.get("m:review"))["m:review"] ?? {};
  mode = s.mode ?? "mix";
  $("mode").value = mode;
  $("mode").addEventListener("change", async (e) => {
    mode = e.target.value;
    const cur0 = (await chrome.storage.sync.get("m:review"))["m:review"] ?? {};
    await chrome.storage.sync.set({ "m:review": mode === "mix" ? (({ mode: _, ...rest }) => rest)(cur0) : { ...cur0, mode } });
    if (cur?.phase === "prompt") show();
  });
  await home();
}

window.addEventListener("hashchange", () => boot());
boot();
