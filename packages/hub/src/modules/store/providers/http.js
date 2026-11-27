// Generic cloud channel speaking the small "Lens Hub sync" HTTP protocol (docs/SYNC.md). Any backend
// that implements two endpoints works: a ~40-line Cloudflare Worker (D1/KV), PocketBase hook, Deno, …
//   GET  {endpoint}/pull?since=<cursor>&limit=<n>  → { records: [...], cursor, more? }
//   POST {endpoint}/push   { records: [...] }      → { ok: true }   (server keeps the LWW winner)
// Auth: `Authorization: Bearer <token>` (token kept in this device's secrets, never synced).
// Host permission `<all_urls>` already covers any endpoint.
const PAGE = 500;

async function req(ctx, path, init = {}) {
  const base = String(ctx.cfg.endpoint ?? "").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(base)) throw new Error("Chưa nhập endpoint (http/https).");
  const headers = { "content-type": "application/json", ...(ctx.secret?.token ? { authorization: `Bearer ${ctx.secret.token}` } : {}) };
  const res = await (ctx.fetch ?? fetch)(`${base}${path}`, { ...init, headers });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText || ""}`.trim() + (res.status === 401 || res.status === 403 ? " — sai token?" : ""));
  return res.json();
}

export default {
  type: "http",
  label: "Cloud (HTTP — giao thức Lens Hub)",
  description: "Máy chủ của bạn (vd. Cloudflare Worker + D1) có 2 endpoint /pull và /push — xem docs/SYNC.md.",
  configSchema: [
    { key: "endpoint", label: "Endpoint", type: "url", placeholder: "https://lens-sync.<you>.workers.dev" },
    { key: "token", label: "Token", type: "secret", placeholder: "Bearer token" },
  ],

  async test(ctx) {
    const r = await req(ctx, `/pull?since=&limit=1`);
    if (!Array.isArray(r.records)) throw new Error("Phản hồi không đúng giao thức (thiếu records).");
    return "OK — máy chủ phản hồi đúng giao thức.";
  },

  async pull(ctx) {
    let since = ctx.state?.since ?? "";
    const records = [];
    for (let guard = 0; guard < 1000; guard++) {
      const r = await req(ctx, `/pull?since=${encodeURIComponent(since)}&limit=${PAGE}`);
      records.push(...(r.records ?? []));
      since = r.cursor ?? since;
      if (!r.more) break;
    }
    return { records, state: { since } };
  },

  async push(records, ctx) {
    for (let i = 0; i < records.length; i += PAGE) {
      await req(ctx, "/push", { method: "POST", body: JSON.stringify({ records: records.slice(i, i + PAGE) }) });
    }
    return ctx.state;
  },
};
