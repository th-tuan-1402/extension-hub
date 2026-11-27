// Content side of aibridge: on a watched chat page (top frame only) it keeps a port to the service
// worker, emits the chat state when it changes and runs commands (ask, newChat, read, turns, stop).
// In the top frame of every page it also lets the pig react to `aibridge:activity` (asks from the bridge).
import { createGemini, hostMatches } from "./gemini.js";

const SECRET_KEY = "s:aibridge"; // device-local switch { connect } (see background.js)
let stopAll = null;
let pig = null;

// phase → pig reaction; the ttl of sent / working is only a cap so a lost "done" cannot leave the pig thinking.
const reaction = (phase, s) =>
  ({
    sent: { pose: "thinking", bubble: "sent", ttl: s.reactCapMs },
    working: { pose: "thinking", bubble: "working", ttl: s.reactCapMs },
    done: { pose: null, bubble: "done", ttl: s.reactDoneMs },
    error: { pose: null, bubble: "error", ttl: s.reactErrorMs },
  })[phase];

export default {
  init(ctx) {
    if (ctx.isTop) {
      pig = ctx.pig;
      ctx.onSettings((s) => s.reactions === false && pig.react(null));
      ctx.onEvent("aibridge:activity", ({ phase }) => ctx.settings.reactions !== false && pig.react(reaction(phase, ctx.settings)));
    }
    if (!ctx.isTop || !hostMatches(ctx.settings.hosts?.gemini, location)) return;
    stopAll = start(ctx, createGemini());
  },
  destroy() {
    stopAll?.();
    stopAll = null;
    pig?.react(null);
  },
};

function start(ctx, chat) {
  const sid = crypto.randomUUID().slice(0, 8); // one session per document
  let port = null;
  let alive = true;
  let retry = 1000;
  let retryTimer = 0;
  let throttle = 0;
  let settleTimer = 0;
  let lastSig = "";
  let changedAt = 0;

  const opts = () => ({ withText: ctx.settings.sendText !== false, maxChars: ctx.settings.maxChars || 20000 });
  const post = (msg) => {
    try {
      port?.postMessage(msg);
    } catch {
      /* port closed between the check and the send: onDisconnect reconnects */
    }
  };

  // A change is announced at once without text (cheap while an answer streams); the full state with
  // text follows as `settled` once the page has been quiet for settleMs and nothing is generating.
  function tick() {
    throttle = 0;
    if (!port) return;
    const s = chat.read({ withText: false });
    const sig = JSON.stringify(s);
    if (sig === lastSig) return;
    lastSig = sig;
    changedAt = Date.now();
    post({ t: "state", sid, s: { ...s, settled: false } });
    clearTimeout(settleTimer);
    settleTimer = setTimeout(settle, ctx.settings.settleMs || 3000);
  }
  function settle() {
    if (!port) return;
    const quiet = ctx.settings.settleMs || 3000;
    const s = chat.read(opts());
    const waitingForText = s.responses > 0 && s.lastLen === 0 && s.images === 0; // answer element exists, still "thinking"
    if (s.busy || waitingForText || Date.now() - changedAt < quiet) {
      settleTimer = setTimeout(settle, quiet);
      return;
    }
    post({ t: "state", sid, s: { ...s, settled: true } });
  }
  const schedule = () => (throttle ||= setTimeout(tick, 400));

  const run = {
    ask: (p) => chat.ask(p),
    newChat: () => chat.newChat(),
    stop: () => chat.stop(),
    turns: (p) => chat.turns({ ...opts(), ...p }),
    read: () => chat.read(opts()),
    outline: (p) => chat.outline(p),
    image: (p) => readPicture(ctx, chat.picture(p)),
    ping: () => "pong",
  };
  async function onMessage(msg) {
    if (msg?.t === "off") {
      // this device does not connect: stay quiet until the local switch changes
      port?.disconnect();
      port = null;
      return;
    }
    if (msg?.t !== "cmd") return;
    try {
      if (!run[msg.method]) throw new Error(`unknown method ${msg.method}`);
      if (ctx.settings.sendText === false && msg.method === "image") throw new Error("chat content is not shared (sendText is off)");
      if (ctx.settings.sendText === false && (msg.method === "turns" || msg.method === "read")) msg.payload = { ...msg.payload, maxChars: 0 };
      post({ t: "result", rid: msg.rid, ok: true, value: await run[msg.method](msg.payload ?? {}) });
    } catch (e) {
      post({ t: "result", rid: msg.rid, ok: false, error: String(e?.message ?? e) });
    }
    schedule();
  }

  function connect() {
    clearTimeout(retryTimer);
    if (!alive || port) return;
    try {
      port = chrome.runtime.connect({ name: "aibridge" });
    } catch {
      alive = false; // the extension was reloaded: this content script is orphaned
      return;
    }
    const mine = port;
    mine.onMessage.addListener((m) => {
      if (m?.t === "hello") retry = 1000;
      onMessage(m);
    });
    mine.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (port !== mine) return; // closed on purpose ("off")
      port = null;
      lastSig = "";
      // The service worker sleeps when nothing talks to it; reconnecting wakes it, which is also how
      // it gets another chance to reach the bridge. Back off so an idle page costs next to nothing.
      retryTimer = setTimeout(connect, retry);
      retry = Math.min(retry * 2, 30000);
    });
    lastSig = "";
    post({ t: "hello", sid, url: location.origin + location.pathname });
    tick();
  }

  // ctx.settings is refreshed only for modules that subscribe; re-announce so a sendText change applies
  ctx.onSettings(() => {
    lastSig = "";
    schedule();
  });
  const observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
  const onStorage = (changes, area) => {
    if (area === "local" && changes[SECRET_KEY] && !port) {
      retry = 1000;
      connect();
    }
  };
  chrome.storage.onChanged.addListener(onStorage);
  connect();

  return () => {
    alive = false;
    observer.disconnect();
    chrome.storage.onChanged.removeListener(onStorage);
    clearTimeout(retryTimer);
    clearTimeout(throttle);
    clearTimeout(settleTimer);
    port?.disconnect();
    port = null;
  };
}

const MAX_IMAGE = 8 * 1024 * 1024;

/** Bytes of a picture of the chat as a data URL: read in the page when allowed, else by the service worker. */
async function readPicture(ctx, img) {
  const url = img.currentSrc;
  if (url.startsWith("data:")) return { type: url.slice(5, url.indexOf(";")), dataUrl: url, alt: img.alt || "" };
  try {
    const blob = await (await fetch(url)).blob();
    if (!blob.size) throw new Error("empty");
    if (blob.size > MAX_IMAGE) throw new Error(`picture too large (${blob.size} bytes)`);
    const dataUrl = await new Promise((ok, no) => {
      const r = new FileReader();
      r.onload = () => ok(r.result);
      r.onerror = () => no(r.error);
      r.readAsDataURL(blob);
    });
    return { type: blob.type, bytes: blob.size, dataUrl, alt: img.alt || "", via: "page" };
  } catch (e) {
    if (/too large/.test(e.message) || url.startsWith("blob:")) throw e;
    return { ...(await ctx.call("fetchImage", { url })), alt: img.alt || "", via: "worker" }; // no page CORS there
  }
}
