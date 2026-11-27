// Node only (build, E2E): the extension ID Chrome derives from a manifest `key` (base64 SubjectPublicKeyInfo):
// sha256 of the key bytes, first 32 hex digits, each digit 0–f written as a–p.
import { createHash } from "node:crypto";

export function extIdFromKey(key) {
  const hex = createHash("sha256").update(Buffer.from(key, "base64")).digest("hex").slice(0, 32);
  return [...hex].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
}
