'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../webos/fidelity/js/app.js'), 'utf8').replace(/\r\n/g, '\n');
const start = source.indexOf('  function xEpisodeArt(item) {');
const code = start < 0 ? '' : source.slice(start, source.indexOf('\n  }\n', start) + 5);

function setup() {
  const thumbs = [{ style: {} }, { style: {} }];
  const header = { style: {} };
  const requests = [];
  const context = {
    Ai: { querySelectorAll: () => thumbs },
    t: () => header,
    xLoadArt: (url, width, done) => requests.push({ url, width, done })
  };
  vm.runInNewContext('var xEpisodeArtRequest = null, xEpisodeArtSource = "", xEpisodeArtUrl = "";\n' + code + '\nthis.art = xEpisodeArt;', context);
  return { thumbs, header, requests, art: context.art };
}

test('every episode and the panel show the artwork of the series', () => {
  const s = setup();
  s.art({ backdrop: 'https://x/b.jpg', poster: 'https://x/p.jpg' });
  assert.equal(s.requests.length, 1);
  assert.equal(s.requests[0].url, 'https://x/b.jpg');
  s.requests[0].done('http://127.0.0.1/b.jpg');
  for (const node of [s.header, ...s.thumbs]) assert.equal(node.style.backgroundImage, 'url("http://127.0.0.1/b.jpg")');
});

test('a late image from another series is ignored, and a missing one leaves the row usable', () => {
  const s = setup();
  s.art({ poster: 'https://x/old.jpg' });
  s.art({ poster: 'https://x/new.jpg' });
  s.requests[0].done('old');
  assert.notEqual(s.header.style.backgroundImage, 'url("old")');
  s.requests[1].done('');
  assert.equal(s.header.style.backgroundImage, '');
  s.art({});
  assert.equal(s.requests.length, 2);
});
