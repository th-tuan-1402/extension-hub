// Content side of the translate module: the "Dịch" section of the shared popup.
// Network + TTS run in background.js; this file only renders.
import { h } from "../../core/dom.js";

const CSS = `
.tr-main { font-size: 15px; line-height: 1.45; white-space: pre-wrap; }
.tr-translit { color: var(--muted); font-size: 12px; margin-top: 1px; }
.tr-sub { color: var(--muted); font-size: 13px; margin-top: 2px; }
.tr-dict { list-style: none; margin: 4px 0 0; padding: 0; font-size: 13px; }
.tr-dict li { margin: 1px 0; }
.tr-pos { color: var(--muted); font-style: italic; margin-right: 4px; }
.tr-actions { display: flex; gap: 6px; align-items: center; margin-top: 6px; }
.tr-btn { border: 1px solid var(--line); background: var(--chip); color: var(--fg); border-radius: 6px; padding: 1px 8px; font-size: 12px; line-height: 1.6; cursor: pointer; }
.tr-btn:hover { border-color: var(--muted); }
.tr-btn[aria-busy="true"] { opacity: .55; }
.tr-eng { margin-left: auto; color: var(--muted); font-size: 11px; }
.tr-sent { margin-top: 6px; padding-top: 6px; border-top: 1px dashed var(--line); font-size: 13px; white-space: pre-wrap; }
.tr-err { color: var(--accent); font-size: 13px; }
.tr-err a, .tr-note a { color: inherit; }
.tr-note { color: var(--muted); font-size: 11px; margin-top: 2px; }
`;

const LABEL = { google: "Google", googleGTX: "Google", googleV2: "Google", bing: "Bing", yandex: "Yandex" };

export default {
  init(ctx) {
    const errMsg = (e) => String(e?.message ?? e).replace(/^Error:\s*/, "").slice(0, 160);

    /** 🔊 button: speaks `text` in `lang`; busy while playing. */
    function speakBtn(text, lang, title) {
      const b = h("button", {
        class: "tr-btn tr-say",
        title,
        onclick: async () => {
          b.setAttribute("aria-busy", "true");
          try {
            await ctx.call("speak", { text, lang });
          } catch (e) {
            b.title = `Lỗi đọc: ${errMsg(e)}`;
          } finally {
            b.removeAttribute("aria-busy");
          }
        },
      }, "🔊");
      return b;
    }

    function sentenceBtn(query, r, box) {
      const b = h("button", {
        class: "tr-btn tr-sent-btn",
        dataset: { part: "sentence" },
        onclick: async () => {
          b.setAttribute("aria-busy", "true");
          const out = h("div", { class: "tr-sent", dataset: { part: "sentence" } }, "Đang dịch câu…");
          box.querySelector(".tr-sent")?.remove();
          box.append(out);
          try {
            // a single word's detected language is unreliable (en "die" → de): detect again, except Japanese
            const from = r.from === "ja" ? "ja" : "auto";
            const s = await ctx.call("translate", { text: query.sentence, from, to: r.to });
            out.replaceChildren(
              h("span", { lang: r.to }, s.text),
              " ",
              speakBtn(query.sentence, s.detectedLang || r.from || query.lang, "Đọc câu gốc"),
            );
          } catch (e) {
            out.replaceChildren(h("span", { class: "tr-err" }, `Lỗi: ${errMsg(e)}`));
          } finally {
            b.removeAttribute("aria-busy");
          }
        },
      }, "Dịch câu");
      return b;
    }

    function render(query, r) {
      const s = ctx.settings;
      const m = r.main;
      const box = h("div", { class: "tr-box" });
      box.append(h("div", { class: "tr-main", lang: r.to, dataset: { part: "translation" } }, m.text));
      if (s.showTranslit !== false && m.transliteration && m.transliteration !== query.text) {
        box.append(h("div", { class: "tr-translit", dataset: { part: "translit" } }, m.transliteration));
      }
      if (r.surface) {
        box.append(h("div", { class: "tr-sub", dataset: { part: "translation" } }, h("span", { lang: query.lang }, query.surface), " → ", h("span", { lang: r.to }, r.surface.text)));
      }
      if (s.showDict !== false && m.dict?.length) {
        box.append(
          h("ul", { class: "tr-dict", dataset: { part: "dict" } }, ...m.dict.map((d) => h("li", {}, h("span", { class: "tr-pos" }, d.pos), h("span", { lang: r.to }, d.terms.join(", "))))),
        );
      }
      const sent = query.sentence?.trim();
      const showSentence = sent && sent !== query.text && sent !== query.surface;
      box.append(
        h(
          "div",
          { class: "tr-actions" },
          speakBtn(query.surface || query.text, r.from || query.lang, "Đọc từ gốc"),
          showSentence ? sentenceBtn(query, r, box) : null, // the result .tr-sent carries data-part="sentence"
          h("span", { class: "tr-eng", title: r.alt ? "Văn bản đã ở ngôn ngữ đích → dịch sang ngôn ngữ phụ" : "" }, `${LABEL[m.engine] ?? m.engine} · ${r.from || "?"}→${r.to}`),
        ),
      );
      return box;
    }

    ctx.lookup.provide({
      id: "translate",
      label: "Dịch",
      langs: ["*"],
      css: CSS,
      async lookup(query) {
        if (ctx.settings.enabled === false) return null;
        let r;
        try {
          r = await ctx.call("lookup", { text: query.text, surface: query.surface, lang: query.lang, sentence: query.sentence });
        } catch (e) {
          const to = ctx.settings.target || "vi";
          const href = `https://translate.google.com/?sl=auto&tl=${encodeURIComponent(to)}&text=${encodeURIComponent(query.surface || query.text)}&op=translate`;
          return h("div", {}, h("div", { class: "tr-err" }, `Lỗi dịch: ${errMsg(e)}`), h("div", { class: "tr-note" }, h("a", { href, target: "_blank", rel: "noopener" }, "Mở Google Dịch")));
        }
        return r ? render(query, r) : null;
      },
    });
  },
};
