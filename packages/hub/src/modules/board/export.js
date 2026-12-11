// Board export (pure, unit-tested): JSON Canvas 1.0 (Obsidian and other canvas apps) and a Markdown outline.
// items: [{ pin, card }], links: board links with pa / pb (pin ids), rectOf(pin) → { x, y, w, h } as drawn.
import { TYPE_LABEL, cardLabel, kindOf } from "./model.js";
import { inFrame } from "./layout.js";

const md = (s) => String(s ?? "").replace(/\r/g, "");
const quote = (s) =>
  md(s)
    .split("\n")
    .map((l) => `> ${l}`)
    .join("\n");

function nodeText(card, pin) {
  if (!pin.ref) return md(pin.text);
  switch (card.type) {
    case "quote":
      return [quote(card.text), card.note ? `\n${md(card.note)}` : "", card.url ? `\n— [${md(card.title) || card.site}](${card.url})` : ""].join("\n").trim();
    case "word":
      return [`**${md(card.title)}**${card.sub ? ` (${md(card.sub)})` : ""}`, md(card.text), card.note ? `\n_${md(card.note)}_` : ""].filter(Boolean).join("\n");
    case "image":
    case "shot":
      return [`${TYPE_LABEL[card.type]}: ${md(card.text || card.title)}`, card.url ? `[${card.site || card.url}](${card.url})` : ""].filter(Boolean).join("\n");
    case "page":
      return [`**${md(card.title)}**`, md(card.text), card.url ? `[${card.site || card.url}](${card.url})` : ""].filter(Boolean).join("\n");
    default:
      return md(card.title || card.text);
  }
}

/** JSON Canvas (https://jsoncanvas.org/spec/1.0/): text / link / group nodes and edges with kind colors. */
export function toCanvas(items, links, rectOf) {
  const nodes = [];
  const r0 = (p) => {
    const r = rectOf(p);
    return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.w), height: Math.round(r.h) };
  };
  // groups first: canvas apps draw nodes in order, groups belong underneath
  for (const { pin } of items) if (pin.kind === "frame") nodes.push({ id: pin.id, type: "group", ...r0(pin), label: md(pin.text) || "Khung" });
  for (const { pin, card } of items) {
    if (pin.kind === "frame") continue;
    if (pin.ref && card.type === "page" && card.url && !card.text) nodes.push({ id: pin.id, type: "link", ...r0(pin), url: card.url });
    else nodes.push({ id: pin.id, type: "text", ...r0(pin), text: nodeText(card, pin), ...(!pin.ref && pin.color ? { color: pin.color } : {}) });
  }
  const ids = new Set(nodes.map((n) => n.id));
  const edges = links
    .filter((l) => ids.has(l.pa) && ids.has(l.pb))
    .map((l) => ({
      id: l.id,
      fromNode: l.pa,
      fromSide: "top",
      toNode: l.pb,
      toSide: "top",
      fromEnd: "none",
      toEnd: l.dir ? "arrow" : "none",
      color: kindOf(l.kind).color,
      ...(l.label || l.kind !== "link" ? { label: md(l.label) || kindOf(l.kind).label } : {}),
    }));
  return { nodes, edges };
}

/** Markdown: the board note, then each frame as a section, each card with its strings. */
export function toMarkdown(board, items, links, rectOf) {
  const byPin = new Map(items.map((it) => [it.pin.id, it]));
  const label = (it) => (it ? (it.pin.ref ? cardLabel(it.card) : md(it.pin.text).split("\n")[0]) || "(trống)" : "(?)");
  const cardMd = (it) => {
    const c = it.card;
    const head = it.pin.ref ? `- **${TYPE_LABEL[c.type] ?? ""}**: ${label(it)}${c.url ? ` — [${c.site || "nguồn"}](${c.url})` : ""}` : `- **Ghi chú**: ${md(it.pin.text).replace(/\n/g, " ")}`;
    const mine = links.filter((l) => l.pa === it.pin.id || l.pb === it.pin.id);
    const sub = mine.map((l) => {
      const out = l.pa === it.pin.id;
      const arrow = l.dir ? (out ? "→" : "←") : "—";
      return `  - ${kindOf(l.kind).label} ${arrow} ${label(byPin.get(out ? l.pb : l.pa))}${l.label ? ` (${md(l.label)})` : ""}${l.note ? `: ${md(l.note)}` : ""}`;
    });
    return [head, ...(c.note && it.pin.ref && c.type !== "word" ? [`  > ${md(c.note).replace(/\n/g, " ")}`] : []), ...sub].join("\n");
  };
  const frames = items.filter((it) => it.pin.kind === "frame");
  const cards = items.filter((it) => it.pin.kind !== "frame");
  const used = new Set();
  const parts = [`# ${md(board?.title) || "Bảng"}`, ""];
  if (board?.note) parts.push(md(board.note), "");
  for (const f of frames) {
    const fr = rectOf(f.pin);
    const inside = cards.filter((it) => !used.has(it.pin.id) && inFrame(fr, rectOf(it.pin)));
    inside.forEach((it) => used.add(it.pin.id));
    parts.push(`## ${md(f.pin.text) || "Khung"}`, "", ...(inside.length ? inside.map(cardMd) : ["_(trống)_"]), "");
  }
  const rest = cards.filter((it) => !used.has(it.pin.id));
  if (rest.length) parts.push(...(frames.length ? ["## Ngoài khung", ""] : []), ...rest.map(cardMd), "");
  return parts.join("\n").trimEnd() + "\n";
}

/** Safe file name from a board title. */
export const fileNameOf = (title, ext) => `${String(title || "bang").replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "bang"}.${ext}`;
