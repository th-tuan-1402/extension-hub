// Hub content side of protocol v1.1 (docs/adr/0001-satellite-extensions.md §4): menu items, lookup providers, drop
// providers and shortcuts that modules running in satellites declare. A declaration arrives pushed (tab message
// core.remoteDeclare) or pulled when this frame starts (core.remotePull); its functions run in the satellite's content
// script of the same tab and frame, invoked through both service workers (core.remoteInvoke).
import { toNode, wireActions, isViewTree } from "../../../shared/src/viewtree.js";

const readFile = (f) =>
  new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok({ name: f.name, type: f.type, lastModified: f.lastModified, dataUrl: r.result });
    r.onerror = () => no(r.error);
    r.readAsDataURL(f);
  });

/**
 * @param {object} o
 * @param {object|null} o.fab           floating button (top frame) or null
 * @param {object} o.lookup             createLookup() result
 * @param {object} o.shortcuts          createShortcuts() result
 * @param {(mod, method, payload) => Promise} o.call   runtime call to the hub's service worker
 */
export function createRemote({ fab, lookup, shortcuts, call }) {
  const applied = new Set();
  const invoke = (mod, kind, id, op, arg) => call("core", "remoteInvoke", { mod, kind, id, op, arg });

  function apply(mod, { kind, item }) {
    const key = `${mod}:${kind}:${item?.id}`;
    if (!item?.id || applied.has(key)) return false;
    if (kind === "menu") {
      if (!fab) return false;
      fab.add({
        ...item,
        module: mod,
        get: item.type === "toggle" ? () => invoke(mod, "menu", item.id, "get") : undefined,
        set: (on) => invoke(mod, "menu", item.id, "set", on),
        run: () => invoke(mod, "menu", item.id, "run"),
      });
    } else if (kind === "lookup") {
      lookup.provide({
        ...item,
        module: mod,
        async lookup(query) {
          // the satellite gone / its content script missing in this frame: no section rather than an error
          const tree = await invoke(mod, "lookup", item.id, "lookup", query).catch(() => null);
          if (tree == null || !isViewTree(tree)) return null;
          const node = toNode(tree);
          wireActions(node, (id) => invoke(mod, "action", id, "run").catch(() => {}));
          return node;
        },
      });
    } else if (kind === "drop") {
      if (!fab) return false;
      const types = new Set(item.types ?? []);
      fab.dropProvide({
        id: item.id,
        label: item.label,
        module: mod,
        accepts: (list) => [...(list ?? [])].some((t) => types.has(t)),
        drop: async ({ files = [], ...rest } = {}) => invoke(mod, "drop", item.id, "drop", { ...rest, files: await Promise.all([...files].map(readFile)) }),
      });
    } else if (kind === "shortcut") {
      shortcuts.on(`${mod}:${item.id}`, () => invoke(mod, "shortcut", item.id, "run").catch(() => {}));
    } else return false;
    applied.add(key);
    return true;
  }

  return {
    /** core.remoteDeclare tab message: { mod, decls: [{ kind, item }] } */
    declare: ({ mod, decls = [] } = {}) => decls.filter((d) => apply(mod, d)).length,
    /** Ask every paired satellite for what its content script in this frame declared already. */
    async pull() {
      const list = await call("core", "remotePull").catch(() => []);
      for (const d of list ?? []) apply(d.mod, d);
      return list?.length ?? 0;
    },
  };
}
