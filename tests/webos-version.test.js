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
  return app.slice(start, app.indexOf(to, start));
};

// Runs the real detection, the startup deviceInfo callback and the container choice.
function detect({ palm = {}, ua = "Mozilla/5.0", late, before = true }) {
  let callback;
  const window = {
    PalmSystem: { deviceInfo: JSON.stringify(palm) },
    webOS: { deviceInfo: (cb) => { callback = cb; } },
  };
  const context = { window, navigator: { userAgent: ua }, X: {} };
  vm.runInNewContext(
    "var Tr = null, lateDeviceInfo = null;" +
      slice("function panelInfo() {", "function xHevcCapable() {") +
      slice("function _r() {", "/* Cuadros descartados") +
      "function boot() {" +
      slice("try {\n      window.webOS &&\n        \"function\" == typeof window.webOS.deviceInfo", "try {\n      !(function () {") +
      "}",
    context
  );
  if (before) vm.runInNewContext("xWebosVersion()", context);
  vm.runInNewContext("boot()", context);
  if (late) callback(late);
  return {
    version: vm.runInNewContext("xWebosVersion()", context),
    container: vm.runInNewContext("_r()", context),
  };
}

test("late firmware data does not replace the detected webOS version", () => {
  for (const [model, firmware] of [["50UP7750PSB", "03.61.10"], ["55UP7750PSB", "03.53.20"], ["OLED48A1PSA", "03.60.96"]]) {
    assert.deepEqual(
      detect({ palm: { modelName: model }, late: { modelName: model, version: firmware, versionMajor: 3, sdkVersion: "6.3.0" } }),
      { version: 6.3, container: "ts" },
      model
    );
  }
});

test("the model floor applies when sdkVersion also reports firmware", () => {
  assert.deepEqual(
    detect({ late: { modelName: "50UP7750PSB", version: "03.61.10", sdkVersion: "3.61" } }),
    { version: 6, container: "ts" }
  );
});

test("a webOS 3 TV keeps fMP4 even if its firmware number is higher", () => {
  assert.deepEqual(
    detect({ palm: { modelName: "49LJ550T-SB" }, ua: "Chrome/38.0", late: { modelName: "49LJ550T-SB", version: "05.30.40", sdkVersion: "3.9.0" } }),
    { version: 3.9, container: "mp4" }
  );
});

test("a webOS 22 TV reports the platform instead of firmware 43.22", () => {
  assert.equal(
    detect({ palm: { modelName: "55QNED80BSG" }, late: { modelName: "55QNED80BSG", version: "43.22.55", sdkVersion: "7.4.0" } }).version,
    7.4
  );
});

test("detection keeps working without late data or a platform version", () => {
  assert.deepEqual(detect({ palm: { platformVersion: "4.1.0" } }), { version: 4.1, container: "ts" });
  assert.deepEqual(
    detect({ palm: { platformVersion: "4.1.0" }, late: { version: "05.10.03" } }),
    { version: 4.1, container: "ts" }
  );
  assert.deepEqual(detect({ ua: "Chrome/53.0" }), { version: 3.5, container: "mp4" });
});

// Runs the real decoder-error retry block once and returns what is requested next.
function retryAfterDecoderError(platformVersion) {
  const context = {
    window: { PalmSystem: { deviceInfo: JSON.stringify({ platformVersion }) } },
    navigator: { userAgent: "Mozilla/5.0" },
    X: { playerMode: "vod", playerItem: "movie", streamMode: "smooth" },
    xe: null, hints: [], requested: [], smoothTsRetryKey: "", xSmoothExit: null,
    xDecodedFrames: () => 0, xVideoDecodedBytes: () => 0, Lr() {},
    jr: (text) => context.hints.push(text),
    setTimeout: (fn) => fn(),
    sr: () => context.requested.push(vm.runInNewContext("_r()", context)),
  };
  vm.runInNewContext(
    "var Tr = null, lateDeviceInfo = null;" +
      slice("function panelInfo() {", "function xHevcCapable() {") +
      slice("function _r() {", "/* Cuadros descartados") +
      "function fail(sfKey, sfItem, t) {" +
      slice("if (smoothTsRetryKey !== sfKey) {", "if (smoothFallbackKey !== sfKey) {") +
      "}",
    context
  );
  const first = vm.runInNewContext("_r()", context);
  vm.runInNewContext('fail("movie", "movie", 3)', context);
  vm.runInNewContext('fail("movie", "movie", 3)', context);
  return { first, requested: context.requested, reported: context.xSmoothExit.container };
}

test("a decoder error retries Smooth Mode once in the other container", () => {
  assert.deepEqual(retryAfterDecoderError("6.3.0"), { first: "ts", requested: ["mp4"], reported: "ts" });
  assert.deepEqual(retryAfterDecoderError("3.5.0"), { first: "mp4", requested: ["ts"], reported: "mp4" });
});

test("a 2017 UJ TV with firmware 06.10 is detected as webOS 3", () => {
  assert.deepEqual(
    detect({ palm: { modelName: "49UJ6320-SA" }, late: { modelName: "49UJ6320-SA", version: "06.10.30", sdkVersion: "3.9.0" } }),
    { version: 3.9, container: "mp4" }
  );
});
