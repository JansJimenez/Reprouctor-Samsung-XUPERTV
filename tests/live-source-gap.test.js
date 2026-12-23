"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const src = fs.readFileSync(path.join(__dirname,
  "../webos/services/com.webosflux.xuptertv.fidelity.service/proxy.js"), "utf8").replace(/\r\n/g, "\n");
const cut = (name) => {
  const from = src.indexOf("function " + name + "(");
  return from < 0 ? "" : src.slice(from, src.indexOf("\n}\n", from) + 3);
};
const rewrite = new Function("hlsChildUrl",
  cut("skipSourceGaps") + cut("rewriteHlsManifest") + "return rewriteHlsManifest;")((t, base, u) => "/hls/" + u);

/* [start in ms, duration]: segment 5 hides a 54 s jump, as recorded on A&E FHD. */
const GAP = [[0, 5], [5000, 5], [10000, 5], [15000, 5], [20000, 5], [79000, 1], [80000, 5], [85000, 5], [90000, 5],
  [95000, 5], [100000, 5], [105000, 5], [110000, 5]];
const STEADY = GAP.map((s, i) => [i * 5000, 5]);
const list = (segs, first, opts) => "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-MEDIA-SEQUENCE:" + (700 + first) +
  "\n#EXT-X-TARGETDURATION:5\n" + segs.slice(first, first + 6).map((s, i) =>
    (opts && opts.noStart ? "" : "#EXT-SEGMENT:0-1/rd=" + (2300000000 + s[0]) + "\n") +
    "#EXTINF:" + s[1] + ", no desc\nseg" + (first + i) + ".ts").join("\n") + "\n" + (opts && opts.end || "");
function play(segs, is247, opts) {
  const state = { isLive: true };
  const out = [];
  for (let first = 0; first + 6 <= segs.length; first++) {
    const lines = rewrite(list(segs, first, opts), "tok", "http://x/", is247, first === 0, state).split("\n");
    const num = (tag) => Number((lines.find((l) => l.startsWith(tag)) || tag + "0").slice(tag.length));
    let seq = num("#EXT-X-MEDIA-SEQUENCE:"), disc = num("#EXT-X-DISCONTINUITY-SEQUENCE:");
    const items = [];
    for (const l of lines) {
      if (l === "#EXT-X-DISCONTINUITY") disc++;
      else if (l && l[0] !== "#") items.push({ name: l.replace("/hls/", ""), seq: seq++, disc });
    }
    out.push({ items, text: lines.join("\n") });
  }
  return out;
}
for (const is247 of [false, true])
  test("skips the live segment that hides a source gap" + (is247 ? " on 24/7 channels" : ""), () => {
    const seen = {};
    for (const { items, text } of play(GAP, is247)) {
      assert.ok(!items.some((s) => s.name === "seg5.ts"), text);
      assert.ok(items.length >= 3);
      assert.equal((text.match(/#EXTINF/g) || []).length, items.length);
      for (const s of items) {
        /* A segment never changes its number or its timeline between refreshes. */
        if (seen[s.name]) assert.deepEqual([s.seq, s.disc], seen[s.name], s.name + "\n" + text);
        seen[s.name] = [s.seq, s.disc];
      }
    }
    assert.equal(seen["seg6.ts"][0], seen["seg4.ts"][0] + 1);
    assert.equal(seen["seg4.ts"][1], 0);
    assert.equal(seen["seg6.ts"][1], 1);
    assert.equal(seen["seg12.ts"][1], 1);
  });

test("live playlists without gaps are delivered complete and untouched", () => {
  for (const opts of [undefined, { noStart: true }])
    play(STEADY, false, opts).forEach(({ text }, first) =>
      assert.equal(text, list(STEADY, first, opts).replace(/^seg/gm, "/hls/seg")));
});

test("finite playlists keep every segment even with a gap", () => {
  const [{ items, text }] = play(GAP, false, { end: "#EXT-X-ENDLIST\n" });
  assert.equal(items.length, 6);
  assert.doesNotMatch(text, /DISCONTINUITY/);
});
