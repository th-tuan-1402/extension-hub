// Text-to-speech (service worker side).
//   google / bing → audio played by <audio> in the shared offscreen document
//   browser       → chrome.tts (no offscreen document at all)
// Google/Bing failures fall back to chrome.tts so the button always says something.
import EngineTTS from "./vendor/tts/engine_base.js";
import GoogleTranslateTTS from "./vendor/tts/engine_google_tts.js";
import BingTTS from "./vendor/tts/engine_bing_tts.js";

/** Default Bing neural voice per language; settings.ttsVoices[lang] overrides. */
export const BING_VOICES = {
  en: ["en-US-AriaNeural", "en-US-GuyNeural", "en-US-JennyNeural", "en-GB-SoniaNeural", "en-GB-RyanNeural"],
  ja: ["ja-JP-NanamiNeural", "ja-JP-KeitaNeural"],
  vi: ["vi-VN-HoaiMyNeural", "vi-VN-NamMinhNeural"],
  "zh-CN": ["zh-CN-XiaoxiaoNeural", "zh-CN-YunxiNeural"],
  "zh-TW": ["zh-TW-HsiaoChenNeural", "zh-TW-YunJheNeural"],
  ko: ["ko-KR-SunHiNeural", "ko-KR-InJoonNeural"],
  fr: ["fr-FR-DeniseNeural", "fr-FR-HenriNeural"],
  de: ["de-DE-KatjaNeural", "de-DE-ConradNeural"],
  es: ["es-ES-ElviraNeural", "es-ES-AlvaroNeural"],
  it: ["it-IT-ElsaNeural"],
  pt: ["pt-BR-FranciscaNeural"],
  ru: ["ru-RU-SvetlanaNeural"],
  th: ["th-TH-PremwadeeNeural"],
  id: ["id-ID-GadisNeural"],
};

const bingVoiceFor = (lang, chosen) => chosen || BING_VOICES[lang]?.[0] || BING_VOICES[lang?.split("-")[0]]?.[0];

let seq = 0;

/** Stop whatever is playing (chrome.tts + offscreen audio, without creating the offscreen document). */
export async function stop(hub) {
  seq++;
  chrome.tts?.stop();
  const open = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] }).catch(() => []);
  if (open.length) await hub.offscreen("stop").catch(() => {});
}

function speakBrowser(text, lang, rate, voiceName) {
  return new Promise((resolve, reject) => {
    chrome.tts.speak(text, {
      lang,
      rate,
      ...(voiceName ? { voiceName } : {}),
      onEvent: (e) => {
        if (e.type === "error") reject(new Error(e.errorMessage || "chrome.tts error"));
        else if (["end", "interrupted", "cancelled"].includes(e.type)) resolve();
      },
    });
    if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
  });
}

/**
 * Speak `text` in `lang`. Resolves when playback ends (or is interrupted by a newer call).
 * → { engine, fallback?: reason }
 */
export async function speak(hub, s, { text, lang }) {
  text = String(text ?? "").trim().slice(0, 1000);
  if (!text) return { engine: "none" };
  lang ||= "en";
  const engine = s.ttsEngine || "google";
  const rate = Number(s.ttsRate) || 1;
  const voice = s.ttsVoices?.[lang] || "";
  await stop(hub);
  const my = seq;
  // the vendored engines call EngineTTS.player once per audio chunk; drop chunks of a stale call
  EngineTTS.player = (src, r, volume) => (my === seq ? hub.offscreen("play", { src, rate: r, volume }) : undefined);

  if (engine !== "browser") {
    try {
      if (engine === "bing") {
        const v = bingVoiceFor(lang, voice);
        if (!v) throw new Error(`Bing chưa có giọng cho "${lang}"`);
        await BingTTS.playTTSEngine(text, v, lang, rate, 1, my);
      } else {
        await GoogleTranslateTTS.playTTSEngine(text, "", lang, rate, 1, my);
      }
      return { engine };
    } catch (e) {
      if (my !== seq) return { engine };
      await speakBrowser(text, lang, rate, "");
      return { engine: "browser", fallback: `${engine}: ${e?.message ?? e}` };
    }
  }
  await speakBrowser(text, lang, rate, voice);
  return { engine: "browser" };
}

export async function voices() {
  const list = (await chrome.tts?.getVoices?.()) ?? [];
  return {
    browser: list.map((v) => ({ name: v.voiceName, lang: v.lang ?? "", remote: !!v.remote })),
    bing: BING_VOICES,
  };
}

/** Checks the TTS endpoint without playing anything. */
export async function healthTts(s) {
  const engine = s.ttsEngine || "google";
  const t0 = Date.now();
  if (engine === "browser") {
    const n = ((await chrome.tts?.getVoices?.()) ?? []).length;
    if (!n) throw new Error("trình duyệt không có giọng đọc nào");
    return { engine, ms: Date.now() - t0, detail: `${n} giọng` };
  }
  if (engine === "bing") {
    const blob = await BingTTS.requestBingTtsBlob("hello", BING_VOICES.en[0], 1, 1);
    if (!blob.size) throw new Error("âm thanh rỗng");
    return { engine, ms: Date.now() - t0, detail: `${Math.round(blob.size / 1024)} KB` };
  }
  const url = `${GoogleTranslateTTS.endpoints.tts}?ie=UTF-8&q=hello&tl=en&client=tw-ob`;
  const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const type = r.headers.get("content-type") ?? "";
  if (!/audio|mpeg/.test(type)) throw new Error(`không phải âm thanh (${type || "?"})`);
  return { engine, ms: Date.now() - t0, detail: type };
}
