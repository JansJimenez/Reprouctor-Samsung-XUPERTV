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
const IDS = ["episodes", "config", "screen", "mode", "next"].map((n) => "psv-btn-" + n);
function menu(extra) {
  const nodes = {}, log = [];
  const node = (id) => nodes[id] || (nodes[id] = { id, style: {}, textContent: "" });
  IDS.forEach(node);
  const c = Object.assign({
    t: node, x: () => true, X: { playerItem: {}, streamMode: "normal" }, tn: "contain", zi: true, xe: null,
    hi: { querySelectorAll: () => IDS.map(node) }, at: (e) => e.style.display !== "none", rt: (e) => log.push("focus " + e.id),
    On: (skip) => log.push("close " + skip), Fr: () => log.push("search"), Dn: () => log.push("timer"), bn: () => c.X.playerItem,
    Tn: (item, smooth) => { c.X.streamMode = smooth ? "smooth" : "normal"; log.push("mode " + smooth); }, sr: () => log.push("restart"),
    xAspectModes: () => ["cover", "contain", "16-9", "4-3"],
    Zn: (mode, keep) => { c.tn = mode; log.push("screen " + mode + " " + keep); }, Bn: () => log.push("episodes"), er: () => log.push("audio"),
    Xn: (e) => log.push("play " + e.id), xNextEpisode: () => ({ id: "b" }), xUpdateVodModeBadge() {},
  }, extra);
  vm.runInNewContext(slice("function xMenuSmooth() {", "function Vn(e) {"), c);
  c.xMenuBind(); c.xMenuRefresh();
  return Object.assign(c, { log, node, visible: () => IDS.filter((id) => node(id).style.display !== "none").map((id) => id.slice(8)) });
}
test("one row of buttons: series show episodes and next, movies do not", () => {
  assert.deepEqual(menu().visible(), ["episodes", "config", "screen", "mode", "next"]);
  assert.deepEqual(menu({ x: () => false, xNextEpisode: () => null }).visible(), ["config", "screen", "mode"]);
  assert.deepEqual(menu({ xNextEpisode: () => null }).visible(), ["episodes", "config", "screen", "mode"]);
});
test("each button does its own thing", () => {
  const c = menu();
  c.node("psv-btn-episodes")._activate(); c.node("psv-btn-config")._activate(); c.node("psv-btn-next")._activate();
  assert.deepEqual(c.log, ["episodes", "audio", "play b"]);
});
test("Modo Fluido switches on and off and restarts playback", () => {
  const c = menu(), label = () => c.node("psv-mode-label").textContent;
  assert.equal(label(), "Modo Fluido: No");
  c.node("psv-btn-mode")._activate();
  assert.equal(label(), "Modo Fluido: Sí");
  assert.deepEqual(c.log, ["mode true", "timer", "restart"]);
  c.node("psv-btn-mode")._activate();
  assert.equal(label(), "Modo Fluido: No");
  assert.equal(menu({ X: { playerItem: {}, streamMode: "relay" } }).node("psv-mode-label").textContent, "Modo Fluido: Sí");
});
test("Pantalla goes through the four formats without saving them", () => {
  const c = menu(), seen = [c.node("psv-screen-label").textContent];
  for (let i = 0; i < 4; i++) { c.node("psv-btn-screen")._activate(); c.xMenuRefresh(); seen.push(c.node("psv-screen-label").textContent); }
  assert.deepEqual(seen, ["Pantalla: Original", "Pantalla: 16:9", "Pantalla: 4:3", "Pantalla: Completa", "Pantalla: Original"]);
  assert.ok(c.log.filter((l) => l.startsWith("screen")).every((l) => l.endsWith("undefined")));
});
test("arrows stay in the row, skip hidden buttons, and up goes to search", () => {
  const c = menu({ xNextEpisode: () => null });
  const go = (id, dir) => { c.log.length = 0; assert.equal(c.node("psv-btn-" + id)._onMove(dir), true); return c.log.slice(); };
  assert.deepEqual(go("episodes", "right"), ["focus psv-btn-config"]);
  assert.deepEqual(go("mode", "right"), []);
  assert.deepEqual(go("episodes", "left"), []);
  assert.deepEqual(go("config", "down"), []);
  assert.deepEqual(go("config", "up"), ["close true", "search"]);
});
test("the bar stays while the row is in use", () => {
  assert.match(slice("function ci() {", "function pi() {"), /if \(zi\) return ci\(\);/);
  assert.match(slice("function Pn() {", "function On(skipFocus) {"), /pi\(\)/);
});
test("the player uses the red of the app for focus and progress", () => {
  const block = css.slice(css.indexOf("/* --- 9. In-Player"), css.indexOf("/* --- 11."));
  assert.match(block, /\.psv-btn\.is-focused,\n\.psv-btn:hover \{[^}]*background: #e50914[^}]*color: #ffffff/);
  assert.match(block, /\.vod-seek-progress \{[^}]*background: #e50914/);
  assert.match(block, /\.pe-ep\.is-focused \{[^}]*background: #e50914/);
  assert.match(css, /\n\.dps-btn\.is-focused,\n\.dps-btn:hover \{[^}]*background: #e50914/);
  assert.match(html, /id="psv-btn-config"[\s\S]*Audio y subtítulos/);
  assert.match(html, /class="dps-header">Audio y subtítulos</);
  assert.doesNotMatch(html, />Salida<|>Ajuste de reproducir<|psv-episodes-row/);
});
test("dark text on the white seek bubble, red on the selected audio", () => {
  assert.match(css, /#vod-seekbar \.vod-seek-bubble \{\s*color: #141414 !important;/);
  assert.match(css, /#dialog-playsettings \.dps-btn\.is-selected\.is-focused \{\s*background: #e50914 !important;/);
});
test("redrawing the audio list keeps the focus on the same option", () => {
  const box = { children: [], appendChild(n) { this.children.push(n); } };
  const c = { Pi: box, a: (b) => (b.children = []), un: { k: { audio: "x" } }, Ln: () => "k", bn: () => ({}), $i: true, Xi: 0, X: {}, nr: (n) => n, or(i) { c.Xi = i; }, Dn() {},
    preferredAudioIndex: () => 0, audioTracks: () => ["es", "ja"], rt: (n) => (c.X.focus = n), e: () => ({ classList: { add() {} } }) };
  vm.runInNewContext(slice("function xFocusIndex(", "function refreshQualityOptions() {"), c);
  c.ar(); assert.equal(c.X.focus, undefined, "a list without focus does not steal it");
  c.X.focus = box.children[1]; box.children[1]._activate();
  assert.equal(c.X.focus, box.children[1]);
  assert.equal(c.X.focus.textContent, "ja");
});
