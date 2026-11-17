// Background of "Ảnh → link": fetch / re-encode the image, try the user's sources in order, keep a history,
// copy through the offscreen page when the tab could not.
import { TYPES, sourcesOf, chain, uploadChain, formatLink, fileName, skipReason } from "./providers.js";
import { blobToDataUrl, dataUrlToBlob, stripExif, compactForDataUrl } from "./image.js";

const HISTORY = "imagelink.history";
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

let hub = null;
const store = (m, p) => hub.callModule("store", m, p);
const secrets = async () => (await hub.getSecret()) ?? {};

/** { dataUrl } (a dropped file) or { url } (a dragged image link) → { blob, name } */
async function source({ dataUrl, url, name }) {
  if (dataUrl) return { blob: dataUrlToBlob(dataUrl), name };
  if (!/^(https?|data):/i.test(url ?? "")) throw new Error("không phải ảnh");
  if (url.startsWith("data:")) return { blob: dataUrlToBlob(url), name };
  const res = await fetch(url, { credentials: "include" });
  if (!res.ok) throw new Error(`không tải được ảnh (HTTP ${res.status})`);
  const blob = await res.blob();
  if (!blob.type.startsWith("image/")) throw new Error("link không phải ảnh");
  return { blob, name: name || url };
}

const fileOf = (blob, name) => ({
  blob,
  name: fileName(name, blob.type),
  type: blob.type,
  size: blob.size,
  dataUrl: async (maxKB) => blobToDataUrl(await compactForDataUrl(blob, maxKB)),
  base64: async () => (await blobToDataUrl(blob)).split(",")[1], // custom sources: {base64} in a JSON / form body
});

async function remember(rec, s) {
  await store("put", { collection: HISTORY, record: rec });
  const all = (await store("list", { collection: HISTORY })).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  for (const old of all.slice(Math.max(1, Number(s.historySize) || 50))) await store("remove", { collection: HISTORY, id: old.id });
}

// v0.6.0 kept a fixed provider list (order / off / imgbbKey): an ImgBB key saved then becomes a source.
async function migrate() {
  const s = await hub.getSettings();
  const sec = await secrets();
  if (!sec.imgbbKey && !sec.catboxHash) return;
  const list = sourcesOf(s);
  if (sec.imgbbKey && !list.some((x) => x.type === "imgbb")) {
    list.push({ id: "imgbb", type: "imgbb", name: "ImgBB", expire: String(s.imgbbExpire ?? 0) });
    await hub.setSecret({ "src.imgbb": { key: sec.imgbbKey } });
  }
  await hub.setSettings({ sources: list.map(({ id, type, name, off, ...cfg }) => ({ id, type, name, ...(off ? { off } : {}), ...cfg })) });
  await hub.setSecret({ imgbbKey: null, catboxHash: null });
}

export default {
  init(h) {
    hub = h;
    migrate().catch((e) => console.warn("[Lens Hub/imagelink] migrate", e));
  },
  handlers: {
    /** { dataUrl | url, name? } → { url, text, source, label, deleteUrl?, expiresAt?, tried } */
    async upload(p) {
      const s = await hub.getSettings();
      const src = await source(p);
      if (!src.blob.type.startsWith("image/")) throw new Error("chỉ nhận file ảnh");
      const blob = s.stripExif !== false ? await stripExif(src.blob) : src.blob;
      const file = fileOf(blob, src.name);
      const sec = await secrets();
      const r = await uploadChain(file, { sources: chain(s, sec), secrets: sec, fetch: (...a) => fetch(...a) });
      const text = formatLink(r.url, s.copyAs, file.name);
      if (r.source.type !== "dataurl") {
        const rec = { url: r.url, source: r.source.id, sourceName: r.source.name, type: r.source.type, deleteUrl: r.deleteUrl, expiresAt: r.expiresAt, name: file.name, size: file.size };
        await remember(rec, s).catch(() => {});
      }
      return { url: r.url, text, type: r.source.type, label: r.source.name, deleteUrl: r.deleteUrl, expiresAt: r.expiresAt, tried: r.tried, name: file.name };
    },
    /**
     * "Kiểm tra": a 1×1 PNG, temporary where the type allows it (litterbox 1 h, ImgBB 60 s).
     * { id } = a saved source · { draft, secret } = the form being filled (secret: fields typed now, the rest saved)
     */
    async test({ id, draft, secret }) {
      const s = await hub.getSettings();
      const sec = await secrets();
      const saved = sourcesOf(s).find((x) => x.id === (draft?.id ?? id));
      const src = draft ? { ...TYPES[draft.type]?.defaults, ...draft } : saved;
      if (!src || !TYPES[src.type]) throw new Error("không có nguồn này");
      const merged = { ...sec, [`src.${src.id}`]: { ...(sec[`src.${src.id}`] ?? {}), ...(secret ?? {}) } };
      const why = TYPES[src.type].ready(src, merged[`src.${src.id}`]);
      if (why !== true) throw new Error(why);
      const r = await uploadChain(fileOf(dataUrlToBlob(PIXEL), "lens-hub-test.png"), { sources: [{ ...src, off: false }], secrets: merged, fetch: (...a) => fetch(...a), test: true });
      return { url: r.url.startsWith("data:") ? `${r.url.slice(0, 40)}…` : r.url };
    },
    /** Sources for the options page: config + state, secrets reduced to "saved or not". */
    async status() {
      const s = await hub.getSettings();
      const sec = await secrets();
      return {
        sources: sourcesOf(s).map((x) => ({ ...x, skip: skipReason(x, sec), saved: Object.fromEntries(Object.entries(sec[`src.${x.id}`] ?? {}).map(([k, v]) => [k, !!v])) })),
        chain: chain(s, sec).map((x) => x.id),
      };
    },
    async history() {
      return (await store("list", { collection: HISTORY })).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
    },
    removeHistory: ({ id }) => store("remove", { collection: HISTORY, id }),
    /** Clipboard fallback: the page had no focus / no permission. */
    copy: ({ text }) => hub.offscreen("copy", { text }),
  },
};
