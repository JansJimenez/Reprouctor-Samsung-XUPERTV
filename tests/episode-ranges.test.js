'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../webos/fidelity/js/app.js'), 'utf8').replace(/\r\n/g, '\n');
const from = source.indexOf('  function changeEpisodePage(e, t) {');
const code = source.slice(from, source.indexOf('  function Wn(e, t) {', from));

function node(cls, text) {
  const names = new Set(cls ? cls.split(' ') : []);
  const el = {
    contains: (c) => el.all().includes(c), children: [], style: {}, textContent: text || '', scrollLeft: 0, offsetLeft: 0, clientWidth: 100, offsetWidth: 100,
    classList: { add: (n) => names.add(n), remove: (n) => names.delete(n), contains: (n) => names.has(n), toggle: (n, on) => (on ? names.add(n) : names.delete(n)) },
    appendChild(c) { el.children.push(c); },
    all() { return el.children.reduce((out, c) => out.concat(c, c.all()), []); },
    querySelectorAll: (s) => el.all().filter((c) => s.slice(1).split('.').every((n) => c.classList.contains(n))),
    querySelector: (s) => el.querySelectorAll(s)[0] || null
  };
  return el;
}

function open(count, playing, seasons) {
  const episodes = Array.from({ length: count }, (_, i) => ({ id: 'e' + (i + 1), number: i + 1 }));
  const season = { id: 's1', number: 1, _episodes: episodes };
  const item = { id: 'show', seasons: [season].concat(seasons || []) };
  const nodes = {};
  const timers = [];
  const c = {
    X: { playerItem: item, playerEpisode: playing ? episodes[playing - 1] : null, browserSeason: 0, episodeBrowserPage: -1, episodeBrowserOpen: true, focus: null },
    Ai: node(), Ii: node(), Ei: node(),
    t: (id) => nodes[id] || (nodes[id] = node()),
    e: (tag, cls, text) => node(cls, text), a: (el) => { el.children = []; }, n: () => null, playSvg: () => '', Fn: () => '', Un: (s, ep) => 'Episodio ' + ep.number,
    Vn: (s) => s.seasons, Hn() {}, Xn: (ep) => { c.played = ep.number; }, rt: (el) => { c.X.focus = el; el._onFocus && el._onFocus(); },
    at: (el) => el.style.display !== 'none', ot: (el) => el.children[0], xLoadArt() {},
    sameEpisode: (a, b) => a.id === b.id,
    setTimeout: (fn) => { timers.push(fn); return timers.length; }, clearTimeout: (id) => { timers[id - 1] = null; }
  };
  (seasons ? [0, 1] : [0]).forEach(() => c.Ii.appendChild(node('pe-season focusable')));
  vm.runInNewContext(code + '\njn(X.playerItem, X.playerItem.seasons[0]);', c);
  return Object.assign(c, {
    ranges: c.t('pe-ranges'),
    rows: () => c.Ai.querySelectorAll('.pe-ep').map((r) => Number(r.children[0].textContent)),
    selected: () => c.ranges.children.filter((r) => r.classList.contains('is-selected')).map((r) => r.textContent).join(),
    flush: () => timers.splice(0).forEach((fn) => fn && fn())
  });
}

test('a 1180 episode series offers every range and opens on the one being watched', () => {
  const c = open(1180, 1000);
  const labels = c.ranges.children.map((r) => r.textContent);
  assert.equal(labels.length, 24);
  assert.equal(labels[0], '1-50');
  assert.equal(labels[23], '1151-1180');
  assert.equal(c.selected(), '951-1000');
  assert.deepEqual([c.rows()[0], c.rows()[49], c.rows().length], [951, 1000, 50]);
  assert.equal(c.Ei.style.display, 'none', 'a lone season gives its place to the ranges');
});

test('choosing a range shows it, and down or OK enters the list', () => {
  const c = open(1180, 1);
  c.rt(c.ranges.children[22]);
  c.flush();
  assert.equal(c.rows()[0], 1101);
  assert.equal(c.selected(), '1101-1150');
  assert.equal(c.X.focus, c.ranges.children[22], 'focus stays on the range');
  c.rt(c.ranges.children[23]);
  assert.equal(c.X.focus._onMove('down'), true);
  assert.equal(c.X.focus.children[0].textContent, '1151');
  c.X.focus._activate();
  assert.equal(c.played, 1151);
  c.rt(c.ranges.children[0]);
  c.ranges.children[0]._activate();
  assert.equal(c.X.focus.children[0].textContent, '1');
});

test('the list goes on past its last row and back up to the ranges', () => {
  const c = open(120, 1);
  const rows = c.Ai.querySelectorAll('.pe-ep');
  assert.equal(rows[49]._onMove('down'), true);
  c.flush();
  assert.equal(c.X.focus.children[0].textContent, '51');
  assert.equal(c.X.focus._onMove('up'), true);
  assert.equal(c.X.focus.textContent, '51-100');
  assert.equal(c.X.focus._onMove('right'), true);
  assert.equal(c.X.focus.textContent, '101-120');
  assert.equal(c.X.focus._onMove('right'), true);
  assert.equal(c.X.focus.textContent, '101-120');
});

test('short series keep the season row and no ranges', () => {
  const c = open(24, 3);
  assert.equal(c.ranges.style.display, 'none');
  assert.notEqual(c.Ei.style.display, 'none');
  assert.equal(c.rows().length, 24);
  c.Ai.querySelectorAll('.pe-ep')[0]._onMove('left');
  assert.equal(c.X.focus, c.Ii.children[0]);
});

test('with several seasons both rows are shown and up leads from ranges to seasons', () => {
  const c = open(60, 1, [{ id: 's2', number: 2 }]);
  assert.notEqual(c.Ei.style.display, 'none');
  c.rt(c.ranges.children[0]);
  c.ranges.children[0]._onMove('up');
  assert.equal(c.X.focus, c.Ii.children[0]);
});

test('left and right jump ten episodes, crossing ranges, and leave from the first one', () => {
  const c = open(1180, 20);
  const at = () => c.X.focus.children.length ? Number(c.X.focus.children[0].textContent) : c.X.focus.textContent;
  const go = (dir) => { assert.equal(c.X.focus._onMove(dir), true); c.flush(); return at(); };
  c.rt(c.Ai.querySelectorAll('.pe-ep')[19]);
  assert.deepEqual([go('right'), go('right'), go('right'), go('right')], [30, 40, 50, 60]);
  assert.equal(c.selected(), '51-100');
  assert.deepEqual([go('left'), go('left'), go('left'), go('left'), go('left'), go('left')], [50, 40, 30, 20, 10, 1]);
  assert.equal(go('left'), '1-50');
  c.rt(c.ranges.children[23]); c.X.focus._activate();
  for (let i = 0; i < 4; i++) go('right');
  assert.equal(at(), 1180);
});
