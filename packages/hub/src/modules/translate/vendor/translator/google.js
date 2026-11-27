import ky from "../shim/ky.js"; // patched: was "ky"
import BaseTranslator from "./baseTranslator.js";


export default class google extends BaseTranslator {
  static endpoints = { translate: "https://translate.googleapis.com/translate_a/single" }; // patched: was var apiUrl
  static async requestTranslate(text, sourceLang, targetLang) {
    var params =
      new URLSearchParams({
        client: "gtx",
        q: text,
        sl: sourceLang,
        tl: targetLang,
        dj: 1,
        hl: targetLang,
      }).toString() + "&dt=rm&dt=bd&dt=t";

    return await ky(`${this.endpoints.translate}?${params}`).json();
  }
  static async wrapResponse(res, text, sourceLang, targetLang) {
    // Google returns each sentence with its own trailing space (and "\n" for
    // line breaks) already baked in, so join with "" — joining with " " doubles
    // the space between every sentence (#review: double space in textarea translate).
    var targetText = res.sentences
      ?.map((sentence) => sentence.trans)
      .filter((trans) => trans)
      .join("");
    var transliteration = res.sentences
      ?.map((sentence) => sentence.src_translit)
      .filter((translit) => translit)
      .join(" ")
      ?.trim();
    if (targetText) {
      targetText = targetText.replace(/\n /g, "\n");
    }
    if (transliteration) {
      transliteration = transliteration.replace(/\n /g, "\n");
    }

    //slice top 3 dict
    var dict = res.dict
      ?.map(
        (sentence) =>
          `${sentence.pos}: ${sentence.terms.slice(0, 3).join(", ")}`
      )
      .join("\n");
    var detectedLang = res.src;

    return {
      targetText,
      detectedLang,
      transliteration,
      dict,
      dictRaw: res.dict, // patched (Lens Hub): structured entries for the popup
    };
  }
}
