// "What else is this related to?" (pure, unit-tested): suggestions from shared tags, shared saved words and shared
// boards, and the AI prompt / reply parsing for AI-suggested strings.
import { KINDS, cardLabel, fold } from "./model.js";

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A matcher for saved words (vocab texts): `hits(text)` → the words found in it. Words of CJK scripts match as
 * substrings, others on word boundaries (so "art" is not found in "start"); one-letter words are ignored.
 */
export function wordMatcher(words) {
  const list = [];
  for (const w of words) {
    const f = fold(w).trim();
    if (!f || [...f].length < (CJK.test(f) ? 2 : 3)) continue;
    list.push({ w, f, re: CJK.test(f) ? null : new RegExp(`(^|[^\\p{L}\\p{N}])${esc(f)}($|[^\\p{L}\\p{N}])`, "u") });
  }
  return {
    size: list.length,
    hits(text) {
      const t = fold(text);
      if (!t) return [];
      return list.filter((x) => (x.re ? x.re.test(t) : t.includes(x.f))).map((x) => x.w);
    },
  };
}

const textOf = (c) => [c.title && c.type !== "quote" ? c.title : "", c.text, c.note].filter(Boolean).join("\n");

/**
 * Suggestions for `src` among `cards` (all cards that could be related).
 *   opts.words     saved word texts (vocab) — "same word" reason
 *   opts.boardsOf  card key → [board titles] it is pinned on — "same board" reason
 *   opts.skip      Set of card keys to leave out (src itself, ends already tied)
 * → [{ card, why, kind, score }] best first.
 */
export function relatedOf(src, cards, { words = [], boardsOf = new Map(), skip = new Set(), limit = 6 } = {}) {
  const m = wordMatcher(words);
  const srcWords = new Set(src.type === "word" ? [src.title] : m.hits(textOf(src)));
  const srcTags = new Set((src.tags ?? []).map((t) => fold(t)));
  const srcBoards = new Set(boardsOf.get(src.key) ?? []);
  const out = [];
  for (const c of cards) {
    if (!c || c.key === src.key || skip.has(c.key) || c.type === "missing") continue;
    const why = [];
    let score = 0;
    let kind = "link";
    const tags = (c.tags ?? []).filter((t) => srcTags.has(fold(t)));
    if (tags.length) {
      why.push(tags.map((t) => `#${t}`).join(" "));
      score += 3 * tags.length;
    }
    if (srcWords.size) {
      const cw = c.type === "word" ? (srcWords.has(c.title) ? [c.title] : []) : m.hits(textOf(c)).filter((w) => srcWords.has(w));
      if (cw.length) {
        why.push(`cùng từ ${cw.slice(0, 3).map((w) => `“${w}”`).join(", ")}`);
        score += 2 * Math.min(cw.length, 3);
        kind = "same";
      }
    }
    const boards = (boardsOf.get(c.key) ?? []).filter((b) => srcBoards.has(b));
    if (boards.length) {
      why.push(`cùng bảng “${boards[0]}”`);
      score += 1;
    }
    if (score) out.push({ card: c, why: why.join(" · "), kind, score, at: c.at ?? 0 });
  }
  out.sort((a, b) => b.score - a.score || b.at - a.at);
  return out.slice(0, limit);
}

// ---------- AI ----------

const KIND_IDS = KINDS.map((k) => k.id);

/** Chat messages asking which of `cands` relate to `src` and how. */
export function aiMessages(src, cands, { lang = "Tiếng Việt" } = {}) {
  const line = (c) => {
    const t = [cardLabel(c), c.type === "word" && c.text ? `(${c.text})` : "", c.note && c.type !== "word" ? `[ghi chú: ${c.note}]` : ""].filter(Boolean).join(" ");
    return t.replace(/\s+/g, " ").slice(0, 400);
  };
  const list = cands.map((c, i) => `${i + 1}. [${c.type}] ${line(c)}`).join("\n");
  return [
    {
      role: "system",
      content:
        "Bạn giúp người dùng nối các ghi chú điều tra / học ngoại ngữ bằng sợi chỉ. Chỉ chọn những mục thật sự liên quan, không bịa. " +
        `Loại sợi chỉ: link (liên quan), support (xác nhận / ủng hộ), contradict (mâu thuẫn), cause (dẫn tới: mục gốc dẫn tới mục kia), same (cùng ý / cùng từ). ` +
        `Trả lời DUY NHẤT một mảng JSON, mỗi phần tử {"n": số thứ tự, "kind": loại, "reason": lý do ngắn bằng ${lang}}. Không có mục nào: [].`,
    },
    { role: "user", content: `Mục gốc: [${src.type}] ${line(src)}\n\nCác mục khác:\n${list}` },
  ];
}

/** The AI's picks: [{ card, kind, reason }] (bad / unknown entries dropped, each candidate once). */
export function parseAiPicks(text, cands) {
  const s = String(text ?? "");
  const a = s.indexOf("[");
  const b = s.lastIndexOf("]");
  if (a < 0 || b <= a) return [];
  let arr;
  try {
    arr = JSON.parse(s.slice(a, b + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(arr)) return [];
  const seen = new Set();
  const out = [];
  for (const x of arr) {
    const n = Number(x?.n);
    const card = Number.isInteger(n) ? cands[n - 1] : null;
    if (!card || seen.has(n)) continue;
    seen.add(n);
    out.push({ card, kind: KIND_IDS.includes(x.kind) ? x.kind : "link", reason: String(x.reason ?? "").slice(0, 200) });
  }
  return out;
}
