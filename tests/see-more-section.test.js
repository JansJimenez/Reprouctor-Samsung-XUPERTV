'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var source = fs.readFileSync(path.join(__dirname, '..', 'webos', 'fidelity', 'js', 'app.js'), 'utf8');
var start = source.indexOf('  function openCatalogSection(');
var end = source.indexOf('  function renderCatalogExplorer(', start);

function titles(prefix, count) {
  var out = [];
  for (var n = 0; n < count; n++) out.push({ id: prefix + n, title: prefix + n });
  return out;
}

function setup() {
  var sandbox = {
    X: { screen: 'section', focus: null },
    t: function () { return {}; },
    renders: 0,
    pending: null,
    sectionRequestId: 0,
    sectionShelfOpen: function () { return null; },
    currentSectionContext: null,
    currentSectionCategory: '',
    currentSectionPage: 0,
    sectionMergeItems: function (a, b) { return a.concat(b); },
    loadSectionCatalog: function (info, base, done) { sandbox.pending = done; }
  };
  sandbox.renderCatalogExplorer = function () { sandbox.renders++; };
  vm.createContext(sandbox);
  vm.runInContext(source.slice(start, end), sandbox);
  return sandbox;
}

function animeContext() {
  return {
    sectionTitle: 'Anime',
    categories: ['Serie de Anime', 'All'],
    categoryMap: { 'Serie de Anime': titles('serie', 6), All: titles('all', 90) },
    categoryTitles: { All: 'All' }
  };
}

function shown(app) {
  return app.currentSectionContext.categoryMap[app.currentSectionCategory];
}

test('"Ver más" opens the same titles the card counts when the row is not a portal category', function () {
  ['Anime mejor puntuado', 'Anime y animación'].forEach(function (row) {
    var app = setup();
    var items = titles('pop', 40);
    app.openCatalogSection(row, items, null, animeContext(), row);
    assert.equal(app.currentSectionCategory, row);
    assert.equal(shown(app).map(function (it) { return it.id; }).join(), items.map(function (it) { return it.id; }).join());
    assert.equal(app.currentSectionContext.categories.join('|'), row + '|Serie de Anime|All');
  });
});

test('opening a computed row does not alter the context shared by the other rows', function () {
  var app = setup();
  var shared = animeContext();
  app.openCatalogSection('Anime mejor puntuado', titles('pop', 40), null, shared, 'Anime mejor puntuado');
  assert.equal(shared.categories.join('|'), 'Serie de Anime|All');
  assert.equal(shared.categoryMap['Anime mejor puntuado'], undefined);
});

test('a portal category keeps opening its own list', function () {
  var app = setup();
  app.openCatalogSection('Series de anime', titles('serie', 6), null, animeContext(), 'Serie de Anime');
  assert.equal(app.currentSectionCategory, 'Serie de Anime');
  assert.equal(shown(app).length, 6);
  assert.equal(app.currentSectionContext.categories.join('|'), 'Serie de Anime|All');
});

test('late search results go to the category that was opened, not the one selected meanwhile', function () {
  var app = setup();
  app.openCatalogSection('Series de anime', titles('serie', 6), { query: 'anime' }, animeContext(), 'Serie de Anime');
  app.currentSectionCategory = 'All';
  app.pending(titles('extra', 3));
  assert.equal(app.currentSectionContext.categoryMap.All.length, 90);
  assert.equal(app.currentSectionContext.categoryMap['Serie de Anime'].length, 9);
  assert.equal(app.renders, 1);
});
