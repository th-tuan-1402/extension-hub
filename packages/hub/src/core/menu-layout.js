// Where each floating-menu item goes: the main ring, its module's group (an arc that pops out
// above the ring), or hidden. Pure — unit-tested in menu-layout.test.mjs.
//
// core setting `menu`: { "<module>:<id>": "main" | "group" | "hidden" }
// Default: core items → main; modules with ≥ GROUP_FROM items → group, else main.
// An item placed on the main ring never also shows in its module's group.

export const GROUP_FROM = 3;
export const PLACEMENTS = ["main", "group", "hidden"];
const ALWAYS_MAIN = new Set(["core:options"]); // the way back to settings can't be hidden or grouped

export const itemKey = (it) => `${it.module}:${it.id}`;

export function defaultPlacement(it, countByModule) {
  if (it.module === "core") return "main";
  return (countByModule[it.module] ?? 0) >= GROUP_FROM ? "group" : "main";
}

export function placementOf(it, menuCfg = {}, countByModule = {}) {
  const key = itemKey(it);
  if (ALWAYS_MAIN.has(key)) return "main";
  const p = menuCfg[key];
  return PLACEMENTS.includes(p) ? p : defaultPlacement(it, countByModule);
}

/**
 * @param items   [{ module, id, label, icon, order, … }] (already filtered to enabled modules)
 * @param menuCfg core.menu
 * @param modules { [module]: { title, icon } } for group buttons
 * @returns { ring: [item | { group: module, label, icon, order }], groups: { [module]: item[] } }
 */
export function layout(items, menuCfg = {}, modules = {}) {
  const countByModule = {};
  for (const it of items) countByModule[it.module] = (countByModule[it.module] ?? 0) + 1;
  const byOrder = (a, b) => (a.order ?? 100) - (b.order ?? 100);
  const ring = [];
  const groups = {};
  for (const it of [...items].sort(byOrder)) {
    const p = placementOf(it, menuCfg, countByModule);
    if (p === "main") ring.push(it);
    else if (p === "group") (groups[it.module] ??= []).push(it);
  }
  for (const [mod, list] of Object.entries(groups)) {
    ring.push({
      group: mod,
      id: `group:${mod}`,
      module: mod,
      label: modules[mod]?.title ?? mod,
      icon: modules[mod]?.icon ?? list[0].icon,
      order: Math.min(...list.map((i) => i.order ?? 100)),
    });
  }
  ring.sort(byOrder);
  return { ring, groups };
}

/**
 * Angles (radians) for n items on an arc of radius r centred on `dir`, items `gap` px apart.
 * Used for the group arc that pops out of the main ring.
 */
export function arcAngles(n, r, dir, gap) {
  const step = gap / r;
  const start = dir - (step * (n - 1)) / 2;
  return Array.from({ length: n }, (_, i) => start + i * step);
}
