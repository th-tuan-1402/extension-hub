// Google sync = chrome.storage.sync of the user's Chrome profile (no setup, follows the signed-in
// Google account). Tiny quota shared with module settings (`m:<id>` keys):
//   ≈100 KB total, 8 KB per item, 512 items, 120 writes/min, 1800 writes/h.
// Layout under prefix `st:` (one prefix per profile):
//   st:m        manifest { v, n, at, dev, b: { [bucket]: { h, n } } }  (h = hash of the packed text)
//   st:<b>.<i>  part i of bucket b = gzip+base64 of the bucket's records, ≤ 8 KB each
// Records are spread over N buckets by hash(collection,id); a push rewrites only buckets it changes,
// in ONE storage.set (one write operation). A bucket whose parts don't match the manifest hash yet
// (other device's write still arriving) is skipped on pull and retried next time.
import { pack, unpack, chunk, hash, bucketOf, itemBytes } from "../codec.js";
import { wins, keyOf } from "../lww.js";

const BUCKETS = 16;
const PART = 8000; // chars per part; + key + quotes stays under 8192
export const RESERVE = 8 * 1024; // left free for module settings (they live in the same quota)
const TOMB_TTL = 90 * 864e5; // tombstones older than this are dropped when their bucket is rewritten

const areaOf = (ctx) => ctx.area ?? chrome.storage.sync;
const prefixOf = (ctx) => ctx.prefix ?? "st:";
const kb = (n) => (n / 1024).toFixed(1);

function limitsOf(area) {
  return {
    quota: area.QUOTA_BYTES ?? 102400,
    perItem: area.QUOTA_BYTES_PER_ITEM ?? 8192,
    maxItems: area.MAX_ITEMS ?? 512,
  };
}

/** Bytes/items used by our prefix vs everything else in the area (same math Chrome uses). */
export function measure(items, prefix) {
  const m = { ours: 0, others: 0, ourItems: 0, items: 0 };
  for (const [k, v] of Object.entries(items)) {
    const b = itemBytes(k, v);
    m.items++;
    if (k.startsWith(prefix)) {
      m.ours += b;
      m.ourItems++;
    } else m.others += b;
  }
  return m;
}

function quotaError(m, lim) {
  const avail = Math.max(0, lim.quota - RESERVE - m.others);
  return new Error(
    `Google sync không đủ chỗ: dữ liệu cần ${kb(m.ours)} KB (đã nén) nhưng chỉ còn ${kb(avail)} KB ` +
      `(Chrome cho tổng ≈${Math.round(lim.quota / 1024)} KB, dùng chung với cài đặt). ` +
      `Hãy thêm kênh cloud, xoá bớt dữ liệu hoặc đánh dấu syncExclude.`,
  );
}

function joinParts(items, prefix, b, info) {
  let s = "";
  for (let i = 0; i < info.n; i++) {
    const part = items[`${prefix}${b}.${i}`];
    if (typeof part !== "string") return null;
    s += part;
  }
  return hash(s) === info.h ? s : null;
}

export default {
  type: "chrome-sync",
  label: "Google (Chrome sync)",
  description: "Đồng bộ qua tài khoản Google đang đăng nhập Chrome — không cần cài đặt, nhưng chỉ ≈100 KB (đã nén).",
  configSchema: [],
  limits: { bytes: 102400 - RESERVE, perItem: 8192, items: 512, writesPerMinute: 120, writesPerHour: 1800 },

  async test(ctx) {
    const u = await this.usage(ctx);
    return `OK — đang dùng ${kb(u.ours)} KB, còn ${kb(u.free)} KB.`;
  },

  async usage(ctx) {
    const area = areaOf(ctx);
    const lim = limitsOf(area);
    const m = measure(await area.get(null), prefixOf(ctx));
    return { ...m, quota: lim.quota, reserve: RESERVE, maxItems: lim.maxItems, free: Math.max(0, lim.quota - RESERVE - m.others - m.ours) };
  },

  async pull(ctx) {
    const area = areaOf(ctx);
    const p = prefixOf(ctx);
    const meta = (await area.get(`${p}m`))[`${p}m`];
    const seen = { ...(ctx.state?.h ?? {}) };
    if (!meta) return { records: [], state: { h: {} } };
    const want = Object.entries(meta.b).filter(([b, info]) => seen[b] !== info.h);
    if (!want.length) return { records: [], state: { h: seen } };
    const keys = want.flatMap(([b, info]) => Array.from({ length: info.n }, (_, i) => `${p}${b}.${i}`));
    const items = await area.get(keys);
    const records = [];
    for (const [b, info] of want) {
      const s = joinParts(items, p, b, info);
      if (s == null) continue; // still arriving → next sync
      records.push(...(await unpack(s)));
      seen[b] = info.h;
    }
    return { records, state: { h: seen } };
  },

  async push(records, ctx) {
    const area = areaOf(ctx);
    const p = prefixOf(ctx);
    const lim = limitsOf(area);
    const all = await area.get(null);
    const meta = all[`${p}m`] ?? { v: 1, n: BUCKETS, b: {} };
    const seen = { ...(ctx.state?.h ?? {}) };

    const groups = new Map();
    for (const r of records) {
      const b = bucketOf(r.collection, r.id, meta.n);
      if (!groups.has(b)) groups.set(b, []);
      groups.get(b).push(r);
    }

    const writes = {};
    const removes = [];
    const cutoff = Date.now() - TOMB_TTL;
    for (const [b, recs] of groups) {
      const info = meta.b[b];
      let cur = [];
      if (info) {
        const s = joinParts(all, p, b, info);
        if (s == null) throw new Error("Google sync: dữ liệu từ máy khác đang về dở — sẽ thử lại lần sau.");
        cur = await unpack(s);
      }
      const map = new Map(cur.map((r) => [keyOf(r), r]));
      let changed = false;
      for (const r of recs) {
        if (wins(map.get(keyOf(r)), r)) {
          map.set(keyOf(r), r);
          changed = true;
        }
      }
      if (!changed) continue;
      for (const [k, r] of map) if (r.deleted && r.updatedAt < cutoff) map.delete(k);
      const s = await pack([...map.values()]);
      const parts = chunk(s, PART);
      parts.forEach((part, i) => (writes[`${p}${b}.${i}`] = part));
      for (let i = parts.length; i < (info?.n ?? 0); i++) removes.push(`${p}${b}.${i}`);
      const h = hash(s);
      // we only know the full bucket content if we had seen its previous version
      if (!info || seen[b] === info.h) seen[b] = h;
      else delete seen[b];
      meta.b[b] = { h, n: parts.length };
    }
    if (!Object.keys(writes).length) return { h: seen };
    writes[`${p}m`] = { ...meta, at: Date.now(), dev: ctx.device ?? null };

    const after = { ...all, ...writes };
    for (const k of removes) delete after[k];
    const m = measure(after, p);
    if (m.ours + m.others > lim.quota - RESERVE || m.items > lim.maxItems) throw quotaError(m, lim);

    try {
      await area.set(writes);
      if (removes.length) await area.remove(removes);
    } catch (e) {
      const msg = String(e?.message ?? e);
      if (/MAX_WRITE_OPERATIONS/i.test(msg)) throw new Error("Chrome giới hạn số lần ghi đồng bộ (120/phút, 1800/giờ) — sẽ tự thử lại sau.");
      if (/QUOTA_BYTES|MAX_ITEMS/i.test(msg)) throw quotaError(m, lim);
      throw e;
    }
    return { h: seen };
  },
};
