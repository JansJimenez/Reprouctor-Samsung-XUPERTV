'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../webos/fidelity/js/app.js'), 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('  function si(e) {');
const code = source.slice(start, source.indexOf('  function di() {', start));

test('pause and seek icons are white drawings, and only seek hides by itself', () => {
  const names = new Set();
  const timers = [];
  const c = {
    Re: { style: {}, innerHTML: '', classList: { add: (n) => names.add(n), remove: (n) => names.delete(n) } },
    ti: null, clearTimeout() {}, setTimeout: (fn, ms) => { timers.push([fn, ms]); return 1; }
  };
  vm.runInNewContext(code + '\nthis.show = si;', c);
  const seen = new Set();
  for (const kind of ['pause', 'forward', 'backward']) {
    c.show(kind);
    assert.ok(names.has('is-active'), kind);
    assert.match(c.Re.innerHTML, /^<svg[^>]*fill="#ffffff"/);
    assert.ok(!c.Re.style.backgroundImage, 'the orange image is gone');
    seen.add(c.Re.innerHTML);
    assert.equal(timers.length, kind === 'pause' ? 0 : 1);
    if (timers.length) { assert.equal(timers[0][1], 900); timers.pop()[0](); assert.equal(names.size, 0); }
  }
  assert.equal(seen.size, 3);
  c.show('pause'); c.show('');
  assert.equal(names.size, 0);
});
