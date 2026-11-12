// REPLACES upstream src/tts/engine_base.js (which messaged MTT's own offscreen page
// through /src/util). Same interface; the player is injected by ../../tts.js.
export default class EngineTTS {
  /** (source, rate, volume, timestamp) => Promise — set by the Lens Hub adapter. */
  static player = null;

  static async playTTSEngine(text, voice, lang, rate, volume, timestamp) {
    throw new Error("Not implemented");
  }

  static async playAudioOffscreen(source, rate, volume, timestamp) {
    await EngineTTS.player(source, rate, volume, timestamp);
  }
}
