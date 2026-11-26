// Command-line client of the bridge (for people and for coding assistants).
//
//   node src/modules/aibridge/bridge/cli.mjs status
//   node …/cli.mjs sessions [--text]
//   node …/cli.mjs ask [--session <sid>] [--kind glic|app] [--force] [--timeout 180] (--file prompt.txt | <text…>)
//   node …/cli.mjs cmd <method> [--session <sid>] [<json payload>]      newChat | stop | turns | read | ping
//   node …/cli.mjs events [--since <seq>] [--wait 25]
//
// Prompts with non-ASCII text: prefer --file (UTF-8) — some shells mangle arguments.
import { readFileSync } from "node:fs";
import { DEFAULT_PORT, loadToken } from "./server.mjs";

const argv = process.argv.slice(2);
const flag = (name, withValue = true) => {
  const i = argv.indexOf(`--${name}`);
  if (i < 0) return undefined;
  return withValue ? argv.splice(i, 2)[1] : (argv.splice(i, 1), true);
};
const opts = { session: flag("session"), kind: flag("kind"), file: flag("file"), timeout: flag("timeout"), since: flag("since"), wait: flag("wait"), force: flag("force", false), text: flag("text", false) };
const [command, ...rest] = argv;
const base = `http://127.0.0.1:${process.env.LH_BRIDGE_PORT || DEFAULT_PORT}`;

async function api(method, path, body) {
  let res;
  try {
    res = await fetch(base + path, { method, headers: { "x-lh-token": loadToken(), "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error(`bridge not reachable at ${base} — start it: node src/modules/aibridge/bridge/server.mjs`);
  }
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
  return json;
}

const run = {
  status: () => api("GET", "/status"),
  sessions: () => api("GET", `/sessions${opts.text ? "?text=1" : ""}`),
  ask: () => {
    const text = opts.file ? readFileSync(opts.file, "utf8") : rest.join(" ");
    return api("POST", "/ask", { text, session: opts.session, kind: opts.kind, force: !!opts.force, timeoutSec: Number(opts.timeout) || undefined });
  },
  cmd: () => api("POST", "/cmd", { session: opts.session, method: rest[0], payload: rest[1] ? JSON.parse(rest[1]) : {} }),
  events: () => api("GET", `/events?since=${Number(opts.since) || 0}&wait=${Number(opts.wait) || 0}`),
};

try {
  if (!run[command]) throw new Error("usage: cli.mjs status | sessions [--text] | ask … | cmd <method> … | events …  (see the file header)");
  console.log(JSON.stringify(await run[command](), null, 1));
} catch (e) {
  console.error(`error: ${e.message}`);
  process.exit(1);
}
