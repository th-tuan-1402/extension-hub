// Last-write-wins rules shared by the local DB, sync providers and tests (pure, no browser APIs).

/** Fields that only mean something on this device — never sent to a channel or an export file. */
export const LOCAL_FIELDS = ["localAt"];

/** True when `inc` should replace `cur`. Ties on updatedAt break deterministically so every replica converges. */
export function wins(cur, inc) {
  if (!cur) return true;
  const a = cur.updatedAt ?? 0;
  const b = inc.updatedAt ?? 0;
  if (b !== a) return b > a;
  if (!!inc.deleted !== !!cur.deleted) return !!inc.deleted; // delete beats edit on a tie
  return JSON.stringify(strip(inc)) > JSON.stringify(strip(cur));
}

/** Copy without device-local fields. */
export function strip(r) {
  if (!r || !LOCAL_FIELDS.some((f) => f in r)) return r;
  const out = { ...r };
  for (const f of LOCAL_FIELDS) delete out[f];
  return out;
}

export const keyOf = (r) => `${r.collection}\u0000${r.id}`;
