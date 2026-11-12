// Offscreen side: plays TTS audio (Google/Bing) in the shared offscreen document.
// Ported from upstream src/tts/offscreen.js (playAudio / stopAudioHTML), minus
// pause/resume and speechSynthesis (chrome.tts in the service worker covers browser voices).
let audio = null;
let finish = null; // resolves the in-flight play() promise

function stopAudio() {
  const f = finish;
  finish = null;
  if (audio) {
    audio.onended = audio.onerror = audio.onpause = null;
    audio.pause();
    audio.removeAttribute("src");
    audio = null;
  }
  f?.();
}

export default {
  handlers: {
    /** { src, rate?, volume? } → resolves when the clip ends or is stopped; rejects if it can't play. */
    play({ src, rate = 1, volume = 1 }) {
      stopAudio();
      return new Promise((resolve, reject) => {
        const a = new Audio();
        audio = a;
        finish = resolve;
        const done = () => {
          if (audio === a) audio = null;
          if (finish === resolve) finish = null;
          resolve();
        };
        a.onended = done;
        a.onpause = () => !a.ended && done(); // stopped from outside
        a.onerror = () => {
          if (audio === a) audio = null;
          if (finish === resolve) finish = null;
          reject(new Error(`không phát được âm thanh (mã ${a.error?.code ?? "?"})`));
        };
        a.volume = Math.max(0, Math.min(1, Number(volume) || 1));
        a.defaultPlaybackRate = a.playbackRate = Number(rate) || 1;
        a.src = src;
        a.play().catch((e) => {
          if (e?.name === "AbortError") return; // replaced/stopped meanwhile
          a.onerror?.();
        });
      });
    },
    stop() {
      stopAudio();
      return true;
    },
  },
};
