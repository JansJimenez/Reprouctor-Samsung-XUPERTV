"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const app = fs.readFileSync(path.join(__dirname, "../webos/fidelity/js/app.js"), "utf8");
const slice = (from, to) => {
  const start = app.indexOf(from);
  assert.notEqual(start, -1, "Missing " + from);
  const end = app.indexOf(to, start);
  assert.notEqual(end, -1, "Missing " + to);
  return app.slice(start, end);
};

// Like a browser, `src` resolves src="" to the page URL; the attribute stays empty.
function videoElement(attribute, paused) {
  return {
    paused,
    getAttribute: () => attribute,
    get src() { return attribute === null ? "" : attribute || "file:///app/index.html"; },
  };
}

function pressPlay(video) {
  const calls = [];
  const classList = { add() {}, remove() {} };
  const movie = { id: "movie", title: "Movie" };
  const context = {
    X: { screen: "detail", playerItem: movie, playerEpisode: null },
    Ce: { classList }, Se: null, xe: video, movie, vodUserPaused: true,
    t: () => ({ classList }), ro() {}, _n() {}, Zn() {}, xAspectDefault() {}, xn() {}, ao() {}, rt() {}, vi() {},
    Dr() {}, jr() {}, $r() {}, si() {}, showLoadingBackdrop() {},
    Jr: () => calls.push("load"), Mr: () => calls.push("resume"),
  };
  vm.runInNewContext(slice("function Kr(e, a) {", "function Yr(e, t, a) {") + "Kr(movie);", context);
  return calls;
}

test("reopening the same movie after closing it loads it again", () => {
  assert.deepEqual(pressPlay(videoElement("", true)), ["load"]);
  assert.deepEqual(pressPlay(videoElement(null, true)), ["load"]);
});

test("Play resumes a movie paused by going back to its page", () => {
  assert.deepEqual(pressPlay(videoElement("http://127.0.0.1:1/media/x/stream.ts", true)), ["resume"]);
  assert.deepEqual(pressPlay(videoElement("http://127.0.0.1:1/media/x/stream.ts", false)), []);
});

const relayHelpers = slice("function xRelayUrl(base, startAt, extra) {", "function _r() {");

function openRelay(url, position) {
  const context = { url, position, vodAacForced: false, X: { resumePosition: position }, jr() {}, ai: String, setResumePosition: (p) => { context.X.resumePosition = p; } };
  const result = vm.runInNewContext(
    relayHelpers + "(function (o, s) {" + slice("if (/127\\.0\\.0\\.1:8787\\/", "if (xLastResolve)") + "return o; })(url, position)",
    context
  );
  return { url: result, pending: context.X.resumePosition };
}

test("Smooth Mode resumes the saved position in both containers", () => {
  for (const file of ["t/token.ts", "s/token.mp4"])
    assert.deepEqual(openRelay("http://127.0.0.1:8787/" + file, 101), { url: "http://127.0.0.1:8787/" + file + "?start=101", pending: 0 });
  assert.deepEqual(openRelay("http://127.0.0.1:8787/t/token.ts", 0), { url: "http://127.0.0.1:8787/t/token.ts", pending: 0 });
  assert.deepEqual(openRelay("http://127.0.0.1:1/media/x/stream.ts", 101), { url: "http://127.0.0.1:1/media/x/stream.ts", pending: 101 });
});

test("changing mode while playing keeps one start position", () => {
  const switchMode = (resolved, currentTime) => {
    const context = {
      xe: { currentTime }, br: "", Cr: 0, X: { playerItem: {} }, Xi: 0, vodAacForced: false, xSmoothSeekRestart: 0, opened: [],
      zr() {}, jr() {}, Qr: (item, done) => done(resolved), kr: (u) => /:8787\//.test(u), Gr: (u) => context.opened.push(u),
    };
    vm.runInNewContext(relayHelpers + slice("function sr() {", "function seekByPointer(") + "sr();", context);
    return context.opened;
  };
  assert.deepEqual(switchMode("http://127.0.0.1:8787/t/a.ts?start=296", 337.4), ["http://127.0.0.1:8787/t/a.ts?start=337"]);
  assert.deepEqual(switchMode("http://127.0.0.1:8787/t/a.ts?start=296", 0), ["http://127.0.0.1:8787/t/a.ts?start=296"]);
  assert.deepEqual(switchMode("http://127.0.0.1:8787/s/a.mp4", 12), ["http://127.0.0.1:8787/s/a.mp4?start=12"]);
});

const ID = "/public/images/1ea4363a";
const OLD = "https://old.example" + ID;
const NEW = "https://new.example" + ID;

function posterContext({ stored, images = [], proxy } = {}) {
  const storage = { xuper_image_origin_v1: stored };
  const context = {
    storage, proxied: [],
    localStorage: { getItem: (k) => storage[k] || null, setItem: (k, v) => { storage[k] = v; } },
    document: { querySelectorAll: () => images },
    P: (method, payload, done) => { context.proxied.push(payload.url); if (proxy) done(proxy); },
    addGoldPosterFallback() {},
  };
  vm.runInNewContext(slice("var xImgProxyCache = {};", "function addGoldPosterFallback("), context);
  return context;
}
function poster(url, extra) {
  return Object.assign({ src: url, style: {}, naturalWidth: 0, getAttribute: () => url }, extra);
}

test("posters move to the image host in the live portal response", () => {
  const history = poster(OLD, { style: { display: "none" }, _httpFallback: true });
  const loaded = poster(OLD, { naturalWidth: 262 });
  const context = posterContext({ images: [history, loaded] });
  assert.equal(context.xFreshPosterUrl(OLD), OLD);
  context.xNoteImageOrigin([{ title: "no poster" }, { poster: "https://image.tmdb.org/a.jpg" }, { poster: "https://new.example/public/images/x" }]);
  assert.equal(context.xFreshPosterUrl(OLD), NEW);
  assert.equal(history.src, NEW);
  assert.equal(history.style.display, "");
  assert.equal(loaded.src, OLD);
  assert.equal(context.storage.xuper_image_origin_v1, "https://new.example");
});

test("the last known image host is used at the next start", () => {
  assert.equal(posterContext({ stored: "https://new.example" }).xFreshPosterUrl(OLD), NEW);
});

test("other images keep their address", () => {
  const context = posterContext({ stored: "https://new.example" });
  for (const url of ["https://image.tmdb.org/a.jpg", "assets/x.png", "", undefined]) assert.equal(context.xFreshPosterUrl(url), url);
});

test("a failed poster still tries HTTP, then the proxy, then its placeholder", () => {
  const context = posterContext({ stored: "https://new.example", proxy: "offline" });
  const image = poster(OLD, { src: NEW, _placeholder: "assets/placeholder.png" });
  context.wirePosterFailover(image, null, null, false);
  image.onerror();
  assert.equal(image.src, "http://new.example" + ID);
  image.onerror();
  assert.deepEqual(context.proxied, [NEW]);
  assert.equal(image.src, "assets/placeholder.png");
  image.onerror();
  assert.equal(image.src, "assets/placeholder.png");
  assert.deepEqual(context.proxied, [NEW]);
});

test("the live catalog reports its host and the bundled copy does not", () => {
  assert.match(slice("function q() {", "function N() {"), /xNoteImageOrigin\(s\.items\)/);
  assert.equal(app.split("xNoteImageOrigin(").length - 1, 2);
});

test("the lazy loader covers History and uses the current host", () => {
  assert.match(slice('var a = e("div", "history-card focusable"),', 'e("div", "history-progress"'), /data-poster-src/);
  const loader = slice("function wt(delay) {", "function railImageWindow(");
  assert.match(loader, /"\.poster, \.bento, \.history-card"/);
  assert.match(loader, /xLoadPoster\(img\)/);
  const image = poster(OLD);
  posterContext({ stored: "https://new.example" }).xLoadPoster(image);
  assert.equal(image.src, NEW);
});
