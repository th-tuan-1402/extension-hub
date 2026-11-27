// Settings migration (pure, unit-tested in migrate.test.mjs). Runs once, at service-worker start.
// Before the annotate module, `m:furigana` held the page-annotation switches and the reading options,
// and `m:vocab` drew its own readings / IPA / Hán Việt for notebook words. The legacy keys are moved
// into `m:annotate` and removed from their old place; `m:annotate.migrated = 1` marks it done, so
// running it again is a no-op.
//
//   m:furigana.autoStart / maxEntries        → m:annotate.autoStart / maxEntries
//   m:furigana.hoverOnly / unselectable      → m:annotate.layers["ja.reading"].hoverOnly / unselectable
//   m:furigana.mode / colorEnabled / colorBy / colorWhat / colorTheme
//                                            → m:annotate.layers["ja.reading"].opts.*
//   m:vocab.annotateStatuses                 → statuses of every notebook-filterable layer
//   m:vocab.annotate.en.ipa === false        → layers["en.ipa"].on = false
//   m:vocab.annotate.ja.hanviet === true     → layers["ja.hanviet"] on, only notebook words

export const FURIGANA_TOP = ["autoStart", "maxEntries"];
export const FURIGANA_LAYER = ["hoverOnly", "unselectable"];
export const FURIGANA_OPTS = ["mode", "colorEnabled", "colorBy", "colorWhat", "colorTheme"];
export const VOCAB_KEYS = ["annotateStatuses", "annotate"];
const FILTERED = ["ja.reading", "ja.romaji", "ja.hanviet", "en.ipa"];

const has = (o, k) => o != null && Object.prototype.hasOwnProperty.call(o, k);
const without = (o, keys) => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => !keys.includes(k)));
const NOTHING = { changed: false, annotate: null, furigana: null, vocab: null };

/**
 * Raw stored diffs (chrome.storage.sync values, may be undefined) → what to write.
 * → { changed, annotate, furigana, vocab } (only the changed ones are non-null)
 */
export function migrate({ furigana, vocab, annotate } = {}) {
  if (annotate?.migrated) return NOTHING;
  const fu = furigana ?? {};
  const vo = vocab ?? {};
  const fuKeys = [...FURIGANA_TOP, ...FURIGANA_LAYER, ...FURIGANA_OPTS].filter((k) => has(fu, k));
  const voKeys = VOCAB_KEYS.filter((k) => has(vo, k));
  if (!fuKeys.length && !voKeys.length) return NOTHING;

  const an = { ...(annotate ?? {}) };
  const layers = { ...(an.layers ?? {}) };
  const layer = (id, patch) => (layers[id] = { ...(layers[id] ?? {}), ...patch });

  for (const k of FURIGANA_TOP) if (has(fu, k)) an[k] = fu[k];
  const lp = {};
  for (const k of FURIGANA_LAYER) if (has(fu, k)) lp[k] = !!fu[k];
  const opts = {};
  for (const k of FURIGANA_OPTS) if (has(fu, k)) opts[k] = fu[k];
  if (Object.keys(opts).length) lp.opts = { ...(layers["ja.reading"]?.opts ?? {}), ...opts };
  if (Object.keys(lp).length) layer("ja.reading", lp);

  if (Array.isArray(vo.annotateStatuses)) {
    for (const id of FILTERED) if (!Array.isArray(layers[id]?.statuses)) layer(id, { statuses: vo.annotateStatuses });
  }
  if (vo.annotate?.en?.ipa === false) layer("en.ipa", { on: false });
  if (vo.annotate?.ja?.hanviet === true) layer("ja.hanviet", { on: true, notebook: true });

  an.layers = layers;
  an.migrated = 1;
  return {
    changed: true,
    annotate: an,
    furigana: fuKeys.length ? without(fu, fuKeys) : null,
    vocab: voKeys.length ? without(vo, voKeys) : null,
  };
}
