import { test } from "node:test";
import assert from "node:assert/strict";
import {
  safeSegment, safeRoot, assignNames, inline, cell, tagName, colorLabel, region, verify, parsePage,
  planWrite, planDelete, buildPages, MARK_START, MARK_END, HASH_KEY, hash,
} from "./pages.js";

test("safeSegment strips SilverBullet / file-system illegal characters", () => {
  assert.equal(safeSegment('a|b [c] #d ^e $f @g: "h" <i>/j\\k?*'), "a b c d e f g h i j k");
  assert.equal(safeSegment("  ..hidden page.  "), "hidden page");
  assert.equal(safeSegment("Intro to Node.js"), "Intro to Node․js"); // would be a document link
  assert.equal(safeSegment("Version 2.0 notes"), "Version 2.0 notes");
  assert.equal(safeSegment("nul"), "nul_");
  assert.equal(safeSegment("\u0000\u0007"), "");
});

test("safeSegment caps length (by characters, not UTF-16 units)", () => {
  const long = "日本語".repeat(50);
  const s = safeSegment(long, 20);
  assert.equal([...s].length, 20);
  assert.ok(s.endsWith("…"));
});

test("safeRoot keeps nested folders, defaults to LensHub", () => {
  assert.equal(safeRoot("Inbox//Lens|Hub/"), "Inbox/Lens Hub");
  assert.equal(safeRoot(""), "LensHub");
  assert.equal(safeRoot("/../"), "LensHub");
});

test("assignNames: stable, oldest keeps the plain name, case-insensitive collisions", () => {
  const a = assignNames([
    { id: "u2", base: "X/Title", createdAt: 20 },
    { id: "u1", base: "X/title", createdAt: 10 },
    { id: "u3", base: "X/Other", createdAt: 5 },
  ]);
  assert.equal(a.get("u1"), "X/title");
  assert.match(a.get("u2"), /^X\/Title \([0-9a-f]{6}\)$/);
  assert.equal(a.get("u3"), "X/Other");
  const b = assignNames([{ id: "u1", base: "X/title", createdAt: 10 }, { id: "u2", base: "X/Title", createdAt: 20 }]);
  assert.equal(b.get("u2"), a.get("u2"));
});

test("inline / cell escaping: links, Lua directives, hashtags, HTML, pipes", () => {
  assert.equal(inline("a\n b"), "a b");
  assert.equal(inline("see [[Page]]"), "see [​[Page]]");
  assert.equal(inline("${1+1}"), "$​{1+1}");
  assert.equal(inline("#tag and C# and # x"), "\\#tag and C# and # x");
  assert.equal(inline("<script>"), "&lt;script>");
  assert.equal(cell("a | b"), "a \\| b");
});

test("tagName makes hashtag-safe tags", () => {
  assert.equal(tagName("#machine learning"), "machine_learning");
  assert.equal(tagName("a.b,c"), "a_b_c");
  assert.equal(tagName("2024"), "t2024");
  assert.equal(tagName("ngữ pháp", "lh/"), "lh/ngữ_pháp");
  assert.equal(tagName("  "), "");
});

test("colorLabel names the default palette", () => {
  const names = ["#ffe066", "#a6f4a6", "#9fd3ff", "#ffb3d9", "#ffc285", "#d0b3ff"].map((c) => colorLabel(c).name);
  assert.deepEqual(names, ["vàng", "xanh lá", "xanh dương", "hồng", "cam", "tím"]);
  assert.equal(colorLabel("#eee").name, "trắng");
  assert.equal(colorLabel("yellow").name, "màu");
});

test("region is sealed; any edit inside breaks the seal", () => {
  const r = region({ tags: ["lenshub"], fields: [["url", "https://x/a"]], body: "# Hi\n\ntext" });
  assert.ok(r.startsWith("---\ntags:\n- lenshub\nurl: \"https://x/a\"\n"));
  assert.match(r, new RegExp(`${HASH_KEY}: [0-9a-f]{14}\\n---\\n${MARK_START}\\n# Hi`));
  assert.ok(r.endsWith(MARK_END));
  assert.ok(verify(r));
  assert.ok(!verify(r.replace("text", "text!")));
  assert.ok(!verify(r.replace("- lenshub", "- lenshub\n- mine")));
});

test("parsePage splits frontmatter / before / section / after; CRLF tolerated", () => {
  const r = region({ body: "body" });
  const p = parsePage(`${r}\n\nmy notes\n`.replace(/\n/g, "\r\n"));
  assert.ok(p.ours && !p.broken);
  assert.equal(p.before, "");
  assert.equal(p.after, "\n\nmy notes\n");
  assert.ok(verify(`${p.fm}\n${p.section}`));
  assert.ok(parsePage("no frontmatter").broken);
  assert.equal(parsePage("---\ntitle: x\n---\nhello").ours, false);
  assert.ok(parsePage(`${r}\n${MARK_END}`).broken); // repeated marker
});

test("planWrite: create, same, update keeps user text, conflicts", () => {
  const v1 = region({ fields: [["n", 1]], body: "one" });
  const v2 = region({ fields: [["n", 2]], body: "two" });
  assert.deepEqual(planWrite(null, v1), { action: "create", text: v1 + "\n" });
  assert.equal(planWrite(v1 + "\n", v1).action, "same");

  // user wrote above and below the hub section → kept verbatim
  const withMine = v1.replace(MARK_START, `my intro\n\n${MARK_START}`) + "\n\n## Mine\nkeep me\n";
  const up = planWrite(withMine, v2);
  assert.equal(up.action, "update");
  assert.ok(up.text.includes("my intro\n\n" + MARK_START) && up.text.includes("two") && up.text.endsWith("## Mine\nkeep me\n"));
  assert.ok(!up.text.includes("one"));
  assert.equal(planWrite(up.text, v2).action, "same");

  // edited inside the hub region
  const edited = v1.replace("one", "one (sửa)");
  assert.deepEqual(planWrite(edited, v2), { action: "conflict", reason: "edited" });
  const forced = planWrite(edited + "\nafter\n", v2, { force: true });
  assert.equal(forced.action, "update");
  assert.ok(forced.text.includes("two") && forced.text.endsWith("after\n"));

  // somebody else's page
  assert.deepEqual(planWrite("# My own page\n", v2), { action: "conflict", reason: "foreign" });
  assert.deepEqual(planWrite("---\ntags: x\n---\nhi", v2, { force: true }), { action: "conflict", reason: "foreign" });

  // markers removed by the user
  const noMarks = v1.replace(MARK_START + "\n", "").replace("\n" + MARK_END, "");
  assert.deepEqual(planWrite(noMarks, v2), { action: "conflict", reason: "markers" });
  const restored = planWrite(noMarks, v2, { force: true });
  assert.ok(restored.text.startsWith(v2) && restored.text.includes("one"));
});

test("planDelete only deletes untouched pages of ours", () => {
  const v = region({ body: "x" });
  assert.equal(planDelete(null).action, "gone");
  assert.equal(planDelete(v + "\n").action, "delete");
  assert.deepEqual(planDelete(v.replace("x", "y")), { action: "keep", reason: "edited" });
  assert.deepEqual(planDelete(v + "\nmine\n"), { action: "keep", reason: "user-text" });
  assert.deepEqual(planDelete("hello"), { action: "keep", reason: "foreign" });
});

// ---------------- rendering ----------------

const HL = {
  pages: [
    { id: "https://ex.com/a", key: "https://ex.com/a", url: "https://www.ex.com/a?x=1", title: "Bài [A] | test", site: "ex.com", bookmarked: true, tags: ["đọc sau"], note: "ghi chú trang", summary: { kind: "page", text: "Tóm tắt\n- ý 1", model: "m" }, createdAt: 1000 },
    { id: "https://other.org/x", key: "https://other.org/x", url: "https://other.org/x", title: "", site: "other.org", bookmarked: true, tags: [], note: "", createdAt: 2000 },
    { id: "https://empty.org/", key: "https://empty.org/", url: "https://empty.org/", title: "Nothing", bookmarked: false, tags: [], note: "" },
  ],
  items: [
    { id: "h2", key: "https://ex.com/a", text: "second #hash", color: "#a6f4a6", start: 50, tags: ["key point"], note: "", createdAt: Date.UTC(2026, 10, 2) },
    { id: "h1", key: "https://ex.com/a", text: "first line\nsecond line", color: "#ffe066", start: 10, tags: [], note: "my note", style: "underline", createdAt: Date.UTC(2026, 10, 1) },
    { id: "h3", key: "https://stub.net/p/q", url: "https://stub.net/p/q", title: "Stub page", text: "orphan quote", color: "#9fd3ff", createdAt: 3000 },
  ],
};

test("highlight pages: names, frontmatter, quotes with color label, note, tags; index by site", () => {
  const pages = buildPages(HL, { root: "LensHub", vocab: false });
  const byPath = Object.fromEntries(pages.map((p) => [p.path, p.text]));
  assert.deepEqual(Object.keys(byPath).sort((a, b) => Number(a > b) - Number(a < b)), [
    "LensHub",
    "LensHub/Highlights",
    "LensHub/Highlights/ex.com/Bài A test",
    "LensHub/Highlights/other.org/x",
    "LensHub/Highlights/stub.net/Stub page",
  ]);
  const a = byPath["LensHub/Highlights/ex.com/Bài A test"];
  assert.ok(verify(a));
  assert.match(a, /^---\ntags:\n- lenshub\/highlight\n- đọc_sau\nurl: "https:\/\/www\.ex\.com\/a\?x=1"\nsite: "ex\.com"\nbookmarked: true\nhighlights: 2\n/);
  assert.ok(a.includes("# [Bài (A) / test](https://www.ex.com/a?x=1)"));
  assert.ok(a.includes("[[LensHub/Highlights|Highlights]] · ex.com · ★ đã lưu · 2 highlight"));
  assert.ok(a.includes("## Ghi chú trang\n\nghi chú trang"));
  assert.ok(a.includes("## Tóm tắt AI (trang)\n\nTóm tắt\n- ý 1"));
  // reading order (start), quote lines, color + style + date, note
  assert.ok(a.indexOf("> first line\n> second line") < a.indexOf("> second \\#hash"));
  assert.ok(a.includes("🟨 vàng · gạch chân · 2026-11-01\n\n**Ghi chú:** my note"));
  assert.ok(a.includes("🟩 xanh lá · #key_point · 2026-11-02"));
  // bookmarked page without highlights, title from URL path; empty page skipped; stub page from items
  assert.ok(byPath["LensHub/Highlights/other.org/x"].includes("0 highlight"));
  const idx = byPath["LensHub/Highlights"];
  assert.ok(idx.includes("3 trang · 3 highlight"));
  assert.ok(idx.indexOf("## ex.com (1)") < idx.indexOf("## other.org (1)"));
  assert.ok(idx.includes("- [[LensHub/Highlights/ex.com/Bài A test|Bài (A) / test]] — 2 highlight · ★ · #đọc_sau"));
  assert.ok(byPath.LensHub.includes("[[LensHub/Highlights|Highlights]] — 3 trang"));
});

test("rendering is deterministic (same data → same text → incremental skip works)", () => {
  const a = buildPages(HL, { root: "R" });
  const b = buildPages(JSON.parse(JSON.stringify(HL)), { root: "R" });
  assert.deepEqual(a.map((p) => hash(p.text)), b.map((p) => hash(p.text)));
});

const VOCAB = {
  vocab: [
    { id: "ja:食べる", lang: "ja", text: "食べる", reading: "たべる", hanviet: "THỰC", meaning: "ăn", status: "learning", tags: ["N5", "động từ"], rules: ["r1"], url: "https://nhk.or.jp/a", sentence: "ご飯を食べる。", firstSeen: 2 },
    { id: "en:serendipity", lang: "en", text: "serendipity", ipa: "/ˌserənˈdɪpəti/", meaning: "tình cờ | may mắn", status: "new", tags: ["N5"], firstSeen: 3, note: "hay" },
    { id: "en:ok", lang: "en", text: "ok", status: "known", tags: [], firstSeen: 1 },
    { id: "gone", lang: "en", text: "gone", status: "new", deleted: true },
  ],
  sightings: [{ key: "en:serendipity", url: "https://blog.example/post", sentence: "What serendipity!", at: 5 }],
  rules: [{ id: "r1", name: "NHK Easy" }],
};

test("vocab pages: status / tag / rule tables and index", () => {
  const pages = buildPages(VOCAB, { root: "LensHub", highlights: false });
  const byPath = Object.fromEntries(pages.map((p) => [p.path, p.text]));
  assert.deepEqual(Object.keys(byPath).sort((a, b) => Number(a > b) - Number(a < b)), [
    "LensHub",
    "LensHub/Sổ từ",
    "LensHub/Sổ từ/Mới",
    "LensHub/Sổ từ/quy tắc/NHK Easy",
    "LensHub/Sổ từ/thẻ/N5",
    "LensHub/Sổ từ/thẻ/động từ",
    "LensHub/Sổ từ/Đang học",
    "LensHub/Sổ từ/Đã thuộc",
  ]);
  const learning = byPath["LensHub/Sổ từ/Đang học"];
  assert.ok(learning.includes("## Tiếng Nhật (1)"));
  assert.ok(learning.includes("| Từ | Cách đọc / IPA | Hán Việt | Nghĩa | Câu | Nguồn |"));
  assert.ok(learning.includes("| **食べる** | たべる | THỰC | ăn | ご飯を食べる。 | [nhk.or.jp](https://nhk.or.jp/a) |"));
  const fresh = byPath["LensHub/Sổ từ/Mới"];
  // sightings fill sentence / source; pipes escaped; note in italics; no Hán Việt column for English
  assert.ok(fresh.includes("| Từ | IPA | Nghĩa | Câu | Nguồn |"));
  assert.ok(fresh.includes("| **serendipity** | /ˌserənˈdɪpəti/ | tình cờ \\| may mắn — _hay_ | What serendipity! | [blog.example](https://blog.example/post) |"));
  const n5 = byPath["LensHub/Sổ từ/thẻ/N5"];
  assert.ok(n5.includes("Trạng thái") && n5.includes("Đang học |") && n5.includes("Mới |"));
  assert.ok(n5.indexOf("Tiếng Nhật") < n5.indexOf("Tiếng Anh"));
  const idx = byPath["LensHub/Sổ từ"];
  assert.ok(idx.includes("**3** từ"));
  assert.ok(idx.includes("- [[LensHub/Sổ từ/Mới|Mới]] — 1"));
  assert.ok(idx.includes("- [[LensHub/Sổ từ/thẻ/N5|N5]] — 2"));
  assert.ok(idx.includes("- [[LensHub/Sổ từ/quy tắc/NHK Easy|NHK Easy]] — 1"));
  assert.ok(!Object.values(byPath).some((t) => t.includes("gone")));
  for (const t of Object.values(byPath)) assert.ok(verify(t));
});

test("nothing to export → no pages", () => {
  assert.deepEqual(buildPages({ items: [], pages: [], vocab: [] }, {}), []);
});
