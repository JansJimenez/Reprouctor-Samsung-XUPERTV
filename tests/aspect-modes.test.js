'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const app = fs.readFileSync(path.join(__dirname, '../webos/fidelity/js/app.js'), 'utf8').replace(/\r\n/g, '\n');
function slice(from, to) {
  const start = app.indexOf(from);
  const end = app.indexOf(to, start);
  assert.ok(start >= 0 && end > start, 'missing block: ' + from);
  return app.slice(start, end);
}

function tv(version, saved) {
  const nodes = {};
  const c = {
    X: { playback: { screen: saved } }, tn: 'contain', applied: null,
    xWebosVersion: () => version, t: (id) => nodes[id] || (nodes[id] = { style: {} }), Dn() {}, gn() {},
    Ba: (parent, top, label, options, key, selected) => { c.setting = { options, selected }; }
  };
  c.Zn = (mode) => { c.tn = c.applied = mode; };
  vm.runInNewContext(slice('  function xAspectModes() {', '  function nn() {'), c);
  vm.runInNewContext(slice('  function xMenuBind() {', '  function Vn(e) {'), Object.assign(c, { hi: null, xMenuMove() {} }));
  vm.runInNewContext('var en, enBg, Zi, Ki, Ji;' + slice('  function nn() {', '  function rn() {') + 'nn();', c);
  vm.runInNewContext('var t = {};' + slice('          Ba(\n            t,\n            356,', '          Ba(\n            t,\n            440,').trim().replace(/,$/, ';'), Object.assign({}, c, { t: undefined, Ba: c.Ba }));
  return c;
}
const cycle = (c) => {
  const seen = [];
  c.xMenuBind();
  for (let i = 0; i < 4; i++) { c.t('psv-btn-screen')._activate(); seen.push(c.tn); }
  return seen.join(' ');
};

test('TVs that cannot stretch video only offer Completa and Original', () => {
  for (const version of [2, 3, 4.1, 5.5]) {
    const c = tv(version, 1);
    assert.deepEqual([...c.setting.options], ['Pantalla completa', 'Normal']);
    assert.equal(cycle(c), 'cover contain cover contain');
  }
});

test('a saved 16:9 or 4:3 falls back to Original on those TVs', () => {
  for (const saved of [2, 3]) {
    const c = tv(4, saved);
    assert.equal(c.applied, 'contain');
    assert.equal(c.setting.selected, 1);
  }
  assert.equal(tv(4, 0).applied, 'cover');
  assert.equal(tv(4, 0).setting.selected, 0);
});

test('newer or unidentified TVs keep the four modes and the saved one', () => {
  for (const version of [0, 6, 10]) {
    const c = tv(version, 3);
    assert.equal(c.applied, '4-3');
    assert.equal(c.setting.options.length, 4);
    assert.equal(c.setting.selected, 3);
    assert.equal(cycle(c), 'cover contain 16-9 4-3');
  }
});

test('the menu choice lasts for what is being watched and is never saved', () => {
  const zn = slice('  function Zn(e', '  function er(e)');
  const classes = new Set();
  const c = {
    tn: 'contain', X: { playback: { screen: 1 } }, saved: 0, Y() { c.saved++; }, applyAspectBox() {}, xMenuRefresh() {},
    xWebosVersion: () => 4,
    xe: { classList: { add: (n) => classes.add(n), remove: (...n) => n.forEach((x) => classes.delete(x)) } }
  };
  vm.runInNewContext(slice('  function xAspectModes() {', '  function nn() {') + zn + 'Zn("cover", !0);', c);
  assert.ok(classes.has('aspect-cover'));
  assert.equal(c.X.playback.screen, 1);
  assert.equal(c.saved, 0);
  vm.runInNewContext('Zn(xAspectDefault());', c);
  assert.deepEqual([...classes], ['aspect-contain']);
});

test('every playback starts in the default format', () => {
  const open = slice('  function Yr(e, t, a) {', '"vod" === e && t && xn(t)');
  assert.match(open, /\(X\.playerMode = e\),\s*Zn\(xAspectDefault\(\)\)/);
  const start = app.lastIndexOf('((X.playerMode = "vod"),', app.indexOf('  function Yr(e, t, a) {'));
  assert.match(app.slice(start, start + 200), /n \|\| Zn\(xAspectDefault\(\)\)/, 'returning to a paused video keeps its format');
});

test('a format saved by earlier versions goes back to Original once', () => {
  const block = slice('    try {\n      if (!localStorage.getItem("xuper_aspect_original_v2"))', '    var a = J($, null);');
  const store = {};
  const c = { X: { playback: { screen: 0 } }, G: 'g', K() {}, localStorage: { getItem: (k) => store[k] || null, setItem: (k, v) => { store[k] = v; } } };
  vm.runInNewContext(block, c);
  assert.equal(c.X.playback.screen, 1);
  c.X.playback.screen = 0;
  vm.runInNewContext(block, c);
  assert.equal(c.X.playback.screen, 0, 'a later choice in Settings is respected');
});
