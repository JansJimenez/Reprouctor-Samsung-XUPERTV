"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const dir = path.join(__dirname, "../webos/services/com.webosflux.xuptertv.fidelity.service");
const seek = require(path.join(dir, "ts-seek.js"));

const PACKET = 188;
const ORIGIN = 900000;
/* 25 packets per frame, one frame every 0.5 s, a key frame every 10 s. */
function packet(pid, start, body, random) {
  const p = Buffer.alloc(PACKET, 0xff);
  p[0] = 0x47;
  p[1] = (start ? 0x40 : 0) | (pid >> 8);
  p[2] = pid & 255;
  let i = 4;
  p[3] = random ? 0x30 : 0x10;
  if (random) {
    p[4] = 1;
    p[5] = 0x40;
    i = 6;
  }
  body.copy(p, i);
  return p;
}
function pes(id, pts, nal) {
  const hi = Math.floor(pts / 1073741824);
  const b = Buffer.from([0, 0, 1, id, 0, 0, 0x80, 0x80, 5,
    0x21 | (hi << 1), (pts >> 22) & 255, 1 | ((pts >> 14) & 254), (pts >> 7) & 255, 1 | ((pts << 1) & 254),
    0, 0, 1, nal]);
  return b;
}
function movie(seconds, opts) {
  const o = opts || {};
  const out = [];
  for (let f = 0; f < seconds * 2; f++) {
    const pts = ORIGIN + f * 45000;
    const key = f % 20 === 0;
    out.push(packet(0, true, Buffer.from([0])));
    out.push(packet(256, true, pes(0xe0, pts, key ? 0x26 : 0x02), key && !o.noRandom));
    for (let k = 0; k < (o.filler || 22); k++) out.push(packet(256, false, Buffer.from([1])));
    /* Late audio: the sound of each second arrives a second and a half later. */
    if (!o.lateAudio) out.push(packet(257, true, pes(0xc0, pts, 0xff)));
    else out.push(f % 2 === 0 ? packet(257, true, pes(0xc0, pts - 135000, 0xff)) : packet(256, false, Buffer.from([1])));
  }
  return Buffer.concat(out);
}
const reader = (file, counter) => (from, to, cb) => {
  counter.n++;
  setImmediate(() => cb(null, file.subarray(from, to + 1), file.length));
};
const locate = (file, target, duration, cache) =>
  new Promise((resolve, reject) => {
    const counter = { n: 0 };
    seek.locate(reader(file, counter), target, duration, cache || {}, (e, r) =>
      e ? reject(e) : resolve(Object.assign(r, { requests: counter.n })));
  });

const file = movie(1200);
for (const noRandom of [false, true])
  test("lands on the last key frame before the requested minute" + (noRandom ? " without random access flags" : ""), async () => {
    const source = noRandom ? movie(1200, { noRandom }) : file;
    for (const target of [34, 304, 773.5, 1150]) {
      const r = await locate(source, target, 1200);
      const key = Math.floor(target / 10) * 10;
      assert.equal(r.offset, key * 2 * 25 * PACKET, "offset for " + target);
      assert.equal(source[r.offset], 0x47);
      assert.ok(Math.abs(r.skip - (target - key)) < 0.001, "skip for " + target);
      assert.ok(r.requests <= 6, r.requests + " requests for " + target);
    }
  });

test("trims to the exact second even when the audio arrives after the key frame", async () => {
  let deep = 0;
  /* Each read covers a little over, then under, three seconds. */
  for (const filler of [400, 500]) {
  const source = movie(200, { lateAudio: true, filler });
  for (let target = 41; target < 190; target += 0.75) {
    const r = await locate(source, target, 200);
    assert.ok(r.requests <= 6, r.requests + " requests for " + target);
    assert.equal(source[r.offset + 1] & 0x1f, 0, "starts at a program table");
    /* Same rule as ffmpeg: count from the earliest stamp after the offset. */
    const first = (from) => {
      const all = seek.scan(source.subarray(from, from + 3500 * PACKET)).starts;
      return Math.min(...all.map((e) => e.pts));
    };
    const skip = target - (first(r.offset) - first(0)) / 90000;
    assert.ok(Math.abs(r.skip - skip) < 0.001, target + ": " + r.skip + " instead of " + skip);
    assert.ok(skip >= 0 && skip < 11);
    deep += r.deep ? 1 : 0;
  }
  }
  assert.ok(deep > 0, "covers starts without a key frame at hand");
});

test("converges when the catalog duration is wrong", async () => {
  const r = await locate(file, 900, 1500);
  assert.equal(r.offset, 900 * 2 * 25 * PACKET);
});

test("reuses what it learned about the title on the next seek", async () => {
  const cache = {};
  const first = await locate(file, 300, 1200, cache);
  const second = await locate(file, 600, 1200, cache);
  assert.ok(second.requests < first.requests);
});

test("rejects sources that are not MPEG-TS and failed reads", async () => {
  await assert.rejects(locate(Buffer.alloc(8e6), 300, 1200));
  await assert.rejects(new Promise((ok, no) =>
    seek.locate((a, b, cb) => cb(new Error("down")), 300, 1200, {}, (e) => (e ? no(e) : ok()))), /down/);
});

test("reads ranges over HTTP and gives up at the time limit", async () => {
  let hang = false;
  const server = http.createServer((q, r) => {
    if (hang) return;
    const m = /bytes=(\d+)-(\d+)/.exec(q.headers.range);
    const part = file.subarray(+m[1], +m[2] + 1);
    r.writeHead(206, { "Content-Range": `bytes ${m[1]}-${m[2]}/${file.length}`, "Content-Length": part.length });
    r.end(part);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}/m.ts`;
  const go = (ms) => new Promise((ok, no) => seek.locateUrl(url, 304, 1200, {}, ms, (e, r) => (e ? no(e) : ok(r))));
  assert.equal((await go(5000)).offset, 300 * 2 * 25 * PACKET);
  hang = true;
  await assert.rejects(go(100), /tiempo agotado/);
  server.closeAllConnections();
  server.close();
});

/* Runs the real relay with a fake ffmpeg and returns each plan's arguments. */
async function relayPlans(start, locateResult, failFirst) {
  const calls = [];
  const { EventEmitter } = require("node:events");
  const { PassThrough } = require("node:stream");
  let handler;
  const src = fs.readFileSync(path.join(dir, "ffmpeg-relay.js"), "utf8");
  const mocks = {
    http: { createServer: (h) => ((handler = h), { on() {}, listen() {} }) },
    child_process: {
      spawn(bin, args) {
        const p = new EventEmitter();
        p.stdout = new PassThrough();
        p.stderr = new PassThrough();
        p.kill = () => {};
        if (args[0] === "-version") setImmediate(() => p.emit("close", 0));
        else {
          calls.push(args);
          const fail = failFirst && calls.length === 1;
          setImmediate(() => {
            if (!fail) p.stdout.write("x");
            setImmediate(() => p.emit("close", fail ? 1 : 0));
          });
        }
        return p;
      },
    },
    "./dnsx": { resolve: (h, cb) => cb(null, { ips: ["10.0.0.1"] }) },
    "./ts-seek": { locateUrl: (u, t, d, c, ms, cb) => (setImmediate(() => cb(locateResult ? null : new Error("no")
      , locateResult)), () => {}) },
    fs: Object.assign({}, fs, { appendFileSync() {} }),
  };
  const mod = { exports: {} };
  new Function("require", "module", "__dirname", "setTimeout", "console", src)(
    (n) => mocks[n] || require(n), mod, dir, () => 0, { log() {} });
  const url = mod.exports.register({ url: "http://cdn.test/m.ts", headers: {}, duration: 1200 },
    { proxyUrl: "http://127.0.0.1:1/media/a/stream.ts" });
  await new Promise((resolve) => {
    const res = new EventEmitter();
    Object.assign(res, { writeHead() {}, write: () => true, end() { res.finished = true; resolve(); } });
    handler({ method: "GET", url: new URL(url).pathname + (start ? "?start=" + start : "") }, res);
  });
  return calls.map((a) => a.join(" "));
}

test("Smooth Mode opens ffmpeg at the located byte and trims to the exact second", async () => {
  const [args] = await relayPlans(304, { offset: 18800, skip: 4, reads: 2 });
  assert.match(args, /-seekable 0 -offset 18800 -i http:\/\/127\.0\.0\.1:1\S+ .*-ss 4 .*pipe:1$/);
  assert.doesNotMatch(args, /-ss 304/);
});

test("Smooth Mode probes further when the start has no key frame", async () => {
  const [deep] = await relayPlans(304, { offset: 18800, skip: 4, reads: 2, deep: true });
  assert.match(deep, /-loglevel fatal /, "frames before the key frame only add noise");
  assert.match(deep, /-probesize 24M -analyzeduration 15000000 /);
  const [normal] = await relayPlans(304, { offset: 18800, skip: 4, reads: 2 });
  assert.match(normal, /-loglevel warning /);
  assert.match(normal, /-probesize 1024K -analyzeduration 1000000 /);
});

test("Smooth Mode keeps ffmpeg's own seek when the byte cannot be located", async () => {
  const [args] = await relayPlans(304, null);
  assert.match(args, /-ss 304 -i /);
  assert.doesNotMatch(args, /-offset/);
});

test("Smooth Mode falls back to ffmpeg's own seek if the located start fails", async () => {
  const plans = await relayPlans(304, { offset: 18800, skip: 4, reads: 2 }, true);
  assert.match(plans[0], /-offset 18800/);
  assert.match(plans[1], /-ss 304 -i /);
  assert.doesNotMatch(plans[1], /-offset/);
});

test("Smooth Mode from the beginning is unchanged", async () => {
  const [args] = await relayPlans(0, { offset: 18800, skip: 4, reads: 2 });
  assert.doesNotMatch(args, /-ss|-offset|-seekable/);
});
