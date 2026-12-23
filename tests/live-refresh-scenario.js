"use strict";
/* Standalone integration scenario for proxy.js live token refresh.
   Run in its own process because proxy.start keeps an HTTP server open. */
const assert = require("node:assert/strict");
const http = require("node:http");
const path = require("node:path");
const proxy = require(path.join(
  __dirname,
  "..",
  "webos/services/com.webosflux.xuptertv.fidelity.service/proxy.js"
));

function listen(handler) {
  return new Promise((resolve) => {
    const srv = http.createServer(handler);
    srv.listen(0, "127.0.0.1", () => resolve(srv));
  });
}
function base(srv) {
  return "http://127.0.0.1:" + srv.address().port;
}
function get(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") })
        );
      })
      .on("error", reject);
  });
}

(async () => {
  const segBytes = Buffer.alloc(188 * 3, 0x47);
  let refreshCalls = 0;
  let auth = "old";

  const oldSrv = await listen((req, res) => {
    res.writeHead(409, { "Content-Type": "text/plain" });
    res.end("expired");
  });
  const newSrv = await listen((req, res) => {
    if (req.headers["content-auth"] !== "fresh") {
      res.writeHead(409, { "Content-Type": "text/plain" });
      res.end("expired");
      return;
    }
    if (req.url.indexOf("/live/ch.m3u8") === 0) {
      res.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
      res.end(
        "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:5\n#EXT-X-MEDIA-SEQUENCE:10\n#EXTINF:5,\nseg1.ts\n"
      );
      return;
    }
    if (req.url.indexOf("/live/seg1.ts") === 0) {
      res.writeHead(200, { "Content-Type": "video/mp2t" });
      res.end(segBytes);
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  const freshSign = {
    headers: function () {
      return { "Content-Auth": "fresh" };
    },
    refresh: function (cb) {
      refreshCalls++;
      cb(null, {
        url: base(newSrv) + "/live/ch.m3u8",
        headers: { "Content-Auth": "fresh" },
        backupUrls: [],
        sign: freshSign,
      });
    },
  };
  const liveSign = {
    headers: function () {
      return { "Content-Auth": auth };
    },
    refresh: function (cb) {
      refreshCalls++;
      auth = "fresh";
      cb(null, {
        url: base(newSrv) + "/live/ch.m3u8",
        headers: { "Content-Auth": "fresh" },
        backupUrls: [],
        sign: freshSign,
      });
    },
  };

  await new Promise((resolve, reject) =>
    proxy.start((err) => (err ? reject(err) : resolve()))
  );
  const token = proxy.add(
    base(oldSrv) + "/live/ch.m3u8",
    { "Content-Auth": "old" },
    0,
    "",
    [],
    true,
    false,
    liveSign
  );

  const manifest = await get(
    proxy.baseUrl() + "/media/" + token + "/stream.m3u8"
  );
  assert.equal(manifest.status, 200, "manifest should recover after token refresh");
  assert.match(manifest.body, /\/hls\/[a-f0-9]{24}\//, "manifest should list proxied segment");
  assert.ok(refreshCalls >= 1, "sign.refresh must be called on persistent 409");
  assert.ok(
    proxy.stats().re409 >= 1,
    "re-sign attempt should be recorded before refresh"
  );

  // A segment still pointing at the old manifest origin must be rebased to the
  // refreshed manifest origin even though the manifest was refreshed earlier.
  const staleChild = base(oldSrv) + "/live/seg1.ts";
  const childPath =
    proxy.baseUrl() +
    "/hls/" +
    token +
    "/" +
    proxy.base64Url(staleChild);
  const seg = await get(childPath);
  assert.equal(seg.status, 200, "stale-origin segment should be rebased to fresh origin");
  assert.equal(Buffer.byteLength(seg.body, "utf8"), segBytes.length, "segment body intact");

  oldSrv.close();
  newSrv.close();
  process.exit(0);
})().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
