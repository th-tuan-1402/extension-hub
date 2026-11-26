// Service-worker side of aibridge: collects the chat sessions that content scripts report (one port per
// watched page) and relays them over ONE WebSocket to the local bridge (bridge/server.mjs), which is what
// an outside assistant talks to. Commands come back the same way: bridge → here → the page's port.
//
// Wire format (JSON text frames), extension → bridge:
//   { t: "hello", ext, version }            { t: "state", sid, tabId, url, s }      { t: "gone", sid }
//   { t: "result", rid, ok, value | error } { t: "pong" }
// bridge → extension:
//   { t: "cmd", rid, sid, method, payload } { t: "ping" }
//
// Whether this device connects at all is the local secret `connect` (never synced).

import { createActivity } from "./activity.js";

let hub = null;
const activity = createActivity(); // asks that came from the bridge → pig reactions
const emit = (e) => e && hub.broadcast("aibridge:activity", e); // { phase: sent|working|done|error, sid }
const sessions = new Map(); // sid → { port, tabId, url, s, at }
let ws = null;
let wsUrl = "";
const link = { state: "off", error: "", since: 0 }; // off | connecting | open | closed

const send = (msg) => {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
};
const summary = ([sid, x]) => ({ sid, tabId: x.tabId, url: x.url, at: x.at, kind: x.s?.kind, title: x.s?.title, ready: x.s?.ready, queries: x.s?.queries, responses: x.s?.responses, busy: x.s?.busy });

async function allowed() {
  const [settings, secret] = await Promise.all([hub.getSettings(), hub.getSecret()]);
  return settings.enabled !== false && secret.connect === true ? settings : null;
}

async function ensureBridge() {
  const settings = await allowed();
  if (!settings) return closeBridge("off");
  if (ws && wsUrl === settings.bridgeUrl && ws.readyState <= WebSocket.OPEN) return;
  closeBridge("closed");
  wsUrl = settings.bridgeUrl;
  let sock;
  try {
    sock = new WebSocket(wsUrl);
  } catch (e) {
    Object.assign(link, { state: "closed", error: String(e?.message ?? e) });
    return;
  }
  ws = sock;
  Object.assign(link, { state: "connecting", error: "" });
  sock.onopen = () => {
    if (ws !== sock) return;
    Object.assign(link, { state: "open", error: "", since: Date.now() });
    send({ t: "hello", ext: chrome.runtime.id, version: chrome.runtime.getManifest().version });
    for (const [sid, x] of sessions) if (x.s) send({ t: "state", sid, tabId: x.tabId, url: x.url, s: x.s });
  };
  sock.onmessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (msg.t === "ping") return send({ t: "pong" }); // traffic also keeps this worker awake
    if (msg.t !== "cmd") return;
    const x = sessions.get(msg.sid);
    if (!x) return send({ t: "result", rid: msg.rid, ok: false, error: `no session ${msg.sid}` });
    try {
      x.port.postMessage({ t: "cmd", rid: msg.rid, method: msg.method, payload: msg.payload });
      if (msg.method === "ask") emit(activity.ask(msg.sid, msg.rid, x.s));
    } catch (e) {
      send({ t: "result", rid: msg.rid, ok: false, error: `session ${msg.sid} is gone` });
    }
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null;
    Object.assign(link, { state: "closed", error: link.state === "connecting" ? "bridge không chạy hoặc từ chối kết nối" : link.error });
  };
  sock.onerror = () => {}; // details arrive as onclose
}

function closeBridge(state) {
  const old = ws;
  ws = null;
  try {
    old?.close();
  } catch {
    /* already closed */
  }
  Object.assign(link, { state, error: "" });
}

function onPort(port) {
  if (port.name !== "aibridge") return;
  let sid = null;
  const early = [];
  let ready = false;
  const handle = (msg) => {
    if (msg?.t === "hello") {
      sid = String(msg.sid);
      sessions.set(sid, { port, tabId: port.sender?.tab?.id ?? null, url: msg.url, s: null, at: Date.now() });
      port.postMessage({ t: "hello", bridge: link.state });
    } else if (msg?.t === "state" && sessions.has(sid)) {
      const x = sessions.get(sid);
      x.s = msg.s;
      x.at = Date.now();
      send({ t: "state", sid, tabId: x.tabId, url: x.url, s: msg.s });
      emit(activity.state(sid, msg.s));
    } else if (msg?.t === "result") {
      send(msg);
      emit(activity.result(msg.rid, msg.ok));
    }
  };
  // listeners first (synchronously), the async permission check after: nothing sent early is lost
  port.onMessage.addListener((msg) => (ready ? handle(msg) : early.push(msg)));
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (sid && sessions.get(sid)?.port === port) {
      sessions.delete(sid);
      send({ t: "gone", sid });
      emit(activity.gone(sid));
    }
  });
  allowed().then((settings) => {
    if (!settings) {
      try {
        port.postMessage({ t: "off" });
      } catch {
        /* already gone */
      }
      return;
    }
    ready = true;
    early.splice(0).forEach(handle);
    ensureBridge();
  });
}

function dropSessions() {
  for (const [sid, x] of sessions) {
    try {
      x.port.postMessage({ t: "off" });
    } catch {
      /* gone */
    }
    send({ t: "gone", sid });
  }
  sessions.clear();
  activity.goneAll().forEach(emit);
}

export default {
  init(h) {
    hub = h;
    chrome.runtime.onConnect.addListener(onPort);
    chrome.storage.onChanged.addListener((changes, area) => {
      if ((area === "local" && changes["s:aibridge"]) || (area === "sync" && changes["m:aibridge"])) {
        allowed().then((ok) => {
          if (!ok) dropSessions();
          ensureBridge();
        });
      }
    });
  },
  handlers: {
    /** Options page: link + sessions; also retries the bridge when it is down. */
    async status() {
      const settings = await allowed();
      if (settings && link.state !== "open") {
        await ensureBridge();
        await new Promise((r) => setTimeout(r, 400)); // give the handshake a moment before reporting
      }
      return { connect: !!settings, url: (await hub.getSettings()).bridgeUrl, link: { ...link }, sessions: [...sessions].map(summary) };
    },
    /** A picture of a watched chat whose URL the page itself may not read (cross-origin image host). */
    async fetchImage({ url }, sender) {
      const known = [...sessions.values()].some((x) => x.tabId != null && x.tabId === sender?.tab?.id);
      if (!known || !String(url).startsWith("https://")) throw new Error("fetchImage: only for a watched chat page");
      const res = await fetch(url, { credentials: "include" });
      if (!res.ok) throw new Error(`picture: HTTP ${res.status}`);
      const buf = new Uint8Array(await res.arrayBuffer());
      if (buf.length > 8 * 1024 * 1024) throw new Error(`picture too large (${buf.length} bytes)`);
      let bin = "";
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      const type = res.headers.get("content-type")?.split(";")[0] || "image/png";
      return { type, bytes: buf.length, dataUrl: `data:${type};base64,${btoa(bin)}` };
    },
    async setConnect({ on }) {
      await hub.setSecret({ connect: !!on });
      return { connect: !!on };
    },
  },
};
