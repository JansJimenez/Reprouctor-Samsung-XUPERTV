'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../webos/fidelity/js/app.js'), 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('  function nt(e) {');
const nt = source.slice(start, source.indexOf('  function rt(e, a) {', start));

/* The app is laid out at 1920x1080 and scaled down on 720p web views, so
   client rects are screen pixels while scrollTop is layout pixels. */
function reveal(listClass, scale, rowTop, scrollTop) {
  const list = {
    scrollTop, scrollLeft: 0, clientWidth: 1600, scrollWidth: 1600,
    clientHeight: 375, offsetHeight: 375, offsetWidth: 1600, parentNode: null,
    classList: { contains: (name) => name === listClass },
    getBoundingClientRect: () => ({ top: 400, bottom: 400 + 375 * scale, left: 0, right: 1600 * scale, height: 375 * scale, width: 1600 * scale })
  };
  const row = {
    parentNode: list,
    getBoundingClientRect: () => {
      const top = 400 + (rowTop - list.scrollTop) * scale;
      return { top, bottom: top + 176 * scale, left: 0, right: 1500 * scale };
    }
  };
  const context = {
    findScrollContainer: (node) => node,
    smoothScroll: (el, x, y) => { if (y !== null) el.scrollTop = y; }
  };
  vm.runInNewContext(nt + '\nthis.nt = nt;', context);
  context.nt(row);
  return { scrollTop: list.scrollTop, top: rowTop - list.scrollTop, bottom: rowTop - list.scrollTop + 176 };
}

test('the focused episode is fully visible on a scaled 720p screen, both ways', () => {
  const down = reveal('pe-episodes', 2 / 3, 3477, 2965);
  assert.ok(down.bottom <= 375, 'bottom ' + down.bottom);
  const up = reveal('pe-episodes', 2 / 3, 1000, 1600);
  assert.ok(up.top >= 0, 'top ' + up.top);
});

test('an unscaled screen and the other lists keep their previous scroll', () => {
  assert.equal(reveal('pe-episodes', 1, 3477, 2965).scrollTop, 2965 + (3477 - 2965 + 176 - 375) + 24);
  const previous = 2965 + (3477 - 2965 + 176 - 375) * 0.5 + 24;
  assert.equal(reveal('pc-list', 0.5, 3477, 2965).scrollTop, previous);
});
