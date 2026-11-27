// WebDAV channel (Nextcloud, Alist/OpenList, any WebDAV server). Basic auth; password in device secrets.
//
// Layout in <base>/<profile>/ :
//   manifest.json        { v, n, rev, at, dev, nonce, b: { <bucket>: { h, f, size } } }   ← the ONLY mutable file
//   bNN-<hash>.json.gz   records of bucket NN, gzip'd JSON, content-addressed (never overwritten)
//
// Push = read manifest (+ETag) → merge into changed buckets → PUT new bucket files (new names, so
// concurrent writers can't clobber each other) → commit the manifest with If-Match (compare-and-swap)
// → 412 = another device committed first → re-read, re-merge, retry. Replaced files are deleted after.
// Servers without reliable ETag/If-Match or with read caching (Alist) are detected by a probe: then
// the commit checks manifest rev/nonce before and after writing, and a periodic full re-push repairs
// any update lost in the remaining race window.
import { gzip, gunzip, hash, bucketOf, toB64 } from "../codec.js";
import { wins, keyOf } from "../lww.js";

const BUCKETS = 16;
const MANIFEST = "manifest.json";
const TRIES = 6;
const CAPS_TTL = 24 * 3600e3; // re-probe the server once a day
const TOMB_TTL = 90 * 864e5;
const GC_EVERY = 6 * 3600e3;
const GC_AGE = 3600e3; // unreferenced files younger than this may belong to a commit in flight
const BUCKET_RE = /^b\d+-[0-9a-z]+\.json\.gz$/;

// ---------- URLs ----------

const safeDecode = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};
const segs = (p) =>
  String(p ?? "")
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => encodeURIComponent(safeDecode(s)))
    .join("/");
const origin = (u, what) => {
  const s = String(u ?? "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^/]+/i.test(s)) throw new Error(`${what}: cần địa chỉ http(s)://…`);
  return s;
};

/** Folder URL (ending in /) of the channel, from its preset fields. */
export function baseUrl(cfg = {}) {
  switch (cfg.preset) {
    case "nextcloud": {
      if (!cfg.user) throw new Error("Nextcloud: thiếu tên người dùng");
      return `${origin(cfg.server, "Nextcloud")}/remote.php/dav/files/${encodeURIComponent(safeDecode(cfg.user.trim()))}/${segs(cfg.folder || "LensHub")}/`;
    }
    case "alist": {
      const p = segs(cfg.path);
      if (!p) throw new Error("Alist: thiếu đường dẫn (vd. /local/LensHub)");
      return `${origin(cfg.server, "Alist")}/dav/${p}/`;
    }
    default:
      return `${origin(cfg.url, "WebDAV")}/`;
  }
}

export const profileUrl = (cfg, profile = "default") => `${baseUrl(cfg)}${encodeURIComponent(profile)}/`;

const bucketFile = (b, h) => `b${String(b).padStart(2, "0")}-${h}.json.gz`;

// ---------- HTTP ----------

export class DavError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function explain(status, method) {
  const m = {
    401: "Sai tên đăng nhập hoặc mật khẩu (401). Nextcloud: dùng app password (Cài đặt › Bảo mật › Thiết bị & phiên).",
    403: "Máy chủ từ chối (403) — tài khoản không có quyền ghi vào thư mục này.",
    404: "Không tìm thấy đường dẫn (404) — kiểm tra địa chỉ, tên người dùng, đường dẫn.",
    405: `Máy chủ không cho phép ${method} ở đây (405) — URL có đúng là thư mục WebDAV không?`,
    409: "Thư mục cha không tồn tại (409).",
    412: "Dữ liệu vừa bị máy khác thay đổi (412).",
    423: "File đang bị khoá (423).",
    507: "Máy chủ hết dung lượng (507).",
  }[status];
  return m ?? `Lỗi máy chủ WebDAV: ${method} → ${status}.`;
}

function client(ctx) {
  const bytes = new TextEncoder().encode(`${ctx.cfg.user ?? ""}:${ctx.secret?.password ?? ""}`);
  const auth = `Basic ${toB64(bytes)}`;
  const f = ctx.fetch ?? fetch;
  async function req(method, url, { headers = {}, body, ok = [200, 201, 204, 207] } = {}) {
    let res;
    try {
      res = await f(url, {
        method,
        headers: { authorization: auth, ...headers },
        body,
        credentials: "omit", // never ride on a logged-in browser session (Nextcloud CSRF check)
        cache: "no-store",
        redirect: "follow",
        signal: AbortSignal.timeout?.(30000),
      });
    } catch (e) {
      throw new DavError(
        0,
        `Không kết nối được tới máy chủ (${e?.message ?? e}). Kiểm tra địa chỉ, mạng và chứng chỉ HTTPS/TLS. (CORS không liên quan: extension gọi trực tiếp.)`,
      );
    }
    if (!ok.includes(res.status)) throw new DavError(res.status, explain(res.status, method));
    return res;
  }
  return { req };
}

/** Parse a PROPFIND multistatus (any namespace prefix) → [{ href, name, dir, size, etag, modified, free }]. */
export function parseMultistatus(xml) {
  const tag = (block, name) => block.match(new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>)`, "i"));
  const out = [];
  for (const m of xml.matchAll(/<(?:[\w-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?response>/gi)) {
    const block = m[1];
    const ok = [...block.matchAll(/<(?:[\w-]+:)?propstat\b[^>]*>([\s\S]*?)<\/(?:[\w-]+:)?propstat>/gi)]
      .map((p) => p[1])
      .filter((p) => /HTTP\/[\d.]+ 2\d\d/.test(tag(p, "status")?.[1] ?? "HTTP/1.1 200"))
      .join("");
    const href = (tag(block, "href")?.[1] ?? "").trim().replace(/&amp;/g, "&");
    const rt = tag(ok, "resourcetype");
    const num = (n) => {
      const v = tag(ok, n)?.[1];
      return v == null || v.trim() === "" ? null : Number(v);
    };
    out.push({
      href,
      name: safeDecode(href.replace(/\/+$/, "").split("/").pop() ?? ""),
      dir: !!rt && /collection/i.test(rt[0]),
      size: num("getcontentlength") ?? 0,
      etag: tag(ok, "getetag")?.[1]?.trim().replace(/&quot;/g, '"') ?? null,
      modified: Date.parse(tag(ok, "getlastmodified")?.[1] ?? "") || 0,
      free: num("quota-available-bytes"),
    });
  }
  return out;
}

const PROPS = `<?xml version="1.0"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/><d:getcontentlength/><d:getetag/><d:getlastmodified/><d:quota-available-bytes/></d:prop></d:propfind>`;

async function propfind(c, url, depth) {
  const res = await c.req("PROPFIND", url, { headers: { depth: String(depth), "content-type": "application/xml" }, body: PROPS, ok: [207] });
  return parseMultistatus(await res.text());
}

const ensured = new Set();
/** Create the folder (and missing parents below the origin) — MKCOL. */
async function ensureDir(c, url) {
  if (ensured.has(url)) return;
  try {
    await propfind(c, url, 0);
  } catch (e) {
    if (e.status !== 404) throw e;
    const parent = url.replace(/[^/]+\/$/, "");
    if (parent.length > new URL(url).origin.length + 1) await ensureDir(c, parent);
    await c.req("MKCOL", url, { ok: [201, 405] }); // 405 = already there
  }
  ensured.add(url);
}

const etagOf = (res) => res.headers.get("etag") ?? res.headers.get("oc-etag");

async function readManifest(c, dir, etag) {
  const res = await c.req("GET", dir + MANIFEST, { headers: etag ? { "if-none-match": etag } : {}, ok: [200, 304, 404] });
  if (res.status === 304) return { same: true, etag };
  if (res.status === 404) return { meta: null, etag: null };
  const meta = JSON.parse(await res.text());
  return { meta, etag: etagOf(res) };
}

async function readBucket(c, dir, info) {
  const res = await c.req("GET", dir + info.f, { ok: [200] });
  return JSON.parse(await gunzip(new Uint8Array(await res.arrayBuffer())));
}

/** Retry `fn(attempt)` while it fails with 412 (another writer won the race), with jittered backoff. */
export async function retry412(fn, { tries = TRIES, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), base = 150 } = {}) {
  for (let i = 0; ; i++) {
    try {
      return await fn(i);
    } catch (e) {
      if (e?.status !== 412 || i >= tries - 1) throw e?.status === 412 ? new DavError(412, "WebDAV: máy khác đang ghi liên tục — sẽ thử lại lần sau.") : e;
      await sleep(base * 2 ** i * (0.5 + Math.random()));
    }
  }
}

/** Buckets whose content changed since what this device last saw: [bucket, info][] */
export const changedBuckets = (meta, seen = {}) => Object.entries(meta?.b ?? {}).filter(([b, info]) => seen[b] !== info.h);

/**
 * Merge `records` into the buckets of `base` (LWW). `load(info)` → current records of a bucket.
 * → { next, files: [[name, json]], replaced: [names] }; next === base when nothing changed.
 */
export async function planPush(base, records, load, now = Date.now()) {
  const groups = new Map();
  for (const r of records) {
    const b = bucketOf(r.collection, r.id, base.n);
    if (!groups.has(b)) groups.set(b, []);
    groups.get(b).push(r);
  }
  const next = { ...base, b: { ...base.b } };
  const files = [];
  const replaced = [];
  for (const [b, recs] of groups) {
    const info = base.b[b];
    const map = new Map((info ? await load(info) : []).map((r) => [keyOf(r), r]));
    let changed = false;
    for (const r of recs) {
      if (wins(map.get(keyOf(r)), r)) {
        map.set(keyOf(r), r);
        changed = true;
      }
    }
    if (!changed) continue;
    for (const [k, r] of map) if (r.deleted && r.updatedAt < now - TOMB_TTL) map.delete(k);
    const json = JSON.stringify([...map.values()]);
    const h = hash(json) + json.length.toString(36);
    const f = bucketFile(b, h);
    files.push([f, json]);
    next.b[b] = { h, f, size: json.length };
    if (info && info.f !== f) replaced.push(info.f);
  }
  return files.length ? { next, files, replaced } : { next: base, files, replaced };
}

/** Probe: write / conditional-write / read back / delete a small file → { etag, cache, at }. */
async function probe(c, dir, device) {
  const url = `${dir}.probe-${device ?? "x"}-${Math.random().toString(36).slice(2, 8)}.txt`;
  const caps = { etag: false, cache: false, at: Date.now() };
  try {
    let last = "1";
    let e1 = etagOf(await c.req("PUT", url, { body: last, headers: { "content-type": "text/plain" } }));
    if (!e1) e1 = (await propfind(c, url, 0).catch(() => []))[0]?.etag ?? null;
    if (e1 && !e1.startsWith("W/")) {
      // must accept the current tag …
      const r2 = await c.req("PUT", url, { body: "2", headers: { "if-match": e1 }, ok: [200, 201, 204, 412] });
      if (r2.status !== 412) {
        last = "2";
        // … and reject a stale one
        const r3 = await c.req("PUT", url, { body: "3", headers: { "if-match": e1 }, ok: [200, 201, 204, 412] });
        if (r3.status === 412) caps.etag = true;
        else last = "3";
      }
    }
    const got = await c.req("GET", url, { ok: [200, 404] });
    caps.cache = got.status === 404 || (await got.text()) !== last;
  } finally {
    await c.req("DELETE", url, { ok: [200, 204, 404] }).catch(() => {});
  }
  return caps;
}

async function capsOf(c, dir, ctx) {
  const cur = ctx.state?.caps;
  if (cur && Date.now() - cur.at < CAPS_TTL) return cur;
  return probe(c, dir, ctx.device);
}

/** Write the manifest only if nobody else committed since `seen` was read. Throws DavError 412. */
async function commit(c, dir, next, seen, caps) {
  const body = JSON.stringify(next);
  const headers = { "content-type": "application/json" };
  if (caps.etag && !caps.cache) {
    if (seen.meta) headers["if-match"] = seen.etag;
    else headers["if-none-match"] = "*";
    const res = await c.req("PUT", dir + MANIFEST, { body, headers, ok: [200, 201, 204, 412] });
    if (res.status === 412) throw new DavError(412, "conflict");
    return;
  }
  // weak servers: optimistic check before, read-back after (skipped when reads are cached)
  const fresh = await readManifest(c, dir, null);
  if ((fresh.meta?.nonce ?? null) !== (seen.meta?.nonce ?? null)) throw new DavError(412, "conflict");
  await c.req("PUT", dir + MANIFEST, { body, headers });
  if (!caps.cache) {
    const after = await readManifest(c, dir, null);
    if (after.meta?.nonce !== next.nonce) throw new DavError(412, "conflict");
  }
}

async function gc(c, dir, meta) {
  const keep = new Set(Object.values(meta.b).map((i) => i.f));
  const now = Date.now();
  for (const it of await propfind(c, dir, 1)) {
    if (it.dir || keep.has(it.name) || !(BUCKET_RE.test(it.name) || it.name.startsWith(".probe-"))) continue;
    if (it.modified && now - it.modified < GC_AGE) continue;
    await c.req("DELETE", dir + encodeURIComponent(it.name), { ok: [200, 204, 404] }).catch(() => {});
  }
}

const kb = (n) => `${(n / 1024).toFixed(1)} KB`;

const field = (key, label, type, placeholder, hint) => ({ key, label, type, placeholder, hint });

export default {
  type: "webdav",
  label: "WebDAV",
  description: "Thư mục WebDAV trên máy chủ của bạn (Nextcloud, Alist, …).",
  configSchema: [field("url", "URL thư mục", "url", "https://host/dav/LensHub/"), field("user", "Tên đăng nhập", "text"), field("password", "Mật khẩu", "secret")],
  presets: [
    {
      id: "nextcloud",
      label: "Nextcloud",
      description: "Tạo app password riêng cho Lens Hub: Nextcloud › Cài đặt › Bảo mật › Thiết bị & phiên › “Tạo mật khẩu ứng dụng”. Dữ liệu nằm trong thư mục LensHub của bạn.",
      link: { text: "Mở trang bảo mật của Nextcloud", from: "server", path: "/settings/user/security" },
      fields: [
        field("server", "Địa chỉ máy chủ", "url", "https://cloud.example.com"),
        field("user", "Tên người dùng", "text", "user ID (xem Files › Cài đặt › WebDAV)"),
        field("password", "App password", "secret", "xxxxx-xxxxx-xxxxx-xxxxx-xxxxx"),
        field("folder", "Thư mục", "text", "LensHub"),
      ],
    },
    {
      id: "alist",
      label: "Alist / OpenList",
      description:
        "Đường dẫn = đường dẫn trong Alist (vd. /local/LensHub). Hãy TẮT cache cho ổ lưu trữ này (Quản lý › Lưu trữ › Sửa › Cache expiration = 0), nếu không máy khác sẽ thấy dữ liệu cũ. Tài khoản cần quyền WebDAV đọc + ghi.",
      fields: [
        field("server", "Địa chỉ máy chủ", "url", "https://alist.example.com"),
        field("path", "Đường dẫn", "text", "/local/LensHub"),
        field("user", "Tên đăng nhập", "text"),
        field("password", "Mật khẩu", "secret"),
      ],
    },
    {
      id: "webdav",
      label: "WebDAV khác",
      description: "URL đầy đủ của một thư mục WebDAV (nên dùng https://).",
      fields: [field("url", "URL thư mục", "url", "https://host/dav/LensHub/"), field("user", "Tên đăng nhập", "text"), field("password", "Mật khẩu", "secret")],
    },
  ],

  /** Throws when the config can't form a URL (used when saving a channel). */
  check(cfg) {
    baseUrl(cfg);
  },

  /** Short hint for the channel row (detected server quirks). */
  note(state, cfg) {
    const caps = state?.caps;
    const notes = [];
    if (cfg && /^http:/i.test(cfg.server ?? cfg.url ?? "")) notes.push("Đang dùng http:// — mật khẩu và dữ liệu đi không mã hoá; nên dùng https://.");
    if (caps?.cache) notes.push(cfg?.preset === "alist" ? "Alist: tắt cache cho ổ này (Cache expiration = 0) — máy chủ đang trả dữ liệu cũ." : "Máy chủ trả dữ liệu cũ (cache) — đồng bộ chậm hơn, nên tắt cache.");
    else if (caps && !caps.etag) notes.push("Máy chủ không hỗ trợ ETag/If-Match đầy đủ — dùng chế độ kiểm tra phiên bản + đồng bộ lại toàn bộ mỗi giờ.");
    return notes.join(" ") || null;
  },

  /** Full re-push interval (anti-entropy): daily when compare-and-swap is reliable, hourly otherwise. */
  fullEvery(state) {
    const caps = state?.caps;
    return caps?.etag && !caps.cache ? 24 * 3600e3 : 3600e3;
  },

  async test(ctx) {
    const c = client(ctx);
    const dir = profileUrl(ctx.cfg, ctx.profile);
    await c.req("OPTIONS", dir.replace(/[^/]+\/$/, ""), { ok: [200, 204, 401, 404, 405] }).then((r) => {
      if (r.status === 401) throw new DavError(401, explain(401, "OPTIONS"));
    });
    ensured.delete(dir);
    await ensureDir(c, dir);
    const caps = await probe(c, dir, ctx.device);
    const u = await this.usage(ctx);
    const mode = caps.etag && !caps.cache ? "ETag/If-Match: có — ghi đồng thời an toàn" : "không có ETag tin cậy — dùng chế độ kiểm tra phiên bản";
    const message = [`OK — ghi/đọc/xoá file thử thành công. ${mode}. Đang lưu ${kb(u.ours)} (${u.files} file)${u.free != null ? `, còn trống ${kb(u.free)}` : ""}.`, this.note({ caps }, ctx.cfg)].filter(Boolean).join(" ");
    return { message, state: { caps } };
  },

  /** Bytes stored on the server for this profile (+ free space when the server reports it). */
  async usage(ctx) {
    const c = client(ctx);
    let items;
    try {
      items = await propfind(c, profileUrl(ctx.cfg, ctx.profile), 1);
    } catch (e) {
      if (e.status === 404) return { ours: 0, files: 0, free: null };
      throw e;
    }
    const [self, ...kids] = items;
    const files = kids.filter((i) => !i.dir);
    return { ours: files.reduce((s, i) => s + i.size, 0), files: files.length, free: self?.free != null && self.free >= 0 ? self.free : null };
  },

  async pull(ctx) {
    const c = client(ctx);
    const dir = profileUrl(ctx.cfg, ctx.profile);
    const st = { ...(ctx.state ?? {}) };
    const m = await readManifest(c, dir, st.caps?.etag && !st.caps?.cache ? st.etag : null);
    if (m.same) return { records: [], state: st };
    if (!m.meta) return { records: [], state: { ...st, seen: {}, etag: null } };
    const seen = { ...(st.seen ?? {}) };
    const records = [];
    let complete = true;
    for (const [b, info] of changedBuckets(m.meta, seen)) {
      try {
        records.push(...(await readBucket(c, dir, info)));
        seen[b] = info.h;
      } catch (e) {
        if (e.status !== 404) throw e;
        complete = false; // replaced by a newer commit, or not visible yet (cache) → next sync
      }
    }
    return { records, state: { ...st, seen, etag: complete ? m.etag : null } };
  },

  async push(records, ctx) {
    const c = client(ctx);
    const dir = profileUrl(ctx.cfg, ctx.profile);
    await ensureDir(c, dir);
    const caps = await capsOf(c, dir, ctx);
    const loaded = new Map(); // bucket files are immutable → cache across retries
    const load = async (info) => {
      if (!loaded.has(info.f)) {
        try {
          loaded.set(info.f, await readBucket(c, dir, info));
        } catch (e) {
          throw e.status === 404 ? new DavError(412, "manifest moved") : e;
        }
      }
      return loaded.get(info.f);
    };
    let st = { ...(ctx.state ?? {}), caps };
    await retry412(async () => {
      if (!ensured.has(dir)) await ensureDir(c, dir); // folder deleted on the server meanwhile
      const seenM = await readManifest(c, dir, null);
      const base = seenM.meta ?? { v: 1, n: BUCKETS, rev: 0, b: {} };
      const plan = await planPush(base, records, load);
      if (!plan.files.length) return;
      for (const [f, json] of plan.files) await c.req("PUT", dir + f, { body: await gzip(json), headers: { "content-type": "application/gzip" } });
      const next = { ...plan.next, v: 1, rev: (base.rev ?? 0) + 1, at: Date.now(), dev: ctx.device ?? null, nonce: Math.random().toString(36).slice(2) };
      await commit(c, dir, next, seenM, caps);
      // we know a bucket's full content only if we had seen its previous version
      const seen = { ...(st.seen ?? {}) };
      for (const [b, info] of Object.entries(next.b)) {
        if (base.b[b]?.h === info.h) continue;
        if (!base.b[b] || seen[b] === base.b[b].h) seen[b] = info.h;
        else delete seen[b];
      }
      st = { ...st, seen, etag: null };
      for (const f of plan.replaced) await c.req("DELETE", dir + f, { ok: [200, 204, 404] }).catch(() => {});
      if (Date.now() - (st.gcAt ?? 0) > GC_EVERY) {
        await gc(c, dir, next).catch(() => {});
        st.gcAt = Date.now();
      }
    }).catch((e) => {
      if (e.status === 404 || e.status === 409) ensured.delete(dir);
      throw e;
    });
    return st;
  },
};
