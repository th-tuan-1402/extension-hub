import { test } from "node:test";
import assert from "node:assert/strict";
import { requestVars, jsonPath, fill, parseHeaders, parseFields, check, buildRequest, readResult, importSxcu } from "./custom.js";

const file = { blob: new Blob(["PNGDATA"], { type: "image/png" }), name: "chụp màn hình.png", type: "image/png", size: 7, base64: async () => "UE5HREFUQQ==" };
const VARS = requestVars(file, "TOK", new Date(2026, 10, 17, 9, 5, 0), () => 0.5);
const res = (status, text, headers = {}) => ({ ok: status < 400, status, text: async () => text, headers: new Headers(headers) });
const explain = (s, t) => `HTTP ${s}: ${t}`;

test("vars + fill: request placeholders, URL-encoded in the endpoint, response placeholders", () => {
  assert.deepEqual([VARS.name, VARS.ext, VARS.yyyy, VARS.mm, VARS.dd, VARS.hh, VARS.token], ["chụp màn hình", "png", "2026", "11", "17", "09", "TOK"]);
  assert.match(VARS.uuid, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(fill("https://h/{yyyy}/{mm}/{filename}?t={token}", VARS, { encode: true }), "https://h/2026/11/ch%E1%BB%A5p%20m%C3%A0n%20h%C3%ACnh.png?t=TOK");
  assert.equal(fill("{unknown} {name}", VARS), "{unknown} chụp màn hình");
  const r = { text: "plain", json: { files: [{ url: "https://a/1.png" }], n: 3 }, headers: new Headers({ Location: "https://loc/x" }) };
  assert.equal(fill("{json:files[0].url}", VARS, { res: r }), "https://a/1.png");
  assert.equal(fill("{json:$.n}|{header:location}|{response}|{json:missing}", VARS, { res: r }), "3|https://loc/x|plain|");
  assert.equal(jsonPath({ a: [{ b: 1 }] }, "a[0].b"), 1);
});

test("headers / fields parsing, config checks", () => {
  assert.deepEqual(parseHeaders("Authorization: Bearer {token}\n# note\n\nX-A: b:c"), [["Authorization", "Bearer {token}"], ["X-A", "b:c"]]);
  assert.deepEqual(parseFields("album=1\nname={filename}\nbad"), [["album", "1"], ["name", "{filename}"]]);
  assert.deepEqual(check({ url: "https://h/up", resultUrl: "{json:url}", headers: "Authorization: Bearer {token}" }), []);
  const bad = check({ url: "ftp://h", resultUrl: "", body: "json", json: "{oops", headers: "Authorization: Bearer abc123" });
  assert.equal(bad.length, 4);
  assert.match(bad[3], /ô Token/);
});

test("buildRequest: multipart / binary / JSON / form", async () => {
  const m = await buildRequest({ method: "POST", url: "https://h/api/upload", body: "multipart", fileField: "image", fields: "folder={yyyy}", headers: "Authorization: Bearer {token}\nContent-Type: x" }, file, VARS);
  assert.equal(m.url, "https://h/api/upload");
  assert.equal(m.init.headers.get("authorization"), "Bearer TOK");
  assert.equal(m.init.headers.get("content-type"), null); // boundary set by the browser
  assert.deepEqual([...m.init.body.keys()], ["folder", "image"]);
  assert.equal(m.init.body.get("folder"), "2026");
  assert.equal(m.init.body.get("image").name, "chụp màn hình.png");

  const b = await buildRequest({ method: "PUT", url: "https://s3/{uuid}.{ext}", body: "binary", headers: "" }, file, VARS);
  assert.equal(b.init.method, "PUT");
  assert.equal(b.url, `https://s3/${VARS.uuid}.png`);
  assert.equal(b.init.headers.get("content-type"), "image/png");
  assert.equal(b.init.body, file.blob);

  const j = await buildRequest({ url: "https://h/j", body: "json", json: '{"image":"{base64}","meta":{"n":"{filename}\\"x"},"keep":1}' }, file, VARS);
  assert.deepEqual(JSON.parse(j.init.body), { image: "UE5HREFUQQ==", meta: { n: 'chụp màn hình.png"x' }, keep: 1 });
  assert.equal(j.init.headers.get("content-type"), "application/json");

  const f = await buildRequest({ url: "https://h/f", body: "form", fields: "image={base64}\nkey={token}" }, file, VARS);
  assert.equal(f.init.body.toString(), "image=UE5HREFUQQ%3D%3D&key=TOK");
});

test("readResult: link from JSON / text / header / template, delete link, server errors", async () => {
  assert.deepEqual(await readResult({ resultUrl: "{json:data.link}", deleteUrl: "{json:data.del}" }, res(200, '{"data":{"link":"https://i/a.png","del":"https://i/d"}}'), VARS, explain), { url: "https://i/a.png", deleteUrl: "https://i/d" });
  assert.equal((await readResult({ resultUrl: "{response}" }, res(200, " https://t/a.png \n"), VARS, explain)).url, "https://t/a.png");
  assert.equal((await readResult({ resultUrl: "{header:Location}" }, res(201, "", { Location: "https://l/a.png" }), VARS, explain)).url, "https://l/a.png");
  assert.equal((await readResult({ resultUrl: "https://cdn/{uuid}.{ext}" }, res(200, ""), VARS, explain)).url, `https://cdn/${VARS.uuid}.png`);
  await assert.rejects(readResult({ resultUrl: "{json:url}", errorMessage: "{json:error}" }, res(401, '{"error":"bad token"}'), VARS, explain), /^Error: bad token \(HTTP 401\)$/);
  await assert.rejects(readResult({ resultUrl: "{json:url}" }, res(500, "boom"), VARS, explain), /HTTP 500: boom/);
  await assert.rejects(readResult({ resultUrl: "{json:url}" }, res(200, '{"ok":true}'), VARS, explain), /không lấy được link .*\{json:url\}/);
});

test("importSxcu: ShareX / Zipline / XBackBone files, token moved out of the headers", () => {
  const zipline = {
    Version: "15.0.0",
    Name: "Zipline",
    DestinationType: "ImageUploader, FileUploader",
    RequestMethod: "POST",
    RequestURL: "https://zip.example.com/api/upload",
    Headers: { Authorization: "abc.def.ghi", "X-Zipline-Format": "random" },
    Body: "MultipartFormData",
    FileFormName: "file",
    URL: "{json:files[0].url}",
  };
  const z = importSxcu(JSON.stringify(zipline));
  assert.equal(z.token, "abc.def.ghi");
  assert.equal(z.cfg.headers, "Authorization: {token}\nX-Zipline-Format: random");
  assert.deepEqual([z.cfg.name, z.cfg.method, z.cfg.body, z.cfg.fileField, z.cfg.resultUrl], ["Zipline", "POST", "multipart", "file", "{json:files[0].url}"]);
  const xbb = importSxcu({ RequestURL: "https://x.example.com/upload", Body: "MultipartFormData", FileFormName: "upload", Arguments: { token: "token_123" }, URL: "$json:url$", DeletionURL: "$json:delete$" });
  assert.equal(xbb.token, "token_123");
  assert.equal(xbb.cfg.fields, "token={token}");
  assert.deepEqual([xbb.cfg.resultUrl, xbb.cfg.deleteUrl], ["{json:url}", "{json:delete}"]);
  const bearer = importSxcu({ RequestURL: "https://h/u", Headers: { Authorization: "Bearer XYZ" }, URL: "{response}" });
  assert.deepEqual([bearer.token, bearer.cfg.headers], ["XYZ", "Authorization: Bearer {token}"]);
  assert.throws(() => importSxcu("{}"), /không phải file \.sxcu/);
});
