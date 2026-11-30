# aibridge — Cầu nối AI

Lets an assistant outside the browser (Claude Code, a script) talk to an AI chat that is open in Chrome.

Built as a **satellite extension** (`dist-sat-ai/`, docs/adr/0001-satellite-extensions.md): own permissions
(`storage` + host access for its content script and `fetchImage`), own options page (pairing with Lens Hub + the
page below). `HUB_EMBED=aibridge` builds it into the hub instead. The module code is the same either way.

```
chat page ── port ──▶ service worker ── WebSocket ──▶ bridge (Node, 127.0.0.1:8765) ◀── HTTP + token ── assistant
content.js            background.js                    bridge/server.mjs                 bridge/cli.mjs
```

| File | Role |
|---|---|
| `gemini.js` | Selectors and actions for Gemini pages: `read`, `ask`, `newChat`, `stop`, `turns` |
| `content.js` | On a watched host (top frame): emits the chat state, runs commands |
| `activity.js` | Pure ask → sent / working / done / error transitions for the pig's reactions |
| `background.js` | Session table, one WebSocket to the bridge, device-local switch |
| `bridge/ws.mjs` | Minimal WebSocket server (no dependency) |
| `bridge/hub.mjs` | Sessions, event log, `ask` (send + wait for the settled answer); no I/O |
| `bridge/server.mjs` | The process: WebSocket `/ext` for the extension, HTTP API for the assistant |
| `bridge/cli.mjs` | Command-line client |

## Run

```bash
node packages/sat-ai/src/aibridge/bridge/server.mjs          # LH_BRIDGE_PORT=8765 by default
node packages/sat-ai/src/aibridge/bridge/cli.mjs sessions
node packages/sat-ai/src/aibridge/bridge/cli.mjs ask --file prompt.txt            # most recently active ready chat
node packages/sat-ai/src/aibridge/bridge/cli.mjs ask --session 3fa2 --timeout 300 "short ASCII prompt"
node packages/sat-ai/src/aibridge/bridge/cli.mjs cmd newChat --session 3fa2
node packages/sat-ai/src/aibridge/bridge/cli.mjs events --since 0 --wait 25
```

Then in the extension: its options page (or, embedded, Lens Hub options › Chung › Cầu nối AI) › **Nối với bridge** (local secret `connect`, never
synced). Pages opened before the switch pick it up without a reload; pages opened before the extension
was (re)loaded need a reload.

## Chat state

Sent on every change (throttled to 400 ms) without text, then once more as `settled: true` with text when
the page has been quiet for `settleMs` and nothing is generating:

```js
{ provider: "gemini", kind: "app" | "glic", conv, title, ready, draft, queries, responses, busy,
  context, lastLen, settled, last?, lastQuery? }
```

`kind: "glic"` is Gemini in Chrome (the panel / floating window, `gemini.google.com/glic`).
`ready` = a prompt box is visible. `draft` = characters the user has typed and not sent.

## Pig reactions

While an ask that came from the bridge runs, the floating pig of every page reacts (`ctx.pig.react`, see
docs/MODULES.md). `background.js` tracks bridge asks per session (`activity.js`, pure, unit-tested) and broadcasts
`aibridge:activity` `{ phase, sid }` once per transition:

| phase | when | pig |
|---|---|---|
| `sent` | the ask command was forwarded to the chat page | thinking + paper plane |
| `working` | first state with `busy`, or a new response, after the ask | thinking + bouncing dots |
| `done` | first `settled` state with more responses or pictures than before | normal + check mark (`reactDoneMs`, 4 s) |
| `error` | the ask's result is `ok: false`, or the session vanished mid-ask | normal + exclamation (`reactErrorMs`, 6 s) |

Chats typed by hand never react. `sent` / `working` are capped at `reactCapMs` (5 min) so a lost `done` cannot
leave the pig thinking. Setting `reactions` (default on; options › Cầu nối AI › Chú heo) turns it off.

## HTTP API (header `x-lh-token: <token>`; requests with an `Origin` header are refused)

| Route | Result |
|---|---|
| `GET /status` | `{ extensions: [{ ext, version, since }], sessions, seq }` |
| `GET /sessions[?text=1]` | sessions; `text=1` adds `last` / `lastQuery` |
| `GET /session/<sid>` | one session with text (`sid` may be a unique prefix) |
| `POST /ask` `{ text, session?, kind?, force?, timeoutSec? }` | `{ sid, answer, ms, sent, state }` |
| `POST /cmd` `{ session?, method, payload? }` | `{ value }` — `newChat`, `stop`, `turns { n }`, `read`, `ping` |
| `GET /events?since=<seq>&wait=<sec>` | `[{ seq, at, type: "ext" | "session" | "state" | "gone", sid?, s? }]` (long poll) |

Token: `LH_BRIDGE_TOKEN`, else `~/.lens-hub/bridge-token` (created on first start; `LH_BRIDGE_HOME` moves it).
`LH_BRIDGE_EXT=<extension id>` accepts only that extension on the WebSocket.

## Limits

- Selectors follow Gemini's current page (surveyed 2026-11); when Google changes it, fix `gemini.js`.
- Whether Chrome injects content scripts into the Gemini in Chrome panel is not guaranteed; if it does not,
  only `gemini.google.com/app` chats appear.
- The service worker sleeps when no chat page is open; the first chat page that connects wakes it and the
  bridge link is retried then (and every time the options tab is opened).
