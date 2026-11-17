// "Tuỳ chỉnh (HTTP)" source: any upload API described by a few fields — the ShareX custom uploader model
// (.sxcu, also exported by Zipline, XBackBone, Chevereto…), so such a file can be pasted in. Pure; unit-tested
// in custom.test.mjs.
//
// Placeholders
//   request (endpoint, headers, fields, JSON body, result / delete URL):
//     {filename} {name} {ext} {mime} {size} {uuid} {random} {timestamp} {yyyy} {mm} {dd} {hh} {token}
//     body only: {base64} {dataurl}
//   response (result / delete URL / error): {response} {json:path.to[0].value} {header:Name}
// In the endpoint, request values are URL-encoded; in a JSON body they are inserted into string values
// (the template is parsed as JSON first, so a value can never break it).

export const BODY_TYPES = [
  ["multipart", "multipart/form-data (phổ biến nhất)"],
  ["binary", "Binary (nguyên file ảnh)"],
  ["json", "JSON"],
  ["form", "x-www-form-urlencoded"],
];

const pad = (n) => String(n).padStart(2, "0");

/** Values for one upload (computed once: the same {uuid} in the request and in the result URL). */
export function requestVars(file, token = "", now = new Date(), rand = Math.random) {
  const dot = file.name.lastIndexOf(".");
  const hex = (n) => Array.from({ length: n }, () => Math.floor(rand() * 16).toString(16)).join("");
  return {
    filename: file.name,
    name: dot > 0 ? file.name.slice(0, dot) : file.name,
    ext: dot > 0 ? file.name.slice(dot + 1) : "",
    mime: file.type,
    size: String(file.size),
    uuid: `${hex(8)}-${hex(4)}-4${hex(3)}-${"89ab"[Math.floor(rand() * 4)]}${hex(3)}-${hex(12)}`,
    random: hex(8),
    timestamp: String(Math.floor(now.getTime() / 1000)),
    yyyy: String(now.getFullYear()),
    mm: pad(now.getMonth() + 1),
    dd: pad(now.getDate()),
    hh: pad(now.getHours()),
    token,
  };
}

/** Value at a JSON path: "data.url", "files[0].url", "$.data.url". */
export function jsonPath(obj, path) {
  const parts = String(path).replace(/^\$\.?/, "").match(/[^.[\]]+/g) ?? [];
  let v = obj;
  for (const p of parts) {
    if (v == null) return undefined;
    v = v[/^\d+$/.test(p) ? Number(p) : p];
  }
  return v;
}

/** Fill {placeholders}. `res` = { text, json, headers } for response placeholders; unknown ones stay as they are. */
export function fill(tpl, vars, { res = null, encode = false } = {}) {
  return String(tpl ?? "").replace(/\{(json|header):([^{}]+)\}|\{(\w+)\}/g, (m, kind, arg, name) => {
    let v;
    if (kind === "json") v = res ? jsonPath(res.json, arg.trim()) : undefined;
    else if (kind === "header") v = res?.headers?.get?.(arg.trim()) ?? undefined;
    else if (name === "response") v = res?.text;
    else v = vars[name];
    if (v === undefined || v === null) return kind || name === "response" ? "" : m;
    const s = typeof v === "object" ? JSON.stringify(v) : String(v);
    return encode ? encodeURIComponent(s) : s;
  });
}

/** "Name: value" lines → [[name, value]] (blank lines and "#" comments skipped). */
export const parseHeaders = (text) =>
  String(text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && l.includes(":"))
    .map((l) => [l.slice(0, l.indexOf(":")).trim(), l.slice(l.indexOf(":") + 1).trim()]);

/** "key=value" lines → [[key, value]] */
export const parseFields = (text) =>
  String(text ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && l.includes("="))
    .map((l) => [l.slice(0, l.indexOf("=")).trim(), l.slice(l.indexOf("=") + 1).trim()]);

function fillJson(node, vars) {
  if (typeof node === "string") return fill(node, vars);
  if (Array.isArray(node)) return node.map((x) => fillJson(x, vars));
  if (node && typeof node === "object") return Object.fromEntries(Object.entries(node).map(([k, v]) => [fill(k, vars), fillJson(v, vars)]));
  return node;
}

/** Problems of a config (shown on save). */
export function check(cfg) {
  const out = [];
  if (!/^https?:\/\//i.test(fill(cfg.url, {}, {}).replace(/\{\w+\}/g, "x"))) out.push("Endpoint phải bắt đầu bằng http:// hoặc https://");
  if (!String(cfg.resultUrl ?? "").trim()) out.push("Cần cách lấy link (ví dụ {json:data.url})");
  if (cfg.body === "json") {
    try {
      JSON.parse(cfg.json || "{}");
    } catch (e) {
      out.push(`JSON body không hợp lệ: ${e.message}`);
    }
  }
  if (/^(authorization|x-api-key|api-key|x-auth-token)\s*:\s*(?!.*\{token\}).+/im.test(cfg.headers ?? "")) out.push("Header có vẻ chứa key / token viết thẳng: đưa nó vào ô Token và dùng {token} (header được đồng bộ, token thì không)");
  return out;
}

/** Build the request: → { url, init } */
export async function buildRequest(cfg, file, vars) {
  const method = cfg.method || "POST";
  const url = fill(cfg.url, vars, { encode: true });
  const headers = new Headers();
  for (const [k, v] of parseHeaders(cfg.headers)) headers.set(k, fill(v, vars));
  const needs64 = cfg.body === "json" || (cfg.body === "form" && /\{(base64|dataurl)\}/.test(cfg.fields ?? ""));
  const b64 = needs64 ? await file.base64() : "";
  const bodyVars = needs64 ? { ...vars, base64: b64, dataurl: `data:${file.type};base64,${b64}` } : vars;
  let body;
  if (cfg.body === "binary") {
    body = file.blob;
    if (!headers.has("content-type")) headers.set("content-type", file.type);
  } else if (cfg.body === "json") {
    body = JSON.stringify(fillJson(JSON.parse(cfg.json || "{}"), bodyVars));
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
  } else if (cfg.body === "form") {
    body = new URLSearchParams(parseFields(cfg.fields).map(([k, v]) => [k, fill(v, bodyVars)]));
  } else {
    const form = new FormData();
    for (const [k, v] of parseFields(cfg.fields)) form.append(k, fill(v, vars));
    form.append(cfg.fileField || "file", file.blob, file.name);
    body = form;
    headers.delete("content-type"); // the browser sets it with the boundary
  }
  return { url, init: { method, headers, body } };
}

/** Response → { url, deleteUrl? } or throws with the server's message. */
export async function readResult(cfg, res, vars, explain) {
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  const r = { text, json, headers: res.headers };
  if (!res.ok) {
    const msg = cfg.errorMessage ? fill(cfg.errorMessage, vars, { res: r }).trim() : "";
    throw new Error(msg ? `${msg} (HTTP ${res.status})` : explain(res.status, text));
  }
  const url = fill(cfg.resultUrl, vars, { res: r }).trim();
  if (!/^https?:\/\//i.test(url)) throw new Error(`không lấy được link từ phản hồi bằng “${cfg.resultUrl}” (nhận: ${text.slice(0, 100) || "rỗng"})`);
  const del = cfg.deleteUrl ? fill(cfg.deleteUrl, vars, { res: r }).trim() : "";
  return { url, deleteUrl: /^https?:\/\//i.test(del) ? del : undefined };
}

// ---------- ShareX .sxcu import ----------

const SX_BODY = { MultipartFormData: "multipart", Binary: "binary", JSON: "json", FormURLEncoded: "form" };
const SECRETISH = /^(authorization|x-api-key|api-key|apikey|x-auth-token|token|key)$/i;

/** ShareX syntax (v13+: {json:…}, {response}, {filename}…; older: $json:…$) → ours. */
const fromSx = (s) =>
  String(s ?? "")
    .replace(/\$json:([^$]+)\$/g, "{json:$1}")
    .replace(/\$response\$/g, "{response}")
    .replace(/\$header:([^$]+)\$/g, "{header:$1}")
    .replace(/\{input\}/g, "{filename}");

/**
 * .sxcu JSON text → { cfg, token, notes[] }. The first secret-looking header / argument value becomes the
 * token ({token} put in its place) so it is stored locally only, never in synced settings.
 */
export function importSxcu(text) {
  const x = typeof text === "string" ? JSON.parse(text) : text;
  if (!x?.RequestURL) throw new Error("không phải file .sxcu (thiếu RequestURL)");
  const notes = [];
  let token = "";
  const takeSecret = (k, v) => {
    if (!token && v && !/\{token\}/.test(v) && SECRETISH.test(k)) {
      const m = /^(Bearer|Basic|Token|Client-ID)\s+(.+)$/i.exec(v);
      token = m ? m[2] : v;
      return m ? `${m[1]} {token}` : "{token}";
    }
    return v;
  };
  const headers = Object.entries(x.Headers ?? {}).map(([k, v]) => `${k}: ${takeSecret(k, String(v))}`);
  const fields = Object.entries(x.Arguments ?? {}).map(([k, v]) => `${k}=${fromSx(takeSecret(k, String(v)))}`);
  const body = SX_BODY[x.Body] ?? (x.Body ? null : "multipart");
  if (!body) notes.push(`Kiểu body “${x.Body}” chưa hỗ trợ, đã dùng multipart`);
  if (x.Data && body === "json") notes.push("Đã lấy JSON body từ trường Data");
  if (token) notes.push("Key / token trong file đã được tách ra ô Token (lưu trên máy này, không đồng bộ)");
  return {
    cfg: {
      name: x.Name || "",
      method: String(x.RequestMethod || "POST").toUpperCase(),
      url: fromSx(x.RequestURL),
      body: body ?? "multipart",
      fileField: x.FileFormName || "file",
      fields: fields.join("\n"),
      json: body === "json" ? fromSx(x.Data || "{}") : undefined,
      headers: headers.join("\n"),
      resultUrl: fromSx(x.URL || "{response}"),
      deleteUrl: fromSx(x.DeletionURL || ""),
      errorMessage: fromSx(x.ErrorMessage || ""),
    },
    token,
    notes,
  };
}
