'use strict';
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var root = path.join(__dirname, '..', 'webos');
var appSource = fs.readFileSync(path.join(root, 'fidelity', 'js', 'app.js'), 'utf8');
var serviceDir = path.join(root, 'services', 'com.webosflux.xuptertv.fidelity.service');
var magisSource = fs.readFileSync(path.join(serviceDir, 'magis.js'), 'utf8');

function between(source, from, to) {
  var start = source.indexOf(from);
  var end = source.indexOf(to, start + 1);
  assert.ok(start >= 0 && end > start, 'missing block ' + from);
  return source.slice(start, end);
}

function titles(prefix, from, count) {
  var out = [];
  for (var n = 0; n < count; n++) out.push({ id: prefix + (from + n), title: prefix + (from + n) });
  return out;
}

function element(tag, cls, text) {
  var node = {
    tag: tag, className: cls || '', textContent: text || '', children: [], style: {}, clientHeight: 0, classList: { add: function () {} },
    appendChild: function (child) { node.children.push(child); return child; },
    setAttribute: function () {}
  };
  Object.defineProperty(node, 'innerHTML', { set: function () { node.children = []; }, get: function () { return ''; } });
  return node;
}

function setup() {
  var screen = element('div', 'screen-section');
  var box = {
    X: { screen: 'section', focus: null },
    catalogFilterDialog: null,
    sectionRequestId: 0,
    requests: [],
    searches: 0,
    e: element,
    i: function () {},
    t: function () { return screen; },
    T: function (item) { return { id: item.id, title: item.title }; },
    P: function (method, params, done) { box.requests.push({ method: method, params: params, done: done }); },
    rt: function (el) { box.X.focus = el; },
    lt: function (name) { box.X.screen = name; },
    wt: function () {}, ba: function () {}, La: function () {}, at: function () { return true; },
    Ue: [], searchSvg: function () { return ''; }, filterSvg: function () { return ''; },
    openCatalogFilter: function () {}, wirePosterFailover: function () {}, smoothScroll: function () {},
    sectionMergeItems: function (a, b) { return a.concat(b); },
    loadSectionCatalog: function () { box.searches++; },
    setTimeout: function () {}, console: console
  };
  vm.createContext(box);
  vm.runInContext(between(appSource, '  var currentSectionContext = null,', '  function ya('), box);
  box.find = function (cls) {
    var out = [];
    (function walk(node) {
      node.children.forEach(function (child) {
        if (child.className.split(' ').indexOf(cls) >= 0) out.push(child);
        walk(child);
      });
    })(screen);
    return out;
  };
  box.names = function () { return box.find('section-explorer-card').map(function (c) { return c._item.id; }); };
  box.info = function () { return box.find('section-page-info')[0].textContent; };
  box.answer = function (from, count, total) {
    box.requests[box.requests.length - 1].done(null, { returnValue: true, items: titles('h', from, count), total: total });
  };
  return box;
}

function context() {
  return {
    sectionTitle: 'Películas',
    categories: ['Horror', 'Crimen', 'Novedades 2025'],
    categoryMap: { Horror: titles('h', 0, 10), Crimen: [], 'Novedades 2025': titles('n', 0, 12) },
    categoryTitles: {},
    columnIds: { Horror: 76273, Crimen: 76272 }
  };
}

function open(app, category, info) {
  var ctx = context();
  app.openCatalogSection(category, ctx.categoryMap[category], info || null, ctx, category);
}

test('a portal category asks the portal for the whole list and shows its total', function () {
  var app = setup();
  open(app, 'Horror');
  assert.equal(app.requests.length, 1);
  assert.equal(app.requests[0].method, 'shelf');
  assert.equal(app.requests[0].params.columnId, 76273);
  assert.equal(app.requests[0].params.pageNum, 1);
  assert.equal(app.names().length, 10, 'the known titles stay visible while loading');
  app.answer(0, 50, 4421);
  assert.equal(app.info(), '1/443 · 4421 títulos');
  assert.equal(app.names()[9], 'h9');
});

test('down on the last row and up on the first row turn the page and keep the column', function () {
  var app = setup();
  open(app, 'Horror');
  app.answer(0, 50, 4421);
  var cards = app.find('section-explorer-card');
  assert.equal(cards[7]._onMove('down'), true);
  assert.equal(app.info(), '2/443 · 4421 títulos');
  assert.equal(app.X.focus._item.id, 'h12');
  app.X.focus._onMove('up');
  assert.equal(app.info(), '1/443 · 4421 títulos');
  assert.equal(app.X.focus._item.id, 'h7');
});

test('the next block is requested before it is needed and old blocks are released', function () {
  var app = setup();
  open(app, 'Horror');
  app.answer(0, 50, 4421);
  for (var page = 1; page <= 16; page++) {
    app.sectionTurnPage(1);
    var last = app.requests[app.requests.length - 1];
    if (last.params.pageNum > 1 && !last.answered) {
      last.answered = true;
      app.answer((last.params.pageNum - 1) * 50, 50, 4421);
    }
    assert.equal(app.names()[0], 'h' + page * 10);
  }
  assert.ok(Object.keys(app.sectionShelf.blocks).length <= 3);
});

test('turning the page before its titles arrive keeps the focus and finishes on arrival', function () {
  var app = setup();
  open(app, 'Horror');
  app.answer(0, 50, 4421);
  for (var n = 0; n < 4; n++) app.sectionTurnPage(1);
  var card = app.X.focus = app.find('section-explorer-card')[7];
  card._onMove('down');
  card._onMove('down');
  assert.equal(app.names()[0], 'h40');
  assert.equal(app.X.focus, card);
  assert.equal(app.info(), 'Cargando…');
  assert.equal(app.requests.length, 2, 'the block is requested once');
  app.answer(50, 50, 4421);
  assert.equal(app.info(), '6/443 · 4421 títulos');
  assert.equal(app.X.focus._item.id, 'h52');
});

test('a page that fails to load can be retried and moving away cancels it', function () {
  var app = setup();
  open(app, 'Horror');
  app.answer(0, 50, 4421);
  for (var n = 0; n < 4; n++) app.sectionTurnPage(1);
  app.sectionTurnPage(1);
  app.requests[1].done('timeout', null);
  assert.equal(app.info(), '5/443 · 4421 títulos');
  app.sectionTurnPage(1);
  assert.equal(app.requests.length, 3);
  app.X.focus = app.find('section-cat-item')[1];
  app.answer(50, 50, 4421);
  assert.equal(app.info(), '5/443 · 4421 títulos');
  assert.equal(app.X.focus._catKey, 'Crimen');
});

test('a category without known titles loads and focuses its first title', function () {
  var app = setup();
  open(app, 'Crimen');
  assert.equal(app.find('catalog-empty')[0].textContent, 'Cargando títulos…');
  app.answer(0, 30, 30);
  assert.equal(app.info(), '1/3 · 30 títulos');
  assert.equal(app.X.focus._item.id, 'h0');
});

test('when the portal fails the known titles and the previous search remain', function () {
  var app = setup();
  open(app, 'Horror', { query: 'horror' });
  assert.equal(app.searches, 0);
  app.requests[0].done('timeout', null);
  assert.equal(app.info(), '1/1 · 10 títulos');
  assert.equal(app.names().length, 10);
  assert.equal(app.searches, 1);
});

test('answers for a category that is no longer selected are ignored', function () {
  var app = setup();
  open(app, 'Horror');
  app.find('section-cat-item')[1]._activate();
  app.requests[0].done(null, { items: titles('h', 0, 50), total: 4421 });
  assert.equal(app.names().length, 0);
  assert.equal(app.info().indexOf('4421'), -1);
});

test('an answer that arrives behind another screen does not steal the focus', function () {
  var app = setup();
  open(app, 'Horror');
  var focus = app.X.focus = { id: 'detail-button' };
  app.X.screen = 'detail';
  app.answer(0, 50, 4421);
  assert.equal(app.X.screen, 'detail');
  assert.equal(app.X.focus, focus);
  assert.equal(app.info(), '1/443 · 4421 títulos');
});

test('a list that is not a portal category keeps its own titles and search', function () {
  var app = setup();
  open(app, 'Novedades 2025', { query: '2025' });
  assert.equal(app.requests.length, 0);
  assert.equal(app.searches, 1);
  assert.equal(app.info(), '1/2 · 12 títulos');
});

test('sectionColumnsFor merges every portal category once and maps "All"', function () {
  var box = { xPortalColumns: { series: [
    { id: 1, name: 'Horror' }, { id: 2, name: 'All' }, { id: 3, name: 'Telenovelas' }, { id: 4, name: 'Serie Turquía' }
  ] } };
  vm.createContext(box);
  vm.runInContext(between(appSource, '  function sectionColumnsFor(', '  var currentSectionContext = null,'), box);
  var all = box.sectionColumnsFor('series');
  assert.equal(all.map(function (c) { return c.key + ':' + c.id; }).join(), 'Horror:1,All:2,Telenovelas:3,Serie Turquía:4');
  assert.equal(box.sectionColumnsFor('novels').map(function (c) { return c.key; }).join(), 'Telenovelas,Serie Turquía');
  assert.equal(box.sectionColumnsFor('kids').length, 0);
});

test('a theme is browsed in full through the portal search', function () {
  var app = setup();
  var ctx = context();
  ctx.categories.push('Navidad');
  ctx.categoryMap.Navidad = [];
  ctx.columnIds.Navidad = 'q:navidad';
  app.openCatalogSection('Navidad', [], null, ctx, 'Navidad');
  assert.equal(app.requests[0].method, 'search');
  assert.equal(JSON.stringify(app.requests[0].params), '{"value":"navidad","pageNum":1}');
  app.answer(0, 50, 355);
  assert.equal(app.info(), '1/36 · 355 títulos');
  app.sectionTurnPage(1);
  app.sectionTurnPage(1);
  assert.equal(app.requests[1].params.pageNum, 2);
});

test('themes use one word because the portal search matches any word', function () {
  var box = {};
  vm.createContext(box);
  vm.runInContext(between(appSource, '  function sectionThemesFor(', '  function sectionColumnsFor('), box);
  ['featured', 'movies', 'series', 'kids', 'anime', 'novels'].forEach(function (root) {
    box.sectionThemesFor(root).forEach(function (theme) {
      assert.ok(/^\S+$/.test(theme.query), theme.query);
      assert.ok(theme.key);
    });
  });
  assert.equal(box.sectionThemesFor('movies')[0].query, 'navidad');
  assert.ok(!box.sectionThemesFor('kids').some(function (t) { return /zombi|vampiro|bruja|fantasma/.test(t.query); }));
});

test('service: a cached search keeps the total', function () {
  var box = {
    searchCache: {}, SEARCH_TTL: 60000, moviezone: null, calls: 0,
    trim: function (v) { return String(v || '').trim(); },
    pruneCache: function () {}, remember: function () {},
    ensureSession: function (cb) { cb(null); },
    itemFromAsset: function (asset) { return { id: asset.contentId }; },
    call: function (endpoint, body, cb) {
      box.calls++;
      cb(null, { totalSize: 355, searchItemList: [{ itemList: [{ contentId: 'a' }] }] });
    }
  };
  vm.createContext(box);
  var at = magisSource.indexOf('function search(');
  var next = magisSource.indexOf('\nfunction ', at + 10);
  vm.runInContext(magisSource.slice(at, next), box);
  var totals = [];
  box.search('navidad', 1, function (err, data) { totals.push(data.total); });
  box.search('navidad', 1, function (err, data) { totals.push(data.total); });
  assert.equal(box.calls, 1);
  assert.equal(totals.join(), '355,355');
});

function railBox(columns) {
  var box = {
    xPortalColumns: columns || {}, h: ['featured', 'movies', 'series', 'anime', 'kids', 'free'],
    o: function (v) { return String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); },
    X: { tab: 1 }, Ue: [], e: element, i: function () {}, smoothScroll: function () {},
    xt: function (item) { return element('div', 'poster', item.title); },
    rt: function (el) { box.focus = el; }, opened: null,
    openCatalogSection: function (title, items, info, ctx, key) { box.opened = { items: items, key: key }; }
  };
  vm.createContext(box);
  vm.runInContext(between(appSource, '  function sectionThemesFor(', '  var currentSectionContext = null,'), box);
  vm.runInContext(between(appSource, '  function ga(', '  /* Carril de Continuar viendo'), box);
  return box;
}

test('only rows with more titles in the portal get a "see more" target', function () {
  var box = railBox({
    featured: [{ id: 9, name: 'Netflix Movie', sample: 10 }, { id: 8, name: 'Bienvenido Navidad', sample: 10 }],
    movies: [
      { id: 1, name: 'Hulu Movie', sample: 10 }, { id: 2, name: 'El anciano volvió', sample: 10 },
      { id: 3, name: 'Dragon Ball Collection', sample: 7 }, { id: 4, name: 'Horror', sample: 10 }
    ]
  });
  var rows = ['Hulu Movie', 'El anciano volvió', 'Dragon Ball Collection', 'Horror', 'Netflix Movie', 'Bienvenido Navidad'];
  var full = box.sectionRowTargets('movies', rows);
  assert.equal(JSON.stringify(full.more), JSON.stringify({
    'Hulu Movie': 'Hulu Movie', Horror: 'Horror', 'Netflix Movie': 'Netflix Movie', 'Bienvenido Navidad': 'Navidad'
  }));
  assert.equal(full.columnIds['Netflix Movie'], 9);
  var kids = box.sectionRowTargets('kids', ['Horror', 'Milagro de navidad']);
  assert.equal(JSON.stringify(kids), '{"more":{},"columnIds":{}}', 'kids never opens lists of other tabs');
});

test('a short row with a target shows the card, opens it, and keeps the loop', function () {
  var box = railBox();
  var page = element('div');
  var ctx = { moreKeys: { 'Bienvenido Navidad': 'Navidad' } };
  box.ga(page, titles('n', 0, 9), 0, 'Bienvenido Navidad', null, ctx, 'Bienvenido Navidad');
  var rail = page.children[1];
  assert.equal(rail.children.length, 10);
  assert.equal(rail.children[9].children[2].textContent, 'Explorar catálogo');
  rail.children[9]._activate();
  assert.equal(box.opened.key, 'Navidad');
  rail.children[8]._onMove('right');
  assert.equal(box.focus, rail.children[9]);
  rail.children[9]._onMove('right');
  assert.equal(box.focus, rail.children[0]);
});

test('a short row without more titles keeps no card and its loop', function () {
  var box = railBox();
  var page = element('div');
  box.ga(page, titles('n', 0, 9), 0, 'El anciano volvió', null, { moreKeys: {} }, 'El anciano volvió');
  var rail = page.children[1];
  assert.equal(rail.children.length, 9);
  rail.children[8]._onMove('right');
  assert.equal(box.focus, rail.children[0]);
});

test('a row longer than the rail keeps its count', function () {
  var box = railBox();
  var page = element('div');
  box.ga(page, titles('n', 0, 40), 0, 'Películas mejor puntuadas', null, { moreKeys: {} }, 'Películas mejor puntuadas');
  var rail = page.children[1];
  assert.equal(rail.children.length, 11);
  assert.equal(rail.children[10].children[2].textContent, '40 títulos');
});

test('the Primetime awards row is not taken for Prime Video', function () {
  var box = { o: function (v) { return String(v).toLowerCase(); } };
  vm.createContext(box);
  vm.runInContext(between(appSource, '  function sectionInfoFor(', '  function sectionMergeItems('), box);
  assert.equal(box.sectionInfoFor('Premios Primetime Emmy', ''), null);
  assert.equal(box.sectionInfoFor('Series Prime Video', 'Prime Video Series').query, 'prime');
});

test('service: columns keep only named categories with titles', function () {
  var box = { text: function (v) { return v ? String(v) : ''; } };
  vm.createContext(box);
  vm.runInContext(between(magisSource, 'function columnsFromTree(', 'function itemsFromTree('), box);
  var out = box.columnsFromTree({ recommendList: [
    { columnId: 76273, name: 'Horror', assetList: [{}] },
    { columnId: 5, name: '', assetList: [{}] },
    { name: 'Sin id', assetList: [{}] },
    { columnId: 6, name: 'Vacía', assetList: [] }
  ] });
  assert.equal(JSON.stringify(out), '[{"id":76273,"name":"Horror","sample":1}]');
});

test('service: shelf requests one page of the category and returns the total', function () {
  var sent = null;
  var box = {
    itemCache: {}, remember: function () {},
    ensureSession: function (cb) { cb(null); },
    itemFromAsset: function (asset) { return asset.contentId ? { id: asset.contentId } : null; },
    call: function (endpoint, body, cb) {
      sent = { endpoint: endpoint, body: body };
      cb(null, { assetList: [{ contentId: 'a' }, { contentId: 'a' }, {}, { contentId: 'b' }], assetListTotalSize: '4421' });
    }
  };
  vm.createContext(box);
  vm.runInContext(between(magisSource, 'function shelf(', 'function search('), box);
  var result = null;
  box.shelf('76273', 2, function (err, data) { result = data; });
  assert.equal(sent.endpoint, 'v3/getShelveData');
  assert.equal(sent.body.columnId, 76273);
  assert.equal(sent.body.columnType, '2');
  assert.equal(sent.body.pageNum, 2);
  assert.equal(sent.body.pageSize, 50);
  assert.equal(result.total, 4421);
  assert.equal(result.items.map(function (it) { return it.id; }).join(), 'a,b');
  var error = null;
  box.shelf('', 1, function (err) { error = err; });
  assert.ok(error);
});

test('service: shelf is registered and private', function () {
  var index = fs.readFileSync(path.join(serviceDir, 'index.js'), 'utf8');
  var services = JSON.parse(fs.readFileSync(path.join(serviceDir, 'services.json'), 'utf8'));
  assert.ok(index.indexOf('service.register("shelf"') > 0);
  var command = services.services[0].commands.filter(function (c) { return c.name === 'shelf'; })[0];
  assert.equal(command && command['public'], false);
});
