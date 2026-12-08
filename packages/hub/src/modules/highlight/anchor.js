// Pure anchoring over a frame's visible text (W3C Web Annotation style selectors).
//   selector = { exact, prefix, suffix, start, end }   (TextQuote + TextPosition)
// locate(text, selector) tries, in order:
//   position  — text.slice(start, end) === exact
//   quote     — exact occurrences, best by prefix/suffix agreement + closeness to `start`
//   loose     — same, ignoring all whitespace (layout / text-node joins changed)
//   headtail  — long quotes: first and last 32 chars found close together
//   fuzzy     — approximate match (edit distance ≤ 20 % of the quote), semi-global DP
// No DOM here: content.js maps offsets to text nodes (textmodel.js).

export const CONTEXT = 32;
const MAX_CANDIDATES = 2000;
const FUZZY_MAX_QUOTE = 400;
const FUZZY_MAX_CELLS = 40e6;

/** Selector for text[start:end]. */
export function describe(text, start, end) {
  return {
    exact: text.slice(start, end),
    prefix: text.slice(Math.max(0, start - CONTEXT), start),
    suffix: text.slice(end, end + CONTEXT),
    start,
    end,
  };
}

/** Number of equal chars at the end of a and b. */
function tailMatch(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}
/** Number of equal chars at the start of a and b. */
function headMatch(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

function occurrences(hay, needle, limit = MAX_CANDIDATES) {
  const out = [];
  if (!needle) return out;
  for (let i = hay.indexOf(needle); i >= 0 && out.length < limit; i = hay.indexOf(needle, i + 1)) out.push(i);
  return out;
}

/** Score a candidate [s, e) in `text` against the selector's context and expected position. */
function score(text, s, e, sel, expected) {
  const pre = sel.prefix ? tailMatch(text.slice(Math.max(0, s - sel.prefix.length), s), sel.prefix) / sel.prefix.length : 0.5;
  const suf = sel.suffix ? headMatch(text.slice(e, e + sel.suffix.length), sel.suffix) / sel.suffix.length : 0.5;
  const dist = expected == null ? 0 : Math.abs(s - expected) / Math.max(1, text.length);
  return pre + suf - dist * 0.5;
}

/** Whitespace-free view of a string + map from its indices back to the original. */
export function stripWs(s) {
  const map = [];
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (/\s/.test(s[i])) continue;
    map.push(i);
    out += s[i];
  }
  map.push(s.length);
  return { text: out, map };
}

/**
 * Approximate search: best [start, end) in `hay` whose edit distance to `needle` is minimal (≤ maxErr).
 * Sellers' semi-global DP, column by column over the haystack, tracking where each alignment starts.
 */
export function fuzzySearch(hay, needle, maxErr, from = 0, to = hay.length) {
  const m = needle.length;
  if (!m) return null;
  let cost = new Array(m + 1);
  let start = new Array(m + 1);
  let nextCost = new Array(m + 1);
  let nextStart = new Array(m + 1);
  for (let i = 0; i <= m; i++) {
    cost[i] = i;
    start[i] = from;
  }
  let best = null;
  for (let j = from; j < to; j++) {
    const c = hay[j];
    nextCost[0] = 0;
    nextStart[0] = j + 1;
    for (let i = 1; i <= m; i++) {
      const sub = cost[i - 1] + (needle[i - 1] === c ? 0 : 1);
      const del = cost[i] + 1; // char of hay not in needle
      const ins = nextCost[i - 1] + 1; // char of needle missing in hay
      if (sub <= del && sub <= ins) {
        nextCost[i] = sub;
        nextStart[i] = start[i - 1];
      } else if (del <= ins) {
        nextCost[i] = del;
        nextStart[i] = start[i];
      } else {
        nextCost[i] = ins;
        nextStart[i] = nextStart[i - 1];
      }
    }
    if (nextCost[m] <= maxErr && (!best || nextCost[m] < best.errors)) {
      best = { start: nextStart[m], end: j + 1, errors: nextCost[m] };
      if (best.errors === 0) break;
    }
    [cost, nextCost] = [nextCost, cost];
    [start, nextStart] = [nextStart, start];
  }
  return best;
}

function pick(text, cands, len, sel, expected) {
  let best = null;
  for (const s of cands) {
    const sc = score(text, s, s + len, sel, expected);
    if (!best || sc > best.score) best = { start: s, end: s + len, score: sc };
  }
  return best;
}

/**
 * @param {string} text  visible text of the frame
 * @param {{exact:string,prefix?:string,suffix?:string,start?:number,end?:number}} sel
 * @returns {{start:number,end:number,method:string}|null}
 */
export function locate(text, sel) {
  const exact = sel?.exact ?? "";
  if (!exact) return null;
  const { start, end } = sel;

  if (start != null && end != null && text.slice(start, end) === exact) return { start, end, method: "position" };

  const cands = occurrences(text, exact);
  if (cands.length) {
    const b = pick(text, cands, exact.length, sel, start);
    return { start: b.start, end: b.end, method: "quote" };
  }

  // Ignore whitespace: text nodes joined differently, layout reflowed, &nbsp; vs space …
  const T = stripWs(text);
  const E = stripWs(exact).text;
  if (!E) return null;
  const sSel = { prefix: stripWs(sel.prefix ?? "").text, suffix: stripWs(sel.suffix ?? "").text };
  const back = (s, e) => ({ start: T.map[s], end: T.map[e - 1] + 1 });
  const expectedLoose = start == null ? null : approxIndex(T.map, start);

  const loose = occurrences(T.text, E);
  if (loose.length) {
    const b = pick(T.text, loose, E.length, sSel, expectedLoose);
    return { ...back(b.start, b.end), method: "loose" };
  }

  // Long quotes: head and tail found in order, about the right distance apart.
  if (E.length > 2 * CONTEXT) {
    const head = E.slice(0, CONTEXT);
    const tail = E.slice(-CONTEXT);
    let best = null;
    for (const hs of occurrences(T.text, head, 200)) {
      const te = T.text.indexOf(tail, hs + CONTEXT);
      if (te < 0) continue;
      const len = te + CONTEXT - hs;
      if (len < E.length * 0.6 || len > E.length * 1.5) continue;
      const sc = score(T.text, hs, hs + len, sSel, expectedLoose) - Math.abs(len - E.length) / E.length;
      if (!best || sc > best.score) best = { start: hs, end: hs + len, score: sc };
    }
    if (best) return { ...back(best.start, best.end), method: "headtail" };
  }

  // Fuzzy: small edits inside the quote (a typo fixed, a word changed).
  if (E.length <= FUZZY_MAX_QUOTE) {
    const maxErr = Math.max(1, Math.floor(E.length * 0.2));
    let from = 0;
    let to = T.text.length;
    if (T.text.length * E.length > FUZZY_MAX_CELLS) {
      const span = Math.floor(FUZZY_MAX_CELLS / E.length / 2);
      const c = expectedLoose ?? 0;
      from = Math.max(0, c - span);
      to = Math.min(T.text.length, c + span);
    }
    const f = fuzzySearch(T.text, E, maxErr, from, to);
    if (f && f.end > f.start) return { ...back(f.start, f.end), method: "fuzzy", errors: f.errors };
  }
  return null;
}

/** Index in the stripped text closest to original index `i`. */
function approxIndex(map, i) {
  let lo = 0;
  let hi = map.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (map[mid] < i) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}
