"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const app = fs.readFileSync(path.join(__dirname, "../webos/fidelity/js/app.js"), "utf8").replace(/\r\n/g, "\n");
function slice(from, to) {
  const start = app.indexOf(from);
  const end = app.indexOf(to, start);
  assert.ok(start >= 0 && end > start, "missing block: " + from);
  return app.slice(start, end);
}
const URL_ = "https://img.example/public/images/a.jpg";
const PROXY = "http://127.0.0.1:4000/img/a?w=1280";
function classes() {
  const set = new Set();
  return { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c) };
}
/* `works` lists the addresses that load; every attempt is recorded in order. */
function setup(works, offline) {
  const queue = [];
  const context = {
    tried: [], asked: [], timers: [],
    xFreshPosterUrl: (url) => url,
    P(method, payload, done) {
      context.asked.push([method, payload.url, payload.width]);
      queue.push(() => (offline ? done(new Error("offline")) : done(null, { returnValue: true, url: PROXY })));
    },
    Image: function () {
      const image = this;
      Object.defineProperty(image, "src", {
        set(url) {
          context.tried.push(url);
          queue.push(() => (works.includes(url) ? image.onload() : image.onerror()));
        },
      });
    },
    setTimeout: (fn, ms) => context.timers.push(ms),
    clearTimeout() {},
    flush() { while (queue.length) queue.shift()(); },
    ke: { style: {}, classList: classes(), querySelector: () => null },
    t: () => context.ke,
  };
  vm.runInNewContext(
    slice("function xLoadArt(", "function wirePosterFailover(") +
      slice("function showInfobarPoster(", "var autoNextKey ="),
    context
  );
  return context;
}

test("artwork goes through the service first, reduced", () => {
  const c = setup([PROXY]);
  let got;
  c.xLoadArt(URL_, 1280, (url) => (got = url));
  c.flush();
  assert.deepEqual(c.asked, [["imageProxy", URL_, 1280]]);
  assert.deepEqual(c.tried, [PROXY]);
  assert.equal(got, PROXY);
});

test("artwork falls back to the direct address and then to HTTP", () => {
  const http = URL_.replace("https:", "http:");
  for (const offline of [false, true]) {
    const c = setup([http], offline);
    let got;
    c.xLoadArt(URL_, 1280, (url) => (got = url));
    c.flush();
    assert.deepEqual(c.tried, offline ? [URL_, http] : [PROXY, URL_, http]);
    assert.equal(got, http);
  }
});

test("artwork that never loads reports an empty address", () => {
  const c = setup([]);
  let got = "pending";
  c.xLoadArt(URL_, 1280, (url) => (got = url));
  c.flush();
  assert.equal(got, "");
});

test("a bundled image is used as is", () => {
  const c = setup([]);
  let got;
  c.xLoadArt("assets/x.png", 1280, (url) => (got = url));
  assert.equal(got, "assets/x.png");
  assert.deepEqual(c.asked, []);
});

test("the loading screen shows its artwork once it loads", () => {
  const c = setup([PROXY]);
  c.showLoadingBackdrop({ title: "One Piece", backdrop: URL_ }, "x");
  assert.equal(c.ke.classList.contains("is-active"), true);
  c.flush();
  assert.equal(c.ke.style.backgroundImage, 'url("' + PROXY + '")');
});

test("artwork arriving after the loading screen closed is ignored", () => {
  const c = setup([PROXY]);
  c.showLoadingBackdrop({ title: "One Piece", backdrop: URL_ }, "x");
  c.Gn();
  c.flush();
  assert.equal(c.ke.style.backgroundImage, "");
  assert.equal(c.ke.classList.contains("is-active"), false);
});

test("the title page and the info bar load artwork the same way", () => {
  assert.match(slice("function Ca(n) {", "var r,\n      hasDirector"), /xLoadArt\(/);
  assert.doesNotMatch(app, /posterImg\.src = imgUrl/);
  assert.doesNotMatch(app, /\(Ie\.src =\s*u\.poster/);
});

test("the info bar asks for each poster once and keeps a placeholder meanwhile", () => {
  const c = setup([PROXY]);
  c.Ie = {};
  c.showInfobarPoster(URL_);
  c.showInfobarPoster(URL_);
  assert.match(c.Ie.src, /bg_placehoder_vertical/);
  c.flush();
  assert.equal(c.Ie.src, PROXY);
  assert.equal(c.asked.length, 1);
});

function loading(extra) {
  const c = setup([PROXY]);
  let now = 0, tick = null;
  Object.assign(c, { X: { screen: "player", playerMode: "vod", streamError: "" }, xe: { readyState: 0 }, vodUserPaused: false,
    Date: { now: () => now }, setTimeout: (fn, ms) => { tick = { fn, at: now + ms }; return 1; }, clearTimeout: () => { tick = null; } }, extra);
  c.showLoadingBackdrop({ title: "One Piece", backdrop: URL_ }, "x");
  c.until = (ms) => { while (tick && tick.at <= ms) { now = tick.at; const f = tick.fn; tick = null; f(); } now = ms; return c.ke.classList.contains("is-active"); };
  return c;
}
test("the loading screen stays until the video is ready, with a limit", () => {
  const c = loading();
  assert.equal(c.until(9000), true);
  c.xe.readyState = 4;
  assert.equal(c.until(10000), false);
  assert.equal(loading().until(21000), false);
});
test("the loading screen does not hide errors, pauses or other screens", () => {
  for (const X of [{ screen: "player", playerMode: "vod", streamError: "x" }, { screen: "detail", playerMode: "vod" }, { screen: "player", playerMode: "live" }])
    assert.equal(loading({ X }).until(4500), false);
  assert.equal(loading({ vodUserPaused: true }).until(4500), false);
});
