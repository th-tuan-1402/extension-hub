// Pure transition logic for the pig's reactions: which phase an ask that came from the bridge is in.
// Phases (each emitted once, in order): sent → working → done, or error at any time.
// Only asks sent by the bridge are tracked; chats the user types by hand never produce an event.
// Every method returns an event `{ phase, sid }` or null.

const count = (s) => ({ responses: s?.responses ?? 0, images: s?.images ?? 0 });

export function createActivity() {
  const asks = new Map(); // sid → { rid, phase, before }

  return {
    /** The bridge's ask command was forwarded to the chat page; `s` = the session's last known state. */
    ask(sid, rid, s) {
      asks.set(sid, { rid, phase: "sent", before: count(s) });
      return { phase: "sent", sid };
    },
    /** A state the page reported for the session. */
    state(sid, s) {
      const a = asks.get(sid);
      if (!a || !s) return null;
      const now = count(s);
      const grew = now.responses > a.before.responses || now.images > a.before.images;
      if (s.settled && grew) {
        asks.delete(sid);
        return { phase: "done", sid };
      }
      if (a.phase === "sent" && (s.busy || grew)) {
        a.phase = "working";
        return { phase: "working", sid };
      }
      return null;
    },
    /** The page answered a command: a failed ask is an error. */
    result(rid, ok) {
      for (const [sid, a] of asks) {
        if (a.rid !== rid) continue;
        if (ok) return null;
        asks.delete(sid);
        return { phase: "error", sid };
      }
      return null;
    },
    /** The session vanished (tab closed, switch off): an ask still waiting has failed. */
    gone(sid) {
      return asks.delete(sid) ? { phase: "error", sid } : null;
    },
    /** All sessions dropped at once → one error event per pending ask. */
    goneAll() {
      const out = [...asks.keys()].map((sid) => ({ phase: "error", sid }));
      asks.clear();
      return out;
    },
  };
}
