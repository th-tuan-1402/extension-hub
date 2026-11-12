// Pure helpers for packing records into small key/value stores (chrome.storage.sync, KV clouds):
// gzip + base64, fixed-size chunks, a short content hash, stable bucketing and quota math.
// Works in the service worker, extension pages and Node ≥ 18 (CompressionStream, Blob, Response).

export async function gzip(text) {
  const s = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

export async function gunzip(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(s).text();
}

export function toB64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromB64(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** JSON value → gzip → base64 text. */
export const pack = async (value) => toB64(await gzip(JSON.stringify(value)));
/** Inverse of pack. */
export const unpack = async (text) => JSON.parse(await gunzip(fromB64(text)));

/** Split a string into pieces of at most `size` characters (at least one piece). */
export function chunk(text, size) {
  if (!text.length) return [""];
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out;
}

/** FNV-1a 32-bit as 8 hex chars — cheap change detection, not security. */
export function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Stable bucket 0..n-1 for a record. */
export const bucketOf = (collection, id, n) => parseInt(hash(`${collection}\u0000${id}`), 16) % n;

const enc = new TextEncoder();
export const utf8Bytes = (s) => enc.encode(s).length;

/** Bytes chrome.storage.sync charges for one item: key length + JSON of the value (UTF-8). */
export const itemBytes = (key, value) => utf8Bytes(key) + utf8Bytes(JSON.stringify(value));
