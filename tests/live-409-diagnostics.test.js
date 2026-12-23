"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { EventEmitter } = require("node:events");
const path = require("node:path");
const test = require("node:test");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const serviceDir = path.join(root, "webos/services/com.webosflux.xuptertv.fidelity.service");

// Loads magis.js with no disk, timers or network. `post` replaces the portal request.
function loadMagis(files = {}) {
  const source = fs.readFileSync(path.join(serviceDir, "magis.js"), "utf8");
  const seeds = [1, 2, 3].map((n) => ({ userId: "seed" + n, userToken: "seedtoken" + n, sn: "sn" + n, exp: 4e9 }));
  const fakeFs = {
    readFileSync(file) {
      if (file in files) return files[file];
      if (String(file).endsWith("seeds-fallback.json")) return JSON.stringify({ seeds });
      throw new Error("ENOENT");
    },
    writeFileSync(file, data) { files[file] = String(data); },
    unlinkSync(file) { delete files[file]; },
  };
  const offline = () => {
    const req = new EventEmitter();
    Object.assign(req, { end() {}, write() {}, abort() {}, setTimeout() {} });
    setImmediate(() => req.emit("error", new Error("offline")));
    return req;
  };
  const fakeHttp = { request: offline, get: offline, Agent: function () {}, globalAgent: {} };
  const load = (name) =>
    name === "fs" ? fakeFs : name === "http" || name === "https" ? fakeHttp : require(name.startsWith("./") ? path.join(serviceDir, name) : name);
  const hook = `
    module.exports.__test = {
      setPost: function (f) { post = f; },
      carry: function (s) { carriedLiveSeed = { seed: s, at: Date.now() }; },
    };`;
  const module = { exports: {} };
  new Function("require", "module", "exports", "__dirname", "setTimeout", "setInterval", "console", source + hook)(
    load, module, module.exports, serviceDir,
    // Short waits run at once; startup and timeout timers never fire.
    (fn, ms) => ((ms || 0) < 1000 ? setImmediate(fn) : 0), () => 0, { log() {} }
  );
  return { magis: module.exports, files, seeds };
}
const resolveLive = (magis) =>
  new Promise((done) => magis.resolveLive("ch1", (error) => done(error), true));
const own = { userId: "me", userToken: "my-own-token", sn: "abc" };

test("a manual session is not replaced by the remembered live seed", async () => {
  const { magis, seeds } = loadMagis();
  const users = [];
  magis.setManualSession(own);
  magis.__test.carry(seeds[0]);
  magis.__test.setPost((_path, body, cb) => { users.push(body.userId); cb(new Error("network down")); });
  await resolveLive(magis);
  assert.ok(users.length > 0);
  assert.deepEqual([...new Set(users)], ["me"]);
});

test("a rejected manual session reports the error instead of switching identity", async () => {
  for (const portalCode of ["aaa100027", "aaa100028", "portal100024", undefined]) {
    const { magis } = loadMagis();
    const paths = [];
    magis.setManualSession(own);
    magis.__test.setPost((requestPath, _body, cb) => {
      paths.push(requestPath);
      const error = new Error("rejected");
      if (portalCode) error.portalCode = portalCode;
      cb(error);
    });
    const result = await resolveLive(magis);
    assert.ok(result instanceof Error, "must report " + portalCode);
    assert.equal(magis.session.userId, "me");
    assert.equal(magis.session.usesSeed, false);
    assert.deepEqual(paths.filter((p) => !p.includes("startPlayLive")), []);
  }
});

test("a manual session survives a service restart and its age limit", () => {
  const files = {};
  loadMagis(files).magis.setManualSession(own);
  const stored = JSON.parse(files["/tmp/xuper-session.json"]);
  stored.at = Date.now() - 24 * 36e5;
  files["/tmp/xuper-session.json"] = JSON.stringify(stored);
  const { magis } = loadMagis(files);
  assert.equal(magis.session.userId, "me");
  let session;
  magis.__test.setPost(() => assert.fail("must not activate another device"));
  magis.ensureSession((_error, current) => { session = current; });
  assert.equal(session.userId, "me");
  assert.equal(magis.sessionKind(), "propia");
});

test("without a manual session the seed fallback still works", async () => {
  const { magis } = loadMagis();
  const users = [];
  magis.session.ready = true;
  Object.assign(magis.session, { userId: "device", userToken: "device-token", at: Date.now() });
  assert.equal(magis.sessionKind(), "dispositivo");
  magis.__test.setPost((_path, body, cb) => { users.push(body.userId); cb(new Error("network down")); });
  await resolveLive(magis);
  assert.ok(users.some((id) => /^seed/.test(id || "")));
  assert.equal(magis.sessionKind(), "semilla");
});

test("proxy stats explain a persistent 409 without exposing credentials", () => {
  const run = spawnSync(process.execPath, ["--no-deprecation", path.join(__dirname, "live-409-stats-scenario.js")], {
    encoding: "utf8", timeout: 20000,
  });
  assert.equal(run.status, 0, run.stderr + run.stdout);
});

test("the support report prints the 409 diagnosis", () => {
  const app = fs.readFileSync(path.join(root, "webos/fidelity/js/app.js"), "utf8");
  const start = app.indexOf("function liveAuthReportLines(");
  assert.notEqual(start, -1);
  const source = app.slice(start, app.indexOf("\n  function ", start + 10));
  const lines = new Function("Ka", source + "; return liveAuthReportLines;")(String);
  assert.deepEqual(Array.from(lines(null, 0)), []);
  assert.deepEqual(
    Array.from(lines({
      live: { kind: "semilla", renewOk: 2, renewFail: 1, sameSession: 2, sameToken: 1 },
      auth: [{ at: 1000, k: "m3u8", host: "cdn.test", code: 409, step: "renovada", lead: 30, tv: -4, why: "busy" }],
    }, 6000)),
    [
      "SESION VIVO: semilla | renovaciones ok 2, fallidas 1 | misma sesion 2 | misma credencial CDN 1",
      "RECHAZOS: hace 5s m3u8 cdn.test c=409 renovada firma=+30s reloj=-4s (busy)",
    ]
  );
});
