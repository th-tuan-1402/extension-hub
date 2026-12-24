// The home screen's box: one field for a page address or a text to read.

/** What the user typed or pasted: an address → the page, anything else → the text itself. */
export function parseInput(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  if (/^https?:\/\/\S+$/i.test(s)) return { url: s };
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(s)) return { url: `https://${s}` };
  return { text: s };
}
