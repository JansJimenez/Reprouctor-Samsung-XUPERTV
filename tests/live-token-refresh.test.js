"use strict";
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const serviceDir = path.join(
  root,
  "webos/services/com.webosflux.xuptertv.fidelity.service"
);

test("proxy live refresh rebases stale segments and updates signing context", () => {
  const run = spawnSync(
    process.execPath,
    [path.join(__dirname, "live-refresh-scenario.js")],
    { encoding: "utf8", timeout: 20000 }
  );
  assert.equal(
    run.status,
    0,
    "scenario failed:\n" + (run.stderr || "") + (run.stdout || "")
  );
});

test("in-flight segments reuse a session renewed by another request", () => {
  const run = spawnSync(
    process.execPath,
    [path.join(__dirname, "live-stale-sign-scenario.js")],
    { encoding: "utf8", timeout: 20000 }
  );
  assert.equal(
    run.status,
    0,
    "scenario failed:\n" + (run.stderr || "") + (run.stdout || "")
  );
});

test("resolveLive wires sign.refresh to a forced portal re-resolve", () => {
  const source = fs.readFileSync(path.join(serviceDir, "index.js"), "utf8");
  const handlers = {};
  const captured = { addArgs: null, magisCalls: [] };
  const resolveCalls = [];

  class FakeService {
    constructor() {}
    register(name, fn) {
      handlers[name] = fn;
    }
  }

  const magisStub = {
    resolveLive: function (code, cb, force) {
      captured.magisCalls.push({ code, force: !!force });
      if (captured.magisCalls.length === 1) {
        cb(null, {
          url: "http://old.example/live/ch1.m3u8",
          headers: { "Content-Auth": "old" },
          backupUrls: [],
          sign: { license: "L1", cdns: [{ host: "old.example", authBase: "token=aaa" }] },
          name: "Canal 1",
        });
      } else {
        cb(null, {
          url: "http://new.example/live/ch1.m3u8",
          headers: { "Content-Auth": "fresh" },
          backupUrls: ["http://backup.example/live/ch1.m3u8"],
          sign: { license: "L2", cdns: [{ host: "new.example", authBase: "token=bbb" }] },
          name: "Canal 1",
        });
      }
    },
    liveSignHeaders: function (ctx, url, now) {
      return { "Content-Auth": "license=" + ctx.license + ";host=" + url + ";t=" + now };
    },
  };
  const proxyStub = {
    start: function (cb) { cb(null); },
    add: function (url, headers, dur, ip, backups, live, is247, sign) {
      captured.addArgs = { url, headers, live, is247, sign };
      return "tok123";
    },
    baseUrl: function () { return "http://127.0.0.1:1"; },
  };
  const dnsxStub = {
    resolve: function (host, cb) { cb(null, { ips: ["1.2.3.4"] }); },
  };
  const noopModule = { init: function () {} };
  const sandbox = {
    require: function (name) {
      if (name === "webos-service") return FakeService;
      if (name === "./package.json") return { name: "test" };
      if (name === "fs") return { readFileSync: function () { throw new Error("no file"); } };
      if (name === "url") return require("url");
      if (name === "./magis") return magisStub;
      if (name === "./proxy") return proxyStub;
      if (name === "./dnsx") return dnsxStub;
      if (name === "./tvplus") return { resolve: function () {} };
      if (name === "http")
        return {
          globalAgent: {},
          createServer: function () {
            return {
              on: function () {},
              listen: function (port, host, cb) { if (cb) cb(); },
              setTimeout: function () {},
            };
          },
        };
      if (name === "https") return { globalAgent: {} };
      return noopModule;
    },
    console: console,
    process: { on: function () {}, exit: function () {}, version: "v0", platform: "linux", arch: "x64", uptime: function () { return 0; } },
    Buffer: Buffer,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
  };
  vm.runInNewContext(source, sandbox, { filename: "index.js" });

  assert.equal(typeof handlers.resolveLive, "function", "resolveLive must register");
  handlers.resolveLive({
    payload: { channelCode: "ch1", force: true },
    respond: function (obj) { resolveCalls.push(obj); },
  });

  const sign = captured.addArgs && captured.addArgs.sign;
  assert.ok(sign, "proxy.add must receive a sign context");
  assert.equal(typeof sign.headers, "function", "sign.headers must be callable");
  assert.equal(typeof sign.refresh, "function", "sign.refresh must be wired");

  let refreshed = null;
  sign.refresh(function (err, fresh) {
    refreshed = { err: err, fresh: fresh };
  });
  assert.ok(refreshed, "refresh callback must run");
  assert.ifError(refreshed.err);
  assert.equal(refreshed.fresh.url, "http://new.example/live/ch1.m3u8");
  assert.equal(refreshed.fresh.headers["Content-Auth"], "fresh");
  assert.deepEqual(
    Array.from(refreshed.fresh.backupUrls),
    ["http://backup.example/live/ch1.m3u8"]
  );
  assert.equal(typeof refreshed.fresh.sign.refresh, "function", "fresh sign must stay refreshable");
  assert.equal(
    captured.magisCalls[1] && captured.magisCalls[1].force,
    true,
    "refresh must force a fresh portal resolve"
  );
});
