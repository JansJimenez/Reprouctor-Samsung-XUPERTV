"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const src = fs.readFileSync(path.join(__dirname,
  "../webos/services/com.webosflux.xuptertv.fidelity.service/magis.js"), "utf8").replace(/\r\n/g, "\n");
const cut = (name) => {
  const from = src.indexOf("function " + name + "(");
  return src.slice(from, src.indexOf("\n}\n", from) + 3);
};
const liveCdnsOf = new Function(cut("bareHost") + cut("liveCdnsOf") + "return liveCdnsOf;")();
const cdn = (main, spare, type) => ({
  tag: "live", main_addr: "http://" + main, spared_addr: spare,
  url_list: [{ sign_type: type, url: "sign_type=" + type + "&token=" + "a".repeat(32) }],
});
const hosts = (list) => liveCdnsOf({ cdn_list: list }).map((c) => c.cflHost);

test("live backups leave out servers that need another signature", () => {
  /* Those servers answered 403 to every request and kept the channel stuck. */
  assert.deepEqual(hosts([cdn("cs1.test", "cs2.test", "cs"), cdn("good1.test", "good2.test", "cfl")]),
    ["good1.test", "good2.test"]);
});

test("live still uses the other servers when the portal offers nothing else", () => {
  assert.deepEqual(hosts([cdn("cs1.test", "cs2.test", "cs")]), ["cs1.test", "cs2.test"]);
});
