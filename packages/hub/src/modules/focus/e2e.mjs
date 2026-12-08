// Focus module E2E: focus page (species, start), site blocking during a focus period (redirect to the
// blocked page, review card, "let me in"), pill on pages, ambient sound mix in the offscreen document,
// period end → grown tree in the garden + blocking off, stop mid-period → withered tree, schedule
// windows, reader view (menu, toolbar, Esc), reading ruler, options tab.
const until = async (fn, ms = 8000, step = 150) => {
  const end = Date.now() + ms;
  let v;
  while (Date.now() < end) {
    v = await fn().catch(() => null);
    if (v) return v;
    await new Promise((r) => setTimeout(r, step));
  }
  return v;
};

const ARTICLE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Rivers of the north – Daily Planet</title></head><body>
<nav id="nav"><a href="/a">Home</a> <a href="/b">World</a> <a href="/c">Sports</a></nav>
<aside id="ads">Buy now! Limited offer! Click here!</aside>
<main><article><h1>Rivers of the north</h1><p class="byline">By Ana Writer</p>
${Array.from({ length: 8 }, (_, i) => `<p id="p${i}">Paragraph ${i + 1}. The river winds through the valley, carrying cold water from the mountains to the sea. Fishermen wait on its banks every morning, and the old bridge creaks under the weight of carts and bicycles. Travellers who stop here remember the light on the water long after they leave.</p>`).join("\n")}
</article></main><footer>© Daily Planet</footer></body></html>`;

export default async function (h) {
  for (const id of ["mazii", "translate", "capture", "highlight", "notes"]) await h.setSettings(id, { enabled: false });
  await h.setSettings("annotate", { autoStart: false });
  await h.setSettings("focus", {
    work: 0.1, // 6 s
    short: 0.05,
    long: 0.05,
    cyclesPerTree: 1,
    autoBreak: true,
    autoWork: false,
    blockList: ["127.0.0.1"],
    waitSeconds: 2,
    allowMinutes: 1,
    sounds: { rain: 0.5 },
    soundWhen: "focus",
    notify: false,
    chime: false,
  });
  h.route("/f-site", `<!doctype html><title>Distracting</title><body><h1 id="d">Distracting site</h1></body>`);
  h.route("/f-work", `<!doctype html><title>Work</title><body style="height:2000px"><p>Working page</p></body>`);
  h.route("/f-article", ARTICLE);

  const ext = await h.ctx.newPage();
  await ext.goto(`chrome-extension://${h.extId}/options.html#about`);
  const call = (mod, method, payload) =>
    ext.evaluate(([mo, m, p]) => chrome.runtime.sendMessage({ hub: "call", mod: mo, method: m, payload: p }).then((r) => (r.error ? { error: r.error } : r.result)), [mod, method, payload]);
  const store = (method, payload) => call("store", method, payload);
  const rules = () => h.sw.evaluate(async () => (await chrome.declarativeNetRequest.getDynamicRules()).length);
  // one due word for the review card on the blocked page
  await store("put", { collection: "vocab.items", record: { id: "en:harbor", lang: "en", text: "harbor", meaning: "bến cảng", status: "learning", kind: "word", forms: [], tags: [] } });
  await store("put", { collection: "review.cards", record: { id: "en:harbor", key: "en", due: Date.now() - 3600000, s: 4, sf: 4, d: 5, st: 2, ss: "review", r: 2, l: 0, sd: 4, ls: 0, lr: Date.now() - 4 * 86400000 } });

  // ---- focus page: species, start ----
  const page = await h.ctx.newPage();
  page.on("dialog", (d) => d.accept());
  await page.goto(`chrome-extension://${h.extId}/modules/focus/focus.html`);
  await page.waitForSelector("[data-species] label");
  const sp = await page.evaluate(() => [...document.querySelectorAll("[data-species] label")].map((l) => l.dataset.species).join(","));
  h.check("focus: page lists 5 tree species", sp === "pine,cherry,maple,bamboo,cactus", sp);
  await page.click('[data-species="cherry"] input');
  await page.waitForFunction(() => document.querySelector(".stage")?.dataset.tree === "cherry");
  await page.click("[data-act=start]");
  const st1 = await until(async () => {
    const r = await call("focus", "info", {});
    return r.state.phase === "work" ? r : null;
  }, 4000);
  h.check("focus: start → focus period with the chosen tree", st1?.state.species === "cherry" && st1.blocking === true, JSON.stringify(st1?.state));
  const ui1 = await until(async () => {
    const r = await page.evaluate(() => ({ phase: document.querySelector("[data-phase]").textContent, clock: document.querySelector("[data-clock]").textContent, pause: !!document.querySelector("[data-act=pause]") }));
    return r.pause ? r : null;
  }, 3000);
  h.check("focus: page shows phase, clock and pause", !!ui1 && /Tập trung/.test(ui1.phase) && /^00:0\d$/.test(ui1.clock), JSON.stringify(ui1));
  h.check("focus: one redirect rule while focusing", (await rules()) === 1);

  // ---- sound ----
  const snd = await until(async () => {
    const r = await call("focus", "soundState", {});
    return r?.playing ? r : null;
  }, 4000);
  h.check("focus: ambient mix plays during the focus period (offscreen)", !!snd && snd.layers.rain === 0.5, JSON.stringify(snd));

  // ---- blocked site + pill on other pages ----
  const web = await h.ctx.newPage();
  await web.goto(h.urlB("/f-site")).catch(() => {});
  await web.waitForURL(/blocked\.html/, { timeout: 5000 }).catch(() => {});
  const blocked = await until(async () => {
    const r = await web.evaluate(() => ({ url: location.href, site: document.querySelector("[data-site]")?.textContent, h1: document.querySelector("h1")?.textContent }));
    return r.site ? r : null;
  }, 5000);
  h.check("focus: a blocked site opens the blocked page (original URL kept)", !!blocked && blocked.url.includes("blocked.html#http://127.0.0.1") && blocked.site === "127.0.0.1", JSON.stringify(blocked));
  const word = await until(async () => web.evaluate(() => document.querySelector("[data-rv-word]")?.textContent ?? null), 5000);
  h.check("focus: blocked page offers a due word to review", word === "harbor", String(word));
  if (word) {
    await web.click("[data-act=rv-show]");
    await web.click("[data-grade='3']");
    const logs = await until(async () => {
      const l = await store("list", { collection: "review.logs" });
      return l.some((x) => x.mode === "blocked") ? l : null;
    }, 4000);
    h.check("focus: rating on the blocked page goes to the review log", !!logs);
  }
  const work = await h.ctx.newPage();
  await work.goto(h.urlA("/f-work"));
  const pill = await until(async () => work.evaluate(() => document.querySelector("lens-hub-focus-pill")?.shadowRoot?.querySelector(".t")?.textContent ?? null), 4000);
  h.check("focus: timer pill on other pages during the session", !!pill && /Tập trung \d\d:\d\d/.test(pill), String(pill));

  // ---- let me in ----
  const allowBtn = await web.waitForSelector("[data-act=allow]:not([disabled])", { timeout: 6000 }).catch(() => null);
  h.check("focus: “vẫn vào” unlocks after the wait", !!allowBtn);
  if (allowBtn) {
    await allowBtn.click();
    await web.waitForURL(/^http:\/\/127\.0\.0\.1:\d+\/f-site/, { timeout: 5000 }).catch(() => {}); // not the blocked page's #fragment
    const t = await web.evaluate(() => document.getElementById("d")?.textContent ?? location.href).catch(() => "");
    h.check("focus: allowed site opens", t === "Distracting site", t);
  }

  // ---- period end: grown tree, blocking + sound off ----
  const tree = await until(async () => {
    const l = await store("list", { collection: "focus.trees" });
    return l.length ? l : null;
  }, 12000);
  h.check("focus: period done → fully grown tree saved", !!tree && tree[0].species === "cherry" && tree[0].grown === 1 && !tree[0].withered, JSON.stringify(tree));
  const off = await until(async () => {
    const r = await call("focus", "info", {});
    return r.state.phase !== "work" && (await rules()) === 0 ? r : null;
  }, 6000);
  h.check("focus: blocking lifted after the focus period", !!off, JSON.stringify(off?.state));
  const snd2 = await until(async () => ((await call("focus", "soundState", {}))?.playing === false ? true : null), 5000);
  h.check("focus: automatic sound stops with the period", snd2 === true);
  const ready = await until(async () => ((await call("focus", "info", {})).state.phase === "ready" ? true : null), 8000);
  h.check("focus: long break ends → waiting for the next period (auto work off)", ready === true);

  // ---- stop mid-period → withered tree ----
  await page.click('[data-species="pine"] input').catch(() => {});
  await page.waitForSelector("[data-act=start]");
  await page.click("[data-act=start]");
  await until(async () => ((await call("focus", "info", {})).state.phase === "work" ? true : null), 4000);
  await page.waitForTimeout(1500);
  await page.waitForSelector("[data-act=stop]");
  await page.click("[data-act=stop]");
  const withered = await until(async () => {
    const l = await store("list", { collection: "focus.trees" });
    return l.find((t) => t.withered) ?? null;
  }, 4000);
  h.check("focus: stopping mid-period withers the tree", !!withered && withered.grown > 0 && withered.grown < 1, JSON.stringify(withered));
  await page.reload();
  const garden = await until(async () => {
    const r = await page.evaluate(() => [...document.querySelectorAll("[data-gtree]")].map((x) => x.dataset.withered).join(","));
    return r.split(",").length === 2 ? r : null;
  }, 5000);
  h.check("focus: garden shows the grown and the withered tree", garden === "true,false" || garden === "false,true", String(garden));
  const kpi = await page.evaluate(() => document.querySelector("[data-kpi=works] b")?.textContent);
  h.check("focus: today's finished periods", kpi === "1", String(kpi));

  // ---- schedule window ----
  await h.sw.evaluate(() => chrome.storage.local.remove("focus:allow"));
  await h.setSettings("focus", { windows: [{ days: [0, 1, 2, 3, 4, 5, 6], from: "00:00", to: "23:59" }] });
  const sched = await until(async () => ((await rules()) === 1 ? true : null), 5000);
  h.check("focus: schedule window blocks outside a session", sched === true);
  const web2 = await h.ctx.newPage();
  await web2.goto(h.urlB("/f-site")).catch(() => {});
  const why = await until(async () => web2.evaluate(() => (location.href.includes("blocked.html") ? document.querySelector("main")?.innerText ?? "" : null)), 5000);
  h.check("focus: blocked page says it is the schedule", !!why && why.includes("theo lịch"), (why ?? "").slice(0, 80));
  await h.setSettings("focus", { windows: [] });
  const unsched = await until(async () => ((await rules()) === 0 ? true : null), 5000);
  h.check("focus: rules removed when the window is gone", unsched === true);

  // ---- reader ----
  const art = await h.ctx.newPage();
  await art.goto(h.urlA("/f-article"));
  await art.waitForTimeout(600);
  const rb = await h.menuButton(art, "focus:reader");
  await rb.asElement()?.click();
  const rd = await until(async () =>
    art.evaluate(() => {
      const r = document.getElementById("lh-reader");
      if (!r) return null;
      return {
        title: r.querySelector(".lhr-title")?.textContent,
        paras: r.querySelectorAll(".lhr-body p").length,
        meta: r.querySelector(".lhr-meta")?.textContent,
        navHidden: getComputedStyle(document.getElementById("nav")).display === "none",
        ads: r.textContent.includes("Buy now"),
      };
    }), 6000);
  h.check("focus: reader shows the article only (title, paragraphs, reading time)", !!rd && /Rivers of the north/.test(rd.title) && rd.paras >= 8 && rd.navHidden && !rd.ads && /phút đọc/.test(rd.meta), JSON.stringify(rd));
  const size0 = await art.evaluate(() => getComputedStyle(document.getElementById("lh-reader")).fontSize);
  await art.click('#lh-reader [data-r="bigger"]');
  const size1 = await art.evaluate(() => getComputedStyle(document.getElementById("lh-reader")).fontSize);
  const savedSize = await until(async () => {
    const s = await h.sw.evaluate(async () => (await chrome.storage.sync.get("m:focus"))["m:focus"]);
    return s?.reader?.size === 20 ? true : null;
  }, 3000);
  h.check("focus: reader A+ enlarges the text and remembers it", size0 === "19px" && size1 === "20px" && savedSize === true, `${size0} → ${size1}`);
  await art.keyboard.press("Escape");
  const closed = await art.evaluate(() => !document.getElementById("lh-reader") && getComputedStyle(document.getElementById("nav")).display !== "none");
  h.check("focus: Esc leaves the reader and restores the page", closed);

  // ---- ruler ----
  const rr = await h.menuButton(art, "focus:ruler");
  await rr.asElement()?.click();
  await art.mouse.move(300, 320);
  await art.waitForTimeout(250);
  const band = await art.evaluate(() => {
    const b = document.querySelector("lens-hub-focus-ruler")?.shadowRoot?.querySelector("[data-ruler-band]");
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { mid: Math.round(r.top + r.height / 2), h: Math.round(r.height) };
  });
  h.check("focus: ruler band follows the pointer", !!band && Math.abs(band.mid - 320) <= 3 && band.h >= 40, JSON.stringify(band));
  await art.keyboard.press("Escape");
  const gone = await art.evaluate(() => !document.querySelector("lens-hub-focus-ruler"));
  h.check("focus: Esc hides the ruler", gone);

  // ---- options tab ----
  await ext.goto(`chrome-extension://${h.extId}/options.html#focus`);
  await ext.waitForSelector("[data-field=blockList]");
  await ext.fill("[data-field=blockList]", "facebook.com\nyoutube.com/shorts\nnot a site");
  await ext.evaluate(() => document.querySelector("[data-field=blockList]").dispatchEvent(new Event("change")));
  const bl = await until(async () => {
    const s = await h.sw.evaluate(async () => (await chrome.storage.sync.get("m:focus"))["m:focus"]);
    return s?.blockList?.length === 2 ? s.blockList : null;
  }, 3000);
  h.check("focus: options save the block list (invalid lines dropped)", JSON.stringify(bl) === '["facebook.com","youtube.com/shorts"]', JSON.stringify(bl));
}
