// Minimal SilverBullet HTTP client (same API as the silverbullet plugin's sb.mjs):
//   GET    <base>/.fs            → JSON list [{ name, lastModified, size, … }]
//   GET    <base>/.fs/<path>     → file content (404 = missing)
//   PUT    <base>/.fs/<path>     → write
//   DELETE <base>/.fs/<path>     → delete
// Headers: Authorization: Bearer <token> (SB_AUTH_TOKEN), X-Sync-Mode: true; without a token the
// browser's own SilverBullet login cookie is sent instead. Redirects are never
// followed (a redirect usually means the login page; following it could replay the token).

export class SbError extends Error {
  constructor(message, kind = "http") {
    super(message);
    this.kind = kind; // "config" | "network" | "auth" | "redirect" | "http"
  }
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const enc = (p) => p.split("/").map(encodeURIComponent).join("/");

/** Extra headers from settings: JSON object text ("" = none). */
export function parseHeaders(text) {
  const t = String(text ?? "").trim();
  if (!t) return {};
  let v;
  try {
    v = JSON.parse(t);
  } catch {
    throw new SbError("Header thêm không phải JSON hợp lệ", "config");
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new SbError("Header thêm phải là một object JSON", "config");
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)]));
}

/**
 * cfg = { baseUrl, fsPath = "/.fs", token, headers (object or JSON text), allowHttp }
 * → { list(), read(path), write(path, text), remove(path), base }
 */
export function makeClient(cfg, fetchImpl = (...a) => fetch(...a)) {
  let url;
  try {
    url = new URL(String(cfg.baseUrl ?? "").trim());
  } catch {
    throw new SbError("Địa chỉ SilverBullet không hợp lệ", "config");
  }
  if (!["http:", "https:"].includes(url.protocol)) throw new SbError(`Giao thức không hỗ trợ: ${url.protocol}`, "config");
  if (url.protocol === "http:" && cfg.token && !LOOPBACK.has(url.hostname) && !cfg.allowHttp)
    throw new SbError(`Không gửi token qua HTTP thường tới ${url.host} — dùng https (hoặc bật "Cho phép HTTP")`, "config");
  const base = url.href.replace(/[?#].*$/, "").replace(/\/+$/, "");
  const fsRoot = `${base}/${String(cfg.fsPath ?? "/.fs").replace(/^\/+|\/+$/g, "") || ".fs"}`;
  const extra = typeof cfg.headers === "string" ? parseHeaders(cfg.headers) : (cfg.headers ?? {});
  const auth = cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {};

  async function req(method, path, init = {}) {
    const target = path == null ? fsRoot : `${fsRoot}/${enc(path)}`;
    let res;
    try {
      res = await fetchImpl(target, {
        method,
        body: init.body,
        redirect: "manual",
        cache: "no-store",
        // no token → use the browser's SilverBullet login cookie (if any)
        credentials: cfg.token ? "omit" : "include",
        headers: { "X-Sync-Mode": "true", ...extra, ...auth, ...(init.headers ?? {}) },
      });
    } catch (e) {
      throw new SbError(`Không kết nối được ${url.host}: ${e?.message ?? e}`, "network");
    }
    if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400))
      throw new SbError("Máy chủ chuyển hướng (thường là sang trang đăng nhập) — kiểm tra token, hoặc dùng địa chỉ https cuối cùng", "redirect");
    if (res.status === 401 || res.status === 403) throw new SbError(`Sai hoặc thiếu token (HTTP ${res.status})`, "auth");
    return res;
  }

  const fail = async (what, res) => new SbError(`${what} → HTTP ${res.status}${res.statusText ? " " + res.statusText : ""}`);

  return {
    base,
    async list() {
      const res = await req("GET", null);
      if (!res.ok) throw await fail("Đọc danh sách trang", res);
      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch {
        throw new SbError("Máy chủ không trả danh sách JSON — địa chỉ có đúng là SilverBullet không?", "http");
      }
      if (!Array.isArray(data)) throw new SbError("Danh sách trang không đúng định dạng", "http");
      return data;
    },
    async read(path) {
      const res = await req("GET", path);
      if (res.status === 404) return null;
      if (!res.ok) throw await fail(`GET ${path}`, res);
      return res.text();
    },
    async write(path, text) {
      const res = await req("PUT", path, { body: text, headers: { "Content-Type": "text/markdown" } });
      if (!res.ok) throw await fail(`PUT ${path}`, res);
    },
    async remove(path) {
      const res = await req("DELETE", path);
      if (!res.ok && res.status !== 404) throw await fail(`DELETE ${path}`, res);
    },
  };
}
