// Review module E2E: home counts (due / new / known skipped), badge, typed answer with one typo
// (suggested Hard), multiple choice wrong answer (Again → card comes back in the session), undo,
// flip card on a new word (vocab status → learning), summary, options tab, menu item.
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

const DAY = 86400000;

export default async function (h) {
  for (const id of ["mazii", "translate", "capture", "highlight", "notes"]) await h.setSettings(id, { enabled: false });
  await h.setSettings("annotate", { autoStart: false });

  const ext = await h.ctx.newPage();
  await ext.goto(`chrome-extension://${h.extId}/options.html#about`);
  const call = (mod, method, payload) =>
    ext.evaluate(([mo, m, p]) => chrome.runtime.sendMessage({ hub: "call", mod: mo, method: m, payload: p }).then((r) => (r.error ? { error: r.error } : r.result)), [mod, method, payload]);
  const store = (method, payload) => call("store", method, payload);

  const now = Date.now();
  const items = [
    { id: "en:pronunciation", lang: "en", text: "pronunciation", meaning: "phát âm", status: "learning", sentence: "Her pronunciation is clear.", firstSeen: now - 9 * DAY },
    { id: "en:cat", lang: "en", text: "cat", meaning: "con mèo", status: "learning", firstSeen: now - 8 * DAY },
    { id: "en:apple", lang: "en", text: "apple", meaning: "quả táo", status: "new", firstSeen: now - 3 * DAY },
    { id: "en:river", lang: "en", text: "river", meaning: "dòng sông", status: "new", firstSeen: now - 2 * DAY },
    { id: "ja:勉強", lang: "ja", text: "勉強", reading: "べんきょう", meaning: "học", status: "new", firstSeen: now - DAY },
    { id: "en:obvious", lang: "en", text: "obvious", meaning: "hiển nhiên", status: "known", firstSeen: now - 20 * DAY },
  ];
  for (const it of items) await store("put", { collection: "vocab.items", record: { kind: "word", forms: [], tags: [], ...it } });
  const card = (id, due, s = 5) => ({ id, key: "en", due, s, sf: s, d: 5, st: 2, ss: "review", r: 2, l: 0, sd: 5, ls: 0, lr: due - 5 * DAY });
  await store("put", { collection: "review.cards", record: card("en:pronunciation", now - 2 * DAY) });
  await store("put", { collection: "review.cards", record: card("en:cat", now - DAY) });

  // ---- counts + badge ----
  const c = await call("review", "counts", {});
  h.check("review: counts (2 due, 3 new, known word without review skipped)", c.due === 2 && c.fresh === 3 && c.total === 6, JSON.stringify(c));
  await call("review", "refreshBadge", {});
  const badge = await h.sw.evaluate(() => chrome.action.getBadgeText({}));
  h.check("review: toolbar badge shows the due count", badge === "2", badge);

  // ---- home ----
  const page = await h.ctx.newPage();
  page.on("pageerror", (e) => console.log("PAGEERR", e.message));
  page.on("console", (m) => m.type() === "error" && console.log("CONSOLE", m.text()));
  await page.goto(`chrome-extension://${h.extIdOf("review")}/modules/review/review.html`);
  await page.waitForSelector("[data-act=start]");
  const home = await page.evaluate(() => ({
    start: document.querySelector("[data-act=start]").textContent,
    due: document.querySelector("[data-tile=due] b").textContent,
    fresh: document.querySelector("[data-tile=new] b").textContent,
    levels: [...document.querySelectorAll(".lrow .lnum")].map((x) => x.textContent).join(","),
  }));
  h.check("review: home shows due / new / levels", home.start.includes("5 thẻ") && home.due === "2" && home.fresh === "3" && home.levels === "4,0,2,0,0", JSON.stringify(home));

  // ---- typed answer, one typo → Hard suggested ----
  await page.selectOption("#mode", "type");
  await page.click("[data-act=start]");
  await page.waitForSelector("[data-mode=type] [data-answer]");
  const prompt = await page.evaluate(() => ({ text: document.querySelector(".card").innerText, word: !!document.querySelector("[data-word]") }));
  h.check("review: typed mode shows the meaning + a blanked sentence, not the word", prompt.text.includes("phát âm") && prompt.text.includes("＿＿＿") && !prompt.word && !prompt.text.includes("pronunciation"), prompt.text.replace(/\s+/g, " ").slice(0, 120));
  await page.fill("[data-answer]", "pronounciation");
  await page.press("[data-answer]", "Enter");
  await page.waitForSelector("[data-verdict]");
  const v1 = await page.evaluate(() => ({ verdict: document.querySelector("[data-verdict]").textContent, sug: document.querySelector(".grade.sug")?.dataset.grade, back: !!document.querySelector("[data-back]"), labels: [...document.querySelectorAll(".grade span")].map((s) => s.textContent) }));
  h.check("review: one typo → counted right, Hard suggested, intervals on the buttons", v1.verdict.includes("Gần đúng") && v1.sug === "2" && v1.back && v1.labels.every(Boolean), JSON.stringify(v1));
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector("[data-progress]")?.textContent.startsWith("2 /"));
  const c1 = await store("get", { collection: "review.cards", id: "en:pronunciation" });
  const logs1 = await store("list", { collection: "review.logs" });
  h.check("review: rating saved (card reps 3, due later, log with mode + grade)", c1?.r === 3 && c1.due > Date.now() + DAY && logs1.length === 1 && logs1[0].g === 2 && logs1[0].mode === "type" && logs1[0].syncExclude === true, JSON.stringify({ r: c1?.r, logs1 }));

  // ---- multiple choice, wrong → Again → comes back ----
  await page.selectOption("#mode", "choice");
  await page.waitForSelector("[data-mode=choice] [data-choice]");
  const opts = await page.evaluate(() => [...document.querySelectorAll("[data-choice]")].map((b) => b.textContent.slice(1)));
  const wrong = opts.findIndex((o) => o !== "con mèo");
  h.check("review: choice mode has 4 distinct meanings incl. the right one", opts.length === 4 && opts.includes("con mèo") && new Set(opts).size === 4, opts.join(" | "));
  await page.keyboard.press(String(wrong + 1));
  await page.waitForSelector(".choice.wrong");
  const v2 = await page.evaluate(() => ({ right: document.querySelector(".choice.right")?.textContent, sug: document.querySelector(".grade.sug")?.dataset.grade }));
  h.check("review: wrong choice marked, right one shown, Again suggested", v2.right?.includes("con mèo") && v2.sug === "1", JSON.stringify(v2));
  await page.keyboard.press("1");
  await page.waitForFunction(() => document.querySelector("[data-progress]")?.textContent === "3 / 6");
  h.check("review: a forgotten card comes back later in the session (5 → 6 cards)", true);

  // ---- undo ----
  await page.keyboard.press("u");
  await page.waitForFunction(() => document.querySelector("[data-progress]")?.textContent === "2 / 5");
  const c2 = await store("get", { collection: "review.cards", id: "en:cat" });
  const logs2 = await store("list", { collection: "review.logs" });
  h.check("review: undo restores the card, the log and the queue", c2?.r === 2 && c2.st === 2 && logs2.length === 1, JSON.stringify({ r: c2?.r, st: c2?.st, logs: logs2.length }));

  // ---- flip cards: the due one, then a new word ----
  await page.selectOption("#mode", "flip");
  await page.waitForSelector("[data-mode=flip] [data-act=reveal]");
  await page.keyboard.press(" ");
  await page.waitForSelector("[data-back]");
  await page.keyboard.press("3");
  await page.waitForFunction(() => document.querySelector("[data-progress]")?.textContent === "3 / 5");
  const fresh = await page.evaluate(() => ({ mode: document.querySelector(".card").dataset.mode, word: document.querySelector("[data-word]")?.textContent }));
  h.check("review: new word shown as a flip card (oldest saved first)", fresh.mode === "flip" && fresh.word === "apple", JSON.stringify(fresh));
  await page.click("[data-act=reveal]");
  await page.click("[data-grade='3']");
  await page.waitForFunction(() => document.querySelector("[data-progress]")?.textContent === "4 / 5");
  const apple = await until(async () => ((await store("get", { collection: "vocab.items", id: "en:apple" }))?.status === "learning" ? true : null), 4000);
  h.check("review: first review of a new word → notebook status Đang học", apple === true);

  // ---- end + summary ----
  await page.click("[data-act=end]");
  await page.waitForSelector("[data-summary]");
  const sum = await page.evaluate(() => ({ words: document.querySelector("[data-tile=words] b").textContent, reviews: document.querySelector("[data-tile=reviews] b").textContent, again: document.querySelector("[data-act=again]")?.textContent ?? "" }));
  h.check("review: summary (3 words, 3 ratings, more left)", sum.words === "3" && sum.reviews === "3" && /Ôn tiếp \(2 thẻ\)/.test(sum.again), JSON.stringify(sum));
  const badge2 = await until(async () => {
    const b = await h.sw.evaluate(() => chrome.action.getBadgeText({}));
    return b === "" ? "empty" : null;
  }, 4000);
  h.check("review: badge cleared once nothing is due", badge2 === "empty");

  // ---- explicit words (#ids) ----
  await page.goto(`chrome-extension://${h.extIdOf("review")}/modules/review/review.html#ids=${encodeURIComponent("en:obvious\nen:river")}`);
  await page.waitForFunction(() => document.querySelector("[data-act=start]")?.textContent.includes("2 từ"));
  await page.click("[data-act=start]");
  await page.waitForSelector("[data-word]");
  const picked = await page.evaluate(() => document.querySelector("[data-word]").textContent);
  h.check("review: “ôn các từ đã chọn” reviews exactly those words (known included)", ["obvious", "river"].includes(picked), picked);

  // ---- options tab ----
  await ext.goto(h.optionsUrl("review"));
  const st = await until(async () => {
    const t = await ext.evaluate(() => document.querySelector("[data-review=status]")?.textContent ?? "");
    return t.includes("đến hạn") ? t : null;
  }, 5000);
  h.check("review: options tab shows notebook / due counts", !!st, st ?? "");
  await ext.fill("[data-field=newPerDay]", "1");
  await ext.press("[data-field=newPerDay]", "Tab");
  const saved = await until(async () => {
    const s = await h.swOf("review").evaluate(async () => (await chrome.storage.sync.get("m:review"))["m:review"]);
    return s?.newPerDay === 1 ? s : null;
  }, 3000);
  h.check("review: options save new words per day", !!saved, JSON.stringify(saved));

  // ---- notebook integration: level chips, "Ôn tập" button, bulk "Ôn ngay", dashboard charts ----
  const nb = await h.ctx.newPage();
  await nb.goto(`chrome-extension://${h.extId}/modules/vocab/notebook.html`);
  await nb.waitForSelector("article.item");
  const nbInfo = await until(async () => {
    const r = await nb.evaluate(() => ({
      chip: document.querySelector('article[data-id="en:pronunciation"] .lvchip')?.textContent ?? "",
      none: !document.querySelector('article[data-id="en:river"] .lvchip'),
      btn: document.getElementById("review").hidden ? null : document.getElementById("review").textContent,
    }));
    return r.chip && r.btn ? r : null;
  }, 5000);
  h.check("review: notebook shows the memory level of reviewed words + an “Ôn tập” button", !!nbInfo && /^Cấp \d · /.test(nbInfo.chip) && nbInfo.none, JSON.stringify(nbInfo));
  await nb.check('input[data-pick="en:river"]');
  await nb.check('input[data-pick="ja:勉強"]');
  const opened1 = h.ctx.waitForEvent("page", { timeout: 5000 }).catch(() => null);
  await nb.click("[data-act=bulk-review]");
  const rp = await opened1;
  await rp?.waitForSelector("[data-act=start]").catch(() => {});
  const rpStart = await rp?.evaluate(() => document.querySelector("[data-act=start]")?.textContent).catch(() => "");
  h.check("review: notebook bulk “Ôn ngay” opens a session of the selected words", !!rp && /Ôn 2 từ đã chọn/.test(rpStart ?? ""), rpStart ?? "no page");
  await rp?.close();
  await nb.click("#v-dash");
  const dash = await until(async () => {
    const r = await nb.evaluate(() => ({
      levels: [...document.querySelectorAll("[data-chart=levels] .hval")].map((x) => x.textContent).join(","),
      reviews: !!document.querySelector("[data-chart=reviews]"),
      due: document.querySelector("[data-kpi=due] .t-value")?.textContent,
    }));
    return r.levels ? r : null;
  }, 5000);
  h.check("review: notebook dashboard has memory levels, reviews per day and a due tile", !!dash && dash.levels.split(",").length === 5 && dash.reviews && dash.due != null, JSON.stringify(dash));
  await nb.close();

  // ---- menu item opens the review page ----
  h.route("/r-page", `<!doctype html><title>r</title><body style="height:2000px"><p>hello</p></body>`);
  const web = await h.ctx.newPage();
  await web.goto(h.urlA("/r-page"));
  await web.waitForTimeout(600);
  const btn = await h.menuButton(web, "review:open");
  const opened = h.ctx.waitForEvent("page", { timeout: 5000 }).catch(() => null);
  await btn.asElement()?.click();
  const np = await opened;
  await np?.waitForLoadState().catch(() => {});
  h.check("review: menu item opens the review page", !!np && np.url().includes("modules/review/review.html"), np?.url() ?? "no page");
}
