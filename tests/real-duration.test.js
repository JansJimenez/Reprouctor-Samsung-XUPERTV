"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { EventEmitter } = require("node:events");
const dir = path.join(__dirname, "../webos/services/com.webosflux.xuptertv.fidelity.service");
const seek = require(path.join(dir, "ts-seek.js"));
const app = fs.readFileSync(path.join(__dirname, "../webos/fidelity/js/app.js"), "utf8").replace(/\r\n/g, "\n");
function slice(from, to) {
  const start = app.indexOf(from);
  const end = app.indexOf(to, start);
  assert.ok(start >= 0 && end > start, "missing block: " + from);
  return app.slice(start, end);
}

/* One video start per second, padded with continuation packets. */
const PACKET = 188;
function movie(seconds, origin = 900000) {
  const out = [];
  for (let f = 0; f < seconds; f++) {
    const pts = (origin + f * 90000) % 8589934592;
    const p = Buffer.alloc(PACKET, 0xff);
    Buffer.from([0x47, 0x41, 0, 0x10, 0, 0, 1, 0xe0, 0, 0, 0x80, 0x80, 5,
      0x21 | (Math.floor(pts / 1073741824) << 1), (pts >> 22) & 255, 1 | ((pts >> 14) & 254),
      (pts >> 7) & 255, 1 | ((pts << 1) & 254)]).copy(p);
    out.push(p);
    for (let k = 0; k < 99; k++) {
      const c = Buffer.alloc(PACKET, 1);
      Buffer.from([0x47, 1, 0, 0x10]).copy(c);
      out.push(c);
    }
  }
  return Buffer.concat(out);
}
const measure = (file) => new Promise((ok, no) => {
  let reads = 0;
  seek.measure((a, b, cb) => { reads++; setImmediate(() => cb(null, file.subarray(a, b + 1), file.length)); }, {},
    (e, seconds) => (e ? no(e) : ok({ seconds, reads })));
});

test("the length is read from the first and last stamps", async () => {
  assert.deepEqual(await measure(movie(1462)), { seconds: 1461, reads: 2 });
  assert.deepEqual(await measure(movie(1462, 8589934592 - 90000 * 100)), { seconds: 1461, reads: 2 });
});

test("a source without stamps has no length", async () => {
  await assert.rejects(measure(Buffer.alloc(8e6)));
});

function relay(result, portalDuration) {
  let handler;
  const calls = { measured: 0, spawned: 0 };
  const mocks = {
    http: { createServer: (h) => ((handler = h), { on() {}, listen() {} }) },
    child_process: { spawn() { calls.spawned++; return Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill() {} }); } },
    "./dnsx": {},
    "./ts-seek": { measureUrl: (u, c, ms, cb) => { calls.measured++; setImmediate(() => (result ? cb(null, result) : cb(new Error("no")))); } },
    fs: Object.assign({}, fs, { appendFileSync() {} }),
  };
  const mod = { exports: {} };
  new Function("require", "module", "__dirname", "setTimeout", "console", fs.readFileSync(path.join(dir, "ffmpeg-relay.js"), "utf8"))(
    (n) => mocks[n] || require(n), mod, dir, () => 0, { log() {} });
  const url = mod.exports.register({ url: "http://cdn.test/m.ts", headers: {}, duration: portalDuration }, { proxyUrl: "http://127.0.0.1:1/x", container: "ts" });
  const token = /\/t\/([0-9a-f]+)/.exec(url)[1];
  return { calls, ask: (t) => new Promise((resolve) => {
    const res = new EventEmitter();
    let status;
    Object.assign(res, { writeHead: (s) => (status = s), end: (b) => resolve({ status, body: b && JSON.parse(b) }) });
    handler({ method: "GET", url: "/d/" + (t || token) }, res);
  }) };
}

test("the relay reports the real length once and without starting ffmpeg", async () => {
  const r = relay(1462.1, 0);
  assert.deepEqual(await r.ask(), { status: 200, body: { duration: 1462 } });
  assert.deepEqual(await r.ask(), { status: 200, body: { duration: 1462 } });
  assert.deepEqual(r.calls, { measured: 1, spawned: 0 });
  assert.equal((await r.ask("abc123")).status, 404);
});

test("the relay reports no length when it cannot be measured or contradicts the portal", async () => {
  assert.deepEqual((await relay(null, 0).ask()).body, { duration: 0 });
  assert.deepEqual((await relay(100, 2700).ask()).body, { duration: 0 });
  assert.deepEqual((await relay(1462, 2700).ask()).body, { duration: 1462 });
});

const EP1 = { id: "ep1", number: 1 }, EP2 = { id: "ep2", number: 2 };
function player(extra) {
  const show = { id: "show", title: "One Piece", episodes: [EP1, EP2] };
  const c = Object.assign({
    X: { playerMode: "vod", playerItem: show, playerEpisode: EP1, screen: "player" },
    xe: { currentTime: 1460, duration: 2 }, br: "http://127.0.0.1:8787/t/a.ts", Cr: 0, Q: { history: [] }, $: "k", an: 0,
    K() {}, x: () => true, ii: (v) => Number(v) || 0,
  }, extra);
  vm.runInNewContext(slice("function sn(e, t, a) {", "var ln = null;") + slice("function Hr() {", "function Ur("), c);
  return c;
}

test("the end of one episode is never saved as progress of the next", () => {
  const c = player();
  vm.runInNewContext("xRealDurations.ep1 = 1462; xMarkLoaded();", c);
  c.X.playerEpisode = EP2;
  vm.runInNewContext("sn(1460, xLoadedDuration(), true)", c);
  assert.deepEqual([c.Q.history[0].episodeId, c.Q.history[0].position, c.Q.history[0].duration], ["ep1", 1460, 1462]);
});

test("the measured length wins over the portal and the relay's own length", () => {
  const c = player();
  assert.equal(vm.runInNewContext("Hr()", c), 0, "two seconds is not a length");
  c.X.playerEpisode = { id: "ep1", duration: 2700 };
  assert.equal(vm.runInNewContext("Hr()", c), 2700);
  vm.runInNewContext("xRealDurations.ep1 = 1462;", c);
  assert.equal(vm.runInNewContext("Hr()", c), 1462);
  c.X.playerEpisode = EP2;
  assert.equal(vm.runInNewContext("Hr()", c), 0, "belongs to its episode only");
});

test("Normal Mode keeps using the length known by the TV", () => {
  const c = player({ br: "", xe: { currentTime: 5, duration: 1462 } });
  assert.equal(vm.runInNewContext("Hr()", c), 1462);
  assert.equal(vm.runInNewContext("xLoadedDuration()", c), 1462);
});

function measureInApp(reply) {
  const c = player({
    asked: [], yr: 1,
    setTimeout: () => 1, clearTimeout() {},
    XMLHttpRequest: function () {
      this.open = (m, u) => c.asked.push(u);
      this.send = () => { this.responseText = reply; reply === null ? this.onerror() : this.onload(); };
    },
  });
  return c;
}
test("the app asks the relay once and remembers the length", () => {
  const c = measureInApp('{"duration":1462}');
  const got = [];
  c.note = (v) => got.push(v);
  vm.runInNewContext("xMeasureDuration(br + '?start=5', note); xMeasureDuration(br, note);", c);
  assert.deepEqual(c.asked, ["http://127.0.0.1:8787/d/a"]);
  assert.deepEqual(got, [1462, 1462]);
  assert.equal(c.X.playerEpisode.duration, 1462);
  delete EP1.duration;
});
test("an unknown length does not block playback", () => {
  for (const reply of [null, "oops", '{"duration":0}']) {
    const c = measureInApp(reply);
    const got = [];
    c.note = (v) => got.push(v);
    vm.runInNewContext("xMeasureDuration(br, note)", c);
    assert.deepEqual(got, [0]);
  }
});

test("repeated steps announce the accumulated target", () => {
  const c = player({ Ir: 0, Er: null, said: [], Cr: 100, jr: (t) => c.said.push(t), ai: String, pi() {}, si() {}, Rr() {}, oi() {}, setTimeout: () => 1, clearTimeout() {} });
  c.xe.currentTime = 0;
  vm.runInNewContext(slice("function li(e) {", "function Hr() {") + "xRealDurations.ep1 = 1462; li(10); li(10); li(10);", c);
  assert.deepEqual(c.said, ["Buscando 110…", "Buscando 120…", "Buscando 130…"]);
});

test("an episode watched to its real end after a jump may advance", () => {
  const c = player({ jr() {}, console: { warn() {}, log() {} } });
  c.br = "x"; c.Cr = 1440; c.xe = { currentTime: 21 };
  const src = slice('var autoNextKey = "",', "var prematureEndKey") + slice("function Vr() {", "function Hr() {");
  vm.runInNewContext(src + "chapterLoadedAt = Date.now();", c);
  assert.equal(vm.runInNewContext("autoNextAllowed()", c), false, "unknown length stays guarded");
  assert.equal(vm.runInNewContext("xRealDurations.ep1 = 1462; autoNextAllowed()", c), true);
  c.Cr = 0; c.xe.currentTime = 21;
  assert.equal(vm.runInNewContext("autoNextGlobalAt = 0; autoNextAllowed()", c), false, "a cut at the start is not an end");
});

test("the bar shows the target while steps accumulate", () => {
  const c = player({ Ir: 0, Er: null, Ye: false, Ze: 0, Cr: 100, pn: [], jr() {}, ai: String, pi() {}, si() {}, Rr() {},
    Ae: {}, De: {}, Pe: null, Me: null, Oe: { style: {} }, Ne: null, qe: null, setTimeout: () => 1, clearTimeout() {} });
  c.xe = { currentTime: 0 };
  vm.runInNewContext(slice("function oi(e, t) {", "function si(e) {") + slice("function li(e) {", "function Hr() {") +
    "xRealDurations.ep1 = 1462; li(10); li(10);", c);
  assert.equal(c.Ae.textContent, "2:00");
  vm.runInNewContext("oi(Vr(), Hr())", c);
  assert.equal(c.Ae.textContent, "2:00", "playback updates do not move it back");
  vm.runInNewContext("Ir = 5000; oi(Vr(), Hr())", c);
  assert.equal(c.Ae.textContent, "24:22");
  vm.runInNewContext("Ir = 0; oi(Vr(), Hr())", c);
  assert.equal(c.Ae.textContent, "1:40");
});
