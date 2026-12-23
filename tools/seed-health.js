#!/usr/bin/env node
"use strict";

/* Salud del pool de semillas publicado.
   El pool vive en la rama `seeds` y lo consume la app desde GitHub. Cuando el
   acuñado falla (IP bloqueada por región), el pool envejece sin que nadie se
   entere hasta que la app se queda sin semillas. Este script solo mide:
   cuántas semillas siguen vivas, cuántas vencieron y cuánto hace que se
   publicó el pool. El watchdog usa ese dato para disparar el minteo y avisar.

   Uso:
     node tools/seed-health.js
     node tools/seed-health.js --json
     node tools/seed-health.js --file dist/seeds/seeds.json
     node tools/seed-health.js --min-live 60 --strict
*/

var fs = require("fs");
var https = require("https");
var http = require("http");

var DEFAULT_URL =
  "https://raw.githubusercontent.com/cristianco7/XUPER-HYDRA-PORT-WEBOS/seeds/seeds.json";

/* Margen: una semilla con menos de 15 min de vida ya no sirve para abrir un
   título, así que no cuenta como disponible. */
var GRACE_MS = 15 * 60 * 1000;

function arg(name, fallback) {
  var i = process.argv.indexOf("--" + name);
  if (i === -1 || i + 1 >= process.argv.length) return fallback;
  return process.argv[i + 1];
}

function flag(name) {
  return process.argv.indexOf("--" + name) !== -1;
}

function fetchUrl(u, redirects, cb) {
  if (redirects > 5) return cb(new Error("demasiadas redirecciones"));
  var mod = u.indexOf("https:") === 0 ? https : http;
  var req;
  try {
    req = mod.get(
      u,
      { timeout: 15000, headers: { "User-Agent": "XuperTV/seed-health" } },
      function (res) {
        var status = res.statusCode || 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return fetchUrl(res.headers.location, redirects + 1, cb);
        }
        if (status !== 200) {
          res.resume();
          return cb(new Error("HTTP " + status));
        }
        var chunks = [];
        res.on("data", function (c) {
          chunks.push(c);
        });
        res.on("error", cb);
        res.on("end", function () {
          cb(null, Buffer.concat(chunks).toString("utf8"));
        });
      }
    );
  } catch (e) {
    return cb(e);
  }
  req.on("error", cb);
  req.on("timeout", function () {
    try {
      req.abort();
    } catch (e) {}
    cb(new Error("timeout"));
  });
}

function parsePool(raw) {
  var body = JSON.parse(String(raw).replace(/^\uFEFF/, ""));
  var list = body && body.seeds ? body.seeds : body;
  if (!Array.isArray(list)) throw new Error("formato de pool inválido");
  return { at: Number(body && body.at) || 0, seeds: list };
}

function summarize(pool) {
  var now = Date.now();
  var live = 0;
  var expired = 0;
  var undated = 0;
  var nextExpiry = 0;
  for (var i = 0; i < pool.seeds.length; i++) {
    var s = pool.seeds[i];
    if (!s || !s.userId || !s.userToken) continue;
    if (typeof s.exp !== "number" || !(s.exp > 0)) {
      /* Sin exp declarado el cliente la trata como utilizable. */
      undated++;
      live++;
      continue;
    }
    var ms = s.exp * 1000 - now;
    if (ms > GRACE_MS) {
      live++;
      if (!nextExpiry || s.exp < nextExpiry) nextExpiry = s.exp;
    } else {
      expired++;
    }
  }
  return {
    ok: true,
    url_count: pool.seeds.length,
    live: live,
    expired: expired,
    undated: undated,
    pool_published_at: pool.at || 0,
    pool_age_minutes: pool.at ? Math.round((now - pool.at) / 60000) : -1,
    next_expiry_at: nextExpiry ? new Date(nextExpiry * 1000).toISOString() : "",
  };
}

function emit(report) {
  var out = report;
  if (flag("github-output") && process.env.GITHUB_OUTPUT) {
    var lines = "";
    Object.keys(out).forEach(function (k) {
      if (out[k] === "" || out[k] === null || out[k] === undefined) return;
      lines += k + "=" + out[k] + "\n";
    });
    try {
      fs.appendFileSync(process.env.GITHUB_OUTPUT, lines);
    } catch (e) {}
  }
  if (flag("json")) {
    process.stdout.write(JSON.stringify(out) + "\n");
    return;
  }
  if (out.error) {
    console.log("[seed-health] ERROR: " + out.error);
    return;
  }
  console.log("[seed-health] semillas vivas: " + out.live + " / " + out.url_count);
  console.log("[seed-health] vencidas: " + out.expired + (out.undated ? " (sin exp: " + out.undated + ")" : ""));
  console.log(
    "[seed-health] pool publicado hace " +
      (out.pool_age_minutes >= 0 ? out.pool_age_minutes + " min" : "?") +
      (out.next_expiry_at ? ", próxima expiración " + out.next_expiry_at : "")
  );
}

function finish(report) {
  emit(report);
  if (report.error) process.exit(1);
  var minLive = parseInt(arg("min-live", ""), 10);
  if (flag("strict") && !isNaN(minLive) && report.live < minLive) process.exit(2);
  process.exit(0);
}

var file = arg("file", "");
if (file) {
  var rawFile;
  try {
    rawFile = fs.readFileSync(file, "utf8");
  } catch (e) {
    return finish({ ok: false, error: "no se pudo leer " + file + ": " + (e.message || e) });
  }
  try {
    return finish(summarize(parsePool(rawFile)));
  } catch (e) {
    return finish({ ok: false, error: "pool inválido: " + (e.message || e) });
  }
}

fetchUrl(arg("url", DEFAULT_URL), 0, function (err, raw) {
  if (err) return finish({ ok: false, error: "fetch falló: " + (err.message || err) });
  var report;
  try {
    report = summarize(parsePool(raw));
  } catch (e) {
    return finish({ ok: false, error: "pool inválido: " + (e.message || e) });
  }
  finish(report);
});
