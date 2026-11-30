// Upload sources of "Ảnh → link" (pure: fetch / FormData / Blob injected or global; unit-tested in
// providers.test.mjs).
//
// Zero config = one source, Base64 (no network, nothing public). Other sources are added by the user one
// by one (pick a type → fill its fields → test → save) and tried in the user's order, the next one on
// failure. Types that work with an API key (free tier with a quota / credit) can be added several times,
// one entry per key: when one key is out of quota, the next entry takes over.
//
// Source (settings, synced): { id, type, name, off?, ...config }       secret (chrome.storage.local "s:imagelink",
// never synced): { [`src.${id}`]: { key?, userhash? } }
// Type: { label, hint, multi, removable, fields[], defaults, ready(cfg, secret) → true | reason,
//         maxBytes, upload(file, { cfg, secret, fetch, test }) → { url, deleteUrl?, expiresAt? } }
//   field: { key, label, type: "text" | "url" | "number" | "select" | "secret", options?, required?, advanced?, hint?, when? }
//   file = { blob, name, type, size, dataUrl(maxKB) }

import { BODY_TYPES, requestVars, buildRequest, readResult, check } from "./custom.js";

const LITTER_HOURS ={ "1h": 1, "12h": 12, "24h": 24, "72h": 72 };
const EXPIRE = [
  ["0", "Không tự xoá"],
  ["3600", "1 giờ"],
  ["86400", "1 ngày"],
  ["604800", "7 ngày"],
  ["2592000", "30 ngày"],
  ["15552000", "180 ngày"],
];

/**
 * An error page instead of an API answer → a short reason. Company firewalls (FortiGuard, Sophos, Zscaler…)
 * block file-sharing sites with an HTML page; say so instead of dumping the HTML.
 */
export function explainHttp(status, body) {
  const t = String(body ?? "").trim();
  if (!/^<(!doctype|html)/i.test(t)) return `HTTP ${status}${t ? `: ${t.slice(0, 120)}` : ""}`;
  const pick = (re) => re.exec(t)?.[1]?.replace(/\s+/g, " ").trim() ?? "";
  const title = pick(/<title[^>]*>([^<]*)/i);
  const h1 = pick(/<h1[^>]*>([^<]*)/i);
  const page = [title, h1].filter(Boolean).join(" — ");
  if (/fortiguard|fortinet|web filter|sophos|zscaler|websense|forcepoint|blocked by|access (is )?blocked|bluecoat|palo alto|url filtering/i.test(t))
    return `mạng bạn đang dùng chặn trang này (${page || "bộ lọc web"}, HTTP ${status}) — dùng mạng khác hoặc nguồn khác`;
  if (/cloudflare/i.test(t) && /attention required|just a moment|access denied/i.test(t)) return `Cloudflare của trang chặn yêu cầu (HTTP ${status})`;
  return `HTTP ${status}${page ? ` (trang lỗi: ${page.slice(0, 100)})` : ""}`;
}

async function readText(res) {
  const t = (await res.text()).trim();
  if (!res.ok) throw new Error(explainHttp(res.status, t));
  return t;
}

export const TYPES = {
  dataurl: {
    label: "Base64 (data URL)",
    hint: "Không cần mạng, không công khai: ảnh nằm luôn trong đoạn chữ. Link rất dài; GitHub, Slack… thường không hiện ảnh dạng này.",
    multi: false,
    removable: false,
    public: false,
    maxBytes: Infinity,
    defaults: { maxKB: 300 },
    fields: [{ key: "maxKB", label: "Đổi sang WebP khi lớn hơn (KB)", type: "number", hint: "Ảnh lớn được đổi sang WebP nếu nhỏ hơn." }],
    ready: () => true,
    async upload(file, { cfg }) {
      return { url: await file.dataUrl(Number(cfg.maxKB) || 300) };
    },
  },
  catbox: {
    label: "Catbox",
    hint: "Không cần tài khoản. Link công khai, ai có link đều xem được. Chế độ litterbox: ảnh tự xoá sau 1–72 giờ.",
    multi: false,
    removable: true,
    public: true,
    maxBytes: 200 * 1024 * 1024,
    defaults: { mode: "catbox", litterTime: "72h", url: "https://catbox.moe/user/api.php", litterUrl: "https://litterbox.catbox.moe/resources/internals/api.php" },
    fields: [
      { key: "mode", label: "Lưu ảnh", type: "select", options: [["catbox", "Vĩnh viễn (catbox.moe)"], ["litterbox", "Tạm thời, tự xoá (litterbox)"]] },
      { key: "litterTime", label: "Tự xoá sau", type: "select", options: [["1h", "1 giờ"], ["12h", "12 giờ"], ["24h", "24 giờ"], ["72h", "72 giờ"]], when: (c) => c.mode === "litterbox" },
      { key: "userhash", label: "Userhash", type: "secret", hint: "Tuỳ chọn: tài khoản catbox.moe, để xoá ảnh trên web catbox." },
      { key: "url", label: "Địa chỉ API", type: "url", advanced: true },
      { key: "litterUrl", label: "API litterbox", type: "url", advanced: true },
    ],
    ready: () => true,
    async upload(file, { cfg, secret, fetch, test }) {
      const litter = test || cfg.mode === "litterbox";
      const time = test ? "1h" : LITTER_HOURS[cfg.litterTime] ? cfg.litterTime : "72h";
      const form = new FormData();
      form.append("reqtype", "fileupload");
      if (litter) form.append("time", time);
      else if (secret.userhash) form.append("userhash", secret.userhash);
      form.append("fileToUpload", file.blob, file.name);
      const url = await readText(await fetch(litter ? cfg.litterUrl : cfg.url, { method: "POST", body: form }));
      if (!/^https?:\/\//.test(url)) throw new Error(url.slice(0, 120) || "trả về rỗng");
      return { url, expiresAt: litter ? Date.now() + LITTER_HOURS[time] * 3600_000 : undefined };
    },
  },
  imgbb: {
    label: "ImgBB",
    hint: "Miễn phí với API key (api.imgbb.com). Ảnh tối đa 32 MB, có link xoá ảnh và tuỳ chọn tự xoá. Thêm được nhiều lần, mỗi lần một key: key này hết lượt thì dùng key sau.",
    multi: true,
    removable: true,
    public: true,
    maxBytes: 32 * 1024 * 1024,
    keyUrl: "https://api.imgbb.com/",
    defaults: { expire: "0", url: "https://api.imgbb.com/1/upload" },
    fields: [
      { key: "key", label: "API key", type: "secret", required: true, hint: "Lấy ở api.imgbb.com (đăng nhập → Get API key)." },
      { key: "expire", label: "Tự xoá sau", type: "select", options: EXPIRE },
      { key: "url", label: "Địa chỉ API", type: "url", advanced: true },
    ],
    ready: (cfg, secret) => (secret.key ? true : "cần API key"),
    async upload(file, { cfg, secret, fetch, test }) {
      const q = new URLSearchParams({ key: secret.key });
      const exp = test ? 60 : Number(cfg.expire) || 0;
      if (exp) q.set("expiration", String(exp));
      const form = new FormData();
      form.append("image", file.blob, file.name);
      const res = await fetch(`${cfg.url}?${q}`, { method: "POST", body: form });
      const text = await res.text();
      let j = null;
      try {
        j = JSON.parse(text);
      } catch {}
      const url = j?.data?.url;
      if (!res.ok || !url) {
        if (!j) throw new Error(explainHttp(res.status, text));
        const msg = j.error?.message || j.status_txt || "lỗi không rõ";
        // ImgBB's ban message: the IP (shared office / VPN address) or the account behind the key is blocked
        const why = /forbidden to use this website/i.test(msg) ? " — ImgBB chặn địa chỉ IP này hoặc tài khoản của key; thử mạng khác hoặc key của tài khoản khác" : "";
        throw new Error(`${msg} (HTTP ${res.status}${j.error?.code ? `, mã ${j.error.code}` : ""})${why}`);
      }
      return { url, deleteUrl: j.data.delete_url, expiresAt: exp ? Date.now() + exp * 1000 : undefined };
    },
  },
};

TYPES.custom = {
  label: "Tuỳ chỉnh (HTTP)",
  hint: "Máy chủ của bạn hoặc API bất kỳ (Zipline, XBackBone, Chevereto, Worker riêng…): khai báo endpoint, header, body, cách lấy link — hoặc dán file .sxcu của ShareX. Thêm được nhiều lần.",
  multi: true,
  removable: true,
  public: true,
  maxBytes: Infinity,
  defaults: {
    method: "POST",
    body: "multipart",
    fileField: "file",
    fields: "",
    json: '{\n  "image": "{base64}",\n  "name": "{filename}"\n}',
    headers: "Authorization: Bearer {token}",
    resultUrl: "{json:url}",
    deleteUrl: "",
    errorMessage: "",
  },
  fields: [
    { key: "method", label: "Method", type: "select", options: [["POST", "POST"], ["PUT", "PUT"], ["PATCH", "PATCH"]] },
    { key: "url", label: "Endpoint", type: "url", required: true, hint: "Ví dụ https://img.example.com/api/upload — dùng được biến, vd. …/{yyyy}/{uuid}.{ext}" },
    { key: "body", label: "Gửi ảnh dạng", type: "select", options: BODY_TYPES },
    { key: "fileField", label: "Tên trường file", type: "text", when: (c) => c.body === "multipart", hint: "Tên trường chứa ảnh trong form (file, image, upload…)." },
    { key: "fields", label: "Trường gửi kèm", type: "textarea", when: (c) => c.body === "multipart" || c.body === "form", hint: "Mỗi dòng key=value. Form urlencoded: ảnh là {base64}." },
    { key: "json", label: "JSON body", type: "textarea", when: (c) => c.body === "json", hint: "Ảnh: {base64} hoặc {dataurl}. Biến chỉ thay trong chuỗi, không làm hỏng JSON." },
    { key: "headers", label: "Header", type: "textarea", hint: "Mỗi dòng Tên: giá trị. Key / token đừng viết thẳng ở đây: để ở ô Token và dùng {token}." },
    { key: "token", label: "Token / key", type: "secret", hint: "Lưu trên máy này, không đồng bộ; đưa vào header, endpoint hay trường gửi kèm bằng {token}." },
    { key: "resultUrl", label: "Link ảnh", type: "text", required: true, hint: "Lấy từ phản hồi: {json:data.url}, {json:files[0].url}, {response} (cả phản hồi), {header:Location}, hoặc ghép: https://cdn.example.com/{uuid}.{ext}" },
    { key: "deleteUrl", label: "Link xoá ảnh", type: "text", advanced: true, hint: "Tuỳ chọn, cùng cú pháp, vd. {json:data.delete_url}." },
    { key: "errorMessage", label: "Thông báo lỗi", type: "text", advanced: true, hint: "Tuỳ chọn: lấy câu lỗi từ phản hồi, vd. {json:error.message}." },
  ],
  vars: "Biến: {filename} {name} {ext} {mime} {size} {uuid} {random} {timestamp} {yyyy} {mm} {dd} {hh} {token} · trong body: {base64} {dataurl} · từ phản hồi: {json:đường.dẫn} {response} {header:Tên}",
  check,
  ready: (cfg) => (cfg.url && cfg.resultUrl ? true : "chưa có endpoint"),
  async upload(file, { cfg, secret, fetch }) {
    const vars = requestVars(file, secret.token ?? "");
    const req = await buildRequest(cfg, file, vars);
    return readResult(cfg, await fetch(req.url, req.init), vars, explainHttp);
  },
};

export const DEFAULT_SOURCES = [{ id: "dataurl", type: "dataurl" }];

/** Sources with defaults filled in; unknown types dropped; Base64 always present (first when missing). */
export function sourcesOf(s) {
  const list = (Array.isArray(s?.sources) ? s.sources : DEFAULT_SOURCES).filter((x) => x?.id && TYPES[x.type]);
  const seen = new Set();
  const out = [];
  for (const x of list) {
    if (seen.has(x.id) || (!TYPES[x.type].multi && out.some((o) => o.type === x.type))) continue;
    seen.add(x.id);
    out.push({ ...TYPES[x.type].defaults, ...x, name: x.name || TYPES[x.type].label });
  }
  if (!out.some((o) => o.type === "dataurl")) out.unshift({ ...TYPES.dataurl.defaults, ...DEFAULT_SOURCES[0], name: TYPES.dataurl.label });
  return out;
}

export const secretOf = (secrets, id) => secrets?.[`src.${id}`] ?? {};

/** Why a source is skipped (null = it will be tried). */
export function skipReason(src, secrets) {
  if (src.off) return "Tắt";
  const r = TYPES[src.type].ready(src, secretOf(secrets, src.id));
  return r === true ? null : r;
}

/** Sources to try, in order. */
export const chain = (s, secrets) => sourcesOf(s).filter((x) => !skipReason(x, secrets));

/** Types the "Thêm nguồn" select offers: multi types always, single ones once. */
export const addable = (s) => Object.entries(TYPES).filter(([t, T]) => T.removable && (T.multi || !sourcesOf(s).some((x) => x.type === t))).map(([t]) => t);

/** Id + default name of a new source of `type` ("ImgBB", "ImgBB 2", …). */
export function newSource(type, s, rand = () => Math.random().toString(36).slice(2, 8)) {
  const list = sourcesOf(s);
  const n = list.filter((x) => x.type === type).length;
  let id = type;
  while (list.some((x) => x.id === id)) id = `${type}-${rand()}`;
  return { ...TYPES[type].defaults, id, type, name: n ? `${TYPES[type].label} ${n + 1}` : TYPES[type].label };
}

/** Missing required fields of a draft (labels). */
export const missing = (src, secret) => TYPES[src.type].fields.filter((f) => f.required && !(f.type === "secret" ? secret?.[f.key] : src[f.key])).map((f) => f.label);

/**
 * Try the chain until one source returns a link. → { url, deleteUrl?, expiresAt?, source, tried: [{ id, name, error }] }
 * Throws (message lists every failure) when none works.
 */
export async function uploadChain(file, { sources, secrets, fetch, test = false }) {
  const tried = [];
  for (const src of sources) {
    const T = TYPES[src.type];
    if (file.size > T.maxBytes) {
      tried.push({ id: src.id, name: src.name, error: `ảnh lớn hơn ${Math.round(T.maxBytes / 1048576)} MB` });
      continue;
    }
    try {
      const r = await T.upload(file, { cfg: src, secret: secretOf(secrets, src.id), fetch, test });
      return { ...r, source: src, tried };
    } catch (e) {
      tried.push({ id: src.id, name: src.name, error: e?.message || String(e) });
    }
  }
  const err = new Error(tried.length ? tried.map((t) => `${t.name}: ${t.error}`).join(" · ") : "chưa bật nguồn nào");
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
