// Image helpers for the service worker (createImageBitmap + OffscreenCanvas; no DOM).

export async function blobToDataUrl(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = "";
  for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return `data:${blob.type || "application/octet-stream"};base64,${btoa(s)}`;
}

export function dataUrlToBlob(url) {
  const i = url.indexOf(",");
  const meta = url.slice(5, i);
  const body = url.slice(i + 1);
  if (!/;base64$/i.test(meta)) return new Blob([decodeURIComponent(body)], { type: meta.split(";")[0] });
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let j = 0; j < bin.length; j++) out[j] = bin.charCodeAt(j);
  return new Blob([out], { type: meta.split(";")[0] });
}

async function reencode(blob, type, quality) {
  const bmp = await createImageBitmap(blob); // applies the EXIF orientation
  try {
    const c = new OffscreenCanvas(bmp.width, bmp.height);
    c.getContext("2d").drawImage(bmp, 0, 0);
    return await c.convertToBlob({ type, quality });
  } finally {
    bmp.close?.();
  }
}

/** JPEG → re-encoded (EXIF: GPS, camera… dropped). Other formats untouched (GIF keeps its frames). */
export async function stripExif(blob) {
  if (blob.type !== "image/jpeg") return blob;
  try {
    return await reencode(blob, "image/jpeg", 0.92);
  } catch {
    return blob;
  }
}

/** Base64 output: a still image over maxKB becomes WebP when that is smaller. */
export async function compactForDataUrl(blob, maxKB) {
  if (blob.size <= maxKB * 1024 || !/^image\/(png|jpeg|bmp|webp)$/.test(blob.type)) return blob;
  try {
    const webp = await reencode(blob, "image/webp", 0.85);
    return webp.size < blob.size ? webp : blob;
  } catch {
    return blob;
  }
}
