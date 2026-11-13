import { test } from "node:test";
import assert from "node:assert/strict";
import { IDLE, start, pause, resume, advance, stop, growth, leftMs, fmtClock, minutesPerDay, phaseMs } from "./timer.js";
import { parseEntry, parseList, entryRegex, matches, buildRules, inWindow, allowedKeys, originalUrl, RULE_BASE } from "./block.js";
import { partState, treeSvg, SPECIES } from "./tree.js";

const S = { work: 25, short: 5, long: 15, cyclesPerTree: 2, autoBreak: true, autoWork: false };
const T0 = new Date("2026-11-13T09:00:00").getTime();
const MIN = 60000;

test("timer: start → work, pause / resume keep the time left", () => {
  const st = start({ ...IDLE }, S, T0, "cherry");
  assert.equal(st.phase, "work");
  assert.equal(st.species, "cherry");
  assert.equal(st.endsAt, T0 + 25 * MIN);
  assert.ok(st.treeId);
  const p = pause(st, T0 + 10 * MIN);
  assert.equal(leftMs(p, T0 + 20 * MIN), 15 * MIN, "time frozen while paused");
  const r = resume(p, T0 + 30 * MIN);
  assert.equal(r.endsAt, T0 + 45 * MIN);
  assert.equal(start(st, S, T0 + 1000), st, "start while running does nothing");
});

test("timer: work → short break → ready; second work grows the tree and gives a long break", () => {
  let st = start({ ...IDLE }, S, T0, "pine");
  let r = advance(st, S, T0 + 25 * MIN);
  assert.equal(r.state.phase, "short");
  assert.equal(r.state.cycle, 1);
  assert.deepEqual(r.events.map((e) => e.type), ["workDone"]);
  assert.equal(r.events[0].minutes, 25);
  r = advance(r.state, S, T0 + 30 * MIN);
  assert.equal(r.state.phase, "ready");
  assert.equal(r.state.next, "work");
  st = start(r.state, S, T0 + 31 * MIN);
  assert.equal(st.phase, "work");
  assert.equal(st.treeId, r.state.treeId, "same tree continues");
  r = advance(st, S, T0 + 56 * MIN);
  assert.deepEqual(r.events.map((e) => e.type), ["workDone", "treeDone"]);
  assert.equal(r.events[1].minutes, 50);
  assert.equal(r.state.phase, "long");
  assert.equal(r.state.cycle, 0);
  assert.equal(r.state.treeId, null, "next work starts a new tree");
});

test("timer: a worker that slept runs every missed phase (auto work on)", () => {
  const s2 = { ...S, autoWork: true };
  const st = start({ ...IDLE }, s2, T0);
  const r = advance(st, s2, T0 + 64 * MIN); // work 25 + short 5 + work 25 + long 15 → in the long break
  assert.equal(r.state.phase, "long");
  assert.equal(r.events.filter((e) => e.type === "workDone").length, 2);
  assert.equal(r.state.endsAt, T0 + 70 * MIN, "phases chained from their planned ends");
});

test("timer: without auto break the work end waits for the user", () => {
  const st = start({ ...IDLE }, { ...S, autoBreak: false }, T0);
  const r = advance(st, { ...S, autoBreak: false }, T0 + 26 * MIN);
  assert.equal(r.state.phase, "ready");
  assert.equal(r.state.next, "short");
  const b = start(r.state, S, T0 + 27 * MIN);
  assert.equal(b.phase, "short");
});

test("timer: stopping mid-work withers the tree; between periods the tree is kept", () => {
  const st = start({ ...IDLE }, S, T0, "maple");
  const early = stop(st, S, T0 + 30000);
  assert.equal(early.tree, null, "under a minute: nothing to save");
  const mid = stop(st, S, T0 + 10 * MIN);
  assert.equal(mid.tree.withered, true);
  assert.equal(mid.tree.species, "maple");
  assert.ok(Math.abs(mid.tree.grown - 0.2) < 1e-9, "10 of 25 min of the first of 2 periods");
  assert.equal(mid.state.phase, "idle");
  const brk = advance(st, S, T0 + 26 * MIN).state;
  const kept = stop(brk, S, T0 + 27 * MIN);
  assert.equal(kept.tree.withered, false);
  assert.equal(kept.tree.grown, 0.5);
  assert.equal(kept.tree.minutes, 25);
});

test("timer: growth and clock", () => {
  const st = start({ ...IDLE }, S, T0);
  assert.equal(growth(st, S, T0), 0);
  assert.equal(growth(st, S, T0 + 12.5 * MIN), 0.25);
  assert.equal(growth({ ...st, cycle: 1, phase: "short" }, S, T0), 0.5);
  assert.equal(fmtClock(25 * MIN), "25:00");
  assert.equal(fmtClock(61500), "01:02");
  assert.equal(fmtClock(3723000), "1:02:03");
  assert.equal(phaseMs("work", { work: 0 }), 0.05 * MIN, "never zero");
});

test("timer: minutes per day", () => {
  const d = minutesPerDay([{ at: T0, minutes: 25 }, { at: T0 + 3600000, minutes: 25 }, { at: T0 - 86400000, minutes: 15 }, { at: T0 - 30 * 86400000, minutes: 99 }], { now: T0, days: 7 });
  assert.equal(d.length, 7);
  assert.deepEqual(d.at(-1), { day: d.at(-1).day, minutes: 50, works: 2 });
  assert.equal(d.at(-2).minutes, 15);
});

test("block: entries from user text", () => {
  assert.deepEqual(parseEntry("https://www.YouTube.com/shorts/?x=1"), { host: "youtube.com", path: "/shorts", key: "youtube.com/shorts" });
  assert.deepEqual(parseEntry("*.reddit.com"), { host: "reddit.com", path: "", key: "reddit.com" });
  assert.equal(parseEntry("# comment"), null);
  assert.equal(parseEntry("not a site"), null);
  assert.equal(parseEntry("localhost").key, "localhost");
  assert.deepEqual(parseList("facebook.com\nfacebook.com\n x.com , bad").map((e) => e.key), ["facebook.com", "x.com"]);
});

test("block: URL matching (subdomains, path prefix, not look-alikes)", () => {
  const es = parseList(["facebook.com", "youtube.com/shorts", "x.com"]);
  assert.equal(matches("https://www.facebook.com/home", es)?.key, "facebook.com");
  assert.equal(matches("https://m.facebook.com", es)?.key, "facebook.com");
  assert.equal(matches("https://notfacebook.com/", es), null);
  assert.equal(matches("https://facebook.com.evil.io/", es), null);
  assert.equal(matches("https://www.youtube.com/shorts/abc", es)?.key, "youtube.com/shorts");
  assert.equal(matches("https://www.youtube.com/watch?v=1", es), null);
  assert.equal(matches("https://youtube.com/shortsx", es), null);
  assert.equal(matches("http://x.com:8080/i/flow?q", es)?.key, "x.com");
  assert.ok(new RegExp(entryRegex(es[0])).test("https://facebook.com"));
});

test("block: redirect rules, allowances", () => {
  const es = parseList(["facebook.com", "x.com"]);
  const rules = buildRules(es, "chrome-extension://id/modules/focus/blocked.html", allowedKeys({ "x.com": T0 + 60000, "facebook.com": T0 - 1 }, T0));
  assert.equal(rules.length, 1, "x.com allowed for one more minute");
  assert.equal(rules[0].id, RULE_BASE);
  assert.equal(rules[0].action.redirect.regexSubstitution, "chrome-extension://id/modules/focus/blocked.html#\\0");
  assert.deepEqual(rules[0].condition.resourceTypes, ["main_frame"]);
  assert.equal(originalUrl("#https://www.facebook.com/x?y=1"), "https://www.facebook.com/x?y=1");
  assert.equal(originalUrl("#javascript:alert(1)"), "");
});

test("block: schedule windows (days, over midnight)", () => {
  const mon = (h, m = 0) => new Date(2026, 10, 16, h, m); // Monday 16 Nov 2026
  const w = [{ days: [1, 2, 3, 4, 5], from: "09:00", to: "11:30" }];
  assert.equal(inWindow(w, mon(9)), true);
  assert.equal(inWindow(w, mon(11, 30)), false);
  assert.equal(inWindow(w, new Date(2026, 10, 15, 10)), false, "Sunday");
  const night = [{ days: [1], from: "22:00", to: "06:00" }];
  assert.equal(inWindow(night, mon(23)), true);
  assert.equal(inWindow(night, new Date(2026, 10, 17, 5)), true, "Tuesday 05:00 = Monday night");
  assert.equal(inWindow(night, new Date(2026, 10, 17, 23)), false);
  assert.equal(inWindow([], mon(9)), false);
});

test("tree: parts grow in order, sprout fades, markup per species", () => {
  assert.deepEqual(partState(0.2, 0.4, 0.1), { k: 0, o: 0 });
  assert.deepEqual(partState(0.2, 0.4, 0.3), { k: 0.5, o: 1 });
  assert.deepEqual(partState(0.2, 0.4, 0.9), { k: 1, o: 1 });
  assert.equal(partState(0, 0.06, 0.4, 0.22).o, 0, "sprout gone once the tree is up");
  for (const { id } of SPECIES) {
    const svg = treeSvg(id, { seed: 5 });
    assert.ok(svg.startsWith("<svg") && svg.includes(`tree-${id}`), id);
    assert.ok((svg.match(/class="p"/g) ?? []).length >= 4, `${id} has growing parts`);
    assert.equal(treeSvg(id, { seed: 5 }), svg, "deterministic for a seed");
  }
});
