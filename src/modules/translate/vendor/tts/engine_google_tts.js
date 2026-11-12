import EngineTTS from "./engine_base.js";

export default class GoogleTranslateTTS extends EngineTTS {
  static endpoints = { tts: "https://translate.googleapis.com/translate_tts" }; // patched: URL was inline
  static async playTTSEngine(text, voice, lang, rate, volume, timestamp) {
    var textList = this.splitText(text, lang);
    for (const sentence of textList) {
      await this.playTTSByGoogle(
        sentence,
        voice,
        lang,
        rate,
        volume,
        timestamp
      );
    }
  }
  static async playTTSByGoogle(text, voice, lang, rate, volume, timestamp) {
    var googleTranslateTtsUrl = `${this.endpoints.tts}?ie=UTF-8&q=${encodeURIComponent(
      text
    )}&tl=${lang}&client=tw-ob`;
    await this.playAudioOffscreen(
      googleTranslateTtsUrl,
      rate,
      volume,
      timestamp
    );
  }

  static splitText(text, lang) {
    var segmenter = new Intl.Segmenter(lang, { granularity: "sentence" });
    var wordsMeta = [...segmenter.segment(text)];
    var wordList = wordsMeta.map((word) => word.segment);
    // patched (Lens Hub): the endpoint rejects q > 200 chars → cut long sentences at spaces/commas
    return wordList.flatMap((s) => chunk(s, 180)).filter((s) => s.trim());
  }
}

// patched (Lens Hub): split a too-long sentence near the limit, preferring a break char.
function chunk(s, max) {
  const out = [];
  while (s.length > max) {
    let cut = Math.max(s.lastIndexOf(" ", max), s.lastIndexOf(",", max), s.lastIndexOf("、", max));
    if (cut < max / 2) cut = max;
    out.push(s.slice(0, cut + 1));
    s = s.slice(cut + 1);
  }
  out.push(s);
  return out;
}
