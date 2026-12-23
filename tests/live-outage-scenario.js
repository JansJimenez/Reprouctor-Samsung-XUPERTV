"use strict";
/* Plays a live channel through the real proxy while both CDNs fail for a while. */
const http = require("node:http");
const path = require("node:path");
const print = console.log;
console.log = () => {};
const proxy = require(path.join(__dirname,
  "../webos/services/com.webosflux.xuptertv.fidelity.service/proxy.js"));
let mode = "ok";
let seq = 100;
const cdn = http.createServer((q, r) => {
  if (mode === "reset") return q.socket.destroy();
  if (mode !== "ok") return r.writeHead(Number(mode)), r.end("down");
  r.writeHead(200, { "Content-Type": "application/vnd.apple.mpegurl" });
  r.end(`#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXT-X-MEDIA-SEQUENCE:${seq}\n#EXTINF:5,\nseg${seq}.ts\n#EXTINF:5,\nseg${seq + 1}.ts\n`);
  seq++;
});
const get = (url) => new Promise((resolve) => {
  http.get(url, (r) => {
    let body = "";
    r.on("data", (d) => (body += d));
    r.on("end", () => resolve({ status: r.statusCode, body }));
  });
});
cdn.listen(0, "127.0.0.1", () => {
  const base = "http://127.0.0.1:" + cdn.address().port;
  proxy.start(async () => {
    const out = {};
    const realNow = Date.now;
    for (const live of [true, false])
      for (const fail of ["503", "404", "reset"]) {
        const token = proxy.add(base + "/a.m3u8", {}, 0, "", [base + "/b.m3u8"], live, false, null);
        const url = proxy.baseUrl() + "/media/" + token + "/stream.m3u8";
        const before = await get(url);
        mode = fail;
        const during = await get(url);
        Date.now = () => realNow() + 60000;
        const long = await get(url);
        Date.now = realNow;
        mode = "ok";
        const after = await get(url);
        out[(live ? "live " : "vod ") + fail] = {
          before: before.status, during: during.status, same: during.body === before.body,
          notes: proxy.stats().auth.map((x) => [x.k, x.code, x.step, x.why].join(" ").trim()),
          long: long.status, after: after.status, moved: after.body !== before.body,
        };
      }
    print(JSON.stringify(out));
    process.exit(0);
  });
});
