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
  const start = app.indexOf(from), end = app.indexOf(to, start);
  assert.ok(start >= 0 && end > start, "missing block: " + from);
  return app.slice(start, end);
}
function harness(extra) {
  const eps = [{ id: "a", number: 1 }, { id: "b", number: 2 }], played = [], notes = [], nodes = {};
  const node = (id) => nodes[id] || (nodes[id] = {
    style: {}, set: new Set(),
    classList: { add(c) { nodes[id].set.add(c); }, remove(c) { nodes[id].set.delete(c); } },
  });
  const item = { id: "s", title: "One Piece T1", poster: "p.jpg", episodes: eps };
  const c = Object.assign({
    X: { screen: "player", playerMode: "vod", playerItem: item, playerEpisode: eps[0], playerSeasonIndex: 0 },
    xe: { currentTime: 1455, duration: 1462 }, br: false, Cr: 0, zi: false, ji: false, Ye: false, Ht: false, Ut: false, dt: 0, lastBackKeyDown: 0,
    t: node, x: () => true, Vn: () => [{ _episodes: eps }], Xn: (e) => played.push(e.id), $n: (i, e) => played.push("auto " + e.id),
    jr: (m) => notes.push(m), Hr: () => 1462, Vr: () => c.xe.currentTime, setResumePosition() {}, showLoadingBackdrop() {}, Gn() {}, Hn() {},
    xRealDurations: { a: 1462 }, xDurationKey: (i, e) => String((e && e.id) || i.id), xLoadArt: (u, w, done) => done(u),
    xPlayerHeading: (i, e) => ({ title: "One Piece", sub: "Temporada 1 · Episodio " + e.number }),
    DialogManager: { isOpen: () => false }, console: { log() {}, warn() {} }, Date,
  }, extra);
  vm.runInNewContext(slice('var autoNextKey = "",', "function Jn("), c);
  c.chapterLoadedAt = 1;
  return Object.assign(c, { played, notes, shown: () => !!nodes["player-next"] && nodes["player-next"].set.has("is-active"), node });
}
test("the card appears in the last 10 seconds and counts down", () => {
  const c = harness();
  c.xNextCardUpdate(1450); assert.equal(c.shown(), false);
  c.xNextCardUpdate(1452.4); assert.equal(c.shown(), true);
  assert.equal(c.node("player-next-count").textContent, "Siguiente episodio en 10 s");
  c.xNextCardUpdate(1459.5);
  assert.equal(c.node("player-next-count").textContent, "Siguiente episodio en 3 s");
  c.xNextCardUpdate(1200); assert.equal(c.shown(), false, "seeking back hides it");
});
test("no card without a trusted end, a next episode, or a free screen", () => {
  const at = (extra, change) => { const c = harness(extra); change && change(c); c.xNextCardUpdate(1455); return c.shown(); };
  assert.equal(at({ xRealDurations: {}, br: true }), false);
  assert.equal(at({ xRealDurations: {} }), true, "Normal Mode trusts the video");
  assert.equal(at({}, (c) => (c.X.playerEpisode = c.X.playerItem.episodes[1])), false);
  assert.equal(at({ x: () => false }), false);
  assert.equal(at({}, (c) => (c.X.playerMode = "live")), false);
  for (const flag of ["zi", "ji", "Ye", "Ht", "Ut"]) assert.equal(at({ [flag]: true }), false, flag);
  assert.equal(at({}, (c) => (c.X.episodeBrowserOpen = true)), false);
});
test("OK plays the next episode now", () => {
  const c = harness();
  assert.equal(c.xNextCardKey(13, ""), false, "OK keeps its use without the card");
  c.xNextCardUpdate(1455);
  assert.equal(c.xNextCardKey(37, ""), false, "arrows keep their use");
  assert.equal(c.xNextCardKey(13, ""), true);
  assert.deepEqual(c.played, ["b"]); assert.equal(c.shown(), false);
});
test("BACK cancels and the end does not advance; rewinding offers it again", () => {
  const c = harness();
  assert.equal(c.xNextCardKey(461, ""), false);
  c.xNextCardUpdate(1455);
  assert.equal(c.xNextCardKey(461, ""), true);
  assert.ok(c.lastBackKeyDown > 0 && c.dt > 0, "popstate must not leave the player");
  c.xNextCardUpdate(1456); assert.equal(c.shown(), false);
  c.xe.currentTime = 1461; c.Qn();
  assert.deepEqual([c.played, c.notes], [[], ["Fin del episodio"]]);
  c.xNextCardUpdate(1300); c.xNextCardUpdate(1455); assert.equal(c.shown(), true);
});
test("without cancelling, the end still advances", () => {
  const c = harness(); c.xNextCardUpdate(1455);
  c.xe.currentTime = 1461; c.Qn();
  assert.deepEqual(c.played, ["auto b"]);
});
test("the card is wired to keys, time and cleanup", () => {
  const keys = slice("function ut(e) {", "function openUrlKeyboard");
  assert.ok(keys.indexOf("xNextCardKey(t, a)") > 0 && keys.indexOf("xNextCardKey(t, a)") < keys.indexOf("DialogManager.handleBack()"));
  assert.equal((app.match(/sn\(e, n\), xNextCardUpdate\(e\)/g) || []).length, 2);
  assert.match(slice("function zr(skipAbort) {", "vodLoaded = null;"), /xNextCardHide\(\)/);
  assert.doesNotMatch(html + app, /player-next-(image|title)/, "the card has only the notice and its buttons");
  assert.match(html, /id="player-next"[\s\S]*Ver ahora[\s\S]*Cancelar/);
});
