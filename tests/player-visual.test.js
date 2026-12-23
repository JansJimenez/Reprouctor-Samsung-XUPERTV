"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const root = path.join(__dirname, "../webos/fidelity");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8").replace(/\r\n/g, "\n");
const app = read("js/app.js"), html = read("index.html"), css = read("css/clean.css");
function slice(from, to) {
  const start = app.indexOf(from);
  const end = app.indexOf(to, start);
  assert.ok(start >= 0 && end > start, "missing block: " + from);
  return app.slice(start, end);
}
function element() {
  const set = new Set();
  return { style: {}, classList: { toggle: (c, on) => (on ? set.add(c) : set.delete(c)), contains: (c) => set.has(c) } };
}
function bar(extra) {
  const c = Object.assign({ X: { playerMode: "vod", playerItem: {}, playerEpisode: null }, Ae: {}, De: {}, Oe: { style: {} }, Ne: null, qe: null, xe: null, pn: [],
    Pe: element(), Me: element(), Ye: false, Ze: 0, Ir: 0, br: "", Cr: 0, Hr: () => 1462, Vr: () => 100, x: () => true, ii: (v) => Number(v) || 0 }, extra);
  vm.runInNewContext(slice("function oi(e, t) {", "function si(e) {"), c);
  c.xSeekBubble = {  style: {} };
  return c;
}
test("times are short and the right side counts down", () => {
  const c = bar();
  c.oi(519, 1462);
  assert.deepEqual([c.Ae.textContent, c.De.textContent], ["8:39", "-15:43"]);
  c.oi(3725, 8098);
  assert.deepEqual([c.Ae.textContent, c.De.textContent], ["1:02:05", "-1:12:53"]);
});
test("an unknown length is not invented", () => {
  const c = bar();
  c.oi(10, 0);
  assert.deepEqual([c.Ae.textContent, c.De.textContent], ["0:10", "--:--"]);
});
test("the bubble shows the target only while seeking", () => {
  const c = bar({ Ye: true, Ze: 731 });
  c.oi(100, 1462);
  assert.equal(c.xSeekBubble.textContent, "12:11");
  assert.equal(c.xSeekBubble.style.left, "50.00%");
  assert.ok(c.Pe.classList.contains("is-seeking") && c.Me.classList.contains("is-scrubbing"));
  c.Ye = false; c.Ir = 20;
  c.oi(100, 1462);
  assert.equal(c.xSeekBubble.textContent, "2:00");
  assert.ok(c.Pe.classList.contains("is-seeking") && !c.Me.classList.contains("is-scrubbing"));
  c.Ir = 0;
  c.oi(100, 1462);
  assert.equal(c.Pe.classList.contains("is-seeking"), false);
});

function heading(item, episode, series = true, seasons) {
  const c = { X: { playerItem: item, playerEpisode: episode, playerSeasonIndex: 0 }, x: () => series, Vn: () => seasons || [{ number: 1 }] };
  vm.runInNewContext(slice("function Un(e, t, a) {", "function Fn(e) {"), c);
  const h = c.xPlayerHeading(item, episode);
  return [h.title, h.sub];
}
test("the heading does not repeat the title", () => {
  assert.deepEqual(heading({ title: "One Piece T1" }, { number: 2, title: "One Piece T1_2" }), ["One Piece", "Temporada 1 · Episodio 2"]);
  assert.deepEqual(heading({ title: "Dark" }, { number: 3, title: "Pasado y presente" }, true, [{ number: 2 }]), ["Dark", "Temporada 2 · Episodio 3 · Pasado y presente"]);
  assert.deepEqual(heading({ title: "Terminator T2" }, null, false), ["Terminator T2", ""]);
});

test("dialog buttons are spaced without flex gap and leave room for the focus ring", () => {
  const rule = /\n\.dps-options \{([^}]*)\}/.exec(css)[1];
  assert.doesNotMatch(rule, /gap/);
  assert.match(rule, /padding: 6px/);
  assert.match(/\n\.dps-btn \{([^}]*)\}/.exec(css)[1], /margin: 6px 12px 6px 0/);
});
