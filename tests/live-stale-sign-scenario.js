"use strict";
/* Two segments are in flight with the same expired signature. The first one
   renews the session; the second gets its 409 afterwards and must adopt that
   renewal instead of opening another session. Runs in its own process because
   proxy.start keeps an HTTP server open. */
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const service = path.join(
  __dirname,
  "..",
  "webos/services/com.webosflux.xuptertv.fidelity.service"
);
const dnsx = require(path.join(service, "dnsx.js"));
const proxy = require(path.join(service, "proxy.js"));

// Different addresses on the same port prove which IP the proxy dialed.
const IPS = { "old.test": "127.0.0.1", "new.test": "127.0.0.2" };
dnsx.cached = (host) => (IPS[host] ? { ips: [IPS[host]] } : null);

const listen = (handler, port, ip) =>
  new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.on("error", reject);
    server.listen(port, ip, () => resolve(server));
  });
const get = (url) =>
  new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
      })
      .on("error", reject);
  });

(async () => {
  let refreshCalls = 0;
  let valid = "session-0-expired";
  let secondHits = 0;
  let releaseSecond;
  const secondHeld = new Promise((resolve) => (releaseSecond = resolve));
  let secondArrived;
  const secondWaiting = new Promise((resolve) => (secondArrived = resolve));

  const reject409 = (res) => {
    res.writeHead(409);
    res.end("conflict");
  };
  const oldServer = await listen(async (req, res) => {
    if (req.url === "/live/b.ts" && ++secondHits === 2) {
      secondArrived();
      await secondHeld;
    }
    reject409(res);
  }, 0, IPS["old.test"]);
  const port = oldServer.address().port;
  const newServer = await listen((req, res) => {
    if (req.headers["content-auth"] !== valid) return reject409(res);
    res.writeHead(200, { "Content-Type": "video/mp2t" });
    res.end(Buffer.alloc(188, 0x47));
  }, port, IPS["new.test"]);

  const makeSign = (session) => ({
    headers: () => ({ "Content-Auth": session }),
    refresh: (cb) => {
      refreshCalls++;
      valid = "session-" + refreshCalls;
      cb(null, {
        url: "http://new.test:" + port + "/live/ch.m3u8",
        headers: { "Content-Auth": valid },
        backupUrls: [],
        sign: makeSign(valid),
      });
    },
  });

  await new Promise((resolve, reject) =>
    proxy.start((err) => (err ? reject(err) : resolve()))
  );
  const token = proxy.add(
    "http://old.test:" + port + "/live/ch.m3u8",
    {},
    0,
    "",
    [],
    true,
    false,
    makeSign("session-0")
  );
  const segment = (name) =>
    get(
      proxy.baseUrl() + "/hls/" + token + "/" +
        proxy.base64Url("http://old.test:" + port + "/live/" + name)
    );

  const second = segment("b.ts");
  await secondWaiting;
  assert.equal(
    await segment("a.ts"),
    200,
    "a rebased segment must dial the new host, not the old pinned IP"
  );
  assert.equal(refreshCalls, 1);
  releaseSecond();
  assert.equal(await second, 200, "the late segment must recover");
  assert.equal(refreshCalls, 1, "the late segment must reuse the renewed session");

  process.exit(0);
})().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
