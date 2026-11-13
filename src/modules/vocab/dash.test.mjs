import { test } from "node:test";
import assert from "node:assert/strict";
import { dashData, weekStart, dayStart } from "./dash.js";
import { sightAllowed } from "./collect.js";

const DAY = 864e5;
const now = new Date(2026, 10, 13, 15, 0).getTime(); // Fri 13 Nov 2026, local time

test("weekStart / dayStart: local Monday / midnight", () => {
  assert.equal(new Date(weekStart(now)).getDay(), 1);
  assert.equal(new Date(weekStart(now)).getDate(), 9);
  assert.equal(new Date(dayStart(now)).getHours(), 0);
  assert.equal(weekStart(new Date(2026, 10, 9, 0, 0).getTime()), weekStart(now), "Monday itself");
  assert.equal(new Date(weekStart(new Date(2026, 10, 15).getTime())).getDate(), 9, "Sunday belongs to the week before");
});

test("dashData: totals, last 7 days vs the 7 before, weekly / daily series, tops", () => {
  const items = [
    { id: "a", lang: "en", text: "resilience", status: "new", createdAt: now - 1 * DAY, tags: ["kt"], url: "https://www.economist.com/x" },
    { id: "b", lang: "en", text: "turbulent", status: "learning", createdAt: now - 3 * DAY, tags: ["kt", "news"] },
    { id: "c", lang: "ja", text: "経済", status: "known", createdAt: now - 9 * DAY, url: "https://www3.nhk.or.jp/a" },
    { id: "d", lang: "ja", text: "政策", status: "new", createdAt: now - 200 * DAY },
    { id: "z", lang: "en", text: "gone", status: "new", createdAt: now, deleted: true },
  ];
  const sis = new Map([
    ["a", [{ key: "a", site: "economist.com", at: now - 2 * DAY, count: 1 }, { key: "a", site: "bbc.com", at: now, count: 1 }]],
    ["c", [{ key: "c", site: "www3.nhk.or.jp", at: now - 40 * DAY, count: 1 }, { key: "c", site: "www3.nhk.or.jp", at: now - DAY, count: 3 }]],
    ["x", [{ key: "x", site: "other.com", at: now, count: 9 }]], // not a shown item → ignored
  ]);
  const d = dashData(items, sis, { now });
  assert.equal(d.total, 4);
  assert.deepEqual(d.byStatus, { new: 2, learning: 1, known: 1 });
  assert.deepEqual([d.added7, d.addedPrev7], [2, 1]);
  assert.equal(d.weekly.length, 12);
  assert.equal(d.weekly.at(-1).start, weekStart(now));
  assert.equal(d.weekly.at(-1).n + d.weekly.at(-2).n, 3, "a, b, c within the last two weeks; d too old");
  assert.equal(d.weekly.reduce((s, w) => s + w.n, 0), 3);
  assert.equal(d.daily.length, 30);
  assert.equal(d.daily.at(-1).n, 1);
  assert.equal(d.seen30, 1 + 1 + 3, "older than 30 days and foreign items left out");
  assert.deepEqual(d.langs, [["en", 2], ["ja", 2]]);
  assert.deepEqual(d.tags, [["kt", 2], ["news", 1]]);
  assert.deepEqual(Object.fromEntries(d.sites), { "economist.com": 1, "bbc.com": 1, "www3.nhk.or.jp": 1 }, "a word counts once per site");
  assert.deepEqual(d.topSeen.map((w) => [w.text, w.seen]), [["経済", 4], ["resilience", 2]]);
});

test("dashData: empty notebook", () => {
  const d = dashData([], new Map(), { now });
  assert.equal(d.total, 0);
  assert.equal(d.weekly.every((w) => w.n === 0), true);
  assert.deepEqual([d.langs, d.sites, d.tags, d.topSeen], [[], [], [], []]);
});

test("sightAllowed: scope rules (default) / all / off", () => {
  const rules = [{ id: "r", enabled: true, patterns: ["nhk\\.or\\.jp"], excludes: ["/video/"], flags: "i" }];
  assert.equal(sightAllowed("https://www3.nhk.or.jp/news/1", { rules }), true);
  assert.equal(sightAllowed("https://www3.nhk.or.jp/video/1", { rules }), false, "excluded page");
  assert.equal(sightAllowed("https://github.com/", { rules }), false, "outside the rules");
  assert.equal(sightAllowed("https://github.com/", { rules: [] }), false, "no rule → nothing recorded");
  assert.equal(sightAllowed("https://github.com/", { rules, sightScope: "all" }), true);
  assert.equal(sightAllowed("https://www3.nhk.or.jp/news/1", { rules, recordSightings: false }), false);
  assert.equal(sightAllowed("", { sightScope: "all" }), false);
});
