// Message envelopes between contexts:
//   content/options → SW        { hub: "call", mod, method, payload }   → module background handler
//   SW → offscreen              { hub: "off",  mod, method, payload }   → module offscreen handler
//   SW → content (tab/frames)   { hub: "tab",  mod, method, payload }   → module content onMessage
// Every reply is { result } or { error }.

export async function call(mod, method, payload) {
  const res = await chrome.runtime.sendMessage({ hub: "call", mod, method, payload });
  if (res === undefined) throw new Error(`${mod}.${method}: no response`);
  if (res.error) throw new Error(res.error);
  return res.result;
}

/** Wire an onMessage listener for one envelope kind to a handler lookup. */
export function serve(kind, lookup) {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.hub !== kind) return false;
    const fn = lookup(msg.mod, msg.method);
    if (!fn) {
      if (kind === "tab") return false; // another frame/module may answer
      sendResponse({ error: `no handler ${msg.mod}.${msg.method}` });
      return false;
    }
    Promise.resolve()
      .then(() => fn(msg.payload, sender))
      .then(
        (result) => sendResponse({ result }),
        (e) => sendResponse({ error: String(e?.message ?? e) }),
      );
    return true;
  });
}
