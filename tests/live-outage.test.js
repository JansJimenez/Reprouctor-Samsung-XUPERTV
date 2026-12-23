"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const out = JSON.parse(execFileSync(process.execPath,
  ["--no-deprecation", "--no-warnings", path.join(__dirname, "live-outage-scenario.js")], { encoding: "utf8", timeout: 30000 }));

for (const [fail, status] of [["503", 503], ["404", 404], ["reset", 502]]) {
  test("a short CDN failure (" + fail + ") keeps the live channel on its last playlist", () => {
    const r = out["live " + fail];
    assert.equal(r.before, 200);
    assert.equal(r.during, 200);
    assert.ok(r.same, "serves the last good playlist");
    assert.equal(r.long, status, "a long outage still reaches the player");
    assert.equal(r.after, 200);
    assert.ok(r.moved, "continues with the fresh playlist");
  });
  test("a playlist that is not live still reports the failure (" + fail + ")", () => {
    assert.equal(out["vod " + fail].during, status);
  });
}
test("diagnostics record once why each good server failed", () => {
  assert.equal(out["live 503"].notes.filter((n) => n === "m3u8 503 caida").length, 2);
  assert.ok(out["live 404"].notes.includes("m3u8 404 caida"));
  assert.ok(out["live reset"].notes.some((n) => /^m3u8 0 caida [A-Z]+/.test(n)), out["live reset"].notes.join("|"));
  assert.ok(out["live reset"].notes.length <= 6);
});
