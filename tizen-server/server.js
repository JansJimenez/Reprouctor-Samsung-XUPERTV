"use strict";
/* Servidor auxiliar LAN en Windows para XuperTV Samsung Tizen.
 *
 * Reutiliza los módulos de negocio del proyecto original (magis, proxy, dnsx,
 * tvplus, netdiag, upstream) sin modificar webos/, exponiendo una única API
 * HTTP en la red local (por defecto puerto 8910) con:
 *   - /<metodo>        : API compatible con el cliente XuperTV (GET/POST)
 *   - /proxy/*         : Túnel LAN hacia proxy.js (HLS/TS/MP4/subtítulos/img)
 *   - /relay/*         : Túnel LAN hacia lan-relay.js (FFmpeg de Windows)
 *   - /health          : Estado del servidor, IP LAN y FFmpeg
 *   - /shutdown        : Apagado limpio (solo desde 127.0.0.1)
 */
var http = require("http"),
  https = require("https"),
  fs = require("fs"),
  os = require("os"),
  path = require("path"),
  urlmod = require("url"),
  pkg = require("./package.json"),
  relay = require("./lan-relay");

var WEBOS_SVC_DIR = path.resolve(
  __dirname,
  "..",
  "webos",
  "services",
  "com.webosflux.xuptertv.fidelity.service"
);
var CONFIG_PATH = path.join(__dirname, "config.json");
var PID_FILE = path.join(os.tmpdir(), "xupertv-tizen-server.pid");
var PROXY_PREF_FILE = path.join(os.tmpdir(), "xupertv-tizen-upstream-proxy.json");

var config = {
  host: "0.0.0.0",
  port: 8910,
  relayPort: 8787,
  ffmpegPath: "",
  lanOnly: true,
  requestTimeoutMs: 30000,
  logRequests: false,
};

try {
  if (fs.existsSync(CONFIG_PATH)) {
    var userCfg = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
    Object.keys(userCfg || {}).forEach(function (k) {
      config[k] = userCfg[k];
    });
  }
} catch (e) {
  console.warn("[tizen-server] No se pudo leer config.json:", e.message);
}

if (process.env.TIZEN_SERVER_HOST) config.host = process.env.TIZEN_SERVER_HOST;
if (process.env.TIZEN_SERVER_PORT) config.port = Number(process.env.TIZEN_SERVER_PORT) || config.port;

try {
  if (https.globalAgent) https.globalAgent.maxSockets = 32;
  if (http.globalAgent) http.globalAgent.maxSockets = 32;
} catch (e) {}

var loadErrors = {};
/* Evitar que image-resize.js (cargado por proxy.js) cargue el ffmpeg-relay.js
 * de LG webOS (que intenta abrir el puerto 8787 de nuevo -> EADDRINUSE y
 * ejecutar el binario ARM de webOS -> ffmpeg noexec: ENOENT). Se inyecta
 * nuestro lan-relay.js de Windows en require.cache antes de cargar proxy.js. */
try {
  var webosRelayPath = require.resolve(path.join(WEBOS_SVC_DIR, "ffmpeg-relay.js"));
  require.cache[webosRelayPath] = {
    id: webosRelayPath,
    filename: webosRelayPath,
    loaded: true,
    exports: relay,
  };
} catch (e) {}

function loadWebosModule(name) {
  try {
    return require(path.join(WEBOS_SVC_DIR, name));
  } catch (err) {
    loadErrors[name] = (err && err.message) || String(err);
    console.error("[tizen-server] Error cargando módulo " + name + ":", loadErrors[name]);
    return null;
  }
}

var magis = loadWebosModule("magis.js"),
  proxy = loadWebosModule("proxy.js"),
  dnsx = loadWebosModule("dnsx.js"),
  netdiag = loadWebosModule("netdiag.js"),
  upstream = loadWebosModule("upstream.js"),
  tvplus = loadWebosModule("tvplus.js"),
  liveLogRing = [];

try {
  if (fs.existsSync(PROXY_PREF_FILE) && upstream) {
    var savedProxy = JSON.parse(fs.readFileSync(PROXY_PREF_FILE, "utf8"));
    if (savedProxy && savedProxy.url) upstream.configure(savedProxy.url);
  }
} catch (e) {}

function getLanIps() {
  var out = [];
  var ifaces = os.networkInterfaces() || {};
  Object.keys(ifaces).forEach(function (name) {
    (ifaces[name] || []).forEach(function (addr) {
      if (addr && addr.family === "IPv4" && !addr.internal && !/^169\.254\./.test(addr.address)) {
        out.push({ iface: name, ip: addr.address });
      }
    });
  });
  return out;
}

function normalizeClientIp(raw) {
  var ip = String(raw || "").trim();
  if (ip.indexOf("::ffff:") === 0) ip = ip.slice(7);
  return ip;
}

function isLoopbackIp(ip) {
  ip = normalizeClientIp(ip);
  return ip === "127.0.0.1" || ip === "::1" || ip === "localhost";
}

function isPrivateLanIp(ip) {
  ip = normalizeClientIp(ip);
  if (isLoopbackIp(ip)) return true;
  if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(ip)) return true;
  if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(ip)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(ip)) return true;
  return false;
}

function publicBaseFor(req) {
  var hostHeader = (req && req.headers && req.headers.host) || "";
  if (hostHeader) return "http://" + hostHeader;
  var lan = getLanIps();
  var ip = (lan[0] && lan[0].ip) || "127.0.0.1";
  return "http://" + ip + ":" + config.port;
}

function rewriteLoopbackUrls(obj, req) {
  if (!obj || typeof obj !== "object") return obj;
  var base = publicBaseFor(req);
  var pPort = proxy && proxy.port ? proxy.port() : 0;
  var rPort = relay && relay.port ? relay.port() : 0;
  var pPrefix = pPort ? "http://127.0.0.1:" + pPort : "";
  var rPrefix = rPort ? "http://127.0.0.1:" + rPort : "";

  function walk(val) {
    if (typeof val === "string") {
      var s = val;
      if (pPrefix && s.indexOf(pPrefix) !== -1) {
        s = s.split(pPrefix).join(base + "/proxy");
      }
      if (rPrefix && s.indexOf(rPrefix) !== -1) {
        s = s.split(rPrefix).join(base + "/relay");
      }
      return s;
    }
    if (Array.isArray(val)) {
      return val.map(walk);
    }
    if (val && typeof val === "object") {
      var out = {};
      Object.keys(val).forEach(function (k) {
        out[k] = walk(val[k]);
      });
      return out;
    }
    return val;
  }
  return walk(obj);
}

function safeValue(fn, fallback) {
  try {
    var v = fn();
    return v === undefined ? fallback : v;
  } catch (e) {
    return fallback;
  }
}

function attachSubtitles(data) {
  if (data && data.subtitles && data.subtitles.length && proxy) {
    data.subtitles = data.subtitles.map(function (s) {
      return {
        lang: s.lang,
        format: s.format,
        url: proxy.addSubtitle(s.url),
      };
    });
  }
  return data;
}

function audioPreferenceKind(val) {
  var r = String(val || "").toLowerCase().replace(/^\s+|\s+$/g, "");
  if (/^(?:es|spa|esp)(?:[-_ ]?(?:419|lat|latam|la|mx|us|co|ar|cl|pe|ve|ec|uy|py|bo|do|pr))\b/.test(r) ||
      /(?:latino|latam|américa latina|america latina)/.test(r)) return "es-lat";
  if (/^(?:es|spa|esp)(?:[-_ ]?(?:es|españa|espana|castellano))\b/.test(r) ||
      /(?:españa|espana|castellano)/.test(r)) return "es-es";
  if (/^(?:es|spa|esp)\b|español|spanish/.test(r)) return "es";
  if (/^(?:pt|por|bra)\b|portugu[eé]s|brasil|brazil/.test(r)) return "pt";
  if (/^(?:en|eng|ing)\b|english|ingl[eé]s/.test(r)) return "en";
  return r;
}

function preferredAudioTrack(audioStr, pref, fallbackIdx) {
  var list = String(audioStr || "").split(/[,\/]/),
    target = String(pref || "es-lat"),
    i;
  for (i = 0; i < list.length; i++) if (audioPreferenceKind(list[i]) === target) return i;
  if (target === "es-lat") {
    for (i = 0; i < list.length; i++) if (audioPreferenceKind(list[i]) === "es") return i;
    for (i = 0; i < list.length; i++) if (audioPreferenceKind(list[i]) === "en") return i;
    for (i = 0; i < list.length; i++) if (audioPreferenceKind(list[i]) === "es-es") return i;
  }
  return fallbackIdx >= 0 && fallbackIdx < list.length ? fallbackIdx : 0;
}

function resolveStream(payload, forceRelay, done) {
  if (!magis || !proxy || !dnsx) {
    return done(new Error("Módulos de reproducción no cargados"));
  }
  var opts = {
    trackIndex: payload.trackIndex,
    quality: payload.quality,
    hevc: payload.hevc,
    uhd: payload.uhd,
    title: payload.title || payload.name || "",
    episodeNumber: payload.episodeNumber || payload.episodeIndex || 0,
  };
  magis.resolve(payload.contentId || payload.id, payload.seriesContentId || payload.series, opts, function (err, stream) {
    if (err) return done(err);
    var isHevc = /hevc|h\.?265/i.test(stream.codec || "") || /hevc|h\.?265/i.test(stream.mime || "");
    var useRelay =
      forceRelay ||
      payload.forceRelay === true ||
      payload.forceRelay === "true" ||
      payload.playbackMode === "smooth" ||
      payload.playbackMode === "relay";

    if (useRelay && !relay.available()) {
      return done(new Error("Modo Fluido no disponible: FFmpeg no está configurado en el servidor Windows"));
    }

    var host = urlmod.parse(stream.url || "").hostname || "";
    dnsx.resolve(host, function (_dErr, dRes) {
      var ip = (dRes && dRes.ips && dRes.ips[0]) || "";
      proxy.start(function (pErr) {
        if (pErr) return done(pErr);
        if (useRelay) {
          var audioIdx = preferredAudioTrack(
            stream.audio,
            payload.audioPreference || "es-lat",
            Number(payload.audioTrack) || 0
          );
          var tok = proxy.add(stream.url, stream.headers, stream.duration, ip, stream.backupUrls);
          var localProxyUrl = proxy.baseUrl() + "/media/" + tok + "/stream.ts";
          var container = payload.container === "ts" ? "ts" : "mp4";
          var relayUrl = relay.register(stream, {
            hevc: isHevc,
            audio: audioIdx,
            proxyUrl: localProxyUrl,
            container: container,
          });
          stream.proxyPath = relayUrl;
          stream.mime = container === "ts" ? "video/mp2t" : "video/mp4";
          stream.container = container;
          stream.isRelay = true;
          stream.isHls = false;
          return done(null, attachSubtitles(stream));
        }

        /* VOD en Samsung Tizen 3.0 (AVPlay):
         * No convertir MPEG-TS crudo a virtual-HLS (#EXT-X-BYTERANGE) porque
         * AVPlay en Tizen 3.0 falla al inicializar el decodificador de vídeo
         * HEVC/H.264 sobre chunks BYTERANGE (reproduce solo audio sin imagen).
         * Se sirve stream.m3u8 únicamente si el origen ya es HLS real; en caso
         * contrario se entrega stream.mp4 o stream.ts directo. */
        var isHls = /\.m3u8($|[?#])/i.test(stream.url || "") || /mpegurl/i.test(stream.mime || "");
        var ext = isHls ? "m3u8" : /mp4/i.test(stream.mime || "") || /\.mp4($|[?#])/i.test(stream.url || "") ? "mp4" : "ts";
        var token = proxy.add(stream.url, stream.headers, stream.duration, ip, stream.backupUrls);
        stream.proxyPath = proxy.baseUrl() + "/media/" + token + "/stream." + ext;
        stream.isHls = isHls;
        if (isHls && !stream.mime) stream.mime = "application/vnd.apple.mpegurl";
        else if (ext === "ts" && !stream.mime) stream.mime = "video/mp2t";
        else if (ext === "mp4" && !stream.mime) stream.mime = "video/mp4";
        done(null, attachSubtitles(stream));
      });
    });
  });
}

/* Manejadores de métodos compatibles con el cliente web XuperTV */
var methods = {
  ping: function (_p, done) {
    done(null, {
      service: pkg.name,
      version: pkg.version,
      mode: "tizen-lan-server",
      node: process.version,
      platform: process.platform + "/" + process.arch,
      uptime: Math.round(process.uptime()),
      lanIps: getLanIps(),
      port: config.port,
      loadErrors: loadErrors,
      portalHosts: safeValue(function () { return magis.constants.ROOT_CODES ? "magis" : "none"; }, "none"),
      proxyPort: safeValue(function () { return proxy.port(); }, 0),
      relayAvailable: relay.available(),
      ffmpegPath: relay.path(),
      relayState: relay.state(),
      relayPort: relay.port(),
      upstreamProxy: safeValue(function () { return upstream.describe(); }, null),
      seeds: safeValue(function () { return magis.seedStatus ? magis.seedStatus() : null; }, null),
      session: safeValue(function () {
        return {
          ready: !!magis.session.ready,
          usingSeed: !!magis.session.usesSeed,
          userId: magis.session.userId ? "ok" : "",
          token: magis.session.userToken ? "ok" : "",
          lastError: magis.session.lastError || "",
        };
      }, null),
      proxyStats: safeValue(function () { return proxy.stats ? proxy.stats() : null; }, null),
    });
  },

  heartbeat: function (_p, done) {
    done(null, {
      alive: true,
      proxyPort: safeValue(function () { return proxy.port(); }, 0),
      timestamp: Date.now(),
    });
  },

  keepAlive: function (_p, done) {
    done(null, { subscribed: false, mode: "http-lan" });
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

  resolve: function (p, done) {
    resolveStream(p, false, done);
  },

  resolveSmooth: function (p, done) {
    resolveStream(p, true, done);
  },

  mediaInfo: function (p, done) {
    if (!magis || !proxy) return done(new Error("módulos no cargados"));
    magis.mediaInfo(p.contentId, p.seriesContentId, function (err, info) {
      if (err) return done(err);
      proxy.start(function (pErr) {
        if (pErr) return done(pErr);
        done(null, attachSubtitles(info));
      });
    });
  },

  imageProxy: function (p, done) {
    var u = String(p.url || "");
    if (!/^https?:\/\//i.test(u)) return done(new Error("URL de imagen inválida"));
    if (!proxy) return done(new Error("módulo proxy no cargado"));
    proxy.start(function (pErr) {
      if (pErr) return done(pErr);
      var w = Math.floor(Number(p.width) || 0);
      done(null, {
        url: proxy.baseUrl() + "/img/" + proxy.base64Url(u) + (w > 0 ? "?w=" + w : ""),
      });
    });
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
    if (!p.url) return done(new Error("url requerida"));
    magis.fetchM3u(p.url, function (err, channels) {
      if (err) return done(err);
      done(null, { channels: channels || [] });
    });
  },

  resolveLive: function (p, done) {
    if (!magis || !proxy || !dnsx) return done(new Error("módulos no cargados"));
    var sUrl = p.streamUrl || "";
    var cCode = p.channelCode || "";
    var tvCode = /^tvplus:/i.test(sUrl)
      ? sUrl.replace(/^tvplus:/i, "")
      : /^tvplus:/i.test(cCode)
        ? cCode.replace(/^tvplus:/i, "")
        : null;

    var resolveMagisLive = function (targetCode) {
      var buildLiveSign = function (signCtx, refreshFn) {
        if (!signCtx) return null;
        return {
          headers: function (u, now) {
            return magis.liveSignHeaders(signCtx, u, now);
          },
          refresh: refreshFn,
          info: signCtx.info || null,
        };
      };
      var refreshLive = function (cb) {
        magis.resolveLive(
          targetCode,
          function (err, fresh) {
            if (err || !fresh || !fresh.url)
              return cb(err || new Error("el portal no devolvió URL fresca"));
            cb(null, {
              url: fresh.url,
              headers: fresh.headers || {},
              backupUrls: fresh.backupUrls || [],
              sign: buildLiveSign(fresh.sign, refreshLive),
            });
          },
          true
        );
      };
      magis.resolveLive(
        targetCode,
        function (err, data) {
          if (err) return done(err);
          var host = urlmod.parse(data.url || "").hostname || "";
          dnsx.resolve(host, function (_de, dr) {
            var ip = (dr && dr.ips && dr.ips[0]) || "";
            proxy.start(function (pErr) {
              if (pErr) return done(pErr);
              var chName = String((data && data.name) || p.name || "");
              var is247 = /24[\s\/-]?7/i.test(chName);
              var liveSign = buildLiveSign(data.sign, refreshLive);
              var tok = proxy.add(data.url, data.headers, 0, ip, data.backupUrls, true, is247, liveSign);
              var out = {};
              Object.keys(data).forEach(function (k) {
                if (k !== "sign") out[k] = data[k];
              });
              out.proxyPath = proxy.baseUrl() + "/media/" + tok + "/stream.m3u8";
              out.isHls = true;
              done(null, out);
            });
          });
        },
        !!p.force
      );
    };

    if (tvCode && tvplus) {
      return tvplus.resolve(
        tvCode,
        function (err, tvRes) {
          if (err || !tvRes || !tvRes.url) {
            if (cCode && !/^tvplus:/i.test(cCode)) return resolveMagisLive(cCode);
            return done(err || new Error("Señal TvPlus no disponible: " + tvCode));
          }
          var host = urlmod.parse(tvRes.url || "").hostname || "";
          var finishTv = function (ip) {
            proxy.start(function (pErr) {
              if (pErr) return done(pErr);
              var is247 = /24[\s\/-]?7/i.test(String(p.name || tvCode || ""));
              var tok = proxy.add(tvRes.url, tvRes.headers || {}, 0, ip, null, true, is247);
              done(null, {
                url: tvRes.url,
                proxyPath: proxy.baseUrl() + "/media/" + tok + "/stream.m3u8",
                isHls: true,
              });
            });
          };
          return host
            ? dnsx.resolve(host, function (_de, dr) { finishTv((dr && dr.ips && dr.ips[0]) || ""); })
            : finishTv("");
        },
        { force: !!p.force }
      );
    }

    if (sUrl) {
      var host = urlmod.parse(sUrl).hostname || "";
      var finishDirect = function (ip) {
        proxy.start(function (pErr) {
          if (pErr) return done(null, { url: sUrl, proxyPath: sUrl, isHls: true });
          var is247 = /24[\s\/-]?7/i.test(String(p.name || ""));
          var tok = proxy.add(sUrl, {}, 0, ip, null, true, is247);
          done(null, {
            url: sUrl,
            proxyPath: proxy.baseUrl() + "/media/" + tok + "/stream.m3u8",
            isHls: true,
          });
        });
      };
      return host
        ? dnsx.resolve(host, function (_de, dr) { finishDirect((dr && dr.ips && dr.ips[0]) || ""); })
        : finishDirect("");
    }

    if (!cCode) return done(new Error("channelCode requerido"));
    resolveMagisLive(cCode);
  },

  abortMedia: function (_p, done) {
    try { relay.stop(); } catch (e) {}
    try { proxy && proxy.killActiveStreams(); } catch (e) {}
    done(null, {});
  },

  prewarm: function (p, done) {
    if (!magis) return done(new Error("módulo magis no cargado"));
    if (p.force) {
      magis.session.ready = false;
      magis.session.userId = "";
      magis.session.userToken = "";
      magis.session.snToken = "";
      magis.session.seed = null;
      magis.session.usesSeed = false;
      magis.session.at = 0;
      magis.session.lastError = "";
    }
    magis.ensureSession(function (err) {
      if (err) return done(err);
      done(null, {
        sn: magis.session.sn,
        userId: magis.session.userId,
        usingSeed: !!magis.session.usesSeed,
        lastError: magis.session.lastError || "",
      });
    });
  },

  setProxy: function (p, done) {
    if (!upstream) return done(new Error("módulo upstream no cargado"));
    var u = String(p.url == null ? "" : p.url).trim();
    if (u && !upstream.parse(u)) {
      return done(new Error("Dirección de proxy inválida. Usa http://usuario:clave@host:puerto"));
    }
    upstream.configure(u);
    try { fs.writeFileSync(PROXY_PREF_FILE, JSON.stringify({ url: u })); } catch (e) {}
    done(null, { proxy: upstream.describe() });
  },

  liveLog: function (p, done) {
    var list = (p && p.events) || [];
    for (var i = 0; i < list.length && i < 40; i++) {
      var v = list[i] || {};
      liveLogRing.push({
        at: Date.now(),
        ev: String(v.ev || "").slice(0, 24),
        t: Number(v.t) || 0,
        rs: Number(v.rs) || 0,
        err: Number(v.err) || 0,
        buf: Number(v.buf) || 0,
        ch: String(v.ch || "").slice(0, 40),
      });
    }
    while (liveLogRing.length > 60) liveLogRing.shift();
    done(null, {
      events: liveLogRing,
      proxyStats: safeValue(function () { return proxy.stats ? proxy.stats() : null; }, null),
    });
  },

  netdiag: function (p, done) {
    if (!magis || !netdiag || !dnsx) return done(new Error("módulos de diagnóstico no cargados"));
    var hosts = (magis.constants && magis.constants.HOSTS ? magis.constants.HOSTS.slice(0) : []);
    if (p.hosts && p.hosts.length) hosts = p.hosts.concat(hosts);
    var screen =
      Number(p.screenW) > 0 && Number(p.screenH) > 0
        ? {
            w: Number(p.screenW),
            h: Number(p.screenH),
            scale: Number(p.screenScale) || 0,
            panelW: Number(p.panelW) || 0,
            panelH: Number(p.panelH) || 0,
          }
        : null;
    netdiag.run({ hosts: hosts, screen: screen }, function (err, report) {
      var out = err || !report ? { verdict: "incompleto", hosts: [], providers: [] } : report;
      out.version = pkg.version;
      out.relay = relay.state();
      out.liveLog = liveLogRing.slice(-24);
      out.proxyStats = safeValue(function () { return proxy.stats ? proxy.stats() : null; }, null);
      done(null, out);
    });
  },

  setSession: function (p, done) {
    if (!magis) return done(new Error("módulo magis no cargado"));
    if (p.action === "reset" || p.reset) {
      return magis.resetIdentity(function (err, res) {
        done(err, err ? null : { ok: true, reset: true, identity: res });
      });
    }
    if (p.action === "shared" || p.useShared) {
      return magis.loginSharedAccount(function (err, res) {
        done(err, err ? null : { ok: true, shared: true, session: res });
      });
    }
    var uid = p.userId && String(p.userId).trim();
    var tok = p.userToken && String(p.userToken).trim();
    if (!uid || !tok) return done(new Error("Faltan userId o userToken"));
    var ok = magis.setManualSession({ userId: uid, userToken: tok, sn: String(p.sn || "").trim() });
    done(null, { ok: ok, userId: uid });
  },

  setBearer: function (p, done) {
    if (!magis) return done(new Error("módulo magis no cargado"));
    var b = p.bearer && String(p.bearer).trim();
    if (!b) return done(new Error("Falta bearer"));
    magis.setKinoBearer(b);
    done(null, { ok: true, bearer: b.slice(0, 8) + "..." });
  },

  checkUpdate: function (_p, done) {
    done(null, {
      updateAvailable: false,
      currentVersion: pkg.version,
      latestVersion: pkg.version,
      changelog: "En Samsung Tizen las actualizaciones se instalan mediante el script de despliegue WGT.",
    });
  },

  devModeStatus: function (_p, done) {
    done(null, {
      enabled: false,
      registered: false,
      message: "No aplica en Samsung Tizen (modo desarrollador gestionado desde el TV y Tizen Studio)",
    });
  },

  integrity: function (_p, done) {
    done(null, {
      appId: "XuperHydra.TizenTV",
      version: pkg.version,
      mode: "tizen-lan-server",
    });
  },
};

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
      "Access-Control-Allow-Headers": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Cache-Control": "no-store",
    });
  }
  res.end(body);
}

/* Túnel LAN transparente hacia el proxy.js o lan-relay.js en 127.0.0.1.
 * Para manifiestos HLS (.m3u8) reescribe las URLs loopback a la IP LAN actual. */
function forwardLocalService(req, res, targetPort, targetPath, rewriteHlsBase) {
  if (!targetPort) {
    return sendJson(res, 503, { returnValue: false, errorText: "Servicio local de medios no iniciado" });
  }
  var headers = {};
  Object.keys(req.headers || {}).forEach(function (k) {
    var lk = k.toLowerCase();
    if (lk !== "host" && lk !== "connection") headers[k] = req.headers[k];
  });
  headers.host = "127.0.0.1:" + targetPort;

  var upReq = http.request(
    {
      hostname: "127.0.0.1",
      port: targetPort,
      path: targetPath,
      method: req.method,
      headers: headers,
    },
    function (upRes) {
      var ct = String((upRes.headers && upRes.headers["content-type"]) || "").toLowerCase();
      var isM3u8 =
        rewriteHlsBase &&
        (/mpegurl|m3u8/i.test(ct) || /\.m3u8(?:$|\?)/i.test(targetPath));

      if (isM3u8) {
        var chunks = [];
        upRes.on("error", function () {
          try { if (!res.finished) res.end(); } catch (e) {}
        });
        upRes.on("data", function (c) { chunks.push(c); });
        upRes.on("end", function () {
          var text = Buffer.concat(chunks).toString("utf8");
          var fromPrefix = "http://127.0.0.1:" + targetPort;
          var toPrefix = publicBaseFor(req) + rewriteHlsBase;
          if (text.indexOf(fromPrefix) !== -1) {
            text = text.split(fromPrefix).join(toPrefix);
          }
          var buf = Buffer.from(text, "utf8");
          var outHeaders = {};
          Object.keys(upRes.headers || {}).forEach(function (k) {
            var lk = k.toLowerCase();
            if (lk !== "content-length" && lk !== "transfer-encoding") outHeaders[k] = upRes.headers[k];
          });
          outHeaders["Content-Length"] = buf.length;
          outHeaders["Access-Control-Allow-Origin"] = "*";
          outHeaders["Cache-Control"] = "no-store";
          if (!res.headersSent) res.writeHead(upRes.statusCode || 200, outHeaders);
          res.end(buf);
        });
        return;
      }

      var streamHeaders = {};
      Object.keys(upRes.headers || {}).forEach(function (k) {
        streamHeaders[k] = upRes.headers[k];
      });
      streamHeaders["Access-Control-Allow-Origin"] = "*";
      if (!res.headersSent) res.writeHead(upRes.statusCode || 200, streamHeaders);
      upRes.on("error", function () {
        try { if (!res.finished) res.end(); } catch (e) {}
      });
      res.on("error", function () {
        try { upRes.destroy(); } catch (e) {}
      });
      upRes.pipe(res);
    }
  );

  upReq.on("error", function (err) {
    if (err && (err.code === "ECONNRESET" || err.code === "EPIPE")) {
      try { if (!res.finished) res.end(); } catch (e) {}
      return;
    }
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
    }
    try { res.end("local proxy error: " + ((err && err.message) || "reset")); } catch (e) {}
  });

  req.on("error", function () {
    try { upReq.destroy(); } catch (e) {}
  });

  req.on("close", function () {
    try { upReq.destroy(); } catch (e) {}
  });

  if (req.method !== "GET" && req.method !== "HEAD") {
    req.pipe(upReq);
  } else {
    upReq.end();
  }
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

  var chunks = [];
  var size = 0;
  req.on("data", function (c) {
    size += c.length;
    if (size > 1048576) {
      try { req.destroy(); } catch (e) {}
      return;
    }
    chunks.push(c);
  });
  req.on("end", function () {
    var raw = Buffer.concat(chunks).toString("utf8").trim();
    if (raw) {
      try {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          Object.keys(parsed).forEach(function (k) {
            payload[k] = parsed[k];
          });
        }
      } catch (e) {}
    }
    cb(null, payload);
  });
  req.on("error", function (err) {
    cb(err);
  });
}

var mainServer = http.createServer(function (req, res) {
  var clientIp = normalizeClientIp(req.socket && req.socket.remoteAddress);
  if (config.lanOnly && !isPrivateLanIp(clientIp)) {
    console.warn("[tizen-server] Conexión rechazada fuera de LAN:", clientIp);
    return sendJson(res, 403, { returnValue: false, errorText: "Acceso permitido solo desde la red local (LAN)" });
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "*",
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
  if (config.logRequests) {
    console.log("[tizen-server]", clientIp, req.method, pathname);
  }

  if (pathname === "/health" || pathname === "/") {
    return sendJson(res, 200, {
      returnValue: true,
      ok: true,
      service: pkg.name,
      version: pkg.version,
      lanIps: getLanIps(),
      port: config.port,
      proxyPort: safeValue(function () { return proxy.port(); }, 0),
      relayAvailable: relay.available(),
      ffmpegPath: relay.path(),
      uptimeSec: Math.round(process.uptime()),
    });
  }

  if (pathname === "/shutdown") {
    if (!isLoopbackIp(clientIp)) {
      return sendJson(res, 403, { returnValue: false, errorText: "Solo loopback puede detener el servidor" });
    }
    sendJson(res, 200, { returnValue: true, stopping: true });
    return setTimeout(shutdownAll, 150);
  }

  if (pathname.indexOf("/proxy/") === 0) {
    var targetPath = pathname.slice("/proxy".length) + (parsedUrl.search || "");
    if (!proxy) return sendJson(res, 503, { returnValue: false, errorText: "proxy no cargado" });
    return proxy.start(function (pErr, pPort) {
      if (pErr) return sendJson(res, 502, { returnValue: false, errorText: pErr.message });
      forwardLocalService(req, res, pPort, targetPath, "/proxy");
    });
  }

  if (pathname.indexOf("/relay/") === 0) {
    var relayTargetPath = pathname.slice("/relay".length) + (parsedUrl.search || "");
    return forwardLocalService(req, res, relay.port(), relayTargetPath, "");
  }

  var methodName = pathname.replace(/^\/+/, "").replace(/\/+$/, "");
  var handler = methods[methodName];
  if (!handler) {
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
    }, Number(config.requestTimeoutMs) || 30000);

    try {
      handler(payload, function (err, data) {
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
        var out = rewriteLoopbackUrls(data || {}, req);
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
});

function shutdownAll() {
  console.log("\n[tizen-server] Deteniendo servidor auxiliar...");
  try { relay.shutdown(); } catch (e) {}
  try { proxy && proxy.killActiveStreams(); } catch (e) {}
  try { fs.existsSync(PID_FILE) && fs.unlinkSync(PID_FILE); } catch (e) {}
  try {
    mainServer.close(function () {
      process.exit(0);
    });
  } catch (e) {
    process.exit(0);
  }
  setTimeout(function () { process.exit(0); }, 1500).unref();
}

process.on("SIGINT", shutdownAll);
process.on("SIGTERM", shutdownAll);
process.on("uncaughtException", function (err) {
  console.error("[tizen-server] uncaughtException:", (err && err.stack) || err);
});
process.on("unhandledRejection", function (reason) {
  console.error("[tizen-server] unhandledRejection:", reason);
});

mainServer.on("error", function (err) {
  if (err && err.code === "EADDRINUSE") {
    console.error("[tizen-server] El puerto " + config.port + " ya está en uso. Detén la instancia previa o cambia config.json.");
  } else {
    console.error("[tizen-server] Error del servidor HTTP:", err && err.message);
  }
  process.exit(1);
});

relay.start({ port: config.relayPort, ffmpegPath: config.ffmpegPath }, function () {
  if (proxy && proxy.start) {
    proxy.start(function (pErr, pPort) {
      if (pErr) console.warn("[tizen-server] Aviso iniciando proxy:", pErr.message);
      else console.log("[tizen-server] Proxy interno activo en 127.0.0.1:" + pPort);
    });
  }

  mainServer.listen(config.port, config.host, function () {
    try { fs.writeFileSync(PID_FILE, String(process.pid), "utf8"); } catch (e) {}
    var ips = getLanIps();
    console.log("==============================================================");
    console.log("  XuperTV - Servidor Auxiliar LAN para Samsung Tizen");
    console.log("  Version: " + pkg.version + " | Node " + process.version);
    console.log("  Escuchando en: " + config.host + ":" + config.port + (config.lanOnly ? " (solo LAN)" : ""));
    if (ips.length) {
      console.log("  URL para configurar en tu TV Samsung UN50MU6103:");
      ips.forEach(function (entry) {
        console.log("    -> http://" + entry.ip + ":" + config.port + "  (" + entry.iface + ")");
      });
    }
    console.log("  FFmpeg Relay: " + (relay.available() ? "ACTIVO (" + relay.path() + ")" : "NO DISPONIBLE"));
    console.log("  Pulsa Ctrl+C para detener el servidor.");
    console.log("==============================================================");
  });
});
