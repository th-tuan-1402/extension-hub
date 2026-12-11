// Board module E2E — in-page strings: faint strings from linked highlights (direct, to the edge, pins), hover → solid +
// popup, follow a string on the same page / to another page (open + scroll once anchored), the trail bar and "back",
// holding a string across pages, dragging the knob, "Nối với…", highlight toolbar button, modes off / hover.
const PAGE_A = `<!doctype html><html><head><meta charset="utf-8"><title>Board A</title></head>
<body style="font-size:20px;padding:80px 40px;max-width:760px">
<p id="p1">Alpha claim: the minister said the budget doubled last year.</p>
<p id="p2">Beta evidence: the official report shows a ten percent rise.</p>
<p id="p4">Delta remark: journalists asked follow up questions.</p>
<div style="height:2600px"></div>
<p id="p3">Gamma footnote: the figures were revised in March.</p>
<div style="height:400px"></div>
</body></html>`;
const PAGE_B = `<!doctype html><html><head><meta charset="utf-8"><title>Board B</title></head>
<body style="font-size:20px;padding:80px 40px;max-width:760px">
<div style="height:1600px"></div>
<p id="q1">Bravo source: the ministry spokesperson denied any increase.</p>
<div style="height:600px"></div>
</body></html>`;

export default async function (h) {
  h.route("/board-a", PAGE_A);
  h.route("/board-b", PAGE_B);
  const A = h.urlA("/board-a");
  const B = h.urlA("/board-b");
  const keyOf = (u) => u; // localhost URLs are already normalized

  const ext = await h.ctx.newPage();
  await ext.goto(h.optionsUrl("board"));
  const call = (mod, method, payload) =>
    ext.evaluate(
      ([m, me, p]) =>
        chrome.runtime.sendMessage({ hub: "call", mod: m, method: me, payload: p }).then((r) => {
          if (r?.error) throw new Error(r.error);
          return r?.result;
        }),
      [mod, method, payload],
    );
  const hlRec = (id, url, text) => ({ id, key: keyOf(url), url, title: url.endsWith("a") ? "Board A" : "Board B", frame: "", kind: "text", text, color: "#ffe066", style: "highlight", note: "", tags: [] });
  for (const r of [
    hlRec("a1", A, "Alpha claim"),
    hlRec("a2", A, "Beta evidence"),
    hlRec("a3", A, "Gamma footnote"),
    hlRec("a4", A, "Delta remark"),
    hlRec("b1", B, "Bravo source"),
  ])
    await call("store", "put", { collection: "highlight.items", record: r });
  const H = (id) => ({ c: "highlight.items", id });
  await call("board", "connect", { a: H("a1"), b: H("a2"), kind: "support" });
  await call("board", "connect", { a: H("a1"), b: H("b1"), kind: "contradict", note: "phát ngôn viên phủ nhận" });
  await call("board", "connect", { a: H("a1"), b: H("a3") });
  const dup = await call("board", "connect", { a: H("a2"), b: H("a1") });
  h.check("connect: the same pair twice is one string", dup.created === false);

  const page = await h.ctx.newPage();
  await page.bringToFront();
  await page.goto(A);
  const S = (fn, arg) =>
    page.evaluate(
      ([src, a]) => {
        const root = document.querySelector("lens-hub-board-strings")?.shadowRoot ?? null;
        return new Function("root", "a", src)(root, a);
      },
      [fn, arg],
    );
  const state = () =>
    S(`if (!root) return null;
      const vis = (el) => el && !el.hidden && getComputedStyle(el).display !== "none";
      return {
        strings: root.querySelectorAll("g.s").length,
        hot: root.querySelectorAll("g.s.hot").length,
        dim: root.querySelectorAll("g.s.dim").length,
        pins: [...root.querySelectorAll(".pin")].map((p) => p.textContent),
        edges: [...root.querySelectorAll(".edge")].map((e) => e.textContent),
        pop: vis(root.querySelector(".pop")) ? root.querySelector(".pop").innerText : null,
        rows: root.querySelectorAll(".pop .row[data-link]").length,
        dlg: vis(root.querySelector(".dlg")) ? root.querySelector(".dlg").innerText : null,
        pill: vis(root.querySelector(".pill")) ? root.querySelector(".pill").innerText : null,
        trail: vis(root.querySelector(".trail")) ? root.querySelector(".trail").innerText : null,
        knob: vis(root.querySelector(".knob")),
        visible: document.visibilityState,
      };`);
  const waitFor = async (pred, ms = 6000, p = page) => {
    const t0 = Date.now();
    let last;
    while (Date.now() - t0 < ms) {
      last = await (p === page ? state() : p.evaluate(() => null)).catch(() => null);
      if (last && pred(last)) return last;
      await page.waitForTimeout(120);
    }
    return last;
  };
  const markBox = (id, p = page) =>
    p.evaluate((i) => {
      const m = document.querySelector(`lh-mark[data-lh="${i}"]`);
      if (!m) return null;
      const r = m.getClientRects()[0];
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, id);
  const shadowBox = (sel) => S(`const el = root?.querySelector(a); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`, sel);
  const clickShadow = (sel) => S(`const el = root?.querySelector(a); if (!el) return false; el.click(); return true;`, sel);

  // ---- faint strings ----
  let st = await waitFor((s) => s.strings >= 3);
  h.check("faint: a string per link (direct, to the edge, to a pin)", st?.strings === 3 && st.hot === 0, JSON.stringify(st));
  h.check("faint: other page → one pin on the right edge", st?.pins.length === 1 && /Bravo source/.test(st.pins[0]), JSON.stringify(st?.pins));
  h.check("faint: same page below the fold → an edge marker ▼", st?.edges.length === 1 && st.edges[0] === "▼", JSON.stringify(st?.edges));

  // ---- hover ----
  const a1 = await markBox("a1");
  await page.mouse.move(a1.x, a1.y);
  st = await waitFor((s) => s.hot === 3 && s.pop);
  h.check("hover a highlight: its strings turn solid", st?.hot === 3, JSON.stringify(st));
  h.check("hover: popup lists the other ends (kind, note)", st?.rows === 3 && /Bravo source/.test(st.pop) && /Mâu thuẫn/.test(st.pop) && /phủ nhận/.test(st.pop) && /Xác nhận/.test(st.pop), st?.pop);
  h.check("hover: the knob shows", st?.knob === true);
  await page.mouse.move(5, 700);
  st = await waitFor((s) => s.hot === 0 && !s.pop, 3000);
  h.check("leaving: back to faint, popup closes", st?.hot === 0 && !st.pop, JSON.stringify(st));
  const pinBox = await shadowBox(".pin");
  await page.mouse.move(pinBox.x, pinBox.y);
  st = await waitFor((s) => s.pop && s.hot >= 1);
  h.check("hover a pin: popup shows the note there", /Bravo source/.test(st?.pop ?? "") && st.rows === 1, st?.pop);

  // ---- follow on the same page (edge marker), trail, back ----
  await clickShadow(".edge");
  const scrolled = await page.waitForFunction(() => scrollY > 1500, null, { timeout: 15000 }).then(() => true, () => false);
  h.check("click the edge marker: scrolls to the highlight below", scrolled, JSON.stringify(await state()));
  st = await waitFor((s) => s.trail);
  h.check("trail bar after following a string", /Quay lại/.test(st?.trail ?? ""), st?.trail);
  await clickShadow(".trail .back");
  const backTop = await page.waitForFunction(() => scrollY < 400, null, { timeout: 5000 }).then(() => true, () => false);
  st = await waitFor((s) => !s.trail, 3000);
  h.check("back: returns to the first highlight, trail empties", backTop && !st?.trail, JSON.stringify({ backTop, trail: st?.trail }));

  // ---- follow to another page (pin) ----
  await page.mouse.move(pinBox.x, pinBox.y);
  await waitFor((s) => s.pop);
  await clickShadow(".pin");
  await page.waitForURL(/board-b/, { timeout: 8000 }).catch(() => {});
  const onB = await page
    .waitForFunction(() => {
      const m = document.querySelector('lh-mark[data-lh="b1"]');
      if (!m) return false;
      const r = m.getBoundingClientRect();
      return r.top > 0 && r.bottom < innerHeight && scrollY > 800;
    }, null, { timeout: 15000 })
    .then(() => true, () => false);
  h.check("click a pin: opens the other page in this tab and scrolls to the highlight", page.url() === B && onB, page.url());
  st = await waitFor((s) => s.trail, 8000);
  h.check("other page: trail bar offers the way back", /Quay lại: Board A/.test(st?.trail ?? ""), st?.trail);
  await clickShadow(".trail .back");
  await page.waitForURL(/board-a/, { timeout: 8000 }).catch(() => {});
  h.check("back from the other page", page.url() === A, page.url());

  // ---- hold a string across pages ----
  st = await waitFor((s) => s.strings >= 3, 8000);
  const a2 = await markBox("a2");
  await page.mouse.move(a2.x, a2.y);
  await waitFor((s) => s.pop);
  await clickShadow('.foot [data-act="hold"]');
  st = await waitFor((s) => s.pill);
  h.check("Cầm chỉ: the pill shows the held string", /Beta evidence/.test(st?.pill ?? ""), st?.pill);
  await page.goto(B);
  st = await waitFor((s) => s.pill, 8000);
  h.check("held string follows to another page", /Beta evidence/.test(st?.pill ?? ""), st?.pill);
  await page.evaluate(() => document.querySelector('lh-mark[data-lh="b1"]').scrollIntoView({ block: "center" }));
  await page.waitForTimeout(200);
  const b1 = await markBox("b1");
  await page.mouse.click(b1.x, b1.y);
  st = await waitFor((s) => s.dlg && !s.pill);
  h.check("click a highlight while holding: tied, the chooser opens, the pill goes", /Đã nối/.test(st?.dlg ?? "") && !st.pill, JSON.stringify(st));
  const toolbarOpen = await page.evaluate(() => {
    const bar = document.querySelector("lens-hub-hl-toolbar")?.shadowRoot?.querySelector(".bar");
    return !!bar && !bar.hidden;
  });
  h.check("that click did not open the highlight toolbar", !toolbarOpen);
  await clickShadow('.dlg [data-kind="cause"]');
  await clickShadow('.dlg [data-act="save"]');
  await page.waitForTimeout(300);
  let links = await call("store", "list", { collection: "board.links" });
  const tied = links.find((l) => [l.a.id, l.b.id].sort().join() === "a2,b1");
  h.check("the new string is saved with the chosen kind", tied?.kind === "cause" && tied.dir === true, JSON.stringify(tied));

  // ---- knob drag on the same page ----
  await page.goto(A);
  await waitFor((s) => s.strings >= 3, 8000);
  const a4 = await markBox("a4");
  const a2b = await markBox("a2");
  await page.mouse.move(a2b.x, a2b.y);
  await waitFor((s) => s.knob);
  const kb = await shadowBox(".knob");
  await page.mouse.move(kb.x, kb.y);
  await page.mouse.down();
  await page.mouse.move((kb.x + a4.x) / 2, (kb.y + a4.y) / 2, { steps: 4 });
  await page.mouse.move(a4.x, a4.y, { steps: 4 });
  await page.mouse.up();
  st = await waitFor((s) => s.dlg);
  h.check("drag the knob onto another highlight: tied", /Đã nối/.test(st?.dlg ?? ""), st?.dlg);
  await clickShadow('.dlg [data-act="save"]');
  links = await call("store", "list", { collection: "board.links" });
  h.check("knob string saved", links.some((l) => [l.a.id, l.b.id].sort().join() === "a2,a4"));

  // ---- Nối với… ----
  await page.mouse.move(5, 700);
  await waitFor((s) => !s.pop, 3000);
  const a4now = await markBox("a4");
  await page.mouse.move(a4now.x, a4now.y);
  const popA4 = await waitFor((s) => /^🧵 1 /.test(s.pop ?? ""));
  h.check("hover the knob's target afterwards: its own popup", /^🧵 1 /.test(popA4?.pop ?? ""), popA4?.pop);
  await clickShadow('.foot [data-act="search"]');
  await waitFor((s) => s.dlg);
  await S(`const i = root.querySelector('.dlg [data-field="q"]'); i.value = "gamma"; i.dispatchEvent(new Event("input"));`);
  await page.waitForTimeout(500);
  const found = await S(`return [...root.querySelectorAll(".dlg .res .row")].map((r) => r.innerText);`);
  h.check("Nối với…: search finds a highlight by text", found?.length === 1 && /Gamma footnote/.test(found[0]), JSON.stringify(found));
  await clickShadow(".dlg .res .row");
  st = await waitFor((s) => /Đã nối/.test(s.dlg ?? ""));
  await clickShadow('.dlg [data-act="save"]');
  links = await call("store", "list", { collection: "board.links" });
  h.check("search result tied", links.some((l) => [l.a.id, l.b.id].sort().join() === "a3,a4"), JSON.stringify({ dlg: st?.dlg, links: links.map((l) => [l.a.id, l.b.id].join("-")) }));

  // ---- highlight toolbar button ----
  await page.mouse.move(5, 700);
  await page.waitForTimeout(600);
  const a4c = await markBox("a4");
  await page.mouse.click(a4c.x, a4c.y);
  await page.waitForTimeout(200);
  const hasBtn = await page.evaluate(() => {
    const b = document.querySelector("lens-hub-hl-toolbar")?.shadowRoot?.querySelector('.bar [data-act="thread"]');
    b?.click();
    return !!b;
  });
  st = await waitFor((s) => s.pill);
  h.check("highlight toolbar has the thread button; it holds the string", hasBtn && /Delta remark/.test(st?.pill ?? ""), st?.pill);
  await page.keyboard.press("Escape");
  st = await waitFor((s) => !s.pill, 3000);
  h.check("Esc lets the string go", !st?.pill);

  // ---- modes ----
  await h.setSettings("board", { pageStrings: "hover" });
  await page.mouse.move(5, 700);
  st = await waitFor((s) => s.strings === 0, 4000);
  h.check("mode hover: nothing until a highlight is hovered", st?.strings === 0, JSON.stringify(st));
  const a1b = await markBox("a1");
  await page.mouse.move(a1b.x, a1b.y);
  st = await waitFor((s) => s.hot >= 3);
  h.check("mode hover: hovering shows its strings", st?.hot >= 3, JSON.stringify(st));
  await h.setSettings("board", { pageStrings: "off" });
  await page.mouse.move(5, 700);
  st = await waitFor((s) => s.strings === 0 && s.pins.length === 0, 4000);
  h.check("mode off: no strings, no pins", st?.strings === 0 && st.pins.length === 0, JSON.stringify(st));
  await h.setSettings("board", { pageStrings: "faint" });
  st = await waitFor((s) => s.strings >= 3, 4000);
  h.check("back on", st?.strings >= 3);

  // ---- a string removed elsewhere disappears ----
  const one = links.find((l) => [l.a.id, l.b.id].sort().join() === "a1,a3");
  const before = st.strings;
  await call("board", "removeLink", { id: one.id });
  st = await waitFor((s) => s.strings === before - 1, 4000);
  h.check("removing a string updates the page live", st?.strings === before - 1, JSON.stringify(st));

  await boardPage(h, { page, call, markBox, waitFor, A, clickShadow, S, state });
  await page.close();
  await ext.close();
}

// ---------- the board page ----------
async function boardPage(h, { page, call, markBox, waitFor, A, clickShadow, S, state }) {
  const TINY_PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR4nGP8z8Dwn4GBgYGJAQoAHhsCAd4XEdkAAAAASUVORK5CYII=";
  await call("store", "put", { collection: "vocab.items", record: { id: "ja:推す", lang: "ja", text: "推す", reading: "おす", meaning: "đẩy; ủng hộ", kind: "word", status: "new", tags: [] } });
  await call("store", "put", { collection: "capture.history", record: { id: "cap1", title: "Ảnh chụp báo cáo", url: A, thumb: TINY_PNG, mode: "visible", syncExclude: true } });

  // pin from the web page (highlight toolbar button)
  await page.goto(A);
  await waitFor((s) => s.strings >= 1, 8000);
  await page.mouse.move(5, 700);
  await page.waitForTimeout(600);
  const a1 = await markBox("a1");
  await page.mouse.click(a1.x, a1.y);
  await page.waitForTimeout(200);
  const pinned = await page.evaluate(() => {
    const b = document.querySelector("lens-hub-hl-toolbar")?.shadowRoot?.querySelector('.bar [data-act="pin"]');
    b?.click();
    return !!b;
  });
  await page.waitForTimeout(600);
  const toastText = await S(`return root?.querySelector(".toast")?.innerText ?? null;`);
  h.check("highlight toolbar: pin to the board, toast offers to open it", pinned && /Đã ghim vào bảng/.test(toastText ?? "") && /Mở bảng/.test(toastText), toastText);

  const bp = await h.ctx.newPage();
  await bp.bringToFront();
  await bp.goto(`chrome-extension://${h.extId}/modules/board/board.html`);
  const errors = [];
  bp.on("pageerror", (e) => errors.push(e.message));
  const B = (fn, arg) => bp.evaluate(fn, arg);
  const cards = () => B(() => [...document.querySelectorAll(".card[data-pin]")].map((c) => ({ id: c.dataset.pin, type: c.dataset.type, text: c.innerText.replace(/\s+/g, " ").trim() })));
  const waitB = async (pred, ms = 6000) => {
    const t0 = Date.now();
    let v;
    while (Date.now() - t0 < ms) {
      v = await pred().catch(() => null);
      if (v) return v;
      await bp.waitForTimeout(150);
    }
    return v;
  };
  let cs = await waitB(async () => ((await cards()).length === 1 ? await cards() : null));
  h.check("board page: the pinned highlight is a card", cs?.[0]?.type === "quote" && /Alpha claim/.test(cs[0].text), JSON.stringify(cs));
  const boardTitle = await B(() => document.getElementById("boardSel").selectedOptions[0]?.textContent);
  h.check("board page: a first board was made for us", /Bảng của tôi/.test(boardTitle ?? ""), boardTitle);

  // drawer: search + add
  const addFromDrawer = async (q, type) => {
    if (type != null) await B((t) => document.querySelector(`#types [data-type="${t}"]`).click(), type);
    await B((v) => {
      const i = document.getElementById("q");
      i.value = v;
      i.dispatchEvent(new Event("input"));
    }, q);
    await bp.waitForTimeout(500);
    return B(() => {
      const r = document.querySelector("#results .res:not(.on) .add");
      r?.click();
      return !!r;
    });
  };
  await addFromDrawer("Bravo", "");
  await addFromDrawer("推す", "word");
  await addFromDrawer("", "shot");
  cs = await waitB(async () => ((await cards()).length === 4 ? await cards() : null));
  const types = (cs ?? []).map((c) => c.type).sort().join();
  h.check("drawer adds a highlight, a word and a screenshot", types === "quote,quote,shot,word", JSON.stringify(cs));
  const imgOk = await B(() => !!document.querySelector('.card[data-type="shot"] img')?.complete);
  h.check("screenshot card shows its picture", imgOk);
  const wordCard = cs?.find((c) => c.type === "word");
  h.check("word card: word, reading, meaning", /推す/.test(wordCard?.text ?? "") && /おす/.test(wordCard.text) && /đẩy/.test(wordCard.text), wordCard?.text);
  const strings1 = await B(() => document.querySelectorAll("#strings g.s").length);
  h.check("a string between two cards already tied on the web shows on the board", strings1 === 1, String(strings1));

  // new note (double click), typing saves
  const vpBox = await B(() => {
    const r = document.getElementById("vp").getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  const emptySpot = await B(({ x, y, w, h }) => {
    for (let yy = y + h - 60; yy > y + 40; yy -= 40)
      for (let xx = x + 40; xx < x + w - 40; xx += 40) {
        const el = document.elementFromPoint(xx, yy);
        if (el?.id === "vp" || el?.id === "world") return { x: xx, y: yy };
      }
    return null;
  }, vpBox);
  await bp.mouse.dblclick(emptySpot.x, emptySpot.y);
  const noteId = await waitB(() => B(() => document.querySelector('.card[data-type="note"]')?.dataset.pin ?? null));
  await bp.waitForTimeout(400);
  await bp.keyboard.type("Ai đứng sau con số này?");
  await bp.waitForTimeout(900);
  const notePin = noteId ? await call("store", "get", { collection: "board.pins", id: noteId }) : null;
  h.check("double click: a note; typing is saved", notePin?.text === "Ai đứng sau con số này?", JSON.stringify(notePin));

  // tie: drag the note's pushpin onto the word card
  await bp.keyboard.press("Escape");
  await bp.keyboard.press("f");
  await bp.waitForTimeout(200);
  const center = (sel) => B((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, sel);
  const pp = await center(`.card[data-pin="${noteId}"] .pp`);
  const word = await center('.card[data-type="word"]');
  await bp.mouse.move(pp.x, pp.y);
  await bp.mouse.down();
  await bp.mouse.move((pp.x + word.x) / 2, (pp.y + word.y) / 2, { steps: 5 });
  await bp.mouse.move(word.x, word.y, { steps: 5 });
  await bp.mouse.up();
  const tied = await waitB(async () => ((await B(() => document.querySelectorAll("#strings g.s").length)) === 2 ? true : null));
  h.check("drag a pushpin onto another card: tied", !!tied);
  const insp = await waitB(() => B(() => (document.querySelector('#insp [data-kind="contradict"]') ? document.getElementById("insp").innerText : null)));
  h.check("the new string is selected in the inspector", /Sợi chỉ/.test(insp ?? ""), insp);
  await B(() => document.querySelector('#insp [data-kind="contradict"]').click());
  await bp.waitForTimeout(500);
  let links = await call("store", "list", { collection: "board.links" });
  const noteLink = links.find((l) => l.a.id === noteId || l.b.id === noteId);
  h.check("kind chosen in the inspector is saved", noteLink?.kind === "contradict", JSON.stringify(noteLink));

  // a frame takes its cards along
  const notePos = await call("store", "get", { collection: "board.pins", id: noteId });
  const fr = await call("board", "pin", { boardId: notePos.key, kind: "frame", text: "Nghi vấn", x: notePos.x - 40, y: notePos.y - 40, w: notePos.w + 80, h: notePos.h + 80 });
  await waitB(() => B((id) => !!document.querySelector(`.frame[data-pin="${id}"]`), fr.pin.id));
  const fb = await B((id) => {
    const r = document.querySelector(`.frame[data-pin="${id}"]`).getBoundingClientRect();
    return { x: r.left + 6, y: r.top + r.height - 8 };
  }, fr.pin.id);
  await bp.mouse.move(fb.x, fb.y);
  await bp.mouse.down();
  await bp.mouse.move(fb.x + 60, fb.y + 30, { steps: 6 });
  await bp.mouse.up();
  await bp.waitForTimeout(500);
  const zoom = await B(() => parseFloat(document.getElementById("zoomVal").textContent) / 100);
  const [fr2, note2] = await Promise.all([call("store", "get", { collection: "board.pins", id: fr.pin.id }), call("store", "get", { collection: "board.pins", id: noteId })]);
  const dx = fr2.x - fr.pin.x;
  h.check("drag a frame: it moves with the cards inside", dx > 0 && note2.x - notePos.x === dx && note2.y - notePos.y === fr2.y - fr.pin.y, JSON.stringify({ dx, ndx: note2.x - notePos.x, zoom }));

  // list view
  await B(() => document.querySelector('#views [data-view="list"]').click());
  const list = await waitB(() => B(() => (!document.getElementById("alt").hidden ? document.getElementById("alt").innerText : null)));
  h.check("list view: frames as sections, strings under each card", /Nghi vấn/.test(list ?? "") && /Mâu thuẫn/.test(list) && /Alpha claim/.test(list), list);
  await B(() => document.querySelector('#views [data-view="board"]').click());

  // delete a string with the keyboard
  await B(() => document.querySelector("#strings g.s .hit").dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await bp.waitForTimeout(150);
  await bp.keyboard.press("Delete");
  const gone = await waitB(async () => ((await B(() => document.querySelectorAll("#strings g.s").length)) === 1 ? true : null));
  h.check("Delete removes the selected string", !!gone);

  // source gone: the card keeps its snapshot
  await call("store", "remove", { collection: "capture.history", id: "cap1" });
  const stale = await waitB(() => B(() => document.querySelector('.card[data-type="shot"].stale img') ? true : null));
  h.check("source deleted: the card shows its saved snapshot", !!stale);

  // a note's string on the web page opens the board at that note
  links = await call("store", "list", { collection: "board.links" });
  await call("board", "connect", { a: { c: "highlight.items", id: "a1" }, b: { c: "board.pins", id: noteId }, kind: "link" });
  await page.bringToFront();
  await page.reload();
  const st2 = await waitFor((s) => s.pins.some((p) => /Ai đứng sau/.test(p)), 8000);
  h.check("web page: a string to a board note ends at a ✎ pin", !!st2?.pins.some((p) => /✎/.test(p)), JSON.stringify(st2?.pins));
  const pinIdx = st2?.pins.findIndex((p) => /Ai đứng sau/.test(p)) ?? -1;
  await B(() => document.querySelector(".card.sel")?.classList.remove("sel"));
  await S(`root.querySelectorAll(".pin")[a].click();`, pinIdx);
  const opened = await waitB(() => B((id) => (document.querySelector(`.card.sel[data-pin="${id}"]`) ? true : null), noteId), 8000);
  const boards = h.ctx.pages().filter((p) => p.url().includes("board.html")).length;
  h.check("clicking it shows that note on the open board tab; the web page stays", !!opened && boards === 1 && page.url() === A, JSON.stringify({ boards, url: page.url() }));
  await phase3(h, { page, bp, B, waitB, call, markBox, waitFor, A, S, state });
  h.check("board page: no script errors", errors.length === 0, errors.join(" | "));
  await bp.close();
}

// ---------- suggestions, AI, timeline, export ----------
async function phase3(h, { page, bp, B, waitB, call, markBox, waitFor, A, S, state }) {
  const AI_HITS = [];
  h.route("/aiboard/v1/chat/completions", async (url, req) => {
    AI_HITS.push(await h.body(req));
    return { type: "application/json", body: JSON.stringify({ choices: [{ message: { content: 'Gợi ý:\n[{"n":1,"kind":"support","reason":"cùng chủ đề ngân sách"}]' } }] }) };
  });
  await bp.bringToFront();
  // the board's own suggestions: select the "Alpha claim" card
  const alpha = await B(() => [...document.querySelectorAll('.card[data-type="quote"]')].find((c) => /Alpha claim/.test(c.innerText))?.dataset.pin);
  await B((id) => document.querySelector(`.card[data-pin="${id}"] .tx`).dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 1, clientY: 1 })), alpha);
  await B(() => dispatchEvent(new PointerEvent("pointerup", { bubbles: true })));
  const sug = await waitB(() => B(() => {
    const el = document.querySelector("#insp .sugs");
    return el && !/…/.test(el.innerText) ? el.innerText : null;
  }));
  h.check("board inspector: related suggestions (same board)", /推す/.test(sug ?? "") && /cùng bảng/.test(sug), sug);

  // ✨ AI gợi ý → the mocked endpoint picks candidate 1; "Nối" ties it with the kind it gave
  await h.setSettings("highlight", { aiBaseUrl: h.urlA("/aiboard/v1") });
  await B(() => document.querySelector('#insp [data-act="ai"]').click());
  const aiText = await waitB(() => B(() => (/✨ cùng chủ đề/.test(document.querySelector("#insp .sugs")?.innerText ?? "") ? document.querySelector("#insp .sugs").innerText : null)), 8000);
  h.check("✨ AI gợi ý: the AI's pick and reason are listed", !!aiText && AI_HITS.length === 1 && /Alpha claim/.test(AI_HITS[0] ?? "") && /"role":"user"/.test(AI_HITS[0]), JSON.stringify({ aiText, n: AI_HITS.length, body: String(AI_HITS[0]).slice(0, 400) }));
  const before = (await call("store", "list", { collection: "board.links" })).length;
  await B(() => document.querySelector('#insp .sugs [data-act="tie"]').click());
  const tiedAi = await waitB(async () => {
    const l = await call("store", "list", { collection: "board.links" });
    return l.length === before + 1 ? l.find((x) => x.kind === "support" && (x.a.id === "a1" || x.b.id === "a1") && x.createdAt > Date.now() - 20000) : null;
  });
  h.check("AI pick tied with the kind it suggested", !!tiedAi, JSON.stringify(tiedAi));
  await h.setSettings("highlight", { aiBaseUrl: "https://api.openai.com/v1" });

  // timeline
  await B(() => document.querySelector('#views [data-view="time"]').click());
  const tl = await waitB(() => B(() => (!document.getElementById("alt").hidden ? { heads: document.querySelectorAll("#alt h2").length, rows: document.querySelectorAll("#alt .li").length, text: document.getElementById("alt").innerText } : null)));
  const nCards = await call("store", "list", { collection: "board.pins" }).then((l) => l.filter((p) => p.kind !== "frame").length);
  h.check("timeline: every card under a day heading", tl?.heads >= 1 && tl.rows === nCards, JSON.stringify({ ...tl, text: tl?.text.slice(0, 200), nCards }));
  await B(() => document.querySelector('#views [data-view="board"]').click());

  // export
  const exportAs = async (v) => {
    const [dl] = await Promise.all([
      bp.waitForEvent("download", { timeout: 8000 }),
      B((val) => {
        const s = document.querySelector('[data-act="export"]');
        s.value = val;
        s.dispatchEvent(new Event("change"));
      }, v),
    ]);
    const fs = await import("node:fs");
    return { name: dl.suggestedFilename(), text: fs.readFileSync(await dl.path(), "utf8") };
  };
  // the board has caught up with the last writes (same count twice in a row)
  let nLinks = -1;
  for (let i = 0, prev = -2; i < 20 && nLinks !== prev; i++) {
    prev = nLinks;
    await bp.waitForTimeout(300);
    nLinks = await B(() => document.querySelectorAll("#strings g.s").length);
  }
  const cv = await exportAs("canvas").catch((e) => ({ error: e.message }));
  let canvas = null;
  try {
    canvas = JSON.parse(cv.text);
  } catch {}
  const nItems = await B(() => document.querySelectorAll("[data-pin].card, [data-pin].frame").length);
  h.check(
    "export JSON Canvas: one node per card / frame, one edge per string",
    /\.canvas$/.test(cv.name ?? "") && canvas?.nodes.length === nItems && canvas.edges.length === nLinks && canvas.nodes.some((n) => n.type === "group" && n.label === "Nghi vấn"),
    JSON.stringify({ name: cv.name, nodes: canvas?.nodes.length, edges: canvas?.edges.length, nItems, nLinks, err: cv.error }),
  );
  const mdx = await exportAs("md").catch((e) => ({ error: e.message }));
  h.check("export Markdown: frames as sections, strings under cards", /^# Bảng của tôi/.test(mdx.text ?? "") && /## Nghi vấn/.test(mdx.text) && /Xác nhận/.test(mdx.text), mdx.text?.slice(0, 400) ?? mdx.error);

  // on the web page: rest on a highlight without strings → suggestions (same tag), "Nối hẳn"
  await call("store", "put", { collection: "highlight.items", record: { id: "a5", key: A, url: A, title: "Board A", frame: "", kind: "text", text: "follow up questions", color: "#ffe066", style: "highlight", note: "", tags: ["ngân-sách"] } });
  await call("store", "patch", { collection: "highlight.items", id: "b1", patch: { tags: ["Ngân-sách"] } });
  await page.bringToFront();
  await page.reload();
  await waitFor((s) => s.strings >= 1, 8000);
  await page.waitForFunction(() => !!document.querySelector('lh-mark[data-lh="a5"]'), null, { timeout: 6000 }).catch(() => {});
  await page.mouse.move(5, 700);
  await page.waitForTimeout(500);
  const a5 = await markBox("a5");
  await page.mouse.move(a5.x, a5.y);
  await page.waitForTimeout(250);
  const early = (await state())?.pop;
  const st = await waitFor((s) => s.pop && /Liên quan khác/.test(s.pop), 5000);
  h.check("rest on a highlight without strings: suggestions after a moment", !early && /Chưa có sợi chỉ/.test(st?.pop ?? "") && /Bravo source/.test(st.pop) && /#ngân-sách/i.test(st.pop), JSON.stringify({ early, pop: st?.pop }));
  await S(`root.querySelector('.pop [data-rel="highlight.items|b1"] [data-act="tie"]').click();`);
  const tied = await waitB(async () => {
    const l = await call("store", "list", { collection: "board.links" });
    return l.find((x) => [x.a.id, x.b.id].sort().join() === "a5,b1") ?? null;
  });
  h.check("“Nối hẳn” ties it", !!tied, JSON.stringify(tied));
}
