// In-process mock WebDAV server for the store tests (never a real server).
// Supports OPTIONS, PROPFIND (Depth 0/1), MKCOL, GET (+If-None-Match → 304), PUT (+If-Match /
// If-None-Match: * → 412, ETag), DELETE, Basic auth. Quirk switches to imitate weak servers:
//   etag: false     no ETag headers, If-Match ignored (like many minimal servers)
//   cacheMs: n      GET serves the previous version of a file for n ms after a write and 404s
//                   files younger than n ms (like Alist with storage cache on)
// Use it as a fetch() stand-in (`dav.fetch`) or as a node:http server (`dav.listen(port)`).
import { createServer } from "node:http";

export function fakeDav({ user = "u", pass = "p", etag = true, cacheMs = 0, root = "/" } = {}) {
  const files = new Map(); // path → { body: Buffer, etag, mtime, prev?: { body, at } , born }
  const dirs = new Set(["/"]);
  let acc = "";
  for (const part of root.split("/").filter(Boolean)) dirs.add((acc += "/" + part)); // root + its ancestors
  let n = 0;
  const log = [];
  const norm = (p) => decodeURIComponent(p).replace(/\/+$/, "") || "/";
  const parent = (p) => p.replace(/\/[^/]+$/, "") || "/";
  const auth = "Basic " + Buffer.from(`${user}:${pass}`).toString("base64");

  function propXml(path, isDir, f) {
    const href = isDir ? `${encodeURI(path)}/` : encodeURI(path);
    const props = isDir
      ? `<d:resourcetype><d:collection/></d:resourcetype><d:quota-available-bytes>1073741824</d:quota-available-bytes>`
      : `<d:resourcetype/><d:getcontentlength>${f.body.length}</d:getcontentlength>${etag ? `<d:getetag>${f.etag}</d:getetag>` : ""}<d:getlastmodified>${new Date(f.mtime).toUTCString()}</d:getlastmodified>`;
    return `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  }

  /** ({ method, path, headers (lower-case), body: Buffer }) → { status, headers, body } */
  function handle({ method, path, headers, body }) {
    const p = norm(path);
    log.push(`${method} ${p}`);
    if (headers.authorization !== auth) return { status: 401, headers: { "www-authenticate": 'Basic realm="dav"' } };
    const f = files.get(p);
    const now = Date.now();
    switch (method) {
      case "OPTIONS":
        return { status: 200, headers: { dav: "1, 2", allow: "OPTIONS, GET, PUT, DELETE, PROPFIND, MKCOL" } };
      case "PROPFIND": {
        if (!dirs.has(p) && !f) return { status: 404 };
        let xml = propXml(p, dirs.has(p), f);
        if (dirs.has(p) && headers.depth === "1") {
          for (const d of dirs) if (d !== p && parent(d) === p) xml += propXml(d, true);
          for (const [k, v] of files) if (parent(k) === p) xml += propXml(k, false, v);
        }
        return { status: 207, headers: { "content-type": "application/xml" }, body: `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:">${xml}</d:multistatus>` };
      }
      case "MKCOL":
        if (dirs.has(p) || f) return { status: 405 };
        if (!dirs.has(parent(p))) return { status: 409 };
        dirs.add(p);
        return { status: 201 };
      case "GET": {
        if (dirs.has(p)) return { status: 405 };
        if (!f || (cacheMs && now - f.born < cacheMs)) return { status: 404 };
        const stale = cacheMs && f.prev && now - f.mtime < cacheMs;
        const cur = stale ? f.prev : f;
        if (etag && headers["if-none-match"] && headers["if-none-match"] === cur.etag) return { status: 304, headers: { etag: cur.etag } };
        return { status: 200, headers: { "content-type": "application/octet-stream", ...(etag ? { etag: cur.etag } : {}) }, body: cur.body };
      }
      case "PUT": {
        if (dirs.has(p)) return { status: 405 };
        if (!dirs.has(parent(p))) return { status: 409 };
        if (etag) {
          const im = headers["if-match"];
          if (im && (!f || im !== f.etag)) return { status: 412 };
          if (headers["if-none-match"] === "*" && f) return { status: 412 };
        }
        const tag = `"${++n}-${body.length}"`;
        files.set(p, { body, etag: tag, mtime: now, born: f?.born ?? now, prev: f ? { body: f.body, etag: f.etag } : null });
        return { status: f ? 204 : 201, headers: etag ? { etag: tag } : {} };
      }
      case "DELETE":
        if (dirs.has(p)) {
          for (const k of [...files.keys()]) if (k.startsWith(p + "/")) files.delete(k);
          for (const d of [...dirs]) if (d === p || d.startsWith(p + "/")) dirs.delete(d);
          return { status: 204 };
        }
        if (!f) return { status: 404 };
        files.delete(p);
        return { status: 204 };
      default:
        return { status: 405 };
    }
  }

  const toBuf = (b) => (b == null ? Buffer.alloc(0) : typeof b === "string" ? Buffer.from(b) : Buffer.from(b.buffer ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength) : b));
  const lower = (h = {}) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), String(v)]));

  return {
    files,
    dirs,
    log,
    handle,
    /** fetch() stand-in */
    async fetch(url, init = {}) {
      const u = new URL(url);
      const r = handle({ method: init.method ?? "GET", path: u.pathname, headers: lower(init.headers), body: toBuf(init.body) });
      const nobody = [204, 304].includes(r.status);
      return new Response(nobody ? null : (r.body ?? ""), { status: r.status, headers: r.headers ?? {} });
    },
    /** Start a node:http server → { port, close() } */
    listen(port = 0) {
      const srv = createServer((req, res) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          const r = handle({ method: req.method, path: new URL(req.url, "http://x").pathname, headers: lower(req.headers), body: Buffer.concat(chunks) });
          res.writeHead(r.status, r.headers ?? {});
          res.end(r.body ?? undefined);
        });
      });
      return new Promise((ok) => srv.listen(port, "127.0.0.1", () => ok({ port: srv.address().port, close: () => new Promise((c) => { srv.close(() => c()); srv.closeAllConnections(); }) })));
    },
  };
}
