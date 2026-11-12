# Lens Hub — storage, sync channels, export / import

Code: `src/modules/store/`. Module API for other modules: `docs/MODULES.md` › "Data: the store module".

## Model

```
profile ── local IndexedDB (source of truth) ──┬── channel "google"  (chrome-sync provider)
                                                ├── channel "cloud-…" (http provider)
                                                └── …                 (any provider)
```

- **Profile** = one local database (`lens-hub` for `default`, `lens-hub:<id>` for others) + a list of
  channels. Settings `m:store` → `{ active, profiles: { <id>: { name, channels } }, autoSync, syncEvery }`.
  Only one profile exists in the UI today; adding a profile switcher = a select that sets `active`.
- **Channel** `{ id, type, name, enabled, config }` lives in the settings, so channel definitions travel
  with the Chrome profile to every device. Per-device state `{ cursor, state, lastSync, lastError,
  lastResult }` is in `chrome.storage.local["store:sync"]`; channel secrets (tokens) are in the module
  secret (`chrome.storage.local["s:store"][channelId]`). Neither is ever synced.
- **Record** fields reserved by the store: `collection id key createdAt updatedAt deleted syncExclude`
  plus `localAt` (device-local write stamp, stripped before anything leaves the device).

## Provider interface (`providers/index.js`)

```js
{
  type, label, description?,
  configSchema: [{ key, label, type: "text" | "url" | "secret", placeholder? }], // secret → device secret
  limits?,                                  // informational
  async test(ctx)          → "OK …" | throw  // Vietnamese message
  async pull(ctx)          → { records, state }   // remote changes since ctx.state
  async push(records, ctx) → state                // remote upsert, last-write-wins by updatedAt
  async usage?(ctx)        → { ours, free, quota, … }
}
ctx = { cfg, secret, state, device, prefix, fetch?, area? }
```

A new backend = one file in `providers/` + one line in `PROVIDERS`. The options tab builds its form from
`configSchema`.

## Sync algorithm (`sync.js`, per channel)

1. `pull(state)` → remote records → drop `syncExclude` → `merge` locally (LWW).
2. `changesLocal({ after: cursor })` → local writes since this channel's cursor (they include records that
   arrived through *other* channels, because a merge stamps a fresh `localAt`), minus echoes of what step 1
   just applied, minus `syncExclude` → `push`.
3. Save `cursor = max(localAt)` and the provider `state`. An error on a channel is saved in its `lastError`;
   other channels still run.

**LWW**: the higher `updatedAt` wins. On a tie, a tombstone beats an edit, then the larger JSON wins. Every
replica applies the same rule, so they converge. Deletions are tombstones. The Google channel drops tombstones
older than 90 days when it rewrites their bucket, and "Dọn" in options hard-deletes local tombstones older
than 30 days. A device that has been offline longer than that can bring a deleted record back.

**When it runs**: 8 s after a local write (debounced), 2 s after another device pushes to Google sync
(`storage.onChanged` on the manifest key), every `syncEvery` minutes (`chrome.alarms`, 15 by default),
and on "Đồng bộ ngay". Runs never overlap (one promise chain).

## Google sync (`providers/chrome-sync.js`)

`chrome.storage.sync` of the signed-in Chrome profile: no setup, but a small quota that it shares with the
module settings (`m:<id>`).

| Chrome limit | Value | How the provider handles it |
|---|---|---|
| total | 102 400 B | keeps 8 KB free for settings; refuses a push that would not fit, and leaves no half-written data |
| per item | 8 192 B | gzip → base64 → parts of 8 000 chars |
| items | 512 | 16 buckets + 1 manifest, about 17 items for ~90 KB |
| writes | 120/min, 1 800/h | one `set()` per push; debounce of 8 s or more; idle syncs write nothing |

Layout: `st:m` = manifest `{ v, n: 16, at, dev, b: { <bucket>: { h, n } } }`, and `st:<bucket>.<part>` =
packed records, bucketed by `hash(collection, id)`. A push rewrites only the buckets that changed. A pull
reads only the buckets whose hash changed since the last pull. A bucket whose parts don't match the
manifest hash yet (sync still delivering) is skipped and retried. Profiles other than `default` use the
prefix `st.<id>:`.

**Measured capacity**: realistic highlight records (≈640 B of JSON each: uuid, URL, 18-word text, anchor,
optional note) pack to ≈150 B each, so **about 600 highlights** fit. Synthetic text compresses 5×. When
the data doesn't fit, the channel shows: "Google sync không đủ chỗ: dữ liệu cần X KB … chỉ còn Y KB … Hãy
thêm kênh cloud …". Local data is unaffected, and other channels keep working.

## Export / import (`transfer.js`)

**Format: JSON**. SQLite was considered and rejected. The data is small (KB to a few MB), document-shaped
and differs per collection, and it merges record-by-record with the same LWW rule as sync. JSON needs no
dependency (sql.js/wa-sqlite add ~1 MB of wasm), is readable and diffable, and opens anywhere. Nothing
here benefits from SQL queries.

```json
{ "format": "lens-hub-export", "version": 1, "exportedAt": "2026-11-12T…", "profile": { "id": "default", "name": "Cá nhân" },
  "counts": { "highlight.items": 2 }, "records": [ … ], "settings": { "furigana": { … } } }
```

- Export: all collections or the ones you choose. Tombstones are left out; `syncExclude` records are
  included (it is a backup). Module settings are optional. Secrets are never exported. The file is
  downloaded with `<a download>` (no permission needed).
- Import: the preview shows, per collection, how many records are new, how many would be updated, and how
  many are kept because the local copy is newer. **Merge** applies LWW. **Replace** makes the chosen
  collections exactly like the file: file records are written with `updatedAt = now`, and local records
  missing from the file become tombstones, so a replace also propagates through sync. Restoring module
  settings is optional, and the store's own channel list is never overwritten.

## Generic cloud channel: "Lens Hub sync" HTTP protocol (`providers/http.js`, implemented)

```
GET  {endpoint}/pull?since=<cursor>&limit=<n>   → { records: [...], cursor, more }
POST {endpoint}/push   { records: [...] }       → { ok: true }    // keep a record only if updatedAt is newer
Authorization: Bearer <token>
```

The cursor is a server sequence, not a timestamp, so device clock skew can't hide changes. CORS doesn't
apply, because the service worker fetches with `<all_urls>` host permission. Reference server: a
Cloudflare Worker with D1, about 40 lines.

```js
// wrangler d1 create lens-sync ; wrangler secret put TOKEN ; schema:
//   CREATE TABLE rec (k TEXT PRIMARY KEY, seq INTEGER NOT NULL, updatedAt INTEGER NOT NULL, body TEXT NOT NULL);
//   CREATE INDEX rec_seq ON rec(seq);
export default {
  async fetch(req, env) {
    if (req.headers.get("authorization") !== `Bearer ${env.TOKEN}`) return new Response("unauthorized", { status: 401 });
    const url = new URL(req.url);
    if (url.pathname.endsWith("/pull")) {
      const since = Number(url.searchParams.get("since")) || 0;
      const limit = Math.min(Number(url.searchParams.get("limit")) || 500, 1000);
      const { results } = await env.DB.prepare("SELECT seq, body FROM rec WHERE seq > ? ORDER BY seq LIMIT ?").bind(since, limit + 1).all();
      const page = results.slice(0, limit);
      return Response.json({ records: page.map((r) => JSON.parse(r.body)), cursor: page.length ? page.at(-1).seq : since, more: results.length > limit });
    }
    if (url.pathname.endsWith("/push") && req.method === "POST") {
      const { records } = await req.json();
      const up = env.DB.prepare(
        `INSERT INTO rec (k, seq, updatedAt, body) VALUES (?1, (SELECT COALESCE(MAX(seq), 0) + 1 FROM rec), ?2, ?3)
         ON CONFLICT(k) DO UPDATE SET seq = excluded.seq, updatedAt = excluded.updatedAt, body = excluded.body
         WHERE excluded.updatedAt > rec.updatedAt`,
      );
      await env.DB.batch(records.map((r) => up.bind(`${r.collection}\u0000${r.id}`, r.updatedAt, JSON.stringify(r))));
      return Response.json({ ok: true });
    }
    return new Response("not found", { status: 404 });
  },
};
```

In the options tab: "Thêm kênh…" → "Cloud (HTTP)" → endpoint `https://lens-sync.<you>.workers.dev` + token.
The same two endpoints can be served by a PocketBase JS hook, a Deno/Bun script on a VPS, or a Supabase
edge function.

## Cloud backends compared (single user, personal data, endpoint + credential)

Free tiers checked 2026-11. Re-check before deciding.

| Backend | Free tier | Fit for our sync | Credential in extension | Extension work |
|---|---|---|---|---|
| **Cloudflare Worker + D1** (our HTTP protocol) | Workers Free (≈100k req/day); D1 free daily row read/write limits, enforced since 2026-09-01 — far above one user | Exact: server sequence + LWW in one SQL statement | Bearer token (Worker secret) | **none** — `http` provider exists; user deploys the ~40-line Worker above |
| Cloudflare Worker + KV | 100k reads/day, **1 000 writes/day**, eventual consistency (≈60 s) | OK but weaker (no ordered changes feed → list + timestamps) | Bearer token | none (same protocol), more Worker code |
| **Upstash Redis REST** | 256 MB, 500k commands/month (permanent) | Good: hash of records + sorted set by sequence; LWW via a small Lua `EVAL` | REST URL + token, called directly — **no server to deploy** | one provider file (~60 lines) |
| CouchDB (self-hosted) / IBM Cloudant Lite | Cloudant Lite: 1 GB, always free, suspended for the rest of the month when a quota is hit | Natural (`_changes?since=seq`, `_bulk_docs`), but `_rev` conflicts mean fetching revs before writes | Basic auth / API key | one provider file (~80 lines) |
| PocketBase (self-hosted, single binary + SQLite) | Free; needs a VPS/fly.io | Good: a JS hook can serve our protocol, or use its REST collections | Auth token | none with a hook (`http` provider); one file for the native REST |
| Supabase (PostgREST) | 500 MB, 2 projects; **free projects pause after ~1 week of low activity** (manual restore) | Conditional LWW upsert needs an SQL function (RPC) | anon key + RLS, or service key | one provider file + SQL setup; pausing makes it unreliable for occasional sync |
| Firebase Firestore REST | Spark: 1 GiB, 50k reads / 20k writes per day | Changes query by `updatedAt` (clock-skew prone); needs Firebase Auth ID token + rules | API key + email/password sign-in | one provider file (~100 lines) |
| MongoDB Atlas Data API | **Removed** (end of life 2025-09-30) | — | — | not an option |
| Google Drive `appDataFolder` | 15 GB Drive quota, hidden app folder | Good (same bucket scheme as Google sync, one file per bucket, `md5Checksum` as hash) | OAuth — **needs manifest changes**, see below | one provider file (~70 lines) once the manifest allows it |

### Recommendation

1. **Default**: Google sync, already working. It's enough for ~600 highlights plus a vocabulary list, with no setup.
2. **When that fills up**: a **Cloudflare Worker + D1** behind the `http` provider. No extension code is
   needed, the free tier is generous, data stays in the user's own account, the protocol is ours (so we can
   switch backends without an extension change), and token auth is simple.
3. **If the user doesn't want to deploy anything**: add an **Upstash Redis REST** provider (one file). It
   only needs a REST URL and token copied from the Upstash console.
4. Skip Supabase free (pausing), Firestore (auth + clock-based changes) and Atlas (gone).

### Google Drive appDataFolder — what it needs (not implemented)

There is no way to get it without a manifest change:
- `"permissions": [..., "identity"]`
- `"oauth2": { "client_id": "<id>.apps.googleusercontent.com", "scopes": ["https://www.googleapis.com/auth/drive.appdata"] }`
  for `chrome.identity.getAuthToken`, which works in Chrome only and not in Edge/Brave. The alternative,
  `launchWebAuthFlow`, works with a "Web application" client and redirect `https://<ext-id>.chromiumapp.org/`,
  but it also needs `identity`.
- A fixed `"key"` in the manifest, so the unpacked extension keeps the ID registered in the OAuth client.
- The user's side: a Google Cloud project → enable the Drive API → OAuth consent screen (External, testing,
  add yourself as test user) → OAuth client "Chrome extension" with the extension ID.

Once that is in place, the provider is one file reusing `codec.js`: one `appDataFolder` file per bucket,
with change detection through `files.list(spaces=appDataFolder, fields=md5Checksum,modifiedTime)`.
