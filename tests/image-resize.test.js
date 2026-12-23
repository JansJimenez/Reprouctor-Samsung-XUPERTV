"use strict";
const assert = require("node:assert/strict");
const child = require("node:child_process");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "xuper-img-test-"));
for (const name of ["TMPDIR", "TEMP", "TMP"]) process.env[name] = scratch;
const service = path.join(__dirname, "../webos/services/com.webosflux.xuptertv.fidelity.service");
const app = fs.readFileSync(path.join(__dirname, "../webos/fidelity/js/app.js"), "utf8");
const slice = (from, to) => {
  const start = app.indexOf(from);
  assert.notEqual(start, -1, "Missing " + from);
  return app.slice(start, app.indexOf(to, start));
};

// Fake ffmpeg: records each run and answers with `reply`.
let runs = [], active = 0, peak = 0, reply = { code: 0, out: "small" };
const realSpawn = child.spawn;
child.spawn = (file, args) => {
  const p = new EventEmitter();
  active++; peak = Math.max(peak, active); runs.push(args);
  p.stdout = new EventEmitter();
  p.stdin = new EventEmitter();
  p.stdin.end = () => setTimeout(() => {
    if (reply.out) p.stdout.emit("data", Buffer.from(reply.out));
    active--; p.emit("close", reply.code);
  }, 5);
  p.kill = () => {};
  return p;
};
const proxy = require(path.join(service, "proxy.js"));
test.after(() => { child.spawn = realSpawn; proxy.stop && proxy.stop(); origin.close(); fs.rmSync(scratch, { recursive: true, force: true }); setImmediate(() => process.exit()); });

const origin = http.createServer((req, res) => {
  const type = req.url.startsWith("/text") ? "text/plain" : "image/jpg";
  res.writeHead(200, { "Content-Type": type }); res.end("original");
});
const ready = new Promise((ok) => origin.listen(0, "127.0.0.1", () => proxy.start(() => ok())));
async function get(name, query) {
  await ready;
  const url = "http://127.0.0.1:" + origin.address().port + name;
  const r = await fetch(proxy.baseUrl() + "/img/" + proxy.base64Url(url) + query);
  return [r.status, r.headers.get("content-type"), await r.text()];
}

test("an image with a width is served smaller, once at a time, and remembered", async () => {
  runs = []; peak = 0;
  const all = await Promise.all([get("/a", "?w=480"), get("/b", "?w=960"), get("/c", "?w=480")]);
  for (const r of all) assert.deepEqual(r, [200, "image/jpeg", "small"]);
  assert.equal(peak, 1);
  assert.equal(runs.length, 3);
  assert.ok(runs.some((a) => a.join(" ").includes("min(960")));
  assert.deepEqual(await get("/a", "?w=480"), [200, "image/jpeg", "small"]);
  assert.equal(runs.length, 3);
});

test("small images survive a service restart and stay within the limit", () => {
  const file = path.join(service, "image-resize.js");
  delete require.cache[require.resolve(file)];
  const url = "http://127.0.0.1:" + origin.address().port + "/a";
  const resize = require(file);
  assert.equal(String(resize.cached("480|" + url)), "small");
  assert.equal(resize.cached("960|" + url), null);
  const dir = path.join(scratch, "xuper-img");
  for (let i = 0; i < 80; i++) {
    fs.writeFileSync(path.join(dir, "old" + i), "x");
    fs.utimesSync(path.join(dir, "old" + i), 1, 1 + i);
  }
  return new Promise((ok) => resize.resize("480|new", Buffer.from("big"), 480, ok)).then(() => {
    assert.equal(fs.readdirSync(dir).length, 60);
    assert.equal(String(resize.cached("480|new")), "small");
    assert.equal(String(resize.cached("480|" + url)), "small");
  });
});

test("the original image is served when it cannot be resized", async () => {
  for (const failure of [{ code: 1, out: "" }, { code: 1, out: "partial" }, { code: 0, out: "" }]) {
    reply = failure;
    assert.deepEqual(await get("/fail" + failure.code + failure.out, "?w=480"), [200, "image/jpg", "original"]);
  }
  reply = { code: 0, out: "small" };
});

test("images without a valid width and non images behave as before", async () => {
  runs = [];
  for (const q of ["", "?w=0", "?w=abc", "?w=99999"]) assert.deepEqual(await get("/plain", q), [200, "image/jpg", "original"]);
  assert.equal((await get("/text", "?w=480"))[0], 415);
  assert.equal(runs.length, 0);
});

function loader(answer) {
  const context = {
    calls: [], localStorage: { getItem: () => null, setItem() {} }, document: { querySelectorAll: () => [] }, addGoldPosterFallback() {},
    P: (method, payload, done) => { context.calls.push(payload); done(...answer(payload)); },
  };
  vm.runInNewContext(slice("var xImgProxyCache = {};", "function addGoldPosterFallback("), context);
  return context;
}
const BIG = "https://img.example/public/images/big";
const SMALL = "http://127.0.0.1:1/img/x?w=480";
const image = (extra) => Object.assign({ src: "", style: {}, naturalWidth: 0, naturalHeight: 0, getAttribute: () => BIG }, extra);

test("banners ask for the small version and reuse it", () => {
  const context = loader(() => [null, { url: SMALL }]);
  const banner = image({ _maxWidth: 480 });
  context.xLoadPoster(banner);
  assert.equal(banner.src, SMALL);
  context.xLoadPoster(image({ _maxWidth: 480 }));
  assert.equal(JSON.stringify(context.calls), JSON.stringify([{ url: BIG, width: 480 }]));
  assert.match(slice("function ua(t, a, n, r, o, s) {", "function va("), /_maxWidth = r > 600 \? 960 : 480/);
});

test("banners load directly when the service cannot help", () => {
  const offline = loader(() => ["offline"]);
  const banner = image({ _maxWidth: 480 });
  offline.xLoadPoster(banner);
  assert.equal(banner.src, BIG);
  const context = loader(() => [null, { url: SMALL }]);
  const broken = image({ _maxWidth: 480 });
  context.wirePosterFailover(broken, null, null, false);
  context.xLoadPoster(broken);
  broken.onerror();
  assert.equal(broken.src, BIG);
});

test("an oversized poster is replaced once and normal posters are untouched", () => {
  const context = loader(() => [null, { url: SMALL }]);
  const normal = image({ naturalWidth: 262, naturalHeight: 370 });
  context.wirePosterFailover(normal, null, null, false);
  context.xLoadPoster(normal);
  normal.onload();
  assert.equal(normal.src, BIG);
  const huge = image({ naturalWidth: 2000, naturalHeight: 3000 });
  context.wirePosterFailover(huge, null, null, false);
  context.xLoadPoster(huge);
  huge.onload();
  assert.equal(huge.src, SMALL);
  huge.onload();
  assert.equal(huge.src, SMALL);
  assert.equal(context.calls.length, 1);
});
