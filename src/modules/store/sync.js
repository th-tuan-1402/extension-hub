// Sync engine for one channel — pure: the local store and the provider are injected.
//
//   local    { changesLocal({ after }) → records (with localAt), merge({ records }) → { applied } }
//   provider see providers/index.js
//   st       per-device channel state { cursor, state }  (cursor = last local stamp pushed,
//            state = the provider's own opaque state, e.g. hashes / remote sequence)
//
// Steps: pull → LWW merge into local → push local writes after the cursor (minus echoes of what was
// just pulled and minus syncExclude) → return the new { cursor, state }. Records that arrived from
// another channel carry a fresh localAt, so they flow on to this channel too.
import { strip, keyOf } from "./lww.js";

export async function syncChannel({ local, provider, cfg = {}, secret = {}, st = {}, extra = {} }) {
  const ctx = { cfg, secret, state: st.state ?? null, ...extra };
  const pulled = await provider.pull(ctx);
  const incoming = (pulled.records ?? []).filter((r) => r?.collection && r?.id && !r.syncExclude).map(strip);
  const merged = incoming.length ? await local.merge({ records: incoming }) : { applied: 0 };
  ctx.state = pulled.state ?? ctx.state;

  const echo = new Set(incoming.map((r) => `${keyOf(r)}@${r.updatedAt}`));
  const cursor = st.cursor ?? 0;
  const rows = await local.changesLocal({ after: cursor });
  const out = rows.filter((r) => !r.syncExclude && !echo.has(`${keyOf(r)}@${r.updatedAt}`)).map(strip);
  if (out.length) ctx.state = (await provider.push(out, ctx)) ?? ctx.state;

  const next = rows.reduce((m, r) => Math.max(m, r.localAt ?? 0), cursor);
  return { cursor: next, state: ctx.state, pulled: merged.applied, pushed: out.length };
}
