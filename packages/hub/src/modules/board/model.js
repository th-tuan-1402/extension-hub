// Board module — data model (pure, shared by background, content and the board page; unit-tested).
//
// Records (store module, docs/MODULES.md › Data):
//   board.links   { a: Ref, b: Ref, kind, label, note, dir }        one "red string"; global, not owned by a board
//   board.boards  { title, note, order }                              a board = one layout of cards
//   board.pins    key = board id; { ref?: Ref, kind, x, y, w, h, text, color, snap }   a card on a board
// Ref = { c: <collection>, id } — what a string end / card points at. A free note or a frame is a pin itself:
// its ref is { c: "board.pins", id: <pin id> }.

export const LINKS = "board.links";
export const BOARDS = "board.boards";
export const PINS = "board.pins";

/** Kinds of strings: color + Vietnamese label; `arrow` = drawn from a to b. */
export const KINDS = [
  { id: "link", label: "Liên quan", color: "#d12f2f" },
  { id: "support", label: "Xác nhận", color: "#2e9d4f" },
  { id: "contradict", label: "Mâu thuẫn", color: "#2f6fd1" },
  { id: "cause", label: "Dẫn tới", color: "#e08a1e", arrow: true },
  { id: "same", label: "Cùng ý / cùng từ", color: "#8a4fd1" },
];
export const kindOf = (id) => KINDS.find((k) => k.id === id) ?? KINDS[0];

/** Collections a card / string end may point at → card type. */
export const SOURCES = {
  "highlight.items": "quote",
  "highlight.pages": "page",
  "vocab.items": "word",
  "capture.history": "shot",
  "board.pins": "note",
};
export const TYPE_LABEL = { quote: "Trích dẫn", image: "Ảnh", page: "Trang", word: "Từ", shot: "Ảnh chụp", note: "Ghi chú", frame: "Khung", missing: "Không còn" };

export const refKey = (r) => (r && r.c && r.id ? `${r.c}|${r.id}` : "");
export const sameRef = (a, b) => !!a && !!b && a.c === b.c && a.id === b.id;
export const pairKey = (a, b) => [refKey(a), refKey(b)].sort().join("~");
export const isRef = (r) => !!r && typeof r.c === "string" && typeof r.id === "string" && r.c in SOURCES && !!r.id;
export const pinRef = (pin) => (pin?.ref && isRef(pin.ref) ? pin.ref : { c: PINS, id: pin.id });

export function siteOf(href) {
  try {
    const u = new URL(href);
    if (u.protocol === "file:") return "file";
    return u.hostname.replace(/^www\./, "") || u.protocol.replace(":", "");
  } catch {
    return "";
  }
}

const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** What a card / string end shows, from its source record (null / deleted → "missing"). */
export function cardOf(ref, rec) {
  const base = { ref: { c: ref?.c, id: ref?.id }, key: refKey(ref) };
  if (!rec || rec.deleted) return { ...base, type: "missing", title: "(đã xoá hoặc chưa đồng bộ tới máy này)", text: "" };
  const at = rec.createdAt ?? rec.firstSeen ?? rec.updatedAt ?? 0;
  switch (ref.c) {
    case "highlight.items": {
      const img = rec.kind === "image";
      return {
        ...base,
        type: img ? "image" : "quote",
        text: clip(img ? rec.image?.alt : rec.text, 600),
        note: clip(rec.note, 600),
        title: clip(rec.title || rec.url, 160),
        url: rec.url || rec.key || "",
        pageKey: rec.key || "",
        site: siteOf(rec.url || rec.key),
        color: rec.color || "",
        image: img ? rec.image?.src ?? "" : "",
        tags: rec.tags ?? [],
        at,
      };
    }
    case "highlight.pages":
      return { ...base, type: "page", title: clip(rec.title || rec.url, 160), text: clip(rec.note, 600), url: rec.url || rec.key || "", pageKey: rec.key || "", site: siteOf(rec.url || rec.key), tags: rec.tags ?? [], at };
    case "vocab.items":
      return {
        ...base,
        type: "word",
        title: rec.text ?? "",
        sub: rec.reading || rec.ipa || rec.hanviet || "",
        text: clip(rec.meaning, 300),
        note: clip(rec.sentence, 300),
        url: rec.url ?? "",
        site: siteOf(rec.url),
        lang: rec.lang ?? "",
        tags: rec.tags ?? [],
        at,
      };
    case "capture.history":
      return { ...base, type: "shot", title: clip(rec.title || rec.url, 160), text: "", url: rec.url ?? "", site: siteOf(rec.url), image: rec.thumb ?? "", at };
    case "board.pins":
      return { ...base, type: rec.kind === "frame" ? "frame" : "note", title: rec.kind === "frame" ? clip(rec.text, 120) : "", text: clip(rec.text, 2000), boardId: rec.key ?? "", color: rec.color ?? "", at };
    default:
      return { ...base, type: "missing", title: "(không rõ nguồn)", text: "" };
  }
}

const SNAP_IMAGE_MAX = 40000; // a picture kept in a pin's snapshot (synced) only when small (capture thumbs are data URLs)

/** What a pin keeps of its source: shown when the source is gone or not synced to this device (capture history). */
export function snapOf(card) {
  if (!card || card.type === "missing") return null;
  const s = { type: card.type, title: clip(card.title, 160), text: clip(card.text, 400), url: card.url ?? "", site: card.site ?? "" };
  if (card.sub) s.sub = card.sub;
  if (card.note) s.note = clip(card.note, 300);
  if (card.color) s.color = card.color;
  if (card.image && card.image.length <= SNAP_IMAGE_MAX) s.image = card.image;
  return s;
}

/** A card for a pin: the live source, else its snapshot (marked `stale`), else "missing". */
export function pinCard(pin, live) {
  if (!pin.ref) return live; // a note / frame is its own source
  if (live && live.type !== "missing") return live;
  if (pin.snap) return { ...pin.snap, ref: pin.ref, key: refKey(pin.ref), stale: true };
  return live;
}

/** One line for lists / string labels. */
export function cardLabel(card) {
  if (!card) return "";
  if (card.type === "word") return card.sub ? `${card.title} (${card.sub})` : card.title;
  if (card.type === "quote" || card.type === "note") return clip(card.text, 80) || card.title;
  return card.title || clip(card.text, 80);
}

/** refKey → links touching it (tombstones left out). */
export function buildIndex(links) {
  const by = new Map();
  for (const l of links) {
    if (!l || l.deleted || !isRef(l.a) || !isRef(l.b)) continue;
    for (const k of new Set([refKey(l.a), refKey(l.b)])) {
      if (!by.has(k)) by.set(k, []);
      by.get(k).push(l);
    }
  }
  for (const list of by.values()) list.sort((x, y) => (x.createdAt ?? 0) - (y.createdAt ?? 0));
  return by;
}

/** The end of `link` that is not `key`; `dir`: "out" (arrow from key), "in" (arrow to key), "none". */
export function otherEnd(link, key) {
  const fromA = refKey(link.a) === key;
  const ref = fromA ? link.b : link.a;
  const arrow = link.dir ?? !!kindOf(link.kind).arrow;
  return { ref, dir: arrow ? (fromA ? "out" : "in") : "none" };
}

/** A link record from user input (throws on a bad one). */
export function shapeLink({ a, b, kind = "link", label = "", note = "" } = {}) {
  if (!isRef(a) || !isRef(b)) throw new Error("Đầu dây không hợp lệ.");
  if (sameRef(a, b)) throw new Error("Không nối một thẻ với chính nó.");
  const k = kindOf(kind);
  return { a: { c: a.c, id: a.id }, b: { c: b.c, id: b.id }, kind: k.id, label: clip(label, 80), note: String(note ?? "").slice(0, 2000), dir: !!k.arrow };
}

/** Patch of a link from user input: only the editable fields. */
export function linkPatch(p = {}, cur = {}) {
  const out = {};
  if ("kind" in p) {
    out.kind = kindOf(p.kind).id;
    if (!("dir" in p)) out.dir = !!kindOf(p.kind).arrow;
  }
  if ("label" in p) out.label = clip(p.label, 80);
  if ("note" in p) out.note = String(p.note ?? "").slice(0, 2000);
  if ("dir" in p) out.dir = !!p.dir;
  if (p.swap) {
    out.a = cur.b;
    out.b = cur.a;
  }
  return out;
}

/** Accent-insensitive lower case (tìm "dang" thấy "đáng"). */
export const fold = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase();

/** Search score of a card for a query (0 = no match). Every word of the query must match somewhere. */
export function scoreCard(card, q) {
  const words = fold(q).split(/\s+/).filter(Boolean);
  if (!words.length) return 1;
  const title = fold(card.title);
  const body = fold([card.text, card.note, card.sub, (card.tags ?? []).join(" "), card.site].join(" "));
  let score = 0;
  for (const w of words) {
    if (title.includes(w)) score += 3;
    else if (body.includes(w)) score += 1;
    else return 0;
  }
  return score;
}

/** Wildcard site pattern ("a.com", "a.com/docs/*") against a normalized page key. */
export function matchesKey(key, pattern) {
  const p = String(pattern ?? "").trim();
  if (!p || !key) return false;
  const target = String(key).replace(/^[a-z]+:\/\//, "");
  const bare = p.replace(/^[a-z]+:\/\//i, "").replace(/^www\./, "");
  const re = new RegExp("^" + bare.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*") + (bare.endsWith("*") ? "" : "(/.*)?") + "$", "i");
  return re.test(target);
}
