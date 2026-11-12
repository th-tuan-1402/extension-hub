// In-page keyboard shortcuts. Declared statically in meta.shortcuts (so the options page can list
// and rebind them), handled in content via ctx.shortcuts.on(id, fn). User overrides live in
// core settings `shortcuts: { "<module>:<id>": "Alt+Shift+S" | "" }` ("" = disabled).

const MOD_ORDER = ["Ctrl", "Alt", "Shift", "Meta"];

/** KeyboardEvent → "Ctrl+Alt+Shift+K" (layout-independent for letters/digits). */
export function comboOf(e) {
  const key =
    e.code?.startsWith("Key") ? e.code.slice(3)
    : e.code?.startsWith("Digit") ? e.code.slice(5)
    : e.key === " " ? "Space"
    : e.key?.length === 1 ? e.key.toUpperCase()
    : e.key;
  if (!key || ["Control", "Alt", "Shift", "Meta"].includes(key)) return "";
  const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Meta"].filter(Boolean);
  return [...mods, key].join("+");
}

/** Normalise user text like "shift+alt+s" → "Alt+Shift+S". */
export function normalizeCombo(s) {
  if (!s) return "";
  const parts = s.split("+").map((p) => p.trim()).filter(Boolean);
  const cap = (p) => ({ control: "Ctrl", ctrl: "Ctrl", alt: "Alt", option: "Alt", shift: "Shift", meta: "Meta", cmd: "Meta", command: "Meta" })[p.toLowerCase()];
  const mods = parts.map(cap).filter(Boolean);
  const key = parts.filter((p) => !cap(p)).pop() ?? "";
  const k = key.length === 1 ? key.toUpperCase() : key;
  return [...MOD_ORDER.filter((m) => mods.includes(m)), k].filter(Boolean).join("+");
}

/** Effective bindings: { "Alt+Shift+S": "capture:visible", … } */
export function bindings(meta, overrides = {}) {
  const map = {};
  for (const m of Object.values(meta)) {
    for (const sc of m.shortcuts ?? []) {
      const id = `${m.id}:${sc.id}`;
      const combo = normalizeCombo(id in overrides ? overrides[id] : sc.default);
      if (combo) map[combo] = id;
    }
  }
  return map;
}

export function createShortcuts(meta, core, isEnabled) {
  let map = bindings(meta, core.shortcuts);
  const handlers = {};
  const EDITABLE = "input,textarea,select,[contenteditable]:not([contenteditable='false'])";

  document.addEventListener(
    "keydown",
    (e) => {
      if (e.repeat) return;
      const combo = comboOf(e);
      const id = combo && map[combo];
      if (!id) return;
      const [mod] = id.split(":");
      if (!isEnabled(mod) || !handlers[id]) return;
      // Plain keys / Shift-only combos never fire while typing.
      const typing = e.target?.closest?.(EDITABLE) || e.target?.isContentEditable;
      if (typing && !(e.ctrlKey || e.altKey || e.metaKey)) return;
      e.preventDefault();
      e.stopPropagation();
      Promise.resolve()
        .then(() => handlers[id]())
        .catch((err) => console.warn(`[Lens Hub] shortcut ${id}`, err));
    },
    true,
  );

  return {
    on: (id, fn) => (handlers[id] = fn),
    update(c) {
      map = bindings(meta, c.shortcuts);
    },
  };
}
