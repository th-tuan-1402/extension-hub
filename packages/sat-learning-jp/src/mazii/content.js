// Content side of the mazii module: a "Mazii" section in the shared lookup popup.
// The network call runs in background.js; this file only renders.
import { h } from "../../../shared/src/dom.js";
import { webUrl } from "./api.js";

const CSS = `
.mz { font-size: 13.5px; line-height: 1.45; }
.mz-entry + .mz-entry { margin-top: 8px; padding-top: 6px; border-top: 1px dashed var(--line); }
.mz-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; }
.mz-word { font-size: 16px; font-weight: 600; }
.mz-ph, .mz-ex-tr { color: var(--muted); }
.mz-hv { color: var(--accent); font-size: 12px; font-weight: 600; letter-spacing: .02em; }
.mz-lv { font-size: 10.5px; padding: 0 5px; border-radius: 8px; background: var(--chip); color: var(--muted); }
.mz-kind { margin-top: 4px; font-size: 11.5px; color: var(--muted); font-style: italic; }
.mz-ol { margin: 2px 0 0; padding-left: 18px; }
.mz-ol li { margin: 1px 0; }
.mz-ex { margin: 2px 0 3px; padding-left: 8px; border-left: 2px solid var(--line); font-size: 12.5px; }
.mz-ex-ja { display: block; }
.mz-ex-vi { display: block; color: var(--muted); }
.mz-kanji { margin-top: 8px; padding-top: 6px; border-top: 1px solid var(--line); display: grid; gap: 4px; }
.mz-k { display: grid; grid-template-columns: auto 1fr; gap: 0 8px; align-items: start; }
.mz-kc { font-size: 22px; line-height: 1.1; }
.mz-kt b { color: var(--accent); font-size: 12px; letter-spacing: .02em; }
.mz-kr { color: var(--muted); font-size: 11.5px; }
.mz-km { font-size: 12.5px; }
.mz-foot { margin-top: 6px; font-size: 12px; }
.mz-foot a { color: var(--accent); text-decoration: none; }
.mz-foot a:hover { text-decoration: underline; }
.mz-err { color: var(--accent); font-size: 13px; }
.mz-none { color: var(--muted); font-size: 13px; }
`;

function link(url) {
  return url ? h("div", { class: "mz-foot" }, h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, "Mở trên Mazii ↗")) : null;
}

function renderWord(w, s) {
  const groups = [];
  let prev = null;
  for (const m of w.meanings.slice(0, s.maxMeanings ?? 4)) {
    if (!prev || m.kindLabel !== prev.label) groups.push((prev = { label: m.kindLabel, items: [] }));
    prev.items.push(m);
  }
  const nEx = Math.max(0, Math.min(2, s.maxExamples ?? 1));
  return h(
    "div",
    { class: "mz-entry" },
    h(
      "div",
      { class: "mz-head" },
      h("span", { class: "mz-word", lang: "ja" }, w.word),
      w.phonetic && w.phonetic !== w.word ? h("span", { class: "mz-ph", lang: "ja" }, `「${w.phonetic}」`) : null,
      w.hanviet ? h("span", { class: "mz-hv", dataset: { part: "hanviet" } }, w.hanviet) : null,
      w.level ? h("span", { class: "mz-lv", dataset: { part: "level" } }, w.level) : null,
    ),
    groups.map((g) => [
      g.label ? h("div", { class: "mz-kind", dataset: { part: "meaning" } }, g.label) : null,
      h(
        "ol",
        { class: "mz-ol" },
        g.items.map((m) =>
          h(
            "li",
            {},
            h("span", { dataset: { part: "meaning" } }, m.mean),
            m.examples.slice(0, nEx).map((e) =>
              h(
                "div",
                { class: "mz-ex", dataset: { part: "example" } },
                h("span", { class: "mz-ex-ja", lang: "ja" }, e.ja),
                e.mean ? h("span", { class: "mz-ex-vi" }, e.mean) : null,
              ),
            ),
          ),
        ),
      ),
    ]),
  );
}

function renderKanji(list) {
  if (!list?.length) return null;
  return h(
    "div",
    { class: "mz-kanji", dataset: { part: "kanji" } },
    list.map((k) =>
      h(
        "div",
        { class: "mz-k" },
        h("span", { class: "mz-kc", lang: "ja" }, k.kanji),
        h(
          "div",
          { class: "mz-kt" },
          k.hanviet ? h("b", { dataset: { part: "hanviet" } }, k.hanviet) : null,
          k.on || k.kun
            ? h("span", { class: "mz-kr", lang: "ja" }, `${k.hanviet ? "  " : ""}${[k.on && `On: ${k.on}`, k.kun && `Kun: ${k.kun}`].filter(Boolean).join(" · ")}`)
            : null,
          k.mean ? h("div", { class: "mz-km" }, k.mean) : null,
        ),
      ),
    ),
  );
}

export function render(res, s) {
  if (!res) return null;
  if (!res.ok) {
    return h("div", { class: "mz" }, h("div", { class: "mz-err" }, res.error || "Không tra được Mazii."), link(res.url));
  }
  const words = (res.words ?? []).slice(0, s.maxWords ?? 2);
  if (!words.length && !res.kanji?.length) {
    return h("div", { class: "mz" }, h("div", { class: "mz-none" }, "Mazii không có mục từ này."), link(res.url));
  }
  return h("div", { class: "mz" }, words.map((w) => renderWord(w, s)), s.showKanji === false ? null : renderKanji(res.kanji), link(res.url));
}

export default {
  init(ctx) {
    // Registered even when disabled so turning it on in the options needs no page reload.
    ctx.lookup.provide({
      id: "mazii",
      label: "Mazii",
      langs: ["ja"],
      css: CSS,
      async lookup(query) {
        if (ctx.settings.enabled === false) return null;
        const text = (query.text || query.surface || "").trim();
        if (!text || text.length > 40) return null; // sentences → translate module
        let res;
        try {
          res = await ctx.call("lookup", { text, surface: query.surface });
        } catch (e) {
          res = { ok: false, error: `Không gọi được Mazii (${e?.message ?? e}).`, url: webUrl(ctx.settings, text) };
        }
        return render(res, ctx.settings);
      },
    });
    ctx.onSettings(() => {}); // keeps ctx.settings fresh (maxWords, showKanji…)
  },
};
