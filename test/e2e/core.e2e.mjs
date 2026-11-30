// Core: floating menu, single lookup popup (hover + Shift, selection), options shell.
const PAGE = `<!doctype html><meta charset="utf-8"><body style="font-size:24px;padding:40px">
<p id="ja">私は毎日学校で日本語を勉強しています。</p>
<p id="en">The quick brown fox jumps over the lazy dog.</p>
<iframe id="f" srcdoc="<p id='x' style='font-size:24px'>Reading inside a frame works.</p>" style="width:600px;height:160px"></iframe>
</body>`;

/** Center of the n-th character of the first text node in `sel`. */
const charPoint = (frame, sel, n) =>
  frame.evaluate(
    ([s, i]) => {
      const el = document.querySelector(s);
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node = walker.nextNode();
      let k = i;
      while (node && k >= node.data.length) {
        k -= node.data.length;
        node = walker.nextNode();
      }
      // the annotation engine empties the original node; use the copy's visible text instead
      if (!node || !node.data.length) return null;
      const r = document.createRange();
      r.setStart(node, k);
      r.setEnd(node, k + 1);
      const b = r.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    },
    [sel, n],
  );

import { listBundles } from "../../scripts/bundles.mjs";
const until = async (fn, ms = 8000, step = 150) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn().catch(() => null);
    if (v) return v;
    await new Promise((r) => setTimeout(r, step));
  }
  return null;
};

export default async function (h) {
  h.route("/core", PAGE);
  await h.setSettings("annotate", { autoStart: false }); // plain text for exact hit-testing
  // keep the core suite offline: no live provider calls
  for (const id of ["mazii", "translate", "ipa"]) await h.setSettings(id, { enabled: false });
  const pg = await h.ctx.newPage();
  await pg.goto(h.urlA("/core"));
  await pg.waitForTimeout(1200);

  // ---- floating menu ----
  const fab = await pg.evaluate(() => !!document.querySelector("lens-hub-fab")?.shadowRoot?.querySelector(".fab"));
  h.check("core: floating button in top frame", fab);
  // mascot: the pig is drawn and animated; hover → "excited"; fabStyle switches bare / dark
  const pigState = () =>
    pg.evaluate(() => {
      const b = document.querySelector("lens-hub-fab").shadowRoot.querySelector(".fab");
      const svg = b.querySelector("svg.hg");
      const nos = svg?.querySelector(".nos");
      return { pig: !!svg, anim: nos ? getComputedStyle(nos).animationName : "", excited: svg?.classList.contains("excited"), bare: b.classList.contains("bare"), bg: getComputedStyle(b).backgroundColor };
    });
  const p0 = await pigState();
  h.check("core: floating button = animated pig (sniff), no background by default", p0.pig && p0.anim === "hg-nos" && p0.bare && p0.bg === "rgba(0, 0, 0, 0)", JSON.stringify(p0));
  const fb = await pg.evaluate(() => {
    const r = document.querySelector("lens-hub-fab").shadowRoot.querySelector(".fab").getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  await pg.mouse.move(fb.x, fb.y);
  await pg.waitForTimeout(150);
  h.check("core: hovering the pig makes it sniff faster", (await pigState()).excited === true);
  await pg.mouse.move(5, 5);
  await h.setSettings("core", { fabStyle: "dark" });
  await pg.waitForTimeout(400);
  const p1 = await pigState();
  h.check("core: fabStyle dark → pig in the dark round button", !p1.bare && p1.bg !== "rgba(0, 0, 0, 0)", JSON.stringify(p1));
  await h.setSettings("core", { fabStyle: "bare" });

  // round menu: icon buttons on a ring; short labels written, long ones as hover tips
  const lookupBtn = await h.menuButton(pg, "core:lookup");
  const ring = await pg.evaluate(() => {
    const root = document.querySelector("lens-hub-fab").shadowRoot;
    const menu = root.querySelector(".menu");
    const items = [...root.querySelectorAll(".item")].map((it) => ({
      id: it.dataset.id,
      lbl: it.querySelector(".lbl")?.textContent ?? null,
      tip: it.querySelector(".tip")?.textContent ?? null,
    }));
    return { radius: getComputedStyle(menu).borderRadius, items };
  });
  const fur = ring.items.find((i) => i.id === "annotate:toggle");
  h.check(
    "core: round menu with icon items",
    ring.radius === "50%" && ring.items.length >= 3 && fur?.lbl === "Chú thích" && fur?.tip === "Chú thích trên tab này",
    JSON.stringify(ring),
  );
  h.check("core: toggle item reflects state", (await lookupBtn.evaluate((b) => b.getAttribute("aria-checked"))) === "true");
  await pg.keyboard.press("Escape");

  // menu layout: group a module → group button on the ring, its items in the arc; pinning one to the
  // ring takes it out of the group
  await h.setSettings("core", { menu: { "annotate:toggle": "group" } });
  await pg.waitForTimeout(300);
  await h.menuButton(pg, "core:lookup");
  const grouped = await pg.evaluate(() => {
    const root = document.querySelector("lens-hub-fab").shadowRoot;
    return {
      onRing: !!root.querySelector('.menu [data-id="annotate:toggle"]'),
      group: !!root.querySelector('.menu [data-group="annotate"]'),
    };
  });
  const inArc = await (await h.menuButton(pg, "annotate:toggle")).evaluate((b) => !!b?.closest(".sub"));
  await pg.keyboard.press("Escape"); // closes the arc
  const arcClosed = await pg.evaluate(() => document.querySelector("lens-hub-fab").shadowRoot.querySelector(".sub").hidden);
  await pg.keyboard.press("Escape"); // closes the ring
  h.check("core: grouped module → group button + arc", !grouped.onRing && grouped.group && inArc && arcClosed, JSON.stringify({ ...grouped, inArc, arcClosed }));
  await h.setSettings("core", { menu: { "annotate:toggle": "hidden" } });
  await pg.waitForTimeout(300);
  await h.menuButton(pg, "core:lookup");
  const hiddenState = await pg.evaluate(() => {
    const root = document.querySelector("lens-hub-fab").shadowRoot;
    return {
      item: !!root.querySelector('[data-id="annotate:toggle"]'),
      group: !!root.querySelector('[data-group="annotate"]'),
      ring: [...root.querySelectorAll(".menu .item")].map((n) => n.dataset.id),
    };
  });
  await pg.keyboard.press("Escape");
  h.check("core: hidden menu item", !hiddenState.item && !hiddenState.group, JSON.stringify(hiddenState));
  await h.setSettings("core", { menu: {} });
  const catalog = await h.sw.evaluate(async () => (await chrome.storage.local.get("core:menuCatalog"))["core:menuCatalog"]?.map((i) => `${i.module}:${i.id}`));
  h.check("core: menu catalog published for options", catalog?.includes("annotate:toggle") && catalog?.includes("core:options"), String(catalog));

  // a built-in module is always on: an `enabled: false` saved by an older version changes nothing
  await h.setSettings("annotate", { enabled: false });
  await pg.waitForTimeout(300);
  const kept = await (await h.menuButton(pg, "annotate:toggle")).evaluate((b) => b !== null);
  await pg.keyboard.press("Escape");
  await h.setSettings("annotate", { enabled: true });
  h.check("core: a built-in module cannot be switched off (a saved enabled:false is ignored)", kept);
  // a satellite module can: its menu item goes away live
  {
    await h.setSettings("review", { enabled: false });
    const gone = await until(async () => {
      const b = await h.menuButton(pg, "review:open");
      const none = await b.evaluate((x) => x === null);
      await pg.keyboard.press("Escape");
      return none ? true : null;
    }, 5000);
    await h.setSettings("review", { enabled: true });
    h.check("core: a satellite module switched off is hidden from the menu", !!gone);
  }
  const fabInFrame = await (await (await pg.$("#f")).contentFrame()).evaluate(() => !!document.querySelector("lens-hub-fab"));
  h.check("core: no floating button inside iframes", !fabInFrame);

  // ---- hover + Shift on a Japanese word ----
  const p = await charPoint(pg.mainFrame(), "#ja", 5); // 学 of 学校
  await pg.mouse.move(p.x, p.y);
  await pg.keyboard.down("Shift");
  await pg.mouse.move(p.x + 1, p.y);
  await pg.waitForTimeout(1500);
  await pg.keyboard.up("Shift");
  const jaPopup = await h.popupText(pg.mainFrame());
  h.check("core: Shift+hover opens popup with tokenized word", jaPopup?.startsWith("学校") && jaPopup.includes("がっこう"), JSON.stringify(jaPopup?.slice(0, 40)));

  await pg.keyboard.press("Escape");
  h.check("core: Esc closes popup", (await h.popupText(pg.mainFrame())) === null);

  // ---- selection (English) ----
  await pg.evaluate(() => {
    const t = document.querySelector("#en").firstChild;
    const r = document.createRange();
    r.setStart(t, 4);
    r.setEnd(t, 9);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  const q = await charPoint(pg.mainFrame(), "#en", 6);
  await pg.mouse.move(q.x, q.y);
  await pg.mouse.down();
  await pg.evaluate(() => {
    const t = document.querySelector("#en").firstChild;
    const r = document.createRange();
    r.setStart(t, 4);
    r.setEnd(t, 9);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  await pg.mouse.up();
  await pg.waitForTimeout(500);
  const enPopup = await h.popupText(pg.mainFrame());
  h.check("core: selection opens popup", enPopup?.startsWith("quick"), JSON.stringify(enPopup?.slice(0, 40)));
  await pg.keyboard.press("Escape");

  const selectQuick = async (mods = []) => {
    await pg.evaluate(() => getSelection().removeAllRanges());
    await pg.mouse.move(q.x, q.y);
    for (const m of mods) await pg.keyboard.down(m);
    await pg.mouse.down();
    await pg.evaluate(() => {
      const t = document.querySelector("#en").firstChild;
      const r = document.createRange();
      r.setStart(t, 4);
      r.setEnd(t, 9);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    });
    await pg.mouse.up();
    for (const m of mods) await pg.keyboard.up(m);
    await pg.waitForTimeout(600);
  };

  // ---- show / hide parts with the chips (IPA is offline for "quick") ----
  // Needs the ipa module; isolated builds (HUB_MODULES without ipa) skip this step.
  const ipaBuilt = !process.env.HUB_MODULES || process.env.HUB_MODULES.split(",").includes("ipa");
  if (ipaBuilt) {
  await h.setSettings("ipa", { enabled: true, online: false });
  await pg.waitForTimeout(300);
  await selectQuick();
  const chipState = () =>
    pg.evaluate(() => {
      const root = document.querySelector("lens-hub-popup").shadowRoot;
      const chip = root.querySelector('.chip[data-part="ipa:ipa"]');
      const sec = root.querySelector('section[data-mod="ipa"]');
      return { chip: chip?.getAttribute("aria-pressed") ?? null, hidden: sec ? getComputedStyle(sec).display === "none" : null };
    });
  const before = await chipState();
  await pg.evaluate(() => document.querySelector("lens-hub-popup").shadowRoot.querySelector('.chip[data-part="ipa:ipa"]').click());
  await pg.waitForTimeout(300);
  const after = await chipState();
  h.check("core: part chip hides a popup part", before.chip === "true" && !before.hidden && after.chip === "false" && after.hidden, JSON.stringify({ before, after }));
  await pg.keyboard.press("Escape");
  await selectQuick();
  const persisted = await chipState();
  h.check("core: hidden part remembered for the next popup", persisted.chip === "false" && persisted.hidden, JSON.stringify(persisted));
  await pg.keyboard.press("Escape");
  await h.setSettings("core", { hiddenParts: [] });
  await h.setSettings("ipa", { enabled: false });
  } // ipaBuilt

  // ---- selection lookup only with a modifier ----
  await h.setSettings("core", { selectKey: "alt" });
  await pg.waitForTimeout(300);
  await selectQuick();
  const plain = await h.popupText(pg.mainFrame());
  await selectQuick(["Alt"]);
  const withAlt = await h.popupText(pg.mainFrame());
  h.check("core: selectKey=alt needs Alt to open the popup", plain === null && withAlt?.startsWith("quick"), JSON.stringify({ plain, withAlt: withAlt?.slice(0, 20) }));
  await pg.keyboard.press("Escape");
  await h.setSettings("core", { selectKey: "none" });

  // ---- hover inside an iframe: popup lives in that frame ----
  const frame = await (await pg.$("#f")).contentFrame();
  const box = await (await pg.$("#f")).boundingBox();
  const fp = await charPoint(frame, "#x", 2);
  await pg.mouse.move(box.x + fp.x, box.y + fp.y);
  await pg.keyboard.down("Shift");
  await pg.mouse.move(box.x + fp.x + 1, box.y + fp.y);
  await pg.waitForTimeout(800);
  await pg.keyboard.up("Shift");
  const framePopup = await h.popupText(frame);
  h.check("core: Shift+hover inside iframe", framePopup?.startsWith("Reading"), JSON.stringify(framePopup?.slice(0, 40)));

  // ---- options shell: side menu with groups of pages ----
  const opt = await h.ctx.newPage();
  await opt.goto(`chrome-extension://${h.extId}/options.html`);
  await opt.waitForSelector("#nav a");
  const tabs = await opt.$$eval("#nav a", (as) => as.map((a) => a.textContent));
  const groups = await opt.$$eval("#nav .nav-group", (els) => els.map((e) => e.textContent));
  h.check("core: options side menu groups", groups.join("|") === "Tra từ|Trên trang|Học|Dữ liệu|Chung", groups.join(" | "));
  h.check(
    "core: options pages ordered by group",
    tabs[0] === "Cách tra" && tabs.slice(1, 4).join() === "Mazii,Dịch,Phiên âm IPA" && tabs.includes("Chú thích") && tabs.includes("AI tóm tắt") && tabs.at(-2) === "Phím tắt" && tabs.at(-1) === "Giới thiệu",
    tabs.join(" | "),
  );
  await opt.waitForSelector("#panel-lookup:not([hidden]) [data-part]");
  h.check("core: first page = Cách tra (popup parts)", true);
  await opt.goto(`chrome-extension://${h.extId}/options.html#core`);
  await opt.waitForSelector("#panel-lookup:not([hidden])", { timeout: 5000 }).catch(() => {});
  h.check("core: old #core link opens Cách tra", await opt.$eval("#panel-lookup", (e) => !e.hidden));
  await opt.goto(`chrome-extension://${h.extId}/options.html#modules`);
  await opt.waitForSelector("#panel-modules:not([hidden]) .card");
  await opt.waitForTimeout(300);
  const switches = await opt.$$eval("[data-module]", (els) => els.map((e) => e.dataset.module));
  // modules of the satellite bundles keep a switch (installed satellites; in the all-in-one build all of them)
  const satMods = listBundles().flatMap((b) => b.modules);
  h.check(
    "core: page Module lists only the modules of satellite bundles (hub modules are always on)",
    !switches.includes("annotate") && !switches.includes("store") && !switches.includes("notes") && satMods.every((m) => switches.includes(m)) && switches.length === satMods.length,
    switches.join(","),
  );
  const builtInHead = await opt.evaluate(async () => {
    location.hash = "annotate";
    await new Promise((r) => setTimeout(r, 400));
    return !!document.querySelector("#panel-annotate .page-head .switch");
  });
  h.check("core: a built-in module's page has no on/off switch", !builtInHead);
  {
  // the switch in a satellite module page's header = the module switch (synced with page "Module" and the menu)
  await opt.goto(`chrome-extension://${h.extId}/options.html#mazii`);
  await opt.waitForSelector('#panel-mazii .page-head [data-enable="mazii"]');
  const dupBat = await opt.$$eval("#panel-mazii .row .label", (els) => els.filter((e) => e.textContent === "Bật").length);
  h.check("core: module page has its switch in the header (no duplicated 'Bật' row)", dupBat === 0, String(dupBat));
  const swState = () =>
    opt.evaluate(async () => ({
      head: document.querySelector('[data-enable="mazii"]').checked,
      nav: !document.getElementById("tab-mazii").classList.contains("off"),
      list: document.querySelector('[data-module="mazii"]').checked,
      saved: (await chrome.storage.sync.get("m:mazii"))["m:mazii"]?.enabled !== false,
    }));
  const sw0 = await swState();
  await opt.click('[data-enable="mazii"]');
  await opt.waitForTimeout(300);
  const sw1 = await swState();
  const flipped = Object.values(sw1).every((v) => v === !sw0.head);
  h.check("core: header switch toggles the module (saved, menu dimmed, page Module synced)", flipped, JSON.stringify({ sw0, sw1 }));
  await opt.click('[data-enable="mazii"]');
  await opt.waitForTimeout(300);
  } // mazii header switch
  // search: diacritics-insensitive, only matching rows / cards stay, Escape restores
  await opt.goto(`chrome-extension://${h.extId}/options.html#lookup`);
  await opt.waitForSelector("#panel-lookup [data-part]");
  await opt.fill("#q", "bang mau");
  const found = await until(
    () =>
      opt.evaluate(() => {
        const vis = [...document.querySelectorAll(".panel:not([hidden])")].map((p) => p.id);
        return document.body.classList.contains("searching") && vis.includes("panel-highlight") ? { vis, hits: [...document.querySelectorAll("#nav a.s-hit")].map((a) => a.id) } : null;
      }),
    15000,
  );
  h.check("core: search finds 'Bảng màu' (highlight) without diacritics", !!found && found.vis.includes("panel-highlight") && !found.vis.includes("panel-mazii") && found.hits.includes("tab-highlight"), JSON.stringify(found));
  const hiddenRows = await opt.evaluate(() => {
    const card = [...document.querySelectorAll("#panel-highlight .card")].find((c) => c.querySelector("h2")?.textContent === "Sidebar");
    return getComputedStyle(card).display;
  });
  h.check("core: search hides non-matching cards", hiddenRows === "none", hiddenRows);
  await opt.press("#q", "Escape");
  await opt.waitForTimeout(300);
  const back = await opt.evaluate(() => ({ searching: document.body.classList.contains("searching"), vis: [...document.querySelectorAll(".panel:not([hidden])")].map((p) => p.id), hidden: document.querySelectorAll(".s-hide").length }));
  h.check("core: Escape clears the search and shows the current page again", !back.searching && back.vis.join() === "panel-lookup" && back.hidden === 0, JSON.stringify(back));
  // Every page: .segmented controls hide their <input> and style `input:checked + span`, so each input
  // must be inside a <label> and followed by a <span> — otherwise clicks save but nothing changes on screen.
  const badSegmented = [];
  for (const tab of await opt.$$eval("#nav a", (as) => as.map((a) => a.getAttribute("href").slice(1)))) {
    await opt.goto(`chrome-extension://${h.extId}/options.html#${tab}`);
    await opt.waitForTimeout(400);
    const bad = await opt.$$eval(`#panel-${tab} .segmented input`, (inputs) =>
      inputs.filter((i) => i.parentElement.tagName !== "LABEL" || i.nextElementSibling?.tagName !== "SPAN").map((i) => i.type),
    );
    if (bad.length) badSegmented.push(`${tab}: ${bad.join(",")}`);
  }
  h.check("core: segmented controls in every options tab render their state", !badSegmented.length, badSegmented.join(" | "));
  await opt.goto(`chrome-extension://${h.extId}/options.html#shortcuts`);
  await opt.waitForSelector("text=Phím tắt của Chrome");
  h.check("core: shortcuts tab renders", true);
  await opt.close();

  await h.setSettings("annotate", { autoStart: true });
  for (const id of ["mazii", "translate", "ipa"]) await h.setSettings(id, { enabled: true });
  await pg.close();
}
