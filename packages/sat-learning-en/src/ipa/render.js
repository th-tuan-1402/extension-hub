// Renders a lookup result (see dict.js lookup) — shared by the popup section and the options test box.
import { h } from "../../../shared/src/dom.js";

export const CSS = `
.ipa-line { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; }
.ipa-t { font: 16px/1.4 "Segoe UI", "Lucida Sans Unicode", "Charis SIL", "Doulos SIL", system-ui, sans-serif; }
.ipa-alt { color: var(--muted); }
.ipa-say { border: 1px solid var(--line); background: var(--chip); border-radius: 6px; cursor: pointer; padding: 0 7px; font-size: 12px; line-height: 20px; }
.ipa-say:hover { border-color: var(--accent); }
.ipa-words { display: flex; flex-wrap: wrap; gap: 2px 10px; margin-top: 4px; font-size: 13px; }
.ipa-w { color: var(--muted); }
.ipa-note { color: var(--muted); font-size: 12px; }
.ipa-err { color: var(--accent); font-size: 12px; }
.ipa-note a, .ipa-err a { color: inherit; }
`;

const slash = (s) => `/${s}/`;
const SRC = { derived: "≈ suy ra", online: "online" };

function speakBtn(text, speak) {
  return speak
    ? h("button", { class: "ipa-say", type: "button", title: `Đọc “${text}” (giọng Mỹ)`, "aria-label": "Đọc", onclick: () => speak(text) }, "▶ Nghe")
    : null;
}

function note(r) {
  if (r.src === "derived") return `≈ suy ra từ “${r.stem}”`;
  if (r.src === "online") return "nguồn: từ điển online";
  return null;
}

/** result → Node. opts.speak(text) plays audio (button hidden when absent). */
export function renderIpa(res, { speak } = {}) {
  const box = h("div", { class: "ipa" });
  const hits = res.words.filter((w) => !w.miss);

  if (!res.phrase) {
    const r = res.words[0];
    if (!r.miss) {
      box.append(
        h("div", { class: "ipa-line" }, h("span", { class: "ipa-t", lang: "en-fonipa" }, slash(r.ipa[0])), ...r.ipa.slice(1).map((v) => h("span", { class: "ipa-t ipa-alt", lang: "en-fonipa" }, slash(v))), speakBtn(r.word, speak)),
      );
      const n = note(r);
      if (n) box.append(h("div", { class: "ipa-note" }, n));
    }
  } else {
    const joined = res.words.map((w) => (w.miss ? `${w.word}?` : w.ipa[0])).join(" ");
    box.append(
      h("div", { class: "ipa-line" }, h("span", { class: "ipa-t", lang: "en-fonipa" }, slash(joined)), speakBtn(res.words.map((w) => w.word).join(" "), speak)),
      h(
        "div",
        { class: "ipa-words" },
        ...res.words.map((w) =>
          h("span", {}, h("span", { class: "ipa-w" }, w.word), " ", w.miss ? "—" : h("span", { class: "ipa-t", lang: "en-fonipa", title: SRC[w.src] ?? "" }, slash(w.ipa[0]))),
        ),
      ),
    );
  }

  if (res.error) {
    box.append(
      h(
        "div",
        { class: "ipa-err" },
        `Tra online lỗi: ${res.error}`,
        res.web ? [" — ", h("a", { href: res.web, target: "_blank", rel: "noopener noreferrer" }, "tra trên web")] : null,
      ),
    );
  } else if (!hits.length) {
    box.append(h("div", { class: "ipa-note" }, "Không có phiên âm."));
  }
  return box;
}
