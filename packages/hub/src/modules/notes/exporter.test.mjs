import { test } from "node:test";
import assert from "node:assert/strict";
import { runExport } from "./exporter.js";
import { region, MARK_END } from "./pages.js";
import { makeClient, SbError } from "./sb.js";

/** In-memory SilverBullet: files { "path.md": text } + a log of writes / deletes. */
function fakeSb(files = {}) {
  const log = [];
  return {
    files,
    log,
    async list() {
      return Object.keys(files).map((name) => ({ name, lastModified: 0, size: files[name].length }));
    },
    async read(p) {
      return files[p] ?? null;
    },
    async write(p, t) {
      log.push(`PUT ${p}`);
      files[p] = t;
    },
    async remove(p) {
      log.push(`DELETE ${p}`);
      delete files[p];
    },
  };
}

const page = (path, body) => ({ path, text: region({ body }) });

test("first run creates every page; second run is fully incremental (no requests)", async () => {
  const sb = fakeSb();
  const pages = [page("R", "root"), page("R/a", "A"), page("R/b", "B")];
  const one = await runExport(sb, pages, {}, { root: "R" });
  assert.equal(one.result.counts.created, 3);
  assert.deepEqual(Object.keys(sb.files).sort((a, b) => Number(a > b) - Number(a < b)), ["R.md", "R/a.md", "R/b.md"]);
  sb.log.length = 0;
  let reads = 0;
  const read = sb.read;
  sb.read = (p) => (reads++, read(p));
  const two = await runExport(sb, pages, one.state, { root: "R" });
  assert.equal(two.result.counts.unchanged, 3);
  assert.equal(two.result.counts.written, 0);
  assert.equal(reads, 0);
  assert.deepEqual(sb.log, []);
});

test("only changed pages are rewritten", async () => {
  const sb = fakeSb();
  const v1 = [page("R", "root"), page("R/a", "A"), page("R/b", "B")];
  const { state } = await runExport(sb, v1, {}, { root: "R" });
  sb.log.length = 0;
  const v2 = [page("R", "root"), page("R/a", "A2"), page("R/b", "B")];
  const r = await runExport(sb, v2, state, { root: "R" });
  assert.deepEqual(sb.log, ["PUT R/a.md"]);
  assert.deepEqual(r.result.written, ["R/a"]);
  assert.equal(r.result.counts.unchanged, 2);
});

test("a page edited on SilverBullet is not overwritten and is reported; force overwrites", async () => {
  const sb = fakeSb();
  const { state } = await runExport(sb, [page("R/a", "A")], {}, { root: "R" });
  sb.files["R/a.md"] = sb.files["R/a.md"].replace("A", "A — sửa tay");
  sb.log.length = 0;
  const r = await runExport(sb, [page("R/a", "A2")], state, { root: "R" });
  assert.deepEqual(sb.log, []);
  assert.equal(r.result.conflicts[0].path, "R/a");
  assert.equal(r.result.conflicts[0].reason, "edited");
  assert.ok(sb.files["R/a.md"].includes("sửa tay"));
  // still reported on the next run
  const again = await runExport(sb, [page("R/a", "A2")], r.state, { root: "R" });
  assert.equal(again.result.counts.conflicts, 1);
  const forced = await runExport(sb, [page("R/a", "A2")], again.state, { root: "R", force: ["R/a"] });
  assert.equal(forced.result.counts.written, 1);
  assert.ok(sb.files["R/a.md"].includes("A2") && !sb.files["R/a.md"].includes("sửa tay"));
});

test("text added outside the markers survives updates", async () => {
  const sb = fakeSb();
  const { state } = await runExport(sb, [page("R/a", "A")], {}, { root: "R" });
  sb.files["R/a.md"] = sb.files["R/a.md"].replace(MARK_END, `${MARK_END}\n\n## Suy nghĩ của tôi\nabc`);
  await runExport(sb, [page("R/a", "A2")], state, { root: "R" });
  assert.ok(sb.files["R/a.md"].includes("A2"));
  assert.ok(sb.files["R/a.md"].endsWith("## Suy nghĩ của tôi\nabc\n"));
});

test("an existing page not written by the hub is never touched", async () => {
  const sb = fakeSb({ "R/a.md": "# my page\n" });
  const r = await runExport(sb, [page("R/a", "A")], {}, { root: "R", force: ["R/a"] });
  assert.equal(sb.files["R/a.md"], "# my page\n");
  assert.equal(r.result.conflicts[0].reason, "foreign");
});

test("orphans: deleted when untouched, kept + reported when edited; full run finds strays, ignores foreign", async () => {
  const sb = fakeSb({ "R/foreign.md": "user page", "Other/x.md": region({ body: "not under root" }) });
  const { state } = await runExport(sb, [page("R/a", "A"), page("R/b", "B"), page("R/c", "C")], {}, { root: "R" });
  sb.files["R/b.md"] += "\nmy line\n";
  const r = await runExport(sb, [page("R/a", "A")], state, { root: "R" });
  assert.deepEqual(r.result.deleted, ["R/c"]);
  assert.deepEqual(r.result.kept.map((k) => [k.path, k.reason]), [["R/b", "user-text"]]);
  assert.ok(!("R/c.md" in sb.files) && "R/b.md" in sb.files);
  // stray page of ours that the state does not know (e.g. written by another device)
  sb.files["R/stray.md"] = region({ body: "S" }) + "\n";
  const full = await runExport(sb, [page("R/a", "A")], r.state, { root: "R", full: true });
  assert.deepEqual(full.result.deleted, ["R/stray"]);
  assert.deepEqual(full.result.kept.map((k) => k.path), ["R/b"]);
  assert.ok("R/foreign.md" in sb.files && "Other/x.md" in sb.files);
  // deleteOrphans off
  sb.files["R/z.md"] = region({ body: "Z" }) + "\n";
  const off = await runExport(sb, [page("R/a", "A")], full.state, { root: "R", full: true, deleteOrphans: false });
  assert.deepEqual(off.result.kept.find((k) => k.path === "R/z").reason, "disabled");
  assert.ok("R/z.md" in sb.files);
});

test("switching a data type off keeps its pages (not orphans)", async () => {
  const sb = fakeSb();
  const { state } = await runExport(sb, [page("R", "root"), page("R/Highlights", "H"), page("R/Highlights/x/y", "Y"), page("R/Sổ từ", "V")], {}, { root: "R" });
  const r = await runExport(sb, [page("R", "root2"), page("R/Sổ từ", "V")], state, { root: "R", protect: ["R/Highlights"], full: true });
  assert.deepEqual(r.result.deleted, []);
  assert.deepEqual(r.result.kept, []);
  assert.ok("R/Highlights/x/y.md" in sb.files && "R/Highlights" in r.state);
});

test("auth error aborts the run with one clear error", async () => {
  const sb = fakeSb();
  sb.read = async () => {
    throw new SbError("Sai hoặc thiếu token (HTTP 401)", "auth");
  };
  await assert.rejects(runExport(sb, [page("R/a", "A")], {}, { root: "R" }), /token/);
});

test("per-page HTTP errors are collected, the rest still exported", async () => {
  const sb = fakeSb();
  const write = sb.write;
  sb.write = async (p, t) => {
    if (p === "R/b.md") throw new SbError("PUT R/b.md → HTTP 500");
    return write(p, t);
  };
  const r = await runExport(sb, [page("R/a", "A"), page("R/b", "B")], {}, { root: "R" });
  assert.equal(r.result.counts.errors, 1);
  assert.equal(r.result.ok, false);
  assert.ok("R/a" in r.state && !("R/b" in r.state)); // retried next run
});

// ---------------- client ----------------

test("client: URLs, headers, auth / redirect / 404 handling", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    if (url.endsWith("/missing.md")) return new Response("", { status: 404 });
    if (init.headers.Authorization !== "Bearer t") return new Response("", { status: 401 });
    if (url.endsWith("/.fs")) return new Response('[{"name":"a.md"}]', { status: 200 });
    return new Response("text", { status: 200 });
  };
  const c = makeClient({ baseUrl: "https://sb.example/", token: "t", headers: '{"X-A":"1"}' }, fetchImpl);
  assert.deepEqual(await c.list(), [{ name: "a.md" }]);
  assert.equal(await c.read("LensHub/Sổ từ/Mới.md"), "text");
  assert.equal(calls[1].url, "https://sb.example/.fs/LensHub/S%E1%BB%95%20t%E1%BB%AB/M%E1%BB%9Bi.md");
  assert.equal(calls[1].init.headers["X-Sync-Mode"], "true");
  assert.equal(calls[1].init.headers["X-A"], "1");
  assert.equal(calls[1].init.redirect, "manual");
  assert.equal(await c.read("missing.md"), null);
  await c.write("p.md", "x");
  assert.equal(calls.at(-1).init.method, "PUT");

  const bad = makeClient({ baseUrl: "https://sb.example", token: "wrong" }, fetchImpl);
  await assert.rejects(bad.read("a.md"), (e) => e.kind === "auth" && /token/.test(e.message));
  const redirect = makeClient({ baseUrl: "https://sb.example", token: "t" }, async () => ({ type: "opaqueredirect", status: 0, ok: false }));
  await assert.rejects(redirect.list(), (e) => e.kind === "redirect");
  const html = makeClient({ baseUrl: "https://sb.example", token: "t" }, async () => new Response("<html>", { status: 200 }));
  await assert.rejects(html.list(), /JSON/);
  const down = makeClient({ baseUrl: "https://sb.example", token: "t" }, async () => {
    throw new TypeError("Failed to fetch");
  });
  await assert.rejects(down.list(), (e) => e.kind === "network");
});

test("client: refuses to send a token over plain http except to loopback", () => {
  assert.throws(() => makeClient({ baseUrl: "http://sb.lan", token: "t" }), /https/);
  assert.ok(makeClient({ baseUrl: "http://sb.lan", token: "t", allowHttp: true }));
  assert.ok(makeClient({ baseUrl: "http://127.0.0.1:3000", token: "t" }));
  assert.ok(makeClient({ baseUrl: "http://sb.lan" })); // no token, cookie session
  assert.throws(() => makeClient({ baseUrl: "ftp://x", token: "t" }), /Giao thức/);
  assert.throws(() => makeClient({ baseUrl: "nope" }), /không hợp lệ/);
  assert.throws(() => makeClient({ baseUrl: "https://x", headers: "{bad" }), /JSON/);
});
