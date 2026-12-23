'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../webos/fidelity/js/app.js'), 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('  function applyAspectBox() {');
const code = source.slice(start, source.indexOf('  function Zn(e) {', start));

function box(mode, width, height, playerMode) {
  const context = { tn: mode, X: { playerMode }, xe: { videoWidth: width, videoHeight: height, style: {} } };
  vm.runInNewContext(code + '\napplyAspectBox();', context);
  const s = context.xe.style;
  return [s.left, s.top, s.width, s.height].join(' ');
}

test('"Completa" enlarges a 16:9 video enough to push its baked-in bars off screen', () => {
  assert.equal(box('cover', 1280, 720, 'vod'), '-320px -180px 2560px 1440px');
});

test('"Completa" fills the screen with wide and square videos without distortion', () => {
  assert.equal(box('cover', 1920, 804, 'vod'), '-329px 0px 2579px 1080px');
  assert.equal(box('cover', 640, 480, 'vod'), '0px -180px 1920px 1440px');
});

test('the other modes and live TV keep their previous box', () => {
  assert.equal(box('contain', 1920, 804, 'vod'), '0px 138px 1920px 804px');
  assert.equal(box('16-9', 1280, 720, 'vod'), '   ');
  assert.equal(box('4-3', 1280, 720, 'vod'), '   ');
  assert.equal(box('cover', 1280, 720, 'live'), '   ');
});
