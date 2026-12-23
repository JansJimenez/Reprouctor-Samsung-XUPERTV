"use strict";
/* A CDN rejects every request. Runs in its own process because proxy.start
   keeps an HTTP server open. */
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const proxy = require(path.join(
  __dirname, "..", "webos/services/com.webosflux.xuptertv.fidelity.service/proxy.js"
));
const SECRET = "0123456789abcdef0123456789abcdef";
const server = http.createServer((_req, res) => {
  res.writeHead(409, { "Content-Type": "text/plain" });
  res.end("session busy token=" + SECRET + " http://cdn.test/x?y=1");
});
server.listen(0, "127.0.0.1", () => {
  const url = "http://127.0.0.1:" + server.address().port + "/live/ch.m3u8";
  const makeSign = () => ({
    headers: () => ({ "Content-Auth": "token=" + SECRET }),
    info: { kind: "semilla", sid: "same-session", cred: "same-credential" },
    refresh: (cb) => cb(null, { url, headers: {}, backupUrls: [], sign: makeSign() }),
  });
  proxy.start(() => {
    const token = proxy.add(url, {}, 0, "", [], true, false, makeSign());
    http.get(proxy.baseUrl() + "/media/" + token + "/stream.m3u8", (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => {
        const stats = proxy.stats();
        assert.equal(res.statusCode, 409);
        assert.match(body, /session busy/, "the player response must stay intact");
        assert.deepEqual(stats.live, {
          kind: "semilla", renewOk: 1, renewFail: 0, sameSession: 1, sameToken: 1,
        });
        assert.deepEqual(stats.auth.map((r) => r.step), ["primera", "refirmada", "renovada", "renovada"]);
        const last = stats.auth[3];
        assert.equal(last.host, "127.0.0.1");
        assert.equal(last.code, 409);
        assert.equal(last.k, "m3u8");
        assert.ok(Math.abs(last.lead - 30) <= 2, "signature lead: " + last.lead);
        assert.ok(Math.abs(last.tv) <= 2, "TV clock offset: " + last.tv);
        assert.match(last.why, /session busy/);
        const text = JSON.stringify([stats.auth, stats.live]);
        assert.equal(text.includes(SECRET), false);
        assert.equal(/https?:/.test(text), false);
        assert.equal(text.includes("same-session"), false);
        process.exit(0);
      });
    });
  });
});
