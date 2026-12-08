// aibridge end to end: a fake Gemini chat page (same tags / labels as the real one) ⇄ content script ⇄
// service worker ⇄ a real bridge started in this process ⇄ the HTTP API an assistant would call.
import { startBridge } from "./bridge/server.mjs";
import { PORT_A } from "../../../../test/e2e/harness.mjs";

// The page streams "Echo: <prompt>" in three chunks, with a visible Stop button meanwhile.
export const CHAT = `<!doctype html><meta charset="utf-8"><title>Fake Gemini</title>
<body style="font:16px sans-serif;padding:20px">
<div id="log"></div>
<div id="box" role="textbox" contenteditable="true" aria-label="Enter a prompt for Gemini" style="border:1px solid #888;min-height:24px;padding:6px"></div>
<button id="send" aria-label="Send message">send</button>
<button id="new" aria-label="Start new chat">new</button>
<button id="stop" aria-label="Stop response" hidden>stop</button>
<script>
  const $ = (id) => document.getElementById(id);
  $("new").onclick = () => $("log").replaceChildren();
  $("send").onclick = () => {
    const text = $("box").innerText.trim();
    if (!text) return;
    $("box").textContent = "";
    const q = document.createElement("embedded-user-query");
    q.innerHTML = "<user-query-text></user-query-text>";
    q.firstChild.textContent = text;
    $("log").append(q);
    setTimeout(() => {
      const r = document.createElement("model-response");
      r.innerHTML = "<span>Gemini said</span><message-content></message-content>";
      $("log").append(r);
      $("stop").hidden = false;
      if (text.startsWith("ảnh:")) { // a picture-only answer, like image generation
        const c = document.createElement("canvas");
        c.width = c.height = 128;
        c.getContext("2d").fillRect(8, 8, 100, 100);
        setTimeout(() => {
          const img = new Image();
          img.alt = "ảnh thử";
          img.src = c.toDataURL("image/png");
          r.append(img);
          $("stop").hidden = true;
        }, 500);
        return;
      }
      const parts = ["Echo: ", text.slice(0, 5), text.slice(5)];
      parts.forEach((p, i) => setTimeout(() => {
        r.querySelector("message-content").textContent += p;
        if (i === parts.length - 1) $("stop").hidden = true;
      }, 250 * (i + 1)));
    }, 200);
  };
</script></body>`;

export default async function (h) {
  const bridge = await startBridge({ port: PORT_A + 7, token: "e2e-token" });
  const api = async (method, path, body) => {
    const res = await fetch(`http://127.0.0.1:${bridge.port}${path}`, { method, headers: { "x-lh-token": "e2e-token" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, json: await res.json() };
  };
  const until = async (fn, ms = 8000) => {
    for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 150))) {
      const v = await fn();
      if (v) return v;
    }
    return null;
  };
  const sessions = async () => (await api("GET", "/sessions")).json;
  const setConnect = (on) => h.swOf("aibridge").evaluate((v) => chrome.storage.local.set({ "s:aibridge": { connect: v } }), on);

  try {
    h.route("/fake-gemini", CHAT);
    await h.setSettings("annotate", { autoStart: false });
    await h.setSettings("aibridge", { bridgeUrl: `ws://127.0.0.1:${bridge.port}/ext`, hosts: { gemini: [`localhost:${PORT_A}`] }, settleMs: 700 });

    // ---- off by default on a device: nothing leaves the browser ----
    const pg = await h.ctx.newPage();
    await pg.goto(h.urlA("/fake-gemini"));
    await pg.waitForTimeout(1200);
    h.check("aibridge: device switch off → no extension link, no session", (await api("GET", "/status")).json.extensions.length === 0 && (await sessions()).length === 0);

    // ---- switch on: the open chat shows up without a reload ----
    await setConnect(true);
    const first = await until(async () => (await sessions())[0]);
    h.check("aibridge: switch on → session reported", first?.kind === "app" && first.ready === true && first.title === "Fake Gemini" && first.responses === 0, JSON.stringify(first));
    const st = (await api("GET", "/status")).json;
    h.check("aibridge: extension said hello", st.extensions[0]?.ext === h.extIdOf("aibridge") && /^\d+\.\d+/.test(st.extensions[0].version), JSON.stringify(st));

    // ---- ask: prompt typed, sent, streamed answer returned once settled ----
    const r1 = await api("POST", "/ask", { text: "xin chào Gemini, tóm tắt giúp tôi", timeoutSec: 20 });
    h.check("aibridge: ask returns the full answer (UTF-8 intact)", r1.status === 200 && r1.json.answer === "Echo: xin chào Gemini, tóm tắt giúp tôi" && r1.json.sent.via === "button", JSON.stringify(r1.json).slice(0, 300));
    h.check("aibridge: answer state is settled and not busy", r1.json.state?.settled === true && r1.json.state.busy === false && r1.json.state.queries === 1 && r1.json.state.responses === 1, JSON.stringify(r1.json.state));
    const ev = (await api("GET", "/events?since=0")).json;
    const mine = ev.filter((e) => e.sid === first.sid && e.type === "state");
    h.check("aibridge: streaming emitted busy states without text, then one settled state with text", mine.some((e) => e.s.busy && !e.s.settled && e.s.last === undefined) && mine.at(-1).s.settled && mine.at(-1).s.last.startsWith("Echo:"), `${mine.length} events`);

    // ---- a second question in the same chat ----
    const r2 = await api("POST", "/ask", { text: "câu thứ hai", session: first.sid.slice(0, 4), timeoutSec: 20 });
    h.check("aibridge: second ask (session by id prefix)", r2.json.answer === "Echo: câu thứ hai" && r2.json.state.responses === 2, JSON.stringify(r2.json).slice(0, 200));
    const turns = await api("POST", "/cmd", { session: first.sid, method: "turns", payload: { n: 2 } });
    h.check("aibridge: turns returns the last exchange", JSON.stringify(turns.json.value) === JSON.stringify([{ role: "user", text: "câu thứ hai" }, { role: "model", text: "Echo: câu thứ hai", images: [] }]), JSON.stringify(turns.json));

    // ---- the pig reacts on another, ordinary tab while an ask from the bridge runs ----
    h.route("/plain", "<!doctype html><meta charset=utf-8><title>plain</title><body style='font:16px sans-serif'>trang thường");
    await h.setSettings("aibridge", { reactDoneMs: 1500, reactErrorMs: 1500 });
    const op = await h.ctx.newPage();
    await op.goto(h.urlA("/plain"));
    await op.waitForFunction(() => document.querySelector("lens-hub-fab")?.shadowRoot?.querySelector(".bubble"), null, { timeout: 8000 });
    // record every pose / bubble state the pig goes through (the "sent" step can be short)
    const watchPig = () =>
      op.evaluate(() => {
        const root = document.querySelector("lens-hub-fab").shadowRoot;
        const wrap = root.querySelector(".wrap");
        const bub = root.querySelector(".bubble");
        window.__pig = { bubbles: [], poses: [] };
        const note = () => {
          const b = bub.hidden ? null : bub.dataset.bubble;
          if (b && window.__pig.bubbles.at(-1) !== b) window.__pig.bubbles.push(b);
          if (wrap.dataset.pose && !window.__pig.poses.includes(wrap.dataset.pose)) window.__pig.poses.push(wrap.dataset.pose);
        };
        new MutationObserver(note).observe(root, { subtree: true, attributes: true, childList: true });
      });
    const pigNow = () =>
      op.evaluate(() => {
        const root = document.querySelector("lens-hub-fab").shadowRoot;
        const bub = root.querySelector(".bubble");
        const r = bub.getBoundingClientRect();
        return { pose: root.querySelector(".wrap").dataset.pose ?? null, bubble: bub.hidden ? null : bub.dataset.bubble, pe: getComputedStyle(bub).pointerEvents, vis: !bub.hidden && r.width > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0, seen: window.__pig };
      });
    await watchPig();
    h.check("aibridge pig: idle at first (no pose, no bubble)", (await pigNow()).pose === null && (await pigNow()).bubble === null);
    const running = api("POST", "/ask", { text: "heo thử", session: first.sid, timeoutSec: 20 });
    const mid = await until(async () => {
      const p = await pigNow();
      return p.pose === "thinking" && p.bubble ? p : null;
    }, 5000);
    h.check("aibridge pig: while the ask runs → thinking pose + visible bubble above, not clickable", mid && mid.vis && mid.pe === "none" && ["sent", "working"].includes(mid.bubble), JSON.stringify(mid));
    await running;
    const fin = await until(async () => ((await pigNow()).bubble === "done" ? await pigNow() : null), 3000);
    // "sent" can be replaced by "working" before the MutationObserver records it (seen on CI): either may come first
    h.check("aibridge pig: answer settled → pose back to normal + done bubble", fin && fin.pose === null && ["sent", "working"].includes(fin.seen.bubbles[0]) && fin.seen.bubbles.includes("working") && fin.seen.bubbles.at(-1) === "done", JSON.stringify(fin));
    const calm = await until(async () => {
      const p = await pigNow();
      return p.bubble === null && p.pose === null ? p : null;
    }, 4000);
    h.check("aibridge pig: after the ttl the bubble hides and data-pose is gone", !!calm);
    // a message the user types by hand on the chat page: no reaction anywhere
    await watchPig();
    await pg.evaluate(() => (document.getElementById("box").textContent = "tự gõ tay"));
    await pg.click("#send");
    await until(async () => (await sessions())[0]?.responses === 4 && !(await sessions())[0]?.busy, 6000);
    await pg.waitForTimeout(1200);
    const hand = await pigNow();
    h.check("aibridge pig: a hand-typed chat does not react", hand.pose === null && hand.bubble === null && !hand.seen.bubbles.length && !hand.seen.poses.length, JSON.stringify(hand.seen));
    // setting off: nothing shows
    await h.setSettings("aibridge", { reactions: false });
    await op.waitForTimeout(500);
    await watchPig();
    await api("POST", "/ask", { text: "không phản ứng", session: first.sid, timeoutSec: 20 });
    await op.waitForTimeout(500);
    const off = await pigNow();
    h.check("aibridge pig: reactions off → nothing shows", off.pose === null && off.bubble === null && !off.seen.bubbles.length, JSON.stringify(off.seen));
    await h.setSettings("aibridge", { reactions: true });
    await op.close();

    // ---- a draft the user is typing is not overwritten ----
    await pg.evaluate(() => (document.getElementById("box").textContent = "bản nháp của tôi"));
    const r3 = await api("POST", "/ask", { text: "đè lên", timeoutSec: 5 });
    const draft = await pg.evaluate(() => document.getElementById("box").textContent);
    h.check("aibridge: ask refuses to overwrite a draft", r3.status === 400 && /draft/.test(r3.json.error) && draft === "bản nháp của tôi", JSON.stringify(r3.json));
    const r4 = await api("POST", "/ask", { text: "đè lên", force: true, timeoutSec: 20 });
    h.check("aibridge: force replaces the draft", r4.json.answer === "Echo: đè lên", JSON.stringify(r4.json).slice(0, 200));

    // ---- an answer that is only a picture ----
    const r6 = await api("POST", "/ask", { text: "ảnh: một hình vuông", timeoutSec: 20 });
    h.check("aibridge: picture-only answer settles with the picture listed", r6.status === 200 && r6.json.answer === "" && r6.json.state.images === 1 && r6.json.state.lastImages?.[0]?.alt === "ảnh thử" && r6.json.state.lastImages[0].w === 128, JSON.stringify(r6.json).slice(0, 300));
    const pic = await api("POST", "/cmd", { session: first.sid, method: "image", payload: { index: 0 } });
    const png = Buffer.from(String(pic.json.value?.dataUrl).split(",")[1] ?? "", "base64");
    h.check("aibridge: image returns the picture bytes (PNG)", pic.json.value?.type === "image/png" && png.subarray(1, 4).toString() === "PNG" && png.length > 100, JSON.stringify(pic.json).slice(0, 120));
    const none = await api("POST", "/cmd", { session: first.sid, method: "image", payload: { index: 3 } });
    h.check("aibridge: missing picture → clear error", none.status === 400 && /no picture #3/.test(none.json.error), JSON.stringify(none.json));
    const outline = await api("POST", "/cmd", { session: first.sid, method: "outline" });
    h.check("aibridge: outline gives structure without text", outline.json.value?.el === "model-response" && outline.json.value.kids.some((k) => k.el === "img" && k.w === 128) && !JSON.stringify(outline.json).includes("Gemini said"), JSON.stringify(outline.json).slice(0, 200));

    // ---- new chat ----
    await api("POST", "/cmd", { session: first.sid, method: "newChat" });
    const cleared = await until(async () => (await sessions()).find((s) => s.sid === first.sid && s.responses === 0));
    h.check("aibridge: newChat clears the conversation", !!cleared, JSON.stringify(await sessions()));

    // ---- sendText off: counters only ----
    await h.setSettings("aibridge", { sendText: false });
    await pg.waitForTimeout(400);
    const r5 = await api("POST", "/ask", { text: "bí mật", timeoutSec: 20 });
    const listed = (await api("GET", "/sessions?text=1")).json.find((s) => s.sid === first.sid);
    h.check("aibridge: sendText off → answer text never leaves the page", r5.status === 200 && r5.json.answer === "" && listed.last === undefined && listed.responses === 1, JSON.stringify(r5.json).slice(0, 200));
    await h.setSettings("aibridge", { sendText: true });

    // ---- pages that are not a watched chat are ignored ----
    const other = await h.ctx.newPage();
    await other.goto(h.urlB("/fake-gemini")); // same page, other origin (not in hosts)
    await other.waitForTimeout(1000);
    h.check("aibridge: other hosts are not watched", (await sessions()).length === 1);
    await other.close();

    // ---- options tab ----
    const opt = await h.ctx.newPage();
    await opt.goto(h.optionsUrl("aibridge"));
    await opt.waitForSelector('[data-aib="sessions"] .row', { timeout: 10000 }).catch(() => {});
    const status = await opt.$eval('[data-aib="status"]', (e) => e.textContent);
    const row = await opt.$eval('[data-aib="sessions"]', (e) => e.innerText);
    h.check("aibridge: options shows the link and the session", status.startsWith("Đã kết nối") && status.includes("1 khung chat") && row.includes("Fake Gemini"), `${status} | ${row}`);
    await opt.close();

    // ---- closing the page / switching off removes the session ----
    await setConnect(false);
    const gone = await until(async () => (await sessions()).length === 0 && (await api("GET", "/status")).json.extensions.length === 0);
    h.check("aibridge: switch off → session gone, link closed", !!gone, JSON.stringify(await api("GET", "/status")));
    await setConnect(true);
    const back = await until(async () => (await sessions())[0]);
    await pg.close();
    const closed = await until(async () => (await sessions()).length === 0);
    h.check("aibridge: closing the tab removes its session", !!back && !!closed);

    await setConnect(false);
    await h.setSettings("annotate", { autoStart: true });
  } finally {
    await bridge.close();
  }
}
