'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');

var source = fs.readFileSync(path.join(__dirname, '..', 'webos', 'fidelity', 'js', 'app.js'), 'utf8');

test('rows sorted by score are named after the score, not after popularity', function () {
  var names = source.match(/popularTitle: "[^"]+"/g).map(function (m) { return m.slice(15, -1); });
  assert.deepEqual(names, [
    'Destacados mejor puntuados',
    'Películas mejor puntuadas',
    'Series mejor puntuadas',
    'Infantil mejor puntuado',
    'Anime mejor puntuado',
    'Novelas y dramas mejor puntuados'
  ]);
});
