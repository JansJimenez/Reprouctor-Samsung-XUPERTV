const assert = require("node:assert/strict");
const dns = require("node:dns");
const { EventEmitter } = require("node:events");
const https = require("node:https");
const path = require("node:path");
const test = require("node:test");

const modulePath = path.resolve(
  __dirname,
  "../webos/services/com.webosflux.xuptertv.fidelity.service/dnsx.js"
);

// Loads a fresh dnsx with a fake DoH network. reply(ip) returns an answer or null to fail.
function harness(t, reply) {
  const state = { reply, asked: [], systemCalls: 0, now: 1e12 };
  t.mock.method(Date, "now", () => state.now);
  t.mock.method(dns, "lookup", (host, family, cb) => {
    state.systemCalls++;
    const error = new Error("getaddrinfo ENOTFOUND " + host);
    error.code = "ENOTFOUND";
    setImmediate(() => cb(error));
  });
  t.mock.method(https, "request", (options, onResponse) => {
    const req = new EventEmitter();
    let settled = false;
    state.asked.push(options.hostname);
    req.setTimeout = () => {};
    // Node reports an aborted pending request as an asynchronous socket error.
    req.abort = () => {
      if (settled) return;
      settled = true;
      setImmediate(() => req.emit("error", new Error("socket hang up")));
    };
    req.end = () => setImmediate(() => {
      if (settled) return;
      settled = true;
      const ip = state.reply(options.hostname);
      if (!ip) return req.emit("error", new Error("ECONNREFUSED"));
      const res = new EventEmitter();
      res.statusCode = 200;
      onResponse(res);
      res.emit("data", Buffer.from(JSON.stringify({ Answer: [{ type: 1, data: ip }] })));
      res.emit("end");
    });
    return req;
  });
  delete require.cache[modulePath];
  state.dnsx = require(modulePath);
  state.resolve = (host) => new Promise((done) => {
    state.dnsx.resolve(host, (error, result) => setImmediate(() => setImmediate(() => done({ error, result }))));
  });
  return state;
}

test("providers aborted after losing the race stay available", async (t) => {
  const net = harness(t, () => "203.0.113.7");
  await net.resolve("one.example");
  const first = net.asked.slice();
  net.asked.length = 0;
  await net.resolve("two.example");
  assert.deepEqual(net.asked, first, "healthy losers must not be quarantined");
});

test("providers that really fail are still quarantined", async (t) => {
  const net = harness(t, (ip) => (ip === "1.1.1.1" ? null : "203.0.113.7"));
  await net.resolve("one.example");
  net.asked.length = 0;
  await net.resolve("two.example");
  assert.equal(net.asked.includes("1.1.1.1"), false);
});

test("an expired DoH address is reused when DoH fails, before the operator DNS", async (t) => {
  const net = harness(t, () => "203.0.113.7");
  await net.resolve("cdn.example");
  net.now += 11 * 60 * 1000;
  net.reply = () => null;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = net.resolve("cdn.example");
  await new Promise((r) => setImmediate(() => setImmediate(r)));
  t.mock.timers.tick(600);
  const { error, result } = await pending;
  assert.equal(error, null);
  assert.deepEqual(result.ips, ["203.0.113.7"]);
  assert.equal(net.systemCalls, 0);
});

test("clearing a host discards its expired address", async (t) => {
  const net = harness(t, () => "203.0.113.7");
  await net.resolve("cdn.example");
  net.dnsx.clearCache("cdn.example");
  net.reply = () => null;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = net.resolve("cdn.example");
  await new Promise((r) => setImmediate(() => setImmediate(r)));
  t.mock.timers.tick(600);
  const { error } = await pending;
  assert.ok(error);
  assert.equal(net.systemCalls, 1);
});

test("a silent first wave is quarantined when the second wave answers", async (t) => {
  const net = harness(t, () => "203.0.113.7");
  const blocked = ["1.1.1.1", "1.0.0.1", "1.1.1.2", "1.0.0.2", "8.8.8.8", "8.8.4.4"];
  const request = https.request;
  t.mock.method(https, "request", (options, onResponse) => {
    const req = request(options, onResponse);
    if (blocked.includes(options.hostname)) req.end = () => {};
    return req;
  });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const pending = net.resolve("one.example");
  await new Promise((r) => setImmediate(() => setImmediate(r)));
  t.mock.timers.tick(600);
  await pending;
  net.asked.length = 0;
  await net.resolve("two.example");
  assert.equal(net.asked.length, 6);
  assert.equal(net.asked.some((ip) => blocked.includes(ip)), false);
});
