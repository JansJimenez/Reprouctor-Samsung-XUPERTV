const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const app = read("webos/fidelity/js/app.js");
const html = read("webos/fidelity/index.html");
const cleanCss = read("webos/fidelity/css/clean.css");
const styleCss = read("webos/fidelity/css/style.css");

function functionBody(source, signature, nextSignature) {
  const start = source.indexOf(signature);
  assert.notEqual(start, -1, `Missing ${signature}`);
  const end = source.indexOf(nextSignature, start + signature.length);
  assert.notEqual(end, -1, `Missing boundary ${nextSignature}`);
  return source.slice(start, end);
}

function fakeElement() {
  const classes = new Set();
  return {
    style: {},
    attributes: {},
    listeners: {},
    textContent: "",
    classList: {
      add(name) { classes.add(name); },
      remove(name) { classes.delete(name); },
      contains(name) { return classes.has(name); },
      toggle(name, force) {
        if (force === undefined) force = !classes.has(name);
        if (force) classes.add(name);
        else classes.delete(name);
        return force;
      },
    },
    querySelector() { return this.mark; },
    setAttribute(name, value) { this.attributes[name] = value; },
    getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null; },
    addEventListener(name, callback) { this.listeners[name] = callback; },
  };
}

function fakeDomElement(parent, focusable) {
  const node = fakeElement();
  node.parentNode = parent || null;
  node.offsetParent = parent || {};
  node.offsetWidth = 100;
  node.offsetHeight = 50;
  node.children = [];
  if (focusable) node.classList.add("focusable");
  node.appendChild = function (child) {
    child.parentNode = this;
    child.offsetParent = this;
    this.children.push(child);
    return child;
  };
  node.querySelectorAll = function (selector) {
    const found = [];
    const className = selector.charAt(0) === "." ? selector.slice(1) : "";
    function walk(current) {
      for (const child of current.children) {
        if (className && child.classList.contains(className)) found.push(child);
        walk(child);
      }
    }
    walk(this);
    return found;
  };
  node.querySelector = function (selector) {
    return this.querySelectorAll(selector)[0] || null;
  };
  return node;
}

test("catalog loading, error, and retry states have visible home UI", () => {
  assert.ok(/id="catalog-feedback"/.test(html), "missing catalog feedback container");
  assert.ok(/aria-live="polite"/.test(html), "missing polite status announcement");
  assert.ok(/id="catalog-feedback-retry"/.test(html), "missing retry control");
  assert.ok(/function renderCatalogFeedback\(\)/.test(app), "missing catalog feedback renderer");
  assert.ok(/catalog-feedback-retry/.test(app), "missing retry control wiring");
  assert.ok(/retry\._activate\s*=\s*function\s*\(\)\s*\{\s*if\s*\(!v\.loading\)\s*V\(\)/.test(app), "retry does not restart catalog loading");

  const catalogLoader = functionBody(app, "function V()", "function H(e, t)");
  assert.match(catalogLoader, /v\.loading\s*=\s*!0/);
  assert.match(catalogLoader, /renderCatalogFeedback\(\)/);
  assert.match(catalogLoader, /v\.loading\s*=\s*!1/);
  assert.match(catalogLoader, /v\.error\s*=\s*[^;]+/);

  const catalogMerge = functionBody(app, "function L(e, a, i)", "function V()");
  assert.match(catalogMerge, /renderCatalogFeedback\(\)/);
  assert.match(cleanCss, /\.catalog-feedback/);
});

test("catalog request callback progresses from failure and retry to loaded data", () => {
  const callbacks = [];
  const renders = [];
  const context = {
    p: { enabled: true, mode: "api", timeoutMs: 1000 },
    v: { loading: false, source: "demo", error: null },
    f: { refreshing: false, error: null },
    l: [],
    g() { return "/catalog"; },
    b() { return true; },
    _(url, callback) { callbacks.push(callback); },
    m(result) { return result && result.items ? result.items : []; },
    L(items, source) {
      if (!items.length) return false;
      context.l = items;
      context.v.source = source;
      context.v.error = null;
      return true;
    },
    R(source, error) { context.v.error = error; return false; },
    C() { return {}; },
    N() {},
    renderCatalogFeedback() {
      renders.push({ loading: context.v.loading, error: context.v.error });
    },
  };
  vm.runInNewContext(functionBody(app, "function V()", "function renderCatalogFeedback()"), context);

  vm.runInNewContext("V()", context);
  assert.equal(context.v.loading, true);
  assert.equal(callbacks.length, 1);
  assert.equal(renders[renders.length - 1].loading, true);

  callbacks[0]("Network unavailable", null);
  assert.equal(context.v.loading, false);
  assert.equal(context.v.error, "Network unavailable");
  assert.equal(renders[renders.length - 1].error, "Network unavailable");

  vm.runInNewContext("V()", context);
  assert.equal(context.v.loading, true);
  assert.equal(callbacks.length, 2);
  callbacks[1](null, { items: [{ id: "movie-1" }] });
  assert.equal(context.v.loading, false);
  assert.equal(context.v.error, null);
  assert.equal(context.l.length, 1);
});

test("late catalog responses are ignored after the request timeout settles", () => {
  const results = [];
  const xhr = {
    readyState: 0,
    status: 0,
    responseText: "",
    open() {},
    setRequestHeader() {},
    send() {},
  };
  const context = {
    p: { timeoutMs: 1000, headers: {} },
    XMLHttpRequest: function () { return xhr; },
  };
  vm.runInNewContext(functionBody(app, "function _(e, t, a)", "function catalogKeyText("), context);
  context.callback = function (error, payload) { results.push({ error, payload }); };
  vm.runInNewContext('_("/catalog", callback)', context);

  xhr.ontimeout();
  xhr.readyState = 4;
  xhr.status = 200;
  xhr.responseText = '{"items":[{"id":"late"}]}';
  xhr.onreadystatechange();
  assert.equal(results.length, 1);
  assert.equal(results[0].error, "Tiempo de espera agotado");
  assert.equal(results[0].payload, undefined);
});

test("catalog feedback renderer distinguishes pending, failed, retried, success, and empty states", () => {
  const box = fakeElement();
  const title = fakeElement();
  const detail = fakeElement();
  const mark = fakeElement();
  const retry = fakeElement();
  box.mark = mark;
  let retryCount = 0;
  const elements = {
    "catalog-feedback": box,
    "catalog-feedback-title": title,
    "catalog-feedback-detail": detail,
    "catalog-feedback-retry": retry,
  };
  const context = {
    v: { loading: true, source: "remote", error: null },
    f: { refreshing: false, error: null },
    l: [],
    t(id) { return elements[id]; },
    V() { retryCount++; },
  };
  vm.runInNewContext(functionBody(app, "function renderCatalogFeedback()", "function H(e, t)"), context);

  vm.runInNewContext("renderCatalogFeedback()", context);
  assert.equal(box.classList.contains("is-visible"), true);
  assert.equal(box.attributes["aria-busy"], "true");
  assert.equal(title.textContent, "Cargando catálogo…");
  assert.equal(retry.style.display, "none");
  assert.equal(mark.classList.contains("is-loading"), true);

  context.v.loading = false;
  context.f.refreshing = true;
  vm.runInNewContext("renderCatalogFeedback()", context);
  assert.equal(box.attributes["aria-busy"], "true", "portal refresh remains visibly pending");
  context.f.refreshing = false;
  context.f.error = "Portal timeout";
  vm.runInNewContext("renderCatalogFeedback()", context);
  assert.equal(detail.textContent, "Portal timeout", "portal failure is rendered when no local API error exists");
  context.f.error = null;
  context.v.error = "Network timeout";
  vm.runInNewContext("renderCatalogFeedback()", context);
  assert.equal(title.textContent, "No se pudo cargar el catálogo");
  assert.equal(detail.textContent, "Network timeout");
  assert.equal(retry.style.display, "inline-flex");
  retry._activate();
  assert.equal(retryCount, 1);
  context.v.loading = true;
  retry._activate();
  assert.equal(retryCount, 1, "retry is blocked while a request is pending");

  context.v.loading = false;
  context.v.error = null;
  context.l = [{ id: "local-1" }];
  vm.runInNewContext("renderCatalogFeedback()", context);
  assert.equal(box.classList.contains("is-visible"), false);
  assert.equal(box.attributes["aria-busy"], "false");

  context.l = [];
  vm.runInNewContext("renderCatalogFeedback()", context);
  assert.equal(box.classList.contains("is-visible"), true);
  assert.equal(title.textContent, "El catálogo está vacío");
  assert.equal(mark.classList.contains("is-empty"), true);
  assert.equal(retry.style.display, "inline-flex");
});

test("catalog feedback hides after data loads and stays hidden unless visible state is set", () => {
  const baseRule = cleanCss.match(/\.catalog-feedback\s*\{([^}]+)\}/);
  const visibleRule = cleanCss.match(/\.catalog-feedback\.is-visible\s*\{([^}]+)\}/);
  assert.ok(baseRule, "missing base catalog feedback rule");
  assert.ok(visibleRule, "missing visible catalog feedback rule");
  assert.match(baseRule[1], /display:\s*none\s*!important/);
  assert.doesNotMatch(baseRule[1], /display:\s*(?:-webkit-box|-webkit-flex|flex)\s*!important/);
  assert.match(visibleRule[1], /display:\s*(?:-webkit-box|-webkit-flex|flex)\s*!important/);
});

test("gold catalog cards show the title when poster data is missing or fails", () => {
  const context = {
    e(tag, classes, text) {
      const node = fakeDomElement(null, false);
      node.tagName = tag;
      node.className = classes || "";
      node.textContent = text || "";
      for (const name of String(classes || "").split(/\s+/)) {
        if (name) node.classList.add(name);
      }
      return node;
    },
    i(node) { return node; },
    ba() {},
    xPosterProxyFallback() { return false; },
    xFreshPosterUrl(url) { return url; },
    xImgSmall: {},
  };
  vm.runInNewContext(
    functionBody(app, "function wirePosterFailover(", "/* Señales DirecTV/DSports"),
    context
  );
  const missing = vm.runInNewContext('xt({title:"Missing poster"},0,0,244,360,{gold:true})', context);
  assert.equal(missing.classList.contains("is-no-poster"), true);
  assert.equal(missing.getAttribute("aria-label"), "Missing poster");
  assert.equal(missing.querySelector(".p-fallback-label").textContent, "Imagen no disponible");
  assert.equal(missing.querySelector(".p-title").textContent, "Missing poster");
  assert.equal(missing.querySelector(".p-img"), null);

  const available = vm.runInNewContext('xt({title:"Poster exists",poster:"https://images.example/poster.jpg"},0,0,244,360,{gold:true})', context);
  assert.equal(available.querySelector(".p-img").getAttribute("data-poster-src"), "https://images.example/poster.jpg");
  assert.equal(available.querySelector(".p-fallback"), null);

  const broken = vm.runInNewContext('xt({title:"Broken poster",poster:"https://images.example/broken.jpg"},0,0,244,360,{gold:true})', context);
  const image = broken.querySelector(".p-img");
  image.src = "https://images.example/broken.jpg";
  image.onerror.call(image);
  assert.equal(image.src, "http://images.example/broken.jpg");
  image.onerror.call(image);
  assert.equal(broken.querySelector(".p-title").textContent, "Broken poster");
  assert.equal(broken.classList.contains("is-no-poster"), true);
});

test("catalog rails prefetch two screens of posters so the whole row shows artwork", () => {
  const context = { console };
  vm.runInNewContext(
    functionBody(app, "function railImageWindow(", "function xt("),
    context
  );
  const window1280 = vm.runInNewContext("railImageWindow(1280)", context);
  // 10 cards at a 264px pitch end at 2640px; two 1280px screens cover the row.
  assert.ok(window1280 >= 2640, `prefetch window ${window1280} does not cover a ten-card rail`);
  // A card one screen ahead (1056px) must load, and must not be evicted.
  assert.equal(vm.runInNewContext("shouldPrefetchRailImage(1056, 0, 1280)", context), true);
  assert.equal(vm.runInNewContext("shouldEvictRailImage(1056, 0, 1280)", context), false);
  // A card far behind the scrolled rail keeps its image evicted for memory safety.
  assert.equal(vm.runInNewContext("shouldPrefetchRailImage(0, 4000, 1280)", context), false);
  assert.equal(vm.runInNewContext("shouldEvictRailImage(0, 4000, 1280)", context), true);
});

test("catalog nav labels keep singular accented names matching their sections", () => {
  assert.ok(/"PELÍCULA"/.test(app), "movies tab label must read PELÍCULA");
  assert.equal(/"PELICULA"/.test(app), false, "movies tab label must not be PELICULA");
});

test("hero selection follows the portal's first column instead of hardcoded titles", () => {
  const context = { console };
  vm.runInNewContext(
    functionBody(app, "function baseSeriesTitle(", "function selectHeroItems(") +
      functionBody(app, "function selectHeroItems(", "var ft = ["),
    context
  );
  const items = [
    { id: "1", title: "Venom", row: "Ciudad de los villanos", landscape: "x", score: "6.6" },
    { id: "2", title: "Guasón", row: "Ciudad de los villanos", landscape: "x", score: "8.4" },
    { id: "3", title: "Cruella", row: "Ciudad de los villanos", landscape: "x", score: "7.4" },
    { id: "9", title: "La Odisea", row: "Películas TOP15 clasificadas", landscape: "x", score: "8.4" },
    { id: "10", title: "Contra el huracán", row: "Películas TOP15 clasificadas", landscape: "x", score: "7.1" }
  ];
  const picked = vm.runInNewContext("selectHeroItems(items, 6)", { ...context, items });
  assert.deepEqual(
    Array.from(picked).map((item) => item.title),
    ["Venom", "Guasón", "Cruella", "La Odisea", "Contra el huracán"]
  );
  // A curated row title always beats a higher-rated title from another row.
  const mixed = [
    { id: "1", title: "Filler", row: "Ciudad de los villanos", landscape: "x", score: "1" },
    { id: "2", title: "La Odisea", row: "Películas TOP15 clasificadas", landscape: "x", score: "9.9" }
  ];
  const mixedPicked = vm.runInNewContext("selectHeroItems(mixed, 2)", { ...context, mixed });
  assert.deepEqual(Array.from(mixedPicked).map((item) => item.title), ["Filler", "La Odisea"]);
});

test("catalog merge keeps the first row an item appeared in", () => {
  let captured = null;
  const context = {
    h: ["featured", "movies"],
    L(items) { captured = items; },
    M() { return []; },
    S(value, fallback) { return value === undefined || value === null || value === "" ? fallback : String(value); },
    xCatalogOrigin: { at: 0, total: 0, moviezone: 0 },
    Date,
    Object,
    String
  };
  vm.runInNewContext(
    functionBody(app, "function O(", "function q()"),
    context
  );
  context.O({
    featured: [{ id: "A", title: "Clayface", row: "Novedades 2026" }],
    movies: [{ id: "A", title: "Clayface", row: "Tráiler", score: "7" }]
  });
  assert.equal(captured.length, 1);
  // The row comes from the first appearance, so the "2026" rail keeps its titles.
  assert.equal(captured[0].row, "Novedades 2026");
  // Other fields still fill in from later duplicates.
  assert.equal(captured[0].score, "7");
});

test("catalog merge normalizes portal entries that only provide vodId", () => {
  let captured = null;
  const context = {
    h: ["movies"],
    L(items) { captured = items; },
    M() { return []; },
    S(value, fallback) { return value === undefined || value === null || value === "" ? fallback : String(value); },
    xCatalogOrigin: { at: 0, total: 0, moviezone: 0 },
    Date,
    Object,
    String
  };
  vm.runInNewContext(
    functionBody(app, "function O(", "function q()"),
    context
  );
  context.O({
    movies: [{ vodId: "vod-42", title: "Título del portal", type: "movie" }]
  });
  assert.equal(captured.length, 1);
  assert.equal(captured[0].id, "vod-42");
  assert.equal(captured[0].portal, true);
});

test("catalog merge preserves rich metadata when a later portal duplicate is sparse", () => {
  let captured = null;
  const normalizer = {
    S(value, fallback) { return value === undefined || value === null || value === "" ? fallback : String(value); },
    o(value) { return String(value).toLowerCase(); },
    w(value) { return value || ""; },
    p: { mode: "normal" },
    Object,
    String,
    Math,
    parseInt
  };
  vm.runInNewContext(functionBody(app, "function T(", "function _(e,"), normalizer);
  const context = {
    h: ["featured", "movies"],
    L(items) { captured = items.map((item, index) => normalizer.T(item, index + 1)); },
    M() { return []; },
    S: normalizer.S,
    T: normalizer.T,
    xCatalogOrigin: { at: 0, total: 0, moviezone: 0 },
    Date,
    Object,
    String
  };
  vm.runInNewContext(functionBody(app, "function O(", "function q()"), context);
  context.O({
    featured: [{ id: "A", title: "Completa", synopsis: "Sinopsis real", category: "Drama", type: "teleplay", episodes: [{ id: "E1" }] }],
    movies: [{ id: "A", row: "Destacadas", score: "8" }]
  });
  assert.equal(captured.length, 1);
  assert.equal(captured[0].title, "Completa");
  assert.equal(captured[0].synopsis, "Sinopsis real");
  assert.deepEqual(Array.from(captured[0].episodes), [{ id: "E1" }]);
  assert.equal(captured[0].score, "8");
});

test("hero selection prefers the portal's new-release row over a themed first row", () => {
  const context = { console };
  vm.runInNewContext(
    functionBody(app, "function baseSeriesTitle(", "function selectHeroItems(") +
      functionBody(app, "function selectHeroItems(", "var ft = ["),
    context
  );
  const items = [
    { id: "1", title: "Venom", row: "Ciudad de los villanos", landscape: "x", score: "6.6" },
    { id: "2", title: "Guasón", row: "Ciudad de los villanos", landscape: "x", score: "8.4" },
    { id: "3", title: "Haz Que Regrese", row: "2026 Peliculas teatrales", landscape: "x", score: "7.5" },
    { id: "4", title: "The Running Man", row: "2026 Peliculas teatrales", landscape: "x", score: "6.7" },
    { id: "5", title: "F1® La película", row: "2026 Peliculas teatrales", landscape: "x", score: "7.7" }
  ];
  const picked = vm.runInNewContext("selectHeroItems(items, 6)", { ...context, items });
  assert.deepEqual(
    Array.from(picked).map((item) => item.title),
    ["Haz Que Regrese", "The Running Man", "F1® La película", "Guasón", "Venom"]
  );
  // Kids and anime keep their own curated row: the portal's 2026 row mixes
  // titles that do not belong to those sections.
  const kept = vm.runInNewContext(
    "selectHeroItems(items, 6, { preferNewReleases: false })",
    { ...context, items }
  );
  assert.deepEqual(Array.from(kept).map((item) => item.title).slice(0, 2), ["Venom", "Guasón"]);
});

test("anime section rejects the family cartoons the portal mislabels as anime", () => {
  const context = { o: (value) => String(value || "").toLowerCase() };
  vm.runInNewContext(
    functionBody(app, "var ANIME_TITLE_REGEX", "var KIDS_TITLE_REGEX"),
    context
  );
  const notAnime = [
    { title: "Mickey: Mi pobre angelito", category: "pelicula,anime", genres: ["Animation", "Family"] },
    { title: "Dasher: La cierva que cambió la Navidad", category: "pelicula,anime", genres: ["Animation", "Family"] },
    { title: "Hola, Duggee y el club de las ardillas T1", category: "anime", genres: ["Animation"] }
  ];
  for (const item of notAnime) {
    assert.equal(context.isAnimeItem(item), false, item.title);
  }
  const realAnime = [
    { title: "One Piece T1", category: "destacado,serie,anime", genres: ["Animation", "Action"] },
    { title: "Naruto: Shippuden T1", category: "destacado", genres: ["Animation"] },
    { title: "Doumo, Suki na Hito ni Horegusuri wo Irai sareta Majo desu T1", category: "serie,anime", genres: ["Animation"] }
  ];
  for (const item of realAnime) {
    assert.equal(context.isAnimeItem(item), true, item.title);
  }
});

test("hero carousel rotation only shows titles that are not already on screen", () => {
  const context = { console };
  vm.runInNewContext(
    functionBody(app, "function unseenHeroRotation(", "function fa("),
    context
  );
  const shown = [1, 2, 3, 4, 5, 6].map((id) => ({ id: String(id) }));
  const pool = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((id) => ({ id: String(id) }));
  const rotated = vm.runInNewContext("unseenHeroRotation(pool, shown)", { ...context, pool, shown });
  const ids = Array.from(rotated).map((item) => item.id);
  assert.deepEqual(ids, ["7", "8", "9", "10"]);
  // Nothing left to rotate to when the pool is exactly what is on screen.
  const same = vm.runInNewContext("unseenHeroRotation(pool, pool)", { ...context, pool });
  assert.equal(same.length, 0);
  // Entries without an id can never be rotated in.
  assert.deepEqual(
    Array.from(vm.runInNewContext("unseenHeroRotation([{title:'x'},{}],[])", context)).length,
    0
  );
});

test("DialogManager is the only focus-scope owner for player episode/category dialogs", () => {
  const atBody = functionBody(app, "function at(e)", "function it()");
  const itBody = functionBody(app, "function it()", "function smoothScroll(");
  assert.equal(/X\.(episodeBrowserOpen|categoryPickerOpen)/.test(atBody), false, "at() still has player modal flags");
  assert.equal(/X\.(episodeBrowserOpen|categoryPickerOpen)/.test(itBody), false, "it() still has player modal flags");
  assert.ok(/DialogManager\.open\("playerEpisodes"/.test(app), "episodes are not registered");
  assert.ok(/DialogManager\.close\("playerEpisodes"/.test(app), "episodes are not closed by DialogManager");
  assert.ok(/DialogManager\.open\("playerCategories"/.test(app), "categories are not registered");
  assert.ok(/DialogManager\.close\("playerCategories"/.test(app), "categories are not closed by DialogManager");
});

test("DialogManager traps player modal focus and restores it in LIFO order", () => {
  const document = { activeElement: null };
  const documentElement = fakeDomElement(document, false);
  document.documentElement = documentElement;
  const body = fakeDomElement(documentElement, false);
  document.body = body;
  const homeButton = fakeDomElement(body, true);
  const categoryModal = fakeDomElement(body, false);
  const categoryButton = categoryModal.appendChild(fakeDomElement(null, true));
  const nestedModal = fakeDomElement(body, false);
  const nestedButton = nestedModal.appendChild(fakeDomElement(null, true));
  const episodeModal = fakeDomElement(body, false);
  const episodeButton = episodeModal.appendChild(fakeDomElement(null, true));
  const app = { screen: "player", focus: homeButton };
  const window = {};
  const context = {
    document,
    window,
    X: app,
    at() { return true; },
    ot() { return null; },
    t() { return null; },
    rt(element) { app.focus = element; },
    console,
  };
  const managerSource = functionBody(
    read("webos/fidelity/js/app.js"),
    "var DialogManager = (function () {",
    "window.DialogManager = DialogManager;"
  ) + "window.DialogManager = DialogManager;";
  vm.runInNewContext(managerSource, context);
  const manager = window.DialogManager;

  manager.open("playerCategories", categoryModal, {
    returnFocus: homeButton,
    initialFocus: categoryButton,
  });
  assert.equal(app.focus, categoryButton);
  assert.equal(manager.isNavigable(categoryButton), true);
  assert.equal(manager.isNavigable(homeButton), false);

  manager.open("nestedConfirm", nestedModal, {
    returnFocus: categoryButton,
    initialFocus: nestedButton,
  });
  assert.equal(app.focus, nestedButton);
  assert.equal(manager.handleBack(), true);
  assert.equal(manager.isOpen("nestedConfirm"), false);
  assert.equal(manager.isOpen("playerCategories"), true);
  assert.equal(app.focus, categoryButton);
  assert.equal(manager.close("playerCategories"), true);
  assert.equal(app.focus, homeButton);

  manager.open("playerEpisodes", episodeModal, {
    returnFocus: homeButton,
    initialFocus: episodeButton,
  });
  assert.equal(manager.isNavigable(episodeButton), true);
  assert.equal(manager.isNavigable(homeButton), false);
  assert.equal(manager.close("playerEpisodes"), true);
  assert.equal(app.focus, homeButton);
});

test("focused player setting pills use the same visible treatment as settings pills", () => {
  const dps = cleanCss.match(/\.dps-btn\.is-focused,\s*\.dps-btn:hover\s*\{([\s\S]*?)\n\}/);
  const psv = cleanCss.match(/\.psv-btn\.is-focused,\s*\.psv-btn:hover\s*\{([\s\S]*?)\n\}/);
  assert.ok(dps, "missing canonical dps focus rule");
  assert.ok(psv, "missing player settings focus rule");
  for (const property of ["background", "border", "outline", "color", "box-shadow", "transform"]) {
    const value = (block) => {
      const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = block.match(new RegExp(`(?:^|\\n)\\s*${escaped}:\\s*([^;]+);`));
      return match && match[1].replace(/!important\s*$/, "").trim();
    };
    assert.equal(value(psv[1]), value(dps[1]), `focus property ${property} differs`);
  }
  assert.equal(/\.psv-btn\.is-focused\s*\{[^}]*outline\s*:\s*3px/i.test(styleCss), false, "legacy player focus outline remains");
});

test("small UI scales text to a 16 CSS-pixel effective minimum", () => {
  assert.ok(/is-small-ui/.test(app), "app never marks compactly scaled viewports");
  assert.ok(/#app\.is-small-ui/.test(cleanCss), "no compact viewport typography rules");
  assert.ok(/font-size:\s*24px\s*!important/.test(cleanCss), "no 24px design-space minimum");
  assert.ok(/r\s*<=\s*0\.7/.test(app), "compact viewport threshold is missing");
});

test("viewport scale and 720p typography compensation cover HD modes", () => {
  const context = {};
  vm.runInNewContext(functionBody(app, "function xViewportScale(", "function oo()"), context);
  const scaleFor = context.xViewportScale;
  const cases = [
    { width: 1280, height: 720, mode: "auto", scale: 0.6667, small: true },
    { width: 1920, height: 1080, mode: "auto", scale: 1, small: false },
    { width: 1920, height: 1080, mode: "hd", scale: 0.6667, small: true },
    { width: 3840, height: 2160, mode: "auto", scale: 2, small: false },
    { width: 3840, height: 2160, mode: "hd", scale: 1.3333, small: false },
  ];
  for (const sample of cases) {
    const scale = scaleFor(sample.width, sample.height, sample.mode);
    assert.equal(scale, sample.scale, `${sample.width}x${sample.height} ${sample.mode} scale`);
    assert.equal(scale <= 0.7, sample.small, `${sample.width}x${sample.height} small-ui toggle`);
  }
  assert.equal(Math.round(24 * scaleFor(1280, 720, "auto") * 100) / 100, 16);
});

test("aspect mode keeps the real video ratio", () => {
  assert.match(app, /screen:\s*1,/, "the default screen mode must be Normal (contain)");
  assert.match(app, /xuper_aspect_contain_v1/, "stored cover mode needs a one-time migration to contain");

  const context = {
    tn: "contain",
    xe: null,
    X: { playback: { screen: 0 } },
    Y() {},
    xMenuRefresh() {},
  };
  context.xe = {
    videoWidth: 1920,
    videoHeight: 804,
    style: {},
    classList: {
      names: new Set(),
      add(name) { this.names.add(name); },
      remove() { for (const name of arguments) this.names.delete(name); },
    },
  };
  vm.runInNewContext(
    functionBody(app, "function applyAspectBox()", "function Zn(") +
      "\n" +
      functionBody(app, "function Zn(e)", "function er(e)"),
    context,
  );

  vm.runInNewContext("applyAspectBox()", context);
  assert.deepEqual(context.xe.style, {
    width: "1920px",
    height: "804px",
    left: "0px",
    top: "138px",
  });

  vm.runInNewContext('tn = "cover"; applyAspectBox()', context);
  assert.deepEqual(context.xe.style, { width: "", height: "", left: "", top: "" });

  vm.runInNewContext('Zn("4-3")', context);
  assert.ok(context.xe.classList.names.has("aspect-4-3"));
});

test("logo mark ships with the app and is referenced by both headers", () => {
  assert.ok(
    fs.existsSync(path.join(root, "webos/fidelity/images/logo-mark.png")),
    "images/logo-mark.png must exist in the package",
  );
  assert.match(html, /images\/logo-mark\.png/);
  assert.match(app, /images\/logo-mark\.png/);
});

function qnHarness(options) {
  const episodes = options.episodes || [
    { id: "ep1", number: 1 },
    { id: "ep2", number: 2 },
  ];
  const item = {
    id: "series1",
    title: "Serie",
    seasonId: "series1",
    episodes,
    seasons: options.seasons || [{ id: "series1", number: 1, _episodes: episodes }],
  };
  const clock = { now: 1700000000000 };
  const harness = {
    next: null,
    reconnects: 0,
    advances: 0,
    clock,
    item,
    Date: { now: () => clock.now },
    X: {
      playerItem: item,
      playerEpisode: options.current || episodes[0],
      screen: "player",
      playerSeasonIndex: 0,
      detailSeason: 0,
      resumePosition: 0,
    },
    xe: { currentTime: options.currentTime, duration: options.playerDuration },
    br: !!options.br,
    Cr: 0,
    console: { warn() {}, log() {} },
    x: () => true,
    Vn: options.Vn || (() => item.seasons),
    sr: () => { harness.reconnects += 1; },
    Hn: options.Hn || (() => {}),
    jr() {},
    showLoadingBackdrop() {},
    $n: (entry, episode) => { harness.advances += 1; harness.next = episode; },
  };
  return harness;
}

function qnSource() {
  return (
    functionBody(app, 'var autoNextKey = "",', "function Jn(") +
    "\n" +
    functionBody(app, "function Hr(", "function Ur(") +
    "\nQn();"
  );
}

test("episode auto-advance advances on a real end even when the portal duration disagrees", () => {
  // The portal says 45 min while the file lasts 40 min. The old guard compared
  // positions and replayed the same episode forever.
  const ended = qnHarness({
    currentTime: 2398,
    playerDuration: 2400,
  });
  vm.runInNewContext(qnSource(), ended);
  assert.equal(ended.next && ended.next.id, "ep2", "must advance to the next episode");
  assert.equal(ended.reconnects, 0, "a real end must not reconnect");
});

test("episode auto-advance ignores millisecond metadata and missing real duration", () => {
  // Relay fMP4 without a finite duration and portal metadata in milliseconds:
  // an end past 60 s is a real end, never a reconnect.
  const ended = qnHarness({
    currentTime: 2100,
    playerDuration: Infinity,
    br: true,
  });
  vm.runInNewContext(qnSource(), ended);
  assert.equal(ended.next && ended.next.id, "ep2", "must advance to the next episode");
  assert.equal(ended.reconnects, 0, "an end past 60 s must not reconnect");
});

test("episode auto-advance reconnects only an end in the first 60 seconds", () => {
  const shortEnd = qnHarness({ currentTime: 12, playerDuration: 2400 });
  vm.runInNewContext(qnSource(), shortEnd);
  assert.equal(shortEnd.next, null, "a cut right at the start must not advance");
  assert.equal(shortEnd.reconnects, 1, "a cut right at the start reconnects once");

  shortEnd.xe.currentTime = 13;
  vm.runInNewContext("Qn();", shortEnd);
  assert.equal(shortEnd.next, null, "the second premature end must not advance");
  assert.equal(shortEnd.reconnects, 1, "the same episode reconnects at most once");
});

test("episode auto-advance never picks the episode that just ended", () => {
  const episodes = [
    { id: "ep1", number: 1 },
    { id: "ep1", number: 1 },
    { id: "ep2", number: 2 },
  ];
  const ended = qnHarness({ episodes, currentTime: 2398, playerDuration: 2400 });
  vm.runInNewContext(qnSource(), ended);
  assert.equal(ended.next && ended.next.id, "ep2", "duplicate entries of the current episode are skipped");
});

test("episode auto-advance retries after the 90 second repeat guard", () => {
  const ended = qnHarness({ currentTime: 2398, playerDuration: 2400 });
  vm.runInNewContext(qnSource(), ended);
  assert.equal(ended.advances, 1);

  ended.next = null;
  vm.runInNewContext("Qn();", ended);
  assert.equal(ended.advances, 1, "a duplicate ended is ignored for 90 s");

  ended.clock.now += 90001;
  vm.runInNewContext("Qn();", ended);
  assert.equal(ended.advances, 2, "after 90 s the advance is retried");
  assert.equal(ended.next && ended.next.id, "ep2");
});

test("next-season branch skips an entry equal to the current episode", () => {
  const episodes = [
    { id: "ep2", number: 2 },
  ];
  const seasons = [
    { id: "series1", number: 1, _episodes: episodes },
    { id: "series2", number: 2 },
  ];
  const ended = qnHarness({
    episodes,
    seasons,
    current: episodes[0],
    currentTime: 2398,
    playerDuration: 2400,
    Hn: (entry, season, done) => done([
      { id: "ep2", number: 2 },
      { id: "ep3", number: 3 },
    ]),
  });
  vm.runInNewContext(qnSource(), ended);
  assert.equal(ended.next && ended.next.id, "ep3", "the next season must start after the current episode");
});

test("all local assets use the app release version for cache busting", () => {
  const version = JSON.parse(read("version.json")).version;
  const appVersion = read("webos/fidelity/appinfo.json").match(/"version"\s*:\s*"([^"]+)"/);
  const serviceVersion = read("webos/services/com.webosflux.xuptertv.fidelity.service/package.json").match(/"version"\s*:\s*"([^"]+)"/);
  const scriptVersion = app.match(/APP_VERSION\s*=\s*"([^"]+)"/);
  assert.equal(appVersion && appVersion[1], version);
  assert.equal(serviceVersion && serviceVersion[1], version);
  assert.equal(scriptVersion && scriptVersion[1], version);

  const assetVersions = Array.from(html.matchAll(/(?:href|src)="(?:css|js)\/[^"?]+\?v=([^"&]+)/g));
  assert.ok(assetVersions.length >= 4, "expected the three CSS assets and app.js");
  for (const [, assetVersion] of assetVersions) {
    assert.equal(assetVersion, version);
  }
});

function resumeHarness() {
  const helpers =
    functionBody(app, "function episodeResumeTag(", "function setResumePosition(") +
    functionBody(app, "function setResumePosition(", "function sameEpisode(");
  const start = app.indexOf("function Qr(e, t) {");
  const end = app.indexOf("var i = { contentId: e.id");
  assert.ok(start !== -1 && end > start, "Qr resume decision must stay extractable");

  // Reproduce only the resume decision as shipped: the owner guard plus the
  // per-episode history lookup, before Qr builds its resolve payload.
  const decision =
    'var resumePositionEpisodeTag = "";\n' +
    helpers +
    app.slice(start, end) +
    "\nreturn X.resumePosition;\n  }\n  return i();\n}\n";

  const context = {
    X: { resumePosition: 0, playerEpisode: null },
    Q: { history: [] },
    yr: 0,
    x(item) {
      return !!(item && item.isSeries);
    },
    String,
    Math,
    Number,
    console,
  };
  vm.runInNewContext(decision, context);

  const open = (item, openingEpisode, history, seed) => {
    context.X.resumePosition = 0;
    context.resumePositionEpisodeTag = "";
    context.X.playerEpisode = openingEpisode;
    context.Q.history = history;
    if (seed) context.setResumePosition(seed.pos, seed.owner);
    context.Qr(item, null);
    return context.X.resumePosition;
  };

  return { context, open };
}

test("a stored resume position only applies to the episode that owns it", () => {
  const { context, open } = resumeHarness();
  const epA = { id: "epA", number: 1 };
  const epB = { id: "epB", number: 2 };
  const series = { id: "series1", isSeries: true, episodes: [epA, epB] };
  const movie = { id: "movie1", isSeries: false };

  // Episode A's own saved position is applied when episode A opens.
  assert.equal(
    open(series, epA, [{ id: "series1", episodeId: "epA", position: 900, duration: 2400 }], {
      pos: 0,
      owner: null,
    }),
    900,
    "episode A must resume from its own saved position"
  );

  // A stale session-wide value owned by episode A must not leak into episode B.
  assert.equal(
    open(series, epB, [{ id: "series1", episodeId: "epA", position: 900, duration: 2400 }], {
      pos: 900,
      owner: { id: "epA" },
    }),
    0,
    "episode B must start at 0 instead of inheriting episode A's position"
  );

  // Movies have no episodes and keep resuming exactly as before.
  assert.equal(
    open(movie, null, [{ id: "movie1", position: 1200, duration: 7200 }], {
      pos: 0,
      owner: null,
    }),
    1200,
    "a movie must still resume from its saved position"
  );

  // Consumers (onloadedmetadata seek and relay start=) gate on the same owner
  // check, so a re-armed stale value still cannot move the wrong episode.
  context.setResumePosition(900, { id: "epA" });
  assert.equal(context.resumeOwnedBy(epA), true, "episode A owns its position");
  assert.equal(
    context.resumeOwnedBy(epB),
    false,
    "episode B must not consume episode A's position"
  );
  context.setResumePosition(1200, null);
  assert.equal(
    context.resumeOwnedBy(null),
    true,
    "movies keep resuming with no owner tag"
  );
});

test("a legacy series entry without episode id or number never resumes another episode", () => {
  const { open } = resumeHarness();
  const epB = { id: "epB", number: 2 };
  const series = { id: "series1", isSeries: true, episodes: [epB] };

  // Legacy entries store neither episodeId nor episodeNumber; ownership cannot
  // be proven, so the saved position must be ignored.
  assert.equal(
    open(series, epB, [{ id: "series1", position: 900, duration: 2400 }], {
      pos: 900,
      owner: { id: "epA" },
    }),
    0,
    "an entry with no episode id/number must not resume a different episode"
  );
});

test("id-less episodes resume only when their number matches the saved entry", () => {
  const { open } = resumeHarness();
  const ep1 = { number: 1 };
  const ep2 = { number: 2 };
  const series = { id: "series1", isSeries: true, episodes: [ep1, ep2] };
  const history = [
    { id: "series1", episodeId: "", episodeNumber: "2", position: 900, duration: 2400 },
  ];

  assert.equal(
    open(series, ep1, history, { pos: 0, owner: null }),
    0,
    "an id-less episode with a different number must start at 0"
  );
  assert.equal(
    open(series, ep2, history, { pos: 0, owner: null }),
    900,
    "an id-less episode resumes when its number matches the saved entry"
  );
});

function posterMemoryHarness() {
  const poster = () => ({
    attributes: { src: "http://img/p.jpg", "data-poster-src": "http://img/p.jpg" },
    removeAttribute(name) { delete this.attributes[name]; },
  });
  const screens = ["home", "detail", "search", "section", "player"].map((name) => {
    const node = fakeElement();
    node.id = "screen-" + name;
    node.poster = poster();
    node.querySelectorAll = (selector) => {
      // Static UI images have no data-poster-src and must never be selected.
      assert.equal(selector, "img[data-poster-src][src]");
      return "src" in node.poster.attributes ? [node.poster] : [];
    };
    return node;
  });
  const context = {
    X: { screen: "home" }, Se: null, ji: null, zi: null, Yi: 0, pn: [], Bi: null,
    zr() {}, reloads: 0,
    wt() { context.reloads++; },
    t: (id) => screens.find((node) => node.id === id) || null,
    document: { querySelectorAll: () => screens },
  };
  vm.runInNewContext(functionBody(app, "function releaseHiddenPosters(", "var dt = 0"), context);
  const loaded = () => screens.filter((n) => "src" in n.poster.attributes).map((n) => n.id.slice(7));
  return { context, screens, loaded };
}

test("changing screen releases posters held by hidden screens", () => {
  const { context, screens, loaded } = posterMemoryHarness();
  vm.runInNewContext('lt("detail")', context);
  assert.deepEqual(loaded(), ["detail"]);
  assert.equal(context.X.screen, "detail");
  assert.equal(screens[0].poster.attributes["data-poster-src"], "http://img/p.jpg");
  assert.equal(context.reloads, 1, "the visible screen must still schedule its poster load");
});

test("entering the player keeps only the detail posters, which return without lt()", () => {
  const { context, loaded } = posterMemoryHarness();
  vm.runInNewContext('lt("player")', context);
  assert.deepEqual(loaded(), ["detail", "player"]);
});
