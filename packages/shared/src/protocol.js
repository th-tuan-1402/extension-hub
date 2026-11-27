// Hub ⇄ satellite protocol (docs/adr/0001-satellite-extensions.md › Protocol v1).
// One-shot external messages, JSON only: { lh: PROTOCOL, t, … } → reply { result } | { error, code }.
// `chrome` is passed in so the code runs under node --test with a fake.

export const PROTOCOL = 1;
export const TIMEOUT_MS = 10000;

/** Error codes a caller can branch on (e.code). */
export const CODES = ["no-peer", "not-paired", "protocol", "no-handler", "timeout", "error"];

export class PeerError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "PeerError";
    this.code = code;
  }
}

export const isEnvelope = (m) => !!m && typeof m === "object" && Number.isInteger(m.lh) && typeof m.t === "string";

/** Drops what JSON cannot carry (functions in meta, e.g. legend callbacks). */
export const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/** Send one message to another extension; resolves with its `result`, rejects with a PeerError. */
export function sendExternal(chrome, extId, msg, { timeoutMs = TIMEOUT_MS } = {}) {
  if (!extId) return Promise.reject(new PeerError("no-peer", `${msg?.t}: no peer`));
  const envelope = { ...msg, lh: PROTOCOL };
  let timer;
  const timeout = new Promise((_, no) => {
    timer = setTimeout(() => no(new PeerError("timeout", `${msg.t}: no answer from ${extId} in ${timeoutMs} ms`)), timeoutMs);
  });
  const send = Promise.resolve()
    .then(() => chrome.runtime.sendMessage(extId, envelope))
    .then(
      (res) => {
        if (res === undefined || res === null) throw new PeerError("no-peer", `${msg.t}: ${extId} did not answer`);
        if (res.error !== undefined) throw new PeerError(res.code ?? "error", res.error);
        return res.result;
      },
      (e) => {
        throw e instanceof PeerError ? e : new PeerError("no-peer", `${msg.t}: ${String(e?.message ?? e)}`);
      },
    );
  return Promise.race([send, timeout]).finally(() => clearTimeout(timer));
}

/**
 * onMessageExternal listener.
 *   accept(senderId, msg) → boolean | Promise<boolean>   gate checked before anything else is read
 *   handlers[t](msg, sender) → result                    one per message type
 * Returns a function that removes the listener.
 */
export function serveExternal(chrome, { accept, handlers }) {
  const listener = (msg, sender, sendResponse) => {
    if (!isEnvelope(msg)) return false;
    const reply = (r) => {
      try {
        sendResponse(r);
      } catch {
        /* the caller is gone */
      }
    };
    Promise.resolve()
      .then(() => accept(sender?.id, msg))
      .then(async (ok) => {
        if (!ok) return reply({ error: `not paired: ${sender?.id}`, code: "not-paired" });
        if (msg.lh !== PROTOCOL) return reply({ error: `protocol ${msg.lh} ≠ ${PROTOCOL}`, code: "protocol" });
        const fn = handlers[msg.t];
        if (!fn) return reply({ error: `unknown message ${msg.t}`, code: "no-handler" });
        try {
          reply({ result: await fn(msg, sender) });
        } catch (e) {
          reply({ error: String(e?.message ?? e), code: e?.code ?? "error" });
        }
      })
      .catch((e) => reply({ error: String(e?.message ?? e), code: "error" }));
    return true; // async reply
  };
  chrome.runtime.onMessageExternal.addListener(listener);
  return () => chrome.runtime.onMessageExternal.removeListener(listener);
}
