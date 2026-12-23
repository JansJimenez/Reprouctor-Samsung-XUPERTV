"use strict";
/* Backend Serverless para Vercel (XuperTV Samsung Tizen 3.0).
 *
 * Diseñado específicamente para los límites de Vercel Hobby (sin procesos
 * persistentes, sin FFmpeg local, sin almacenamiento persistente en disco,
 * límite de respuesta 4.5 MB y timeout de 10 s por invocación).
 *
 * Capacidades en Vercel:
 *  - API completa de catálogo, búsqueda, detalle, canales en vivo y M3U.
 *  - Resolución de enlaces VOD y Live con DNS-over-HTTPS (lib/dnsx.js).
 *  - Proxy stateless con protección SSRF para imágenes (/sproxy/img),
 *    subtítulos (/sproxy/sub), manifiestos HLS (/sproxy/m3u8) y segmentos
 *    HLS / Range pequeños (/sproxy/seg, hasta 4 MB).
 *  - Integración opcional con un servidor multimedia externo persistente
 *    mediante la variable de entorno MEDIA_SERVER_URL (para FFmpeg / Modo Fluido
 *    y proxy progresivo de archivos VOD grandes).
 */
var http = require("http"),
  https = require("https"),
  urlmod = require("url"),
  path = require("path"),
  pkg = require("../package.json"),
  ssrf = require("../lib/ssrf");

var LIB_DIR = path.join(__dirname, "..", "lib");
var loadErrors = {};

function loadLib(name) {
  try {
    return require(path.join(LIB_DIR, name));
  } catch (err) {
    loadErrors[name] = (err && err.message) || String(err);
    return null;
  }
}

var magis = loadLib("magis.js"),
  dnsx = loadLib("dnsx.js"),
  tvplus = loadLib("tvplus.js"),
  netdiag = loadLib("netdiag.js"),
  upstream = loadLib("upstream.js");

var MAX_PROXY_BYTES = 4 * 1024 * 1024; // 4 MB (margen seguro bajo límite 4.5 MB de Vercel)
var UPSTREAM_TIMEOUT_MS = 8000; // Margen seguro bajo límite 10 s de Vercel Hobby
var MEDIA_SERVER_URL = String(process.env.MEDIA_SERVER_URL || "").trim().replace(/\/+$/, "");
var ADMIN_API_KEY = String(process.env.ADMIN_API_KEY || "").trim();

function b64UrlEncode(str) {
  return Buffer.from(String(str || ""), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function b64UrlDecode(str) {
  var s = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Buffer.from(s, "base64").toString("utf8");
}

function publicOrigin(req) {
  var proto = (req.headers && (req.headers["x-forwarded-proto"] || "https")) || "https";
  if (proto.indexOf(",") !== -1) proto = proto.split(",")[0].trim();
  var host = (req.headers && (req.headers["x-forwarded-host"] || req.headers.host)) || "tizen-server.vercel.app";
  return proto + "://" + host;
}

function sendJson(res, status, obj) {
  var body;
  try {
    body = JSON.stringify(obj);
  } catch (e) {
    body = '{"returnValue":false,"errorText":"respuesta no serializable"}';
    status = 500;
  }
  if (!res.headersSent) {
    res.writeHead(status, {
      "Content-Type": "application/json;charset=utf-8",
      "Content-Length": Buffer.byteLength(body),
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Range, X-Admin-Key",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
  }
  res.end(body);
}

function parsePayload(req, parsedUrl, cb) {
  var payload = {};
  if (parsedUrl && parsedUrl.query) {
    if (parsedUrl.query.q) {
      try {
        payload = JSON.parse(String(parsedUrl.query.q)) || {};
      } catch (e) {
        payload = {};
      }
    } else {
      Object.keys(parsedUrl.query).forEach(function (k) {
        payload[k] = parsedUrl.query[k];
      });
    }
  }
  if (req.method !== "POST") return cb(null, payload);

  if (req.body && typeof req.body === "object") {
    Object.keys(req.body).forEach(function (k) { payload[k] = req.body[k]; });
    return cb(null, payload);
  }

  var chunks = [], size = 0;
  req.on("data", function (c) {
    size += c.length;
    if (size > 524288) {
      try { req.destroy(); } catch (e) {}
      return;
    }
    chunks.push(c);
  });
  req.on("end", function () {
    var raw = Buffer.concat(chunks).toString("utf8").trim();
    if (raw) {
      try {
        var j = JSON.parse(raw);
        if (j && typeof j === "object") {
          Object.keys(j).forEach(function (k) { payload[k] = j[k]; });
        }
      } catch (e) {}
    }
    cb(null, payload);
  });
  req.on("error", cb);
}

/* Descarga stateless con validación SSRF, DoH y seguimiento seguro de redirecciones */
function fetchUpstream(targetUrl, extraHeaders, opts, cb, depth) {
  opts = opts || {};
  depth = depth || 0;
  if (depth > 5) return cb(new Error("Demasiadas redirecciones"));

  var check = ssrf.validateExternalUrl(targetUrl);
  if (!check.ok) return cb(new Error("URL rechazada por seguridad: " + check.error));

  var parsed = check.parsed;
  var isHttps = parsed.protocol === "https:";
  var mod = isHttps ? https : http;
  var host = parsed.hostname;
  var port = parsed.port || (isHttps ? 443 : 80);

  var runWithIp = function (ip) {
    if (ip && ssrf.isBlockedIp(ip)) {
      return cb(new Error("IP resuelta privada o bloqueada por seguridad"));
    }
    var reqHeaders = {
      Host: parsed.host || host,
      "User-Agent": "Mozilla/5.0 (SMART-TV; Linux; Tizen 3.0) AppleWebKit/537.36",
      Accept: "*/*",
    };
    if (extraHeaders && typeof extraHeaders === "object") {
      Object.keys(extraHeaders).forEach(function (k) {
        var lk = k.toLowerCase();
        if (lk !== "host" && lk !== "connection" && lk !== "content-length") {
          reqHeaders[k] = extraHeaders[k];
        }
      });
    }
    if (opts.range) reqHeaders.Range = opts.range;

    var settled = false;
    var finish = function (err, result) {
      if (settled) return;
      settled = true;
      cb(err, result);
    };

    var upReq = mod.request(
      {
        hostname: ip || host,
        servername: isHttps ? host : undefined,
        rejectUnauthorized: false,
        port: port,
        path: parsed.path || "/",
        method: opts.method || "GET",
        headers: reqHeaders,
      },
      function (upRes) {
        if (upRes.statusCode >= 300 && upRes.statusCode < 400 && upRes.headers.location) {
          upRes.resume();
          var nextUrl = urlmod.resolve(targetUrl, upRes.headers.location);
          return fetchUpstream(nextUrl, extraHeaders, opts, finish, depth + 1);
        }

        var chunks = [];
        var total = 0;
        var limit = opts.maxBytes || MAX_PROXY_BYTES;

        upRes.on("data", function (chunk) {
          total += chunk.length;
          if (total > limit) {
            try { upReq.destroy(); } catch (e) {}
            return finish(new Error("Recurso excede el límite serverless de " + Math.round(limit / 1048576) + " MB"));
          }
          chunks.push(chunk);
        });
        upRes.on("error", function (e) { finish(e); });
        upRes.on("end", function () {
          finish(null, {
            statusCode: upRes.statusCode || 200,
            headers: upRes.headers || {},
            body: Buffer.concat(chunks),
            finalUrl: targetUrl,
          });
        });
      }
    );

    upReq.setTimeout(opts.timeoutMs || UPSTREAM_TIMEOUT_MS, function () {
      try { upReq.destroy(); } catch (e) {}
      finish(new Error("Tiempo de espera agotado conectando con el origen"));
    });
    upReq.on("error", function (e) { finish(e); });
    upReq.end();
  };

  if (dnsx && dnsx.resolve) {
    dnsx.resolve(host, function (_err, res) {
      var ip = res && res.ips && res.ips[0] ? res.ips[0] : "";
      runWithIp(ip);
    });
  } else {
    runWithIp("");
  }
}

function parseHeadersParam(hParam) {
  if (!hParam) return {};
  try {
    var obj = JSON.parse(b64UrlDecode(hParam));
    return obj && typeof obj === "object" ? obj : {};
  } catch (e) {
    return {};
  }
}

function attachStatelessSubtitles(data, origin) {
  if (data && data.subtitles && data.subtitles.length) {
    data.subtitles = data.subtitles.map(function (s) {
      return {
        lang: s.lang,
        format: s.format,
        url: origin + "/sproxy/sub?u=" + b64UrlEncode(s.url),
      };
    });
  }
  return data;
}

function rewriteHlsPlaylist(text, baseUrl, origin, headersB64) {
  var lines = String(text || "").split(/\r?\n/);
  var hQuery = headersB64 ? "&h=" + encodeURIComponent(headersB64) : "";
  var out = [];
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i];
    var trimmed = line.trim();
    if (!trimmed) {
      out.push(line);
      continue;
    }
    if (trimmed.charAt(0) === "#") {
      // Reescribir URI="..." en #EXT-X-KEY o #EXT-X-MAP si existe
      if (/URI="([^"]+)"/i.test(line)) {
        line = line.replace(/URI="([^"]+)"/gi, function (_m, uri) {
          var abs = urlmod.resolve(baseUrl, uri);
          return 'URI="' + origin + "/sproxy/seg?u=" + b64UrlEncode(abs) + hQuery + '"';
        });
      }
      out.push(line);
      continue;
    }
    var resolved = urlmod.resolve(baseUrl, trimmed);
    var isSubPlaylist = /\.m3u8(?:$|\?)/i.test(resolved);
    var route = isSubPlaylist ? "/sproxy/m3u8" : "/sproxy/seg";
    out.push(origin + route + "?u=" + b64UrlEncode(resolved) + hQuery);
  }
  return out.join("\n") + "\n";
}

function handleStatelessProxy(req, res, pathname, query, origin) {
  var rawU = query && query.u ? b64UrlDecode(query.u) : "";
  if (!rawU) {
    return sendJson(res, 400, { returnValue: false, errorText: "Parámetro u requerido" });
  }
  var extraHeaders = parseHeadersParam(query && query.h);

  if (pathname === "/sproxy/img") {
    return fetchUpstream(rawU, extraHeaders, { maxBytes: MAX_PROXY_BYTES }, function (err, r) {
      if (err) return sendJson(res, 502, { returnValue: false, errorText: err.message });
      res.writeHead(r.statusCode, {
        "Content-Type": r.headers["content-type"] || "image/jpeg",
        "Content-Length": r.body.length,
        "Cache-Control": "public, max-age=86400",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(r.body);
    });
  }

  if (pathname === "/sproxy/sub") {
    return fetchUpstream(rawU, extraHeaders, { maxBytes: 1048576 }, function (err, r) {
      if (err) return sendJson(res, 502, { returnValue: false, errorText: err.message });
      res.writeHead(r.statusCode, {
        "Content-Type": r.headers["content-type"] || "text/plain; charset=utf-8",
        "Content-Length": r.body.length,
        "Cache-Control": "public, max-age=3600",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(r.body);
    });
  }

  if (pathname === "/sproxy/m3u8") {
    return fetchUpstream(rawU, extraHeaders, { maxBytes: 1048576 }, function (err, r) {
      if (err) return sendJson(res, 502, { returnValue: false, errorText: err.message });
      var rewritten = rewriteHlsPlaylist(r.body.toString("utf8"), r.finalUrl || rawU, origin, query.h || "");
      var buf = Buffer.from(rewritten, "utf8");
      res.writeHead(r.statusCode, {
        "Content-Type": "application/vnd.apple.mpegurl",
        "Content-Length": buf.length,
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(buf);
    });
  }

  if (pathname === "/sproxy/seg") {
    var rangeHeader = (req.headers && req.headers.range) || "";
    return fetchUpstream(
      rawU,
      extraHeaders,
      { maxBytes: MAX_PROXY_BYTES, range: rangeHeader || undefined },
      function (err, r) {
        if (err) return sendJson(res, 502, { returnValue: false, errorText: err.message });
        var outHeaders = {
          "Content-Type": r.headers["content-type"] || "video/mp2t",
          "Content-Length": r.body.length,
          "Accept-Ranges": r.headers["accept-ranges"] || "bytes",
          "Cache-Control": "no-store",
          "Access-Control-Allow-Origin": "*",
        };
        if (r.headers["content-range"]) outHeaders["Content-Range"] = r.headers["content-range"];
        res.writeHead(r.statusCode, outHeaders);
        res.end(r.body);
      }
    );
  }

  return sendJson(res, 404, { returnValue: false, errorText: "Ruta sproxy desconocida" });
}

function isAdminAuthorized(req) {
  if (!ADMIN_API_KEY) return false;
  var provided = String((req.headers && req.headers["x-admin-key"]) || "").trim();
  return provided && provided === ADMIN_API_KEY;
}

function buildMethods(req, origin) {
  return {
    health: function (_p, done) {
      done(null, {
        ok: true,
        service: pkg.name,
        version: pkg.version,
        mode: "vercel-serverless",
        node: process.version,
        platform: process.platform + "/" + process.arch,
        relayAvailable: false,
        externalMediaServer: !!MEDIA_SERVER_URL,
        capabilities: {
          catalog: true,
          search: true,
          detail: true,
          liveCatalog: true,
          subtitlesProxy: true,
          imageProxy: true,
          hlsStatelessProxy: true,
          vodDirectResolve: true,
          ffmpegRelay: !!MEDIA_SERVER_URL,
          progressiveLargeVodProxy: !!MEDIA_SERVER_URL,
        },
        loadErrors: loadErrors,
      });
    },

    ping: function (_p, done) {
      done(null, {
        service: pkg.name,
        version: pkg.version,
        mode: "vercel-serverless",
        node: process.version,
        platform: process.platform + "/" + process.arch,
        relayAvailable: false,
        externalMediaServer: !!MEDIA_SERVER_URL,
        portalHosts: magis && magis.constants && magis.constants.ROOT_CODES ? "magis" : "none",
        loadErrors: loadErrors,
        session: magis && magis.session
          ? {
              ready: !!magis.session.ready,
              usingSeed: !!magis.session.usesSeed,
              userId: magis.session.userId ? "ok" : "",
              token: magis.session.userToken ? "ok" : "",
              lastError: magis.session.lastError || "",
            }
          : null,
      });
    },

    heartbeat: function (_p, done) {
      done(null, { alive: true, mode: "vercel-serverless", timestamp: Date.now() });
    },

    keepAlive: function (_p, done) {
      done(null, { subscribed: false, mode: "vercel-serverless" });
    },

    home: function (p, done) {
      if (!magis) return done(new Error("módulo magis no cargado"));
      magis.home(p.root || "movies", p.pageNum, done);
    },

    shelf: function (p, done) {
      if (!magis) return done(new Error("módulo magis no cargado"));
      magis.shelf(p.columnId, p.pageNum, done);
    },

    search: function (p, done) {
      if (!magis) return done(new Error("módulo magis no cargado"));
      magis.search(p.value || "", p.pageNum || 1, done);
    },

    detail: function (p, done) {
      if (!magis) return done(new Error("módulo magis no cargado"));
      magis.detail(p.contentId || p.id || "", done);
    },

    mediaInfo: function (p, done) {
      if (!magis) return done(new Error("módulo magis no cargado"));
      magis.mediaInfo(p.contentId, p.seriesContentId, function (err, info) {
        if (err) return done(err);
        done(null, attachStatelessSubtitles(info, origin));
      });
    },

    imageProxy: function (p, done) {
      var u = String(p.url || "");
      var check = ssrf.validateExternalUrl(u);
      if (!check.ok) return done(new Error(check.error));
      done(null, { url: origin + "/sproxy/img?u=" + b64UrlEncode(u) });
    },

    liveCategories: function (_p, done) {
      if (!magis) return done(new Error("módulo magis no cargado"));
      magis.getLiveCategories(function (err, categories) {
        if (err) return done(err);
        done(null, { categories: categories || [] });
      });
    },

    liveChannels: function (p, done) {
      if (!magis) return done(new Error("módulo magis no cargado"));
      magis.getLiveChannels(p.columnId, p.pageNum, p.pageSize, function (err, channels, hasMore) {
        if (err) return done(err);
        done(null, {
          channels: channels || [],
          pageNum: Math.max(1, parseInt(p.pageNum, 10) || 1),
          hasMore: !!hasMore,
        });
      });
    },

    fetchM3u: function (p, done) {
      if (!magis) return done(new Error("módulo magis no cargado"));
      var check = ssrf.validateExternalUrl(p.url || "");
      if (!check.ok) return done(new Error(check.error));
      magis.fetchM3u(check.url, function (err, channels) {
        if (err) return done(err);
        done(null, { channels: channels || [] });
      });
    },

    resolve: function (p, done) {
      if (!magis) return done(new Error("módulo magis no cargado"));
      var opts = {
        trackIndex: p.trackIndex,
        quality: p.quality,
        hevc: p.hevc,
        uhd: p.uhd,
        title: p.title || p.name || "",
        episodeNumber: p.episodeNumber || p.episodeIndex || 0,
      };
      magis.resolve(p.contentId || p.id, p.seriesContentId || p.series, opts, function (err, stream) {
        if (err) return done(err);
        var isHls = /\.m3u8($|[?#])/i.test(stream.url || "") || /mpegurl/i.test(stream.mime || "");
        if (isHls) {
          var hB64 = stream.headers && Object.keys(stream.headers).length ? b64UrlEncode(JSON.stringify(stream.headers)) : "";
          stream.proxyPath = origin + "/sproxy/m3u8?u=" + b64UrlEncode(stream.url) + (hB64 ? "&h=" + encodeURIComponent(hB64) : "");
          stream.isHls = true;
        } else {
          /* Archivos VOD progresivos (.ts / .mp4 de 1-4 GB) superan el límite
           * de 4.5 MB y 10 s de Vercel Serverless: se entrega la URL resuelta
           * directa para AVPlay (o el servidor multimedia externo si existe). */
          stream.proxyPath = stream.url;
          stream.isHls = false;
          stream.serverlessDirect = true;
        }
        done(null, attachStatelessSubtitles(stream, origin));
      });
    },

    resolveSmooth: function (_p, done) {
      var err = new Error(
        "Modo Fluido (FFmpeg) no es compatible con Vercel Serverless (sin proceso persistente ni binario FFmpeg). Cambia al Servidor LAN (tecla ROJA) o configura MEDIA_SERVER_URL."
      );
      err.portalCode = "FFMPEG_UNAVAILABLE_ON_VERCEL";
      done(err);
    },

    resolveLive: function (p, done) {
      if (!magis) return done(new Error("módulo magis no cargado"));
      var sUrl = p.streamUrl || "";
      var cCode = p.channelCode || "";
      var tvCode = /^tvplus:/i.test(sUrl)
        ? sUrl.replace(/^tvplus:/i, "")
        : /^tvplus:/i.test(cCode)
          ? cCode.replace(/^tvplus:/i, "")
          : null;

      var wrapLive = function (data) {
        var hB64 = data.headers && Object.keys(data.headers).length ? b64UrlEncode(JSON.stringify(data.headers)) : "";
        var out = {};
        Object.keys(data || {}).forEach(function (k) {
          if (k !== "sign") out[k] = data[k];
        });
        out.proxyPath = origin + "/sproxy/m3u8?u=" + b64UrlEncode(data.url) + (hB64 ? "&h=" + encodeURIComponent(hB64) : "");
        out.directUrl = data.url;
        out.isHls = true;
        out.serverlessProxy = true;
        done(null, out);
      };

      if (tvCode && tvplus) {
        return tvplus.resolve(
          tvCode,
          function (err, tvRes) {
            if (err || !tvRes || !tvRes.url) {
              if (cCode && !/^tvplus:/i.test(cCode)) {
                return magis.resolveLive(cCode, function (e2, d2) { return e2 ? done(e2) : wrapLive(d2); }, !!p.force);
              }
              return done(err || new Error("Señal TvPlus no disponible: " + tvCode));
            }
            wrapLive(tvRes);
          },
          { force: !!p.force }
        );
      }

      if (sUrl) {
        var check = ssrf.validateExternalUrl(sUrl);
        if (!check.ok) return done(new Error(check.error));
        return wrapLive({ url: check.url, headers: {} });
      }

      if (!cCode) return done(new Error("channelCode requerido"));
      magis.resolveLive(cCode, function (err, data) {
        if (err) return done(err);
        wrapLive(data);
      }, !!p.force);
    },

    abortMedia: function (_p, done) {
      done(null, { mode: "vercel-serverless" });
    },

    prewarm: function (_p, done) {
      if (!magis) return done(new Error("módulo magis no cargado"));
      magis.ensureSession(function (err) {
        if (err) return done(err);
        done(null, {
          sn: magis.session.sn,
          userId: magis.session.userId ? "ok" : "",
          usingSeed: !!magis.session.usesSeed,
          lastError: magis.session.lastError || "",
        });
      });
    },

    netdiag: function (p, done) {
      if (!magis || !netdiag) return done(new Error("módulo netdiag no cargado"));
      var hosts = magis.constants && magis.constants.HOSTS ? magis.constants.HOSTS.slice(0, 4) : [];
      netdiag.run({ hosts: hosts, screen: null }, function (err, report) {
        var out = err || !report ? { verdict: "incompleto", hosts: [], providers: [] } : report;
        out.version = pkg.version;
        out.mode = "vercel-serverless";
        out.relay = { state: "unavailable", error: "FFmpeg no disponible en Vercel Serverless" };
        done(null, out);
      });
    },

    liveLog: function (_p, done) {
      done(null, { events: [], mode: "vercel-serverless" });
    },

    checkUpdate: function (_p, done) {
      done(null, {
        updateAvailable: false,
        currentVersion: pkg.version,
        latestVersion: pkg.version,
        changelog: "Conectado al backend Vercel Serverless.",
      });
    },

    integrity: function (_p, done) {
      done(null, { appId: "XupHydra01.XuperTV", version: pkg.version, mode: "vercel-serverless" });
    },

    devModeStatus: function (_p, done) {
      done(null, { enabled: false, registered: false, message: "No aplica en Vercel Serverless / Samsung Tizen" });
    },

    setSession: function (p, done) {
      if (!isAdminAuthorized(req)) return done(new Error("Endpoint administrativo protegido (requiere X-Admin-Key)"));
      if (!magis) return done(new Error("módulo magis no cargado"));
      if (p.action === "reset" || p.reset) {
        return magis.resetIdentity(function (err, res) { done(err, err ? null : { ok: true, reset: true, identity: res }); });
      }
      return done(new Error("Operación no soportada en modo serverless"));
    },
  };
}

module.exports = function handler(req, res) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Content-Type, Range, X-Admin-Key",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    });
    return res.end();
  }

  var parsedUrl;
  try {
    parsedUrl = urlmod.parse(req.url || "/", true);
  } catch (e) {
    return sendJson(res, 400, { returnValue: false, errorText: "URL inválida" });
  }

  var pathname = parsedUrl.pathname || "/";
  var origin = publicOrigin(req);

  if (pathname.indexOf("/sproxy/") === 0) {
    return handleStatelessProxy(req, res, pathname, parsedUrl.query || {}, origin);
  }

  var methodName = pathname === "/" ? "health" : pathname.replace(/^\/+/, "").replace(/\/+$/, "");
  var methods = buildMethods(req, origin);
  var fn = methods[methodName];
  if (!fn) {
    return sendJson(res, 404, { returnValue: false, errorText: 'Método desconocido: "' + methodName + '"' });
  }

  parsePayload(req, parsedUrl, function (perr, payload) {
    if (perr) return sendJson(res, 400, { returnValue: false, errorText: perr.message });

    var finished = false;
    var timer = setTimeout(function () {
      if (!finished) {
        finished = true;
        sendJson(res, 504, { returnValue: false, errorText: "Tiempo agotado en " + methodName });
      }
    }, 9200);

    try {
      fn(payload, function (err, data) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        if (err) {
          return sendJson(res, 200, {
            returnValue: false,
            errorText: (err && err.message) || String(err),
            errorCode: (err && err.portalCode) || 1,
          });
        }
        var out = data && typeof data === "object" ? data : { value: data };
        out.returnValue = true;
        sendJson(res, 200, out);
      });
    } catch (ex) {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        sendJson(res, 500, { returnValue: false, errorText: (ex && ex.message) || String(ex) });
      }
    }
  });
};
