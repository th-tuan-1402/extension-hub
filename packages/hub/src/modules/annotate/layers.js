// Pure helpers of the annotation engine (no DOM, no chrome.*) — unit-tested in layers.test.mjs.
//   layersOf(meta)          every layer other modules declare in meta.annotationLayers
//   layerConfig(layer, s)   display / density config of a layer (meta defaults + user overrides)
//   mergeLayers(text, …)    segments of several layers → units on shared boundaries
//   placeAnns(units, cfgs)  which annotation goes over / under / into the hover tip

export const DEFAULT_STATUSES = ["new", "learning"];
export const LANG_LABEL = { ja: "Tiếng Nhật", en: "Tiếng Anh", zh: "Tiếng Trung", ko: "Tiếng Hàn", vi: "Tiếng Việt" };
export const LANG_ORDER = ["ja", "en", "zh", "ko"];

/**
 * Layers declared by modules: meta.annotationLayers = [{ id, lang, label, method, defaultOn, position,
 * filter?, chars?, status?, order?, hint? }] → flat list with `module`, sorted by language then order.
 */
export function layersOf(meta) {
  const out = [];
  for (const m of Object.values(meta ?? {})) {
    for (const l of m?.annotationLayers ?? []) {
      if (!l?.id || !l.lang || !l.method) continue;
      out.push({ order: 100, position: "over", defaultOn: true, label: l.id, ...l, module: m.id, moduleTitle: m.title ?? m.id });
    }
  }
  const li = (lang) => (LANG_ORDER.includes(lang) ? LANG_ORDER.indexOf(lang) : LANG_ORDER.length);
  return out.sort((a, b) => li(a.lang) - li(b.lang) || a.lang.localeCompare(b.lang) || a.order - b.order);
}

/** Effective config of a layer: meta defaults, then the user's overrides in m:annotate.layers[id]. */
export function layerConfig(layer, settings) {
  const f = layer.filter ?? {};
  const base = {
    on: layer.defaultOn !== false,
    position: layer.position === "under" ? "under" : "over",
    hoverOnly: false,
    replace: false, // show the annotation in place of the word (layers with meta `replaceable`)
    unselectable: true,
    notebook: !!f.notebook,
    statuses: f.statuses ?? DEFAULT_STATUSES,
  };
  const o = settings?.layers?.[layer.id] ?? {};
  const cfg = { ...base, ...o };
  if (cfg.position !== "under") cfg.position = "over";
  if (!Array.isArray(cfg.statuses)) cfg.statuses = base.statuses;
  cfg.replace = !!layer.replaceable && cfg.replace === true;
  cfg.opts = { ...optionDefaults(layer), ...(o.opts ?? {}) };
  return cfg;
}

/** Layer-specific options declared in meta (layer.options[] = { key, label, type, default, choices?, when? }) → defaults. */
export const optionDefaults = (layer) => Object.fromEntries((layer.options ?? []).filter((x) => x?.key).map((x) => [x.key, x.default]));

/** Segments of one layer for one text → annotated ranges, or null when they don't spell the text. */
export function rangesOf(text, segs) {
  if (!Array.isArray(segs)) return null;
  const out = [];
  let pos = 0;
  for (const s of segs) {
    const t = typeof s === "string" ? s : s?.text;
    if (typeof t !== "string") return null;
    if (text.slice(pos, pos + t.length) !== t) return null;
    if (s && typeof s === "object" && s.ann && t.length) out.push({ s: pos, e: pos + t.length, seg: s });
    pos += t.length;
  }
  return pos === text.length ? out : null;
}

/**
 * Merge the segments of several layers over the same text. Annotated ranges that overlap (in any
 * layer) form one unit; every layer contributes at most one annotation per unit (several pieces of
 * one layer inside a unit are joined with a space).
 *   text "勉強する", layers [[{text:"勉強",ann:"べんきょう"},{text:"する"}], [{text:"勉強",ann:"MIỄN CƯỜNG"},{text:"する"}]]
 *   → [{ t: "勉強", a: [{ t: "べんきょう" }, { t: "MIỄN CƯỜNG" }] }, "する"]
 * Unit annotations: { t, c? (color of the annotation), b? (color of the base text) } or null.
 */
export function mergeLayers(text, layerSegs) {
  const all = [];
  layerSegs.forEach((segs, li) => {
    for (const r of rangesOf(text, segs) ?? []) all.push({ ...r, li });
  });
  if (!all.length) return [text];
  all.sort((x, y) => x.s - y.s || y.e - x.e);
  const clusters = [];
  for (const r of all) {
    const c = clusters[clusters.length - 1];
    if (c && r.s < c.e) {
      c.e = Math.max(c.e, r.e);
      c.rs.push(r);
    } else clusters.push({ s: r.s, e: r.e, rs: [r] });
  }
  const units = [];
  let pos = 0;
  for (const c of clusters) {
    if (c.s > pos) units.push(text.slice(pos, c.s));
    const a = layerSegs.map((_, li) => {
      const rs = c.rs.filter((r) => r.li === li).sort((x, y) => x.s - y.s);
      if (!rs.length) return null;
      const ann = { t: rs.map((r) => String(r.seg.ann)).join(" ") };
      const first = rs[0].seg;
      if (first.color) ann.c = first.color;
      if (first.baseColor) ann.b = first.baseColor;
      return ann;
    });
    units.push({ t: text.slice(c.s, c.e), a });
    pos = c.e;
  }
  if (pos < text.length) units.push(text.slice(pos));
  // adjacent plain strings → one
  const out = [];
  for (const u of units) {
    if (typeof u === "string" && typeof out[out.length - 1] === "string") out[out.length - 1] += u;
    else out.push(u);
  }
  return out;
}

export const hasAnnotation = (units) => units.some((u) => typeof u !== "string" && u.a.some(Boolean));

/**
 * Where each annotation of a unit goes. cfgs[i] = { id, position } of layer i (same order as unit.a).
 * One annotation → its own position; two → the first keeps its position, the second takes its own
 * unless it is the same side, then the other side; the rest → hover tip.
 * → { shown: [{ i, ann, position }], tip: [{ i, ann }] }
 */
export function placeAnns(anns, cfgs) {
  const present = [];
  anns.forEach((ann, i) => ann && ann.t && present.push({ i, ann }));
  const shown = present.slice(0, 2).map((p) => ({ ...p, position: cfgs[p.i]?.position === "under" ? "under" : "over" }));
  if (shown.length === 2 && shown[1].position === shown[0].position) shown[1].position = shown[0].position === "over" ? "under" : "over";
  return { shown, tip: present.slice(2) };
}
