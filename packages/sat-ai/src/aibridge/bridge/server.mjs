// Lens Hub AI bridge — a small local process between the extension and an outside assistant.
//
//   node packages/sat-ai/src/aibridge/bridge/server.mjs            (port 8765, 127.0.0.1 only)
//
//   extension  ── WebSocket ws://127.0.0.1:8765/ext ──▶  bridge  ◀── HTTP + token ──  assistant / cli.mjs
//
// The WebSocket is accepted only from a chrome-extension:// origin (LH_BRIDGE_EXT=<id> pins one extension).
// The HTTP API needs the token (header x-lh-token) and refuses any request that carries an Origin header,
// so a web page cannot drive it. Token: LH_BRIDGE_TOKEN, else the file <home>/.lens-hub/bridge-token
// (created on first start).
//
//   GET  /status                         extensions connected, number of sessions
//   GET  /sessions[?text=1]              chat sessions (text=1 includes the last question / answer)
//   GET  /session/<sid>                  one session with text
//   POST /ask   { text, session?, kind?, force?, timeoutSec? }   → { sid, answer, ms, state }
//   POST /cmd   { session?, method, payload?, timeoutSec? }      newChat | stop | turns | read | ping |
//                                                                image { index } → { type, bytes, dataUrl } | outline { which }
//   GET  /events?since=<seq>&wait=<sec>  state changes (long poll)
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { acceptWebSocket } from "./ws.mjs";
import { createHub } from "./hub.mjs";

export const DEFAULT_PORT = 8765;
export const tokenFile = (home = process.env.LH_BRIDGE_HOME || join(homedir(), ".lens-hub")) => join(home, "bridge-token");

export function loadToken() {
  if (process.env.LH_BRIDGE_TOKEN) return process.env.LH_BRIDGE_TOKEN;
  const file = tokenFile();
  if (existsSync(file)) return readFileSync(file, "utf8").trim();
  mkdirSync(join(file, ".."), { recursive: true });
  const token = randomBytes(24).toString("hex");
  writeFileSync(file, token + "\n", { mode: 0o600 });
  return token;
}

const readJson = async (req) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  return raw ? JSON.parse(raw) : {};
};

export async function startBridge({ port = DEFAULT_PORT, token = loadToken(), extId = process.env.LH_BRIDGE_EXT || "", log = () => {} } = {}) {
  const hub = createHub();
  let nextCid = 0;
  const sockets = new Set();

  const routes = {
    "GET /status": () => hub.status(),
    "GET /sessions": (url) => hub.sessions({ text: url.searchParams.get("text") === "1" }),
    "GET /events": async (url) => hub.eventsSince(Number(url.searchParams.get("since") || 0), Math.min(Number(url.searchParams.get("wait") || 0), 55) * 1000),
    "POST /ask": async (url, body) => hub.ask({ ...body, timeoutMs: Math.min(Number(body.timeoutSec) || 180, 900) * 1000 }),
    "POST /cmd": async (url, body) => ({ value: await hub.cmd(body.session, body.method, body.payload, Math.min(Number(body.timeoutSec) || 15, 120) * 1000) }),
  };

  const server = createServer(async (req, res) => {
    const reply = (status, body) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.headers.origin) return reply(403, { error: "requests from web pages are refused" });
      if (req.headers["x-lh-token"] !== token) return reply(401, { error: "missing or wrong x-lh-token" });
      const url = new URL(req.url, "http://127.0.0.1");
      const one = url.pathname.match(/^\/session\/([\w-]+)$/);
      if (req.method === "GET" && one) return reply(200, hub.session(one[1]));
      const route = routes[`${req.method} ${url.pathname}`];
      if (!route) return reply(404, { error: "unknown route" });
      reply(200, await route(url, req.method === "POST" ? await readJson(req) : {}));
    } catch (e) {
      reply(400, { error: String(e?.message ?? e) });
    }
  });

  server.on("upgrade", (req, socket) => {
    const origin = req.headers.origin || "";
    const ok = new URL(req.url, "http://x").pathname === "/ext" && req.headers["sec-websocket-key"] && (extId ? origin === `chrome-extension://${extId}` : origin.startsWith("chrome-extension://"));
    if (!ok) {
      socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
      return;
    }
    const cid = `c${++nextCid}`;
    const conn = acceptWebSocket(req, socket, {
      onMessage: (text) => {
        try {
          hub.onMessage(cid, JSON.parse(text));
        } catch {
          /* not JSON: ignore */
        }
      },
      onClose: () => {
        clearInterval(ping);
        sockets.delete(conn);
        hub.detach(cid);
        log(`extension disconnected (${cid})`);
      },
    });
    sockets.add(conn);
    hub.attach(cid, (msg) => conn.send(JSON.stringify(msg)));
    // traffic every 20 s keeps the extension's service worker (and so this link) alive
    const ping = setInterval(() => conn.send('{"t":"ping"}'), 20000);
    log(`extension connected (${cid}) from ${origin}`);
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    hub,
    port: server.address().port,
    token,
    close: () =>
      new Promise((resolve) => {
        for (const c of sockets) c.close();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.LH_BRIDGE_PORT || DEFAULT_PORT);
  const stamp = () => new Date().toTimeString().slice(0, 8);
  const bridge = await startBridge({ port, log: (m) => console.log(`${stamp()} ${m}`) });
  console.log(`Lens Hub AI bridge on 127.0.0.1:${bridge.port} — extension: ws://127.0.0.1:${bridge.port}/ext — token file: ${tokenFile()}`);
  let seen = 0;
  for (;;) {
    for (const e of await bridge.hub.eventsSince(seen, 30000)) {
      seen = e.seq;
      if (e.type === "session") console.log(`${stamp()} session ${e.sid}: ${e.s.kind} “${e.s.title ?? ""}”`);
      else if (e.type === "gone") console.log(`${stamp()} session ${e.sid} closed`);
      else if (e.type === "state" && e.s.settled) console.log(`${stamp()} ${e.sid}: settled, ${e.s.queries} questions / ${e.s.responses} answers`);
    }
  }
}
