// Bridge state, free of I/O: extension connections, the chat sessions they report, an event log,
// and commands (ask = type a prompt, then wait until the page reports a finished answer).

export function createHub({ now = Date.now } = {}) {
  const exts = new Map(); // cid → { send, info }
  const sessions = new Map(); // sid → { cid, tabId, url, s, at }
  const pending = new Map(); // rid → { resolve, reject, timer }
  const events = [];
  const listeners = new Set();
  let seq = 0;
  let rid = 0;

  function emit(type, data) {
    const e = { seq: ++seq, at: now(), type, ...data };
    events.push(e);
    if (events.length > 500) events.shift();
    for (const l of [...listeners]) l(e);
    return e;
  }
  const view = (sid, x, text) => {
    const { last, lastQuery, lastImages, ...light } = x.s ?? {};
    return { sid, tabId: x.tabId, url: x.url, at: x.at, ...(text ? x.s : light) };
  };

  /** Resolves with the first event matching `pred`, or rejects after timeoutMs. */
  function waitFor(pred, timeoutMs, what = "event") {
    return new Promise((resolve, reject) => {
      const done = (fn, v) => {
        clearTimeout(timer);
        listeners.delete(l);
        fn(v);
      };
      const l = (e) => {
        let hit = false;
        try {
          hit = pred(e);
        } catch {
          /* a broken predicate must not break the emitter */
        }
        if (hit) done(resolve, e);
      };
      const timer = setTimeout(() => done(reject, new Error(`timeout waiting for ${what}`)), timeoutMs);
      listeners.add(l);
    });
  }

  function cmd(sid, method, payload = {}, timeoutMs = 15000) {
    const x = sessions.get(sid);
    if (!x) return Promise.reject(new Error(`no session ${sid}`));
    const ext = exts.get(x.cid);
    if (!ext) return Promise.reject(new Error("extension not connected"));
    const id = `r${++rid}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`timeout: ${method} on ${sid}`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      ext.send({ t: "cmd", rid: id, sid, method, payload });
    });
  }

  /** The session to use: an id (or unique prefix), else the most recently active ready one (of `kind`). */
  function pick({ session, kind } = {}) {
    if (session) {
      const ids = [...sessions.keys()].filter((k) => k === session || k.startsWith(session));
      if (ids.length !== 1) throw new Error(ids.length ? `session "${session}" is ambiguous` : `no session ${session}`);
      return ids[0];
    }
    const ready = [...sessions].filter(([, x]) => x.s?.ready && (!kind || x.s.kind === kind)).sort((a, b) => b[1].at - a[1].at);
    if (!ready.length) throw new Error(kind ? `no ready ${kind} chat session` : "no ready chat session (open a Gemini chat, and switch the bridge on in Lens Hub)");
    return ready[0][0];
  }

  return {
    attach(cid, send) {
      exts.set(cid, { send, info: null, since: now() });
    },
    detach(cid) {
      exts.delete(cid);
      for (const [sid, x] of sessions) {
        if (x.cid !== cid) continue;
        sessions.delete(sid);
        emit("gone", { sid });
      }
    },
    onMessage(cid, msg) {
      const ext = exts.get(cid);
      if (!ext || !msg) return;
      if (msg.t === "hello") {
        ext.info = { ext: msg.ext, version: msg.version };
        emit("ext", { cid, ...ext.info });
      } else if (msg.t === "state") {
        const sid = String(msg.sid);
        const fresh = !sessions.has(sid);
        sessions.set(sid, { cid, tabId: msg.tabId ?? null, url: msg.url, s: msg.s, at: now() });
        emit(fresh ? "session" : "state", { sid, s: msg.s });
      } else if (msg.t === "gone") {
        if (sessions.delete(String(msg.sid))) emit("gone", { sid: String(msg.sid) });
      } else if (msg.t === "result") {
        const p = pending.get(msg.rid);
        if (!p) return;
        pending.delete(msg.rid);
        clearTimeout(p.timer);
        msg.ok ? p.resolve(msg.value) : p.reject(new Error(msg.error || "command failed"));
      }
    },
    status: () => ({ extensions: [...exts.values()].map((e) => ({ ...e.info, since: e.since })), sessions: sessions.size, seq }),
    sessions: ({ text = false } = {}) => [...sessions].map(([sid, x]) => view(sid, x, text)),
    session(sid) {
      const id = pick({ session: sid });
      return view(id, sessions.get(id), true);
    },
    cmd: async (session, method, payload, timeoutMs) => cmd(pick({ session }), method, payload, timeoutMs),
    /**
     * Send `text` to a chat and wait for the finished answer.
     * → { sid, answer, ms, state } ; throws on timeout (the message then says how far it got).
     */
    async ask({ text, session, kind, force = false, timeoutMs = 180000 } = {}) {
      const sid = pick({ session, kind });
      const before = sessions.get(sid).s ?? {};
      const t0 = now();
      // registered before the prompt is typed, so a fast answer cannot slip past
      const answered = waitFor((e) => e.type === "state" && e.sid === sid && e.s.settled && e.s.responses > (before.responses ?? 0) && !e.s.busy, timeoutMs, "the answer");
      answered.catch(() => {});
      const sent = await cmd(sid, "ask", { text, force });
      let ev;
      try {
        ev = await answered;
      } catch (e) {
        const s = sessions.get(sid)?.s;
        throw new Error(`${e.message} (sent via ${sent.via}; responses ${before.responses ?? 0} → ${s?.responses ?? "?"}, busy ${s?.busy ?? "?"})`);
      }
      return { sid, answer: ev.s.last ?? "", ms: now() - t0, sent, state: ev.s };
    },
    /** Events after `since`; waits up to waitMs for the first one when there is none yet. */
    async eventsSince(since = 0, waitMs = 0) {
      const have = () => events.filter((e) => e.seq > since);
      if (have().length || !waitMs) return have();
      await waitFor(() => true, waitMs).catch(() => {});
      return have();
    },
    waitFor,
  };
}
