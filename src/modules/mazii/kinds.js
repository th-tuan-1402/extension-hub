// Vietnamese labels for the JMdict-style word-class codes Mazii returns in `means[].kind`
// (e.g. "n", "v1, vt"). Unknown codes are shown as-is.
const VI = {
  n: "danh từ",
  "n-adv": "danh từ làm trạng từ",
  "n-t": "danh từ chỉ thời gian",
  "n-suf": "danh từ làm hậu tố",
  "n-pref": "danh từ làm tiền tố",
  pn: "đại từ",
  pref: "tiền tố",
  suf: "hậu tố",
  num: "số từ",
  ctr: "trợ số từ",
  adj: "tính từ",
  "adj-i": "tính từ đuôi い",
  "adj-ix": "tính từ đuôi い (いい/よい)",
  "adj-na": "tính từ đuôi な",
  "adj-no": "danh từ đi với の",
  "adj-pn": "liên thể từ",
  "adj-t": "tính từ đuôi たる",
  "adj-f": "từ bổ nghĩa đứng trước danh từ",
  adv: "trạng từ",
  "adv-to": "trạng từ đi với と",
  conj: "liên từ",
  int: "thán từ",
  prt: "trợ từ",
  aux: "trợ từ",
  "aux-v": "trợ động từ",
  "aux-adj": "tính từ bổ trợ",
  cop: "hệ từ",
  exp: "cụm từ",
  v1: "động từ nhóm 2",
  "v1-s": "động từ nhóm 2 (đặc biệt)",
  v5: "động từ nhóm 1",
  v5u: "động từ nhóm 1 (う)",
  v5k: "động từ nhóm 1 (く)",
  "v5k-s": "động từ nhóm 1 (行く)",
  v5g: "động từ nhóm 1 (ぐ)",
  v5s: "động từ nhóm 1 (す)",
  v5t: "động từ nhóm 1 (つ)",
  v5n: "động từ nhóm 1 (ぬ)",
  v5b: "động từ nhóm 1 (ぶ)",
  v5m: "động từ nhóm 1 (む)",
  v5r: "động từ nhóm 1 (る)",
  "v5r-i": "động từ nhóm 1 (る, bất quy tắc)",
  "v5u-s": "động từ nhóm 1 (う, đặc biệt)",
  v5aru: "động từ nhóm 1 (〜ある)",
  vk: "động từ 来る",
  vs: "danh từ / động từ đi với する",
  "vs-i": "động từ する",
  "vs-s": "động từ 〜する (đặc biệt)",
  vz: "động từ 〜ずる",
  vi: "tự động từ",
  vt: "tha động từ",
  hon: "tôn kính ngữ",
  hum: "khiêm nhường ngữ",
  pol: "lịch sự",
  col: "khẩu ngữ",
  sl: "tiếng lóng",
  uk: "thường viết bằng kana",
  abbr: "từ viết tắt",
  arch: "từ cổ",
  id: "thành ngữ",
  on_mim: "từ tượng thanh / tượng hình",
  "on-mim": "từ tượng thanh / tượng hình",
  proverb: "tục ngữ",
  "yoji": "thành ngữ 4 chữ",
};

/** "v1, vt" → "động từ nhóm 2, tha động từ" (javi). Other dicts keep the codes. */
export function kindLabel(kind, dict = "javi") {
  const code = String(kind ?? "").trim();
  if (!code) return "";
  if (dict !== "javi") return code;
  return code
    .split(/\s*,\s*/)
    .filter(Boolean)
    .map((c) => VI[c] ?? c)
    .join(", ");
}
