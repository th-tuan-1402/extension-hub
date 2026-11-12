import ky from "../shim/ky.js"; // patched: was "ky"
import bing from "../translator/bing.js"; // patched: was "/src/translator/bing"
import EngineTTS from "./engine_base.js";
import { escapeXml } from "../shim/misc.js"; // patched: was util; SSML text is now escaped
// patched: bingTtsUrl moved to bing.endpoints.tts (configurable)

export default class BingTTS extends EngineTTS {
  static async playTTSEngine(text, voice, lang, rate, volume, timestamp) {
    var ttsBlob = await this.requestBingTtsBlob(text, voice, rate, volume);
    var base64Url = await getBase64Url(ttsBlob); // patched: was util.getBase64Url
    await this.playAudioOffscreen(base64Url, 1, volume, timestamp);
  }

  static async requestBingTtsBlob(
    text,
    voice = "en-US-AriaNeural",
    rate,
    volume
  ) {
    const { token, key, IG, IID } = await bing.getBingAccessToken();
    // `<prosody pitch='+${pitch}Hz' rate ='+${rate}%' volume='+${volume}%'></prosody>`
    //  <voice xml:lang='en-US' xml:gender='Female' name='en-US-AriaNeural'></voice>
    var voiceSplit = voice.split("-");
    voiceSplit = voiceSplit.slice(0, -1);
    var locale = voiceSplit.join("-");
    var rate100 = rate * 100 - 100;
    var volume=volume*100;
    

    return await ky
      .post(bing.endpoints.tts, {
        searchParams: {
          IG,
          IID:
            IID && IID.length ? IID + "." + bing.bingAccessToken.count++ : "",
          isVertical: "1",
        },
        body: new URLSearchParams({
          ssml: `<speak version='1.0' xml:lang='${locale}'><voice name='${voice}'><prosody rate='${rate100}%' volume='${volume}%'>${escapeXml(text)}</prosody></voice></speak>`,
          token,
          key,
        }),
      })
      .blob();
  }
}

// patched (Lens Hub): replaces util.getBase64Url (FileReader-free, works in a service worker)
async function getBase64Url(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type || "audio/mpeg"};base64,${btoa(bin)}`;
}
