// Labelled corpus for the language decision of a block (decideLang without Chrome's detector, i.e. what
// happens for short text or when the detector is off/unsure). Each case: text, lang attribute of the
// closest element ("" = none, "html:en" = only <html lang="en">), the page prior, expected language. Add every misdetection reported from a real page here first, then fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import { decideLang, pagePrior, blockAttr } from "./langdetect.js";

const VI_PAGE =
  "Giá vàng hôm nay tăng mạnh sau khi Ngân hàng Nhà nước công bố chính sách mới. Nhiều nhà đầu tư " +
  "đã chuyển sang mua vàng miếng để giữ tài sản, trong khi thị trường chứng khoán vẫn giao dịch thận trọng.";
const EN_PAGE =
  "Gold prices rose sharply today after the central bank announced a new policy. Many investors moved " +
  "to gold bars to protect their savings, while the stock market traded cautiously, analysts said.";

// [text, attr ("html:xx" = from <html>), page prior, expected] — "xx?" = fallback xx, but Chrome's detector
// must be asked (long text it recognises, e.g. an English paragraph on a Vietnamese page)
const CASES = [
  // Vietnamese with diacritics — whatever the attribute says
  ["Giá vàng hôm nay tăng mạnh sau khi Ngân hàng Nhà nước công bố chính sách mới.", "", null, "vi"],
  ["Giá vàng hôm nay tăng mạnh sau khi Ngân hàng Nhà nước công bố chính sách mới.", "en", null, "vi"],
  ["Mua bán nhà đất", "html:en", null, "vi"],
  ["Liên hệ chúng tôi", "html:en", null, "vi"],
  ["Đăng nhập", "", null, "vi"],
  ["Tin tức", "", null, "vi"],
  // Vietnamese without a Vietnamese-only letter, or without diacritics: needs the page
  ["Giá", "html:en", "vi", "vi"],
  ["Xem thêm", "", "vi", "vi"],
  ["Trang chu", "html:en", "vi", "vi"],
  ["cam on ban rat nhieu", "", "vi", "vi"],
  // English
  ["Gold prices rose sharply today after the central bank announced a new policy.", "", null, "en"],
  ["Gold prices rose sharply today after the central bank announced a new policy.", "html:en", "vi", "vi?"], // English paragraph on a Vietnamese page: fallback vi, Chrome detector → en
  ["Read more", "", null, "en"],
  ["The interview with Nguyễn Văn An was published on Monday by the local newspaper.", "en", null, "en"],
  ["The interview with Nguyễn Văn An was published on Monday by the local newspaper.", "", null, "vi?"], // Chrome's detector → en
  // Other Latin-script languages: their accents are not Vietnamese evidence
  ["Le café est très bon à Paris, même en été.", "fr", null, "fr"],
  ["A informação está disponível em português.", "pt", null, "pt"],
  ["Le café est très bon à Paris, même en été.", "fr", "vi", "fr"],
  // Other scripts are untouched
  ["私は学生です", "html:en", "vi", "ja"],
  ["저는 학생입니다", "", "vi", "ko"],
  ["我是学生", "zh-CN", null, "zh"],
];

test("corpus: block language decisions", () => {
  const wrong = [];
  for (const [text, attr, page, want] of CASES) {
    const root = attr.startsWith("html:");
    const a = blockAttr(attr.replace("html:", ""), root, page);
    const d = decideLang(text, a, { prior: page });
    const ask = want.endsWith("?");
    if (d.lang !== want.replace("?", "") || (ask && !d.detect)) wrong.push(`${JSON.stringify(text)} [lang=${attr || "-"}, page=${page ?? "-"}] → ${d.lang} (${d.why}), expected ${want}`);
  }
  const ok = CASES.length - wrong.length;
  console.log(`language corpus: ${ok}/${CASES.length} correct`);
  assert.deepEqual(wrong, []);
});

test("corpus: page prior", () => {
  assert.equal(pagePrior(VI_PAGE), "vi");
  assert.equal(pagePrior(EN_PAGE), null);
  assert.equal(pagePrior("Xin chào"), undefined); // too little text: decide later
  assert.equal(pagePrior(`${EN_PAGE} Interview with Nguyễn Văn An in Hà Nội.`), null);
});
