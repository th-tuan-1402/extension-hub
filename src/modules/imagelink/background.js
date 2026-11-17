// Background of "Ảnh → link": fetch / re-encode the image, try the providers in order, keep a history,
// copy through the offscreen page when the tab could not.
import { PROVIDERS, chain, uploadChain, formatLink, fileName } from "./providers.js";
import { blobToDataUrl, dataUrlToBlob, stripExif, compactForDataUrl } from "./image.js";

const HISTORY = "imagelink.history";
const PIXEL = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

let hub = null;
const store = (m, p) => hub.callModule("store", m, p);

async function env(test = false) {
  return { s: await hub.getSettings(), secret: (await hub.getSecret()) ?? {}, fetch: (...a) => fetch(...a), test };
}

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

function fileOf(blob, name, s) {
  return {
    blob,
    name: fileName(name, blob.type),
    type: blob.type,
    size: blob.size,
    dataUrl: async () => blobToDataUrl(await compactForDataUrl(blob, Number(s.dataMaxKB) || 300)),
  };
}

async function remember(rec, s) {
  await store("put", { collection: HISTORY, record: rec });
  const all = (await store("list", { collection: HISTORY })).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
  for (const old of all.slice(Math.max(1, Number(s.historySize) || 50))) await store("remove", { collection: HISTORY, id: old.id });
}

export default {
  init(h) {
    hub = h;
  },
  handlers: {
    /** { dataUrl | url, name? } → { url, text, provider, label, deleteUrl?, expiresAt?, tried } */
    async upload(p) {
      const e = await env();
      const src = await source(p);
      if (!src.blob.type.startsWith("image/")) throw new Error("chỉ nhận file ảnh");
      const blob = e.s.stripExif ? await stripExif(src.blob) : src.blob;
      const file = fileOf(blob, src.name, e.s);
      const r = await uploadChain(file, e);
      const text = formatLink(r.url, e.s.copyAs, file.name);
      if (r.provider !== "dataurl") {
        await remember({ url: r.url, provider: r.provider, deleteUrl: r.deleteUrl, expiresAt: r.expiresAt, name: file.name, size: file.size, type: file.type }, e.s).catch(() => {});
      }
      return { url: r.url, text, provider: r.provider, label: PROVIDERS[r.provider].label, deleteUrl: r.deleteUrl, expiresAt: r.expiresAt, tried: r.tried, name: file.name };
    },
    /** "Kiểm tra": a 1×1 PNG, temporary where the provider allows it (litterbox 1 h, ImgBB 60 s). */
    async test({ provider }) {
      const p = PROVIDERS[provider];
      if (!p) throw new Error("không có nguồn này");
      const e = await env(true);
      const ready = p.ready(e.s, e.secret);
      if (ready !== true) throw new Error(ready);
      const r = await p.upload(fileOf(dataUrlToBlob(PIXEL), "lens-hub-test.png", e.s), e);
      return { url: r.url.startsWith("data:") ? `${r.url.slice(0, 40)}…` : r.url };
    },
    async status() {
      const e = await env();
      return { hasImgbbKey: !!e.secret.imgbbKey, hasCatboxHash: !!e.secret.catboxHash, chain: chain(e.s, e.secret) };
    },
    async history() {
      return (await store("list", { collection: HISTORY })).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0));
    },
    removeHistory: ({ id }) => store("remove", { collection: HISTORY, id }),
    /** Clipboard fallback: the page had no focus / no permission. */
    copy: ({ text }) => hub.offscreen("copy", { text }),
  },
};
