import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFilename, formatDate, sanitize, sanitizeDir, DEFAULT_PATTERN } from "./filename.js";

const date = new Date(2026, 10, 12, 9, 5, 7); // 2026-11-12 09:05:07 local

test("default pattern (GoFullPage style)", () => {
  assert.equal(
    buildFilename(DEFAULT_PATTERN, { url: "https://www.example.com/docs/a/b?q=1", date }, "png"),
    "screencapture-www.example.com_docs_a_b-2026-11-12-09_05_07.png",
  );
});

test("all tokens", () => {
  const name = buildFilename("{domain}|{path}|{title}|{mode}|{date:yy.M.d h a}|{date}", { url: "https://ex.org/x/y/", title: "Hello: World?", date, mode: "full" }, "pdf");
  assert.equal(name, "ex.org_x_y_Hello_ World_full_26.11.12 9 AM_2026-11-12-09_05_07.pdf");
});

test("unknown tokens kept, invalid characters replaced", () => {
  assert.equal(buildFilename("a/{nope}<b>", {}, "jpg"), "a_{nope}_b_.jpg");
  assert.equal(sanitize('  a:b*c?"d"  '), "a_b_c_d_");
});

test("split captures get -1 -2 suffixes and a sub-directory", () => {
  assert.equal(buildFilename("shot", {}, "png", { dir: "caps/2026", part: 1, parts: 3 }), "caps/2026/shot-2.png");
  assert.equal(buildFilename("shot", {}, "png", { dir: "../evil\\x:y", part: 0, parts: 1 }), "evil/xy/shot.png");
});

test("empty / long names", () => {
  assert.equal(buildFilename("{title}", { title: "" }, "png"), "screencapture.png");
  assert.equal(buildFilename("x".repeat(400), {}, "png").length, 184);
});

test("formatDate and sanitizeDir", () => {
  assert.equal(formatDate(date, "yyyy-MM-dd HH:mm:ss"), "2026-11-12 09:05:07");
  assert.equal(formatDate(new Date(2026, 0, 1, 13, 0, 0), "hh a"), "01 PM");
  assert.equal(sanitizeDir(" a / b// c "), "a/b/c");
});
