// Hán Việt annotation layer (pure, unit-tested in hanviet.test.mjs).
// A word's Hán Việt = the Hán Việt of each of its kanji, joined (勉強 → MIỄN CƯỜNG). The per-kanji
// readings come from Mazii's kanji search (`mean` in the javi dictionary: "GIÁO, HIỆU, HÀO" → first).

/** Kanji that can carry a Hán Việt reading (々 repeats the previous one). */
export const HV_KANJI = /[㐀-䶿一-鿿豈-﫿々]|[\uD840-\uD87E][\uDC00-\uDFFF]/u;
const isKanji = (ch) => HV_KANJI.test(ch);

/** Mazii kanji `mean` → the first Hán Việt reading, upper case ("" when none). */
export function firstHanviet(mean) {
  const t = String(mean ?? "")
    .replace(/<[^>]*>/g, "")
    .split(/[,、;，/|]/)[0]
    .replace(/\s+/g, " ")
    .trim();
  return t.toLocaleUpperCase("vi");
}

/** Unique kanji of some texts that need a reading (々 excluded), in order. */
export function kanjiIn(texts) {
  const out = new Set();
  for (const t of texts ?? []) for (const ch of String(t)) if (isKanji(ch) && ch !== "々") out.add(ch);
  return [...out];
}

/**
 * Hán Việt of a run of kanji. hvOf(ch) → string ("" = no reading) | undefined (not known yet).
 * → { ann, missing } — ann "" when nothing to show; missing: a kanji is not known yet.
 */
export function runHanviet(run, hvOf) {
  const parts = [];
  let prev = "";
  let missing = false;
  for (const ch of run) {
    const hv = ch === "々" ? prev : hvOf(ch);
    if (hv === undefined) missing = true;
    else if (hv) parts.push(hv);
    prev = hv ?? "";
  }
  return { ann: missing ? "" : parts.join(" "), missing };
}

/**
 * Persistent per-kanji cache with batched, rate-limited fetching (no chrome.* — deps injected).
 *   load() → Promise<{ [kanji]: hv }>        persisted map
 *   save(obj) → Promise                      persist (debounced by `saveMs`)
 *   fetch(query) → Promise<[{ kanji, hanviet }]>   one Mazii kanji search for up to `batch` kanji
 * Kanji Mazii doesn't return are stored as "" (asked once). A failed request leaves its kanji
 * unknown for this session (`failed`), so pages don't keep hammering a broken endpoint.
 */
export function createHanvietCache({ load, save, fetch, batch = 10, gap = 300, saveMs = 1000, max = 20000 }) {
  let map = null;
  let loading = null;
  const failed = new Set();
  const queue = new Set();
  let waiters = [];
  let pumping = false;
  let saveTimer = 0;
  let lastError = "";

  const ready = () =>
    (loading ??= Promise.resolve()
      .then(load)
      .catch(() => ({}))
      .then((o) => (map = new Map(Object.entries(o ?? {})))));

  function persist() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      while (map.size > max) map.delete(map.keys().next().value);
      Promise.resolve(save(Object.fromEntries(map))).catch(() => {});
    }, saveMs);
  }

  const known = (ch) => map.has(ch) || failed.has(ch);
  function wake() {
    waiters = waiters.filter((w) => {
      if (w.chars.some((c) => !known(c))) return true;
      w.ok();
      return false;
    });
  }

  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (queue.size) {
        const chunk = [...queue].slice(0, batch);
        chunk.forEach((c) => queue.delete(c));
        try {
          const res = await fetch(chunk.join(""));
          for (const r of res ?? []) if (r?.kanji && chunk.includes(r.kanji)) map.set(r.kanji, firstHanviet(r.hanviet));
          for (const c of chunk) if (!map.has(c)) map.set(c, "");
          lastError = "";
          persist();
        } catch (e) {
          for (const c of chunk) failed.add(c);
          lastError = e?.message || String(e);
        }
        wake();
        if (queue.size) await new Promise((r) => setTimeout(r, gap));
      }
    } finally {
      pumping = false;
      wake();
    }
  }

  return {
    ready,
    /** Known reading: string ("" = none) | undefined. Call after ready(). */
    get: (ch) => map?.get(ch),
    /** Fetch the unknown ones among `chars`; resolves when all are known / failed, or after `wait` ms. */
    async want(chars, wait = 1500) {
      await ready();
      const need = chars.filter((c) => !known(c));
      if (!need.length) return true;
      need.forEach((c) => queue.add(c));
      const done = new Promise((ok) => waiters.push({ chars: need, ok }));
      pump();
      let t;
      const r = await Promise.race([done.then(() => true), new Promise((ok) => (t = setTimeout(() => ok(false), wait)))]);
      clearTimeout(t);
      return r;
    },
    isFailed: (ch) => failed.has(ch),
    get lastError() {
      return lastError;
    },
    get size() {
      return map?.size ?? 0;
    },
    clearFailed: () => failed.clear(),
  };
}

/** Split a string into runs of kanji / other characters: [{ t, kanji }]. */
function runs(s) {
  const out = [];
  for (const ch of s) {
    const k = isKanji(ch);
    const last = out[out.length - 1];
    if (last && last.kanji === k) last.t += ch;
    else out.push({ t: ch, kanji: k });
  }
  return out;
}

/**
 * One text → layer segments [{ text, ann?, key? }]. tokens = furigana `tokens` output for this text
 * ([{ surface, basic, start, end }]) or null (no tokenizer: every kanji run is a word).
 * → { segs, missing }
 */
export function hanvietSegments(text, tokens, hvOf) {
  const segs = [];
  let missing = false;
  const pushText = (t) => {
    if (!t) return;
    const last = segs[segs.length - 1];
    if (last && !last.ann) last.text += t;
    else segs.push({ text: t });
  };
  const words = [];
  let pos = 0;
  for (const tk of tokens ?? []) {
    if (tk.start !== pos || text.slice(tk.start, tk.end) !== tk.surface) {
      words.length = 0; // tokens don't match the text → fall back to kanji runs
      pos = 0;
      break;
    }
    words.push({ t: tk.surface, key: tk.basic || tk.surface });
    pos = tk.end;
  }
  if (!words.length || pos !== text.length) {
    words.length = 0;
    words.push(...runs(text).map((r) => ({ t: r.t, key: r.t })));
  }
  for (const w of words) {
    for (const r of runs(w.t)) {
      if (!r.kanji) {
        pushText(r.t);
        continue;
      }
      const hv = runHanviet(r.t, hvOf);
      if (hv.missing) missing = true;
      if (hv.ann) segs.push({ text: r.t, ann: hv.ann, key: w.key });
      else pushText(r.t);
    }
  }
  return { segs, missing };
}
