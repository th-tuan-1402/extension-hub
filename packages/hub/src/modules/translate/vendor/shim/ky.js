// Minimal stand-in for the `ky` npm package, covering exactly what the vendored
// MouseTooltipTranslator engines use (no npm dependency):
//   await ky(url, opts)            → Response (throws HTTPError when !ok)
//   ky(url, opts).json()/.text()/.blob()
//   ky.get / ky.post (same options)
// Options: headers, searchParams (object | URLSearchParams | string, APPENDED to the
// URL's own query), body, json, timeout (ms, default 10000). ky-only flags such as
// `anonymous`, `nocache`, `retry` are accepted and ignored (no retries here: the
// caller has its own engine fallback).

export class HTTPError extends Error {
  constructor(response) {
    super(`HTTP ${response.status}${response.statusText ? " " + response.statusText : ""}`);
    this.name = "HTTPError";
    this.response = response;
  }
}

function toParams(sp) {
  if (sp == null) return null;
  if (sp instanceof URLSearchParams || typeof sp === "string") return new URLSearchParams(sp);
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) if (v !== undefined) p.append(k, String(v));
  return p;
}

function request(method, url, opts = {}) {
  const u = new URL(String(url));
  const extra = toParams(opts.searchParams);
  if (extra) for (const [k, v] of extra) u.searchParams.append(k, v);
  const headers = new Headers(opts.headers ?? {});
  let body = opts.body;
  if (opts.json !== undefined) {
    body = JSON.stringify(opts.json);
    if (!headers.has("content-type")) headers.set("content-type", "application/json");
  }
  const timeout = opts.timeout ?? request.defaults.timeout;
  const p = fetch(u, {
    method,
    headers,
    body,
    signal: timeout ? AbortSignal.timeout(timeout) : undefined,
    cache: opts.nocache ? "no-store" : undefined,
  }).then((r) => {
    if (!r.ok) throw new HTTPError(r);
    return r;
  });
  p.json = () => p.then((r) => r.text()).then((t) => (t ? JSON.parse(t) : ""));
  p.text = () => p.then((r) => r.text());
  p.blob = () => p.then((r) => r.blob());
  p.arrayBuffer = () => p.then((r) => r.arrayBuffer());
  return p;
}
request.defaults = { timeout: 10000 };

const ky = (url, opts) => request(opts?.method?.toUpperCase() ?? "GET", url, opts);
ky.get = (url, opts) => request("GET", url, opts);
ky.post = (url, opts) => request("POST", url, opts);
ky.HTTPError = HTTPError;
ky.defaults = request.defaults;

export default ky;
