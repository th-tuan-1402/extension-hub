// One export run against a SilverBullet client (IO injected → unit-testable with a fake client).
import { hash, planWrite, planDelete, isOurs, REASONS } from "./pages.js";

const FILE = (path) => `${path}.md`;
const LIST_MAX = 50; // entries kept per list in the stored result

/** Run fn over items with at most n in flight. */
async function pool(items, n, fn) {
  let i = 0;
  const worker = async () => {
    while (i < items.length) await fn(items[i++]);
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

/**
 * pages: [{ path, text }] from buildPages. state: { [path]: hash of the region last written }.
 * opts: { full (ignore the incremental cache, also look for stray pages of ours under root),
 *         force: [path] (overwrite edited regions), deleteOrphans, root, concurrency }
 * → { result, state } (new state). Auth / network / redirect errors abort the run (thrown).
 */
export async function runExport(client, pages, state = {}, opts = {}) {
  const { full = false, force = [], deleteOrphans = true, root = "LensHub", concurrency = 4, protect = [] } = opts;
  // folders of data types that are switched off: their pages are left alone (not orphans)
  const isProtected = (path) => protect.some((p) => path === p || path.startsWith(`${p}/`));
  const t0 = Date.now();
  const next = { ...state };
  const r = { written: [], created: [], unchanged: 0, same: 0, conflicts: [], deleted: [], kept: [], errors: [] };
  const fatal = (e) => ["auth", "network", "redirect", "config"].includes(e?.kind);
  const forced = new Set(force);

  const want = new Map(pages.map((p) => [p.path, p]));
  const todo = pages.filter((p) => full || forced.has(p.path) || state[p.path] !== hash(p.text));
  r.unchanged = pages.length - todo.length;

  // Probe first so a wrong token / URL gives one clear error instead of one per page.
  if (todo.length || full) await client.read(FILE(root));

  await pool(todo, concurrency, async (p) => {
    try {
      const cur = await client.read(FILE(p.path));
      const plan = planWrite(cur, p.text, { force: forced.has(p.path) });
      if (plan.action === "conflict") {
        r.conflicts.push({ path: p.path, reason: plan.reason, message: REASONS[plan.reason] });
        return;
      }
      if (plan.action === "same") r.same++;
      else {
        await client.write(FILE(p.path), plan.text);
        (plan.action === "create" ? r.created : r.written).push(p.path);
      }
      next[p.path] = hash(p.text);
    } catch (e) {
      if (fatal(e)) throw e;
      r.errors.push({ path: p.path, message: String(e?.message ?? e) });
    }
  });

  // Pages whose source data is gone: known from the state, and (full run) found under root.
  const orphans = new Set(Object.keys(state).filter((p) => !want.has(p) && !isProtected(p)));
  if (full) {
    const prefix = `${root}/`;
    for (const f of await client.list()) {
      const name = String(f?.name ?? "");
      if (!name.endsWith(".md")) continue;
      const path = name.slice(0, -3);
      if ((path === root || path.startsWith(prefix)) && !want.has(path) && !isProtected(path)) orphans.add(path);
    }
  }
  await pool([...orphans], concurrency, async (path) => {
    try {
      const cur = await client.read(FILE(path));
      if (!(path in state) && !isOurs(cur)) return; // somebody else's page under our folder: not ours to judge
      const plan = planDelete(cur);
      if (plan.action === "delete" && deleteOrphans) {
        await client.remove(FILE(path));
        r.deleted.push(path);
      } else if (plan.action !== "gone") {
        const reason = plan.action === "delete" ? "disabled" : plan.reason;
        r.kept.push({ path, reason, message: reason === "disabled" ? "đã tắt tự xoá" : REASONS[reason] });
      }
      delete next[path]; // reported once; a full run finds it again
    } catch (e) {
      if (fatal(e)) throw e;
      r.errors.push({ path, message: String(e?.message ?? e) });
    }
  });

  const sortBy = (k) => (a, b) => String(k ? a[k] : a).localeCompare(String(k ? b[k] : b));
  const result = {
    ok: !r.errors.length,
    ms: Date.now() - t0,
    full,
    counts: {
      pages: pages.length,
      written: r.written.length + r.created.length,
      created: r.created.length,
      unchanged: r.unchanged + r.same,
      conflicts: r.conflicts.length,
      deleted: r.deleted.length,
      kept: r.kept.length,
      errors: r.errors.length,
    },
    written: [...r.created, ...r.written].sort((a, b) => Number(a > b) - Number(a < b)).slice(0, LIST_MAX),
    conflicts: r.conflicts.sort(sortBy("path")).slice(0, LIST_MAX),
    deleted: r.deleted.sort((a, b) => Number(a > b) - Number(a < b)).slice(0, LIST_MAX),
    kept: r.kept.sort(sortBy("path")).slice(0, LIST_MAX),
    errors: r.errors.slice(0, LIST_MAX),
  };
  return { result, state: next };
}
