// Upload providers of "Ảnh → link" (pure: fetch / FormData / Blob injected or global; unit-tested in
// providers.test.mjs). Zero config: Catbox needs no account, base64 needs no network; ImgBB joins the
// chain once an API key is saved. A drop tries the providers in the user's order, the next one on failure.
//
// Provider: { label, hint, ready(s, secret) → true | reason, maxBytes, upload(file, env) → { url, deleteUrl?, expiresAt? } }
//   file = { blob, name, type, size, dataUrl() }   env = { s, secret, fetch, test }

export const DEFAULT_ORDER = ["catbox", "imgbb", "dataurl"];

const LITTER_HOURS = { "1h": 1, "12h": 12, "24h": 24, "72h": 72 };

async function readText(res) {
  const t = (await res.text()).trim();
  if (!res.ok) throw new Error(`HTTP ${res.status}${t ? `: ${t.slice(0, 120)}` : ""}`);
  return t;
}

export const PROVIDERS = {
  catbox: {
    label: "Catbox",
    hint: "Không cần tài khoản. Link công khai, ai có link đều xem được. Chế độ litterbox: ảnh tự xoá sau 1–72 giờ.",
    public: true,
    maxBytes: 200 * 1024 * 1024,
    ready: () => true,
    async upload(file, { s, secret, fetch, test }) {
      const litter = test || s.catboxMode === "litterbox";
      const form = new FormData();
      form.append("reqtype", "fileupload");
      if (litter) form.append("time", test ? "1h" : LITTER_HOURS[s.litterTime] ? s.litterTime : "72h");
      else if (secret.catboxHash) form.append("userhash", secret.catboxHash);
      form.append("fileToUpload", file.blob, file.name);
      const url = await readText(await fetch(litter ? s.litterboxUrl : s.catboxUrl, { method: "POST", body: form }));
      if (!/^https?:\/\//.test(url)) throw new Error(url.slice(0, 120) || "trả về rỗng");
      const hours = test ? 1 : LITTER_HOURS[s.litterTime] ?? 72;
      return { url, expiresAt: litter ? Date.now() + hours * 3600_000 : undefined };
    },
  },
  imgbb: {
    label: "ImgBB",
    hint: "Cần API key miễn phí (api.imgbb.com). Ảnh tối đa 32 MB, có link xoá ảnh và tuỳ chọn tự xoá.",
    public: true,
    maxBytes: 32 * 1024 * 1024,
    ready: (s, secret) => (secret.imgbbKey ? true : "cần API key"),
    async upload(file, { s, secret, fetch, test }) {
      const q = new URLSearchParams({ key: secret.imgbbKey });
      const exp = test ? 60 : Number(s.imgbbExpire) || 0;
      if (exp) q.set("expiration", String(exp));
      const form = new FormData();
      form.append("image", file.blob, file.name);
      const res = await fetch(`${s.imgbbUrl}?${q}`, { method: "POST", body: form });
      const text = await res.text();
      let j = null;
      try {
        j = JSON.parse(text);
      } catch {}
      const url = j?.data?.url;
      if (!res.ok || !url) throw new Error(j?.error?.message || `HTTP ${res.status}`);
      return { url, deleteUrl: j.data.delete_url, expiresAt: exp ? Date.now() + exp * 1000 : undefined };
    },
  },
  dataurl: {
    label: "Base64 (data URL)",
    hint: "Không cần mạng, ảnh nằm luôn trong đoạn chữ. Link rất dài; GitHub, Slack… thường không hiện ảnh dạng này. Ảnh lớn được đổi sang WebP cho gọn.",
    public: false,
    maxBytes: Infinity,
    ready: () => true,
    async upload(file) {
      return { url: await file.dataUrl() };
    },
  },
};

/** Providers to try, in order: the user's order (unknown ids dropped, new ones appended), on, ready. */
export function chain(s, secret) {
  const order = [...(Array.isArray(s.order) ? s.order : []), ...DEFAULT_ORDER].filter((id, i, a) => PROVIDERS[id] && a.indexOf(id) === i);
  const off = new Set(s.off ?? []);
  return order.filter((id) => !off.has(id) && PROVIDERS[id].ready(s, secret) === true);
}

/** Full order for the settings list (same rule as chain, nothing filtered). */
export const orderOf = (s) => [...(Array.isArray(s.order) ? s.order : []), ...DEFAULT_ORDER].filter((id, i, a) => PROVIDERS[id] && a.indexOf(id) === i);

/**
 * Try the chain until one provider returns a link. → { url, deleteUrl?, expiresAt?, provider, tried: [{ id, error }] }
 * Throws (message lists every failure) when none works.
 */
export async function uploadChain(file, env, ids = chain(env.s, env.secret)) {
  const tried = [];
  for (const id of ids) {
    const p = PROVIDERS[id];
    if (file.size > p.maxBytes) {
      tried.push({ id, error: `ảnh lớn hơn ${Math.round(p.maxBytes / 1048576)} MB` });
      continue;
    }
    try {
      const r = await p.upload(file, env);
      return { ...r, provider: id, tried };
    } catch (e) {
      tried.push({ id, error: e?.message || String(e) });
    }
  }
  const err = new Error(tried.length ? tried.map((t) => `${PROVIDERS[t.id].label}: ${t.error}`).join(" · ") : "chưa bật nguồn nào");
  err.tried = tried;
  throw err;
}

/** Text put in the clipboard. */
export function formatLink(url, copyAs = "url", name = "") {
  const alt = String(name || "image").replace(/\.[a-z0-9]+$/i, "").replace(/[[\]]/g, "");
  if (copyAs === "markdown") return `![${alt}](${url})`;
  if (copyAs === "html") return `<img src="${url.replace(/"/g, "&quot;")}" alt="${alt.replace(/[<>"&]/g, "")}">`;
  return url;
}

/** File name for an upload: the dropped name, else image-<date>.<ext>. */
export function fileName(name, type, now = new Date()) {
  const ext = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg", "image/avif": "avif", "image/bmp": "bmp" }[type] ?? "png";
  const clean = String(name ?? "").split(/[?#]/)[0].split(/[\\/]/).filter(Boolean).pop() ?? "";
  if (clean && /\.[a-z0-9]{2,5}$/i.test(clean)) return clean.slice(-120);
  const d = now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
  return `image-${d}.${ext}`;
}
