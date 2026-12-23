"use strict";
var Service = require("webos-service"),
  pkg = require("./package.json"),
  fs = require("fs"),
  urlmod = require("url"),
  loadErrors = {};
function loadModule(e) {
  try {
    return require(e);
  } catch (r) {
    loadErrors[e] = (r && r.message) || String(r);
    try {
      console.error(
        "[xuper-service] no se pudo cargar " + e + ": " + loadErrors[e]
      );
    } catch (e) {}
    return null;
  }
}
var magis = loadModule("./magis"),
  proxy = loadModule("./proxy"),
  relay = loadModule("./ffmpeg-relay"),
  dnsx = loadModule("./dnsx"),
  netdiag = loadModule("./netdiag"),
  upstream = loadModule("./upstream"),
  updater = loadModule("./updater"),
  tvplus = loadModule("./tvplus"),
  devmode = loadModule("./devmode"),
  integrity = loadModule("./integrity"),
  liveLogRing = [];
try {
  var savedProxy = JSON.parse(fs.readFileSync("/tmp/xuper-proxy.json", "utf8"));
  savedProxy &&
    savedProxy.url &&
    upstream &&
    upstream.configure(savedProxy.url);
} catch (e) {}
try {
  var httpsMod = require("https"),
    httpMod = require("http");
  (httpsMod.globalAgent && (httpsMod.globalAgent.maxSockets = 32),
    httpMod.globalAgent && (httpMod.globalAgent.maxSockets = 32));
} catch (e) {}
var service = new Service(pkg.name);
/* Diferido para que el servicio responda primero a Luna. */
updater &&
  updater.removeOldInstallers &&
  setTimeout(function () {
    updater.removeOldInstallers(pkg.version, "/tmp");
  }, 15e3).unref();
(updater && updater.init && updater.init(service),
  devmode && devmode.init && devmode.init(),
  process.on("uncaughtException", function (e) {
    console.error("[xuper-service] uncaughtException:", (e && e.stack) || e);
  }));
try {
  process.exit = function (e) {
    console.log(
      "[xuper-service] blocked process.exit(" + e + ") to keep streaming alive"
    );
  };
} catch (e) {}
if (service.activityManager)
  try {
    ((service.activityManager.idleTimeout = 86400),
      service.activityManager.create("keepAlive", function (e) {
        console.log("[xuper-service] persistent activity created");
      }));
  } catch (e) {
    console.log(
      "[xuper-service] activityManager init note: " + (e && e.message)
    );
  }
function fail(e, r, a) {
  e.respond({
    returnValue: !1,
    errorText: (r && r.message) || r || "error",
    errorCode: a || (r && r.portalCode) || 1,
  });
}
function respond(e, r, a) {
  if (r) return fail(e, r);
  var s = a || {};
  ((s.returnValue = !0), e.respond(s));
}
function safeValue(e, r) {
  try {
    var a = e();
    return void 0 === a ? r : a;
  } catch (e) {
    return r;
  }
}
function needModule(e, r, a) {
  return (
    !!r ||
    (fail(
      e,
      new Error(
        "módulo " +
          a +
          " no cargó en esta TV: " +
          (loadErrors[a] || "desconocido")
      )
    ),
    !1)
  );
}
function attachSubtitles(e) {
  return e && e.subtitles && e.subtitles.length
    ? ((e.subtitles = e.subtitles.map(function (e) {
        return {
          lang: e.lang,
          format: e.format,
          url: proxy.addSubtitle(e.url),
        };
      })),
      e)
    : e;
}
function audioPreferenceKind(e) {
  var r = String(e || "").toLowerCase().replace(/^\s+|\s+$/g, "");
  return /^(?:es|spa|esp)(?:[-_ ]?(?:419|lat|latam|la|mx|us|co|ar|cl|pe|ve|ec|uy|py|bo|do|pr))\b/.test(r) ||
    /(?:latino|latam|américa latina|america latina)/.test(r)
    ? "es-lat"
    : /^(?:es|spa|esp)(?:[-_ ]?(?:es|españa|espana|castellano))\b/.test(r) ||
        /(?:españa|espana|castellano)/.test(r)
      ? "es-es"
      : /^(?:es|spa|esp)\b|español|spanish/.test(r)
        ? "es"
        : /^(?:pt|por|bra)\b|portugu[eé]s|brasil|brazil/.test(r)
          ? "pt"
          : /^(?:en|eng|ing)\b|english|ingl[eé]s/.test(r)
            ? "en"
            : r;
}
function preferredAudioTrack(e, r, a) {
  var s = String(e || "").split(/[,\/]/),
    t = String(r || "es-lat"),
    n = 0;
  for (n = 0; n < s.length; n++)
    if (audioPreferenceKind(s[n]) === t) return n;
  if ("es-lat" === t) {
    for (n = 0; n < s.length; n++)
      if ("es" === audioPreferenceKind(s[n])) return n;
    for (n = 0; n < s.length; n++)
      if ("en" === audioPreferenceKind(s[n])) return n;
    for (n = 0; n < s.length; n++)
      if ("es-es" === audioPreferenceKind(s[n])) return n;
  }
  return (a >= 0 && a < s.length) ? a : 0;
}
function resolveStream(e, r) {
  if (
    needModule(e, magis, "./magis") &&
    needModule(e, proxy, "./proxy") &&
    needModule(e, relay, "./ffmpeg-relay") &&
    needModule(e, dnsx, "./dnsx")
  ) {
    var a = e.payload || {},
      s = {
        trackIndex: a.trackIndex,
        quality: a.quality,
        hevc: a.hevc,
        uhd: a.uhd,
        title: a.title || a.name || "",
        episodeNumber: a.episodeNumber || a.episodeIndex || 0,
      };
    magis.resolve(a.contentId, a.seriesContentId, s, function (s, t) {
      if (s) return fail(e, s);
      var n =
          /hevc|h\.?265/i.test(t.codec || "") ||
          /hevc|h\.?265/i.test(t.mime || ""),
        o =
          r ||
          !0 === a.forceRelay ||
          "true" === a.forceRelay ||
          "smooth" === a.playbackMode ||
          "relay" === a.playbackMode;
      if (o && !relay.available())
        return fail(
          e,
          new Error(
            "Modo Fluido no disponible: ffmpeg no es ejecutable en esta TV"
          )
        );
      if (o) {
        var i = preferredAudioTrack(
          t.audio,
          a.audioPreference || "es-lat",
          Number(a.audioTrack) || 0
        );
        proxy.start(function (r) {
          if (r) return fail(e, r);
          var s = urlmod.parse(t.url || "").hostname || "";
          dnsx.resolve(s, function (r, s) {
            var o = (s && s.ips && s.ips[0]) || "",
              l = proxy.add(t.url, t.headers, t.duration, o, t.backupUrls),
              u = proxy.baseUrl() + "/media/" + l + "/stream.ts",
              d = "ts" === a.container ? "ts" : "mp4",
              c = relay.register(t, {
                hevc: n,
                audio: i,
                proxyUrl: u,
                container: d,
              });
            (console.log(
              "[xuper-service] routing stream via ffmpeg relay (" +
                d +
                ", proxy local + fallback directo): " +
                c
            ),
              (t.proxyPath = c),
              (t.mime = "ts" === d ? "video/mp2t" : "video/mp4"),
              (t.container = d),
              (t.isRelay = !0),
              (t.isHls = !1),
              respond(e, null, attachSubtitles(t)));
          });
        });
      } else {
        var l = urlmod.parse(t.url || "").hostname || "";
        dnsx.resolve(l, function (r, a) {
          var s = (a && a.ips && a.ips[0]) || "";
          proxy.start(function (r, a) {
            if (r) return fail(e, r);
            var n =
                /\.m3u8($|[?#])/i.test(t.url || "") ||
                /mpegurl/i.test(t.mime || ""),
              o = n ? "m3u8" : "video/mp4" === t.mime ? "mp4" : "ts",
              i = proxy.add(t.url, t.headers, t.duration, s, t.backupUrls);
            ((t.proxyPath = proxy.baseUrl() + "/media/" + i + "/stream." + o),
              (t.isHls = n),
              n && !t.mime && (t.mime = "application/x-mpegurl"),
              attachSubtitles(t),
              respond(e, null, t));
          });
        });
      }
    });
  }
}
/* ---------------------------------------------------------------------------
 * API HTTP local (127.0.0.1:8910).
 *
 * En algunas versiones de webOS (3.x) ls-hubd deniega las llamadas Luna a los
 * comandos declarados con "public": false, aunque la app sea del mismo paquete:
 * la TV responde "Denied method call ... for category /". El servicio Node sí
 * arranca y funciona, así que se expone el mismo contrato por HTTP en loopback
 * y la app lo usa como respaldo automático cuando Luna deniega. En webOS 4+
 * (donde Luna sí funciona) este servidor queda ahí sin usarse.
 * ------------------------------------------------------------------------- */
var httpMethods = {},
  httpApiStarted = !1;
var lunaRegister = service.register;
service.register = function (e, r) {
  httpMethods[String(e)] = r;
  return lunaRegister.apply(service, arguments);
};
function startHttpApi() {
  if (httpApiStarted) return;
  httpApiStarted = !0;
  var http = require("http"),
    PORT = 8910;
  var srv = http.createServer(function (req, res) {
    function send(e, r) {
      var a;
      try {
        a = JSON.stringify(r);
      } catch (e) {
        ((e = {}), (a = '{"returnValue":false,"errorText":"respuesta no serializable"}'));
      }
      try {
        res.writeHead(e, {
          "Content-Type": "application/json;charset=utf-8",
          "Content-Length": Buffer.byteLength(a),
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "*",
          "Cache-Control": "no-store",
        });
        res.end(a);
      } catch (e) {}
    }
    if ("OPTIONS" === req.method)
      return (
        res.writeHead(200, {
          "Access-Control-Allow-Origin": "*",
          "Access-Control-Allow-Headers": "*",
          "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
        }),
        void res.end("")
      );
    var u;
    try {
      u = urlmod.parse(req.url, !0);
    } catch (e) {
      return send(400, { returnValue: !1, errorText: "url invalida" });
    }
    var name = String((u && u.pathname) || "")
        .replace(/^\/+/, "")
        .replace(/\/+$/, ""),
      payload = {};
    if (u && u.query && u.query.q)
      try {
        payload = JSON.parse(String(u.query.q)) || {};
      } catch (e) {
        payload = {};
      }
    var fn = httpMethods[name];
    if (!fn)
      return send(404, {
        returnValue: !1,
        errorText: 'Unknown method "' + name + '"',
      });
    var finished = !1,
      timer = setTimeout(function () {
        finished ||
          ((finished = !0),
          send(504, {
            returnValue: !1,
            errorText: "el servicio no respondió a " + name + " a tiempo",
          }));
      }, 3e4);
    var msg = {
      payload: payload,
      isSubscription: !1,
      subscribe: function () {},
      respond: function (e) {
        if (!finished) {
          ((finished = !0), clearTimeout(timer));
          send(200, e && "object" == typeof e ? e : { returnValue: !0, value: e });
        }
      },
    };
    try {
      fn(msg);
    } catch (e) {
      if (!finished) {
        ((finished = !0), clearTimeout(timer));
        send(500, {
          returnValue: !1,
          errorText: (e && e.message) || String(e),
        });
      }
    }
  });
  srv.on("error", function (e) {
    console.log("[xuper-service] api local: " + ((e && e.message) || e));
  });
  srv.listen(PORT, "127.0.0.1", function () {
    console.log("[xuper-service] api local escuchando en 127.0.0.1:" + PORT);
  });
}
(service.register("ping", function (e) {
  e.respond({
    returnValue: !0,
    service: pkg.name,
    version: pkg.version,
    node: process.version,
    platform: process.platform + "/" + process.arch,
    uptime: safeValue(function () {
      return Math.round(process.uptime());
    }, 0),
    loadErrors: loadErrors,
    portalHosts: safeValue(function () {
      return magis.constants.ROOT_CODES ? "magis" : "none";
    }, "none"),
    proxyPort: safeValue(function () {
      return proxy.port();
    }, 0),
    relayAvailable: safeValue(function () {
      return relay.available();
    }, !1),
    ffmpegPath: safeValue(function () {
      return relay.path();
    }, ""),
    relayState: safeValue(function () {
      return relay.state ? relay.state() : null;
    }, null),
    upstreamProxy: safeValue(function () {
      return upstream.describe();
    }, null),
    relayPort: safeValue(function () {
      return relay.port();
    }, 0),
    seeds: safeValue(function () {
      return magis.seedStatus ? magis.seedStatus() : null;
    }, null),
    session: safeValue(function () {
      return {
        ready: !!magis.session.ready,
        usingSeed: !!magis.session.usesSeed,
        userId: magis.session.userId ? "ok" : "",
        token: magis.session.userToken ? "ok" : "",
        lastError: magis.session.lastError || "",
      };
    }, null),
    devMode: safeValue(function () {
      return devmode ? devmode.status() : null;
    }, null),
    proxyStats: safeValue(function () {
      return proxy.stats ? proxy.stats() : null;
    }, null),
  });
}),
  /* Integridad del paquete: hash del app.js instalado para que la app lo
     compare con el valor oficial publicado en version.json. */
  service.register("integrity", function (e) {
    var out;
    try {
      out = integrity
        ? integrity.report()
        : { returnValue: !1, errorText: "modulo integrity no cargado" };
    } catch (err) {
      out = { returnValue: !1, errorText: (err && err.message) || String(err) };
    }
    try {
      e.respond(out);
    } catch (err) {}
  }),
  service.register("setProxy", function (e) {
    if (needModule(e, upstream, "./upstream")) {
      var r = e.payload || {},
        a = String(null == r.url ? "" : r.url).replace(/^\s+|\s+$/g, "");
      if (a && !upstream.parse(a))
        return fail(
          e,
          new Error(
            "Dirección de proxy inválida. Usa http://usuario:clave@host:puerto"
          )
        );
      upstream.configure(a);
      try {
        fs.writeFileSync("/tmp/xuper-proxy.json", JSON.stringify({ url: a }));
      } catch (e) {}
      (console.log(
        "[xuper-service] upstream proxy " +
          (a
            ? "enabled: " +
              upstream.describe().host +
              ":" +
              upstream.describe().port
            : "cleared")
      ),
        e.respond({ returnValue: !0, proxy: upstream.describe() }));
    }
  }),
  service.register("keepAlive", function (e) {
    e.respond({ returnValue: !0, subscribed: !!e.isSubscription });
  }),
  service.register("heartbeat", function (e) {
    e.respond({
      returnValue: !0,
      alive: !0,
      proxyPort: safeValue(function () {
        return proxy.port();
      }, 0),
      timestamp: Date.now(),
    });
  }),
  /* Eventos de TV en vivo enviados por la app (congelamientos, reintentos,
     errores del <video>). Se guardan en memoria para el diagnóstico. */
  service.register("liveLog", function (e) {
    var r = (e.payload && e.payload.events) || [],
      i,
      v;
    for (i = 0; i < r.length && i < 40; i++)
      try {
        v = r[i] || {};
        liveLogRing.push({
          at: Date.now(),
          ev: String(v.ev || "").slice(0, 24),
          t: Number(v.t) || 0,
          rs: Number(v.rs) || 0,
          err: Number(v.err) || 0,
          buf: Number(v.buf) || 0,
          ch: String(v.ch || "").slice(0, 40),
        });
      } catch (x) {}
    while (liveLogRing.length > 60) liveLogRing.shift();
    e.respond({
      returnValue: !0,
      events: liveLogRing,
      proxyStats: safeValue(function () {
        return proxy.stats ? proxy.stats() : null;
      }, null),
    });
  }),
  service.register("home", function (e) {
    if (needModule(e, magis, "./magis")) {
      var r = (e.payload && e.payload.root) || "movies",
        a = e.payload && e.payload.pageNum;
      magis.home(r, a, function (r, a) {
        respond(e, r, a);
      });
    }
  }),
  service.register("shelf", function (e) {
    if (needModule(e, magis, "./magis")) {
      var r = e.payload || {};
      magis.shelf(r.columnId, r.pageNum, function (r, a) {
        respond(e, r, a);
      });
    }
  }),
  service.register("search", function (e) {
    if (needModule(e, magis, "./magis")) {
      var r = (e.payload && e.payload.value) || "",
        p = (e.payload && e.payload.pageNum) || 1;
      magis.search(r, p, function (r, a) {
        respond(e, r, a);
      });
    }
  }),
  service.register("detail", function (e) {
    if (needModule(e, magis, "./magis")) {
      var r = e.payload && e.payload.contentId;
      magis.detail(r, function (r, a) {
        respond(e, r, a);
      });
    }
  }),
  service.register("resolve", function (e) {
    resolveStream(e, !1);
  }),
  service.register("resolveSmooth", function (e) {
    resolveStream(e, !0);
  }),
  service.register("mediaInfo", function (e) {
    if (needModule(e, magis, "./magis") && needModule(e, proxy, "./proxy")) {
      var r = e.payload || {};
      magis.mediaInfo(r.contentId, r.seriesContentId, function (r, a) {
        if (r) return fail(e, r);
        proxy.start(function (r) {
          if (r) return fail(e, r);
          respond(e, null, attachSubtitles(a));
        });
      });
    }
  }),
  /* v3.1.115 — URL de carátula a través del proxy local (DoH). La app la pide
     sólo cuando la imagen directa falla; el DNS nativo del operador suele
     devolver NXDOMAIN/envenenado para los hosts de imágenes del portal. */
  service.register("imageProxy", function (e) {
    var a = (e && e.payload) || {},
      u = String(a.url || "");
    if (!/^https?:\/\//i.test(u)) return fail(e, "URL de imagen invalida");
    if (!needModule(e, proxy, "./proxy")) return;
    proxy.start(function (r) {
      if (r) return fail(e, r);
      var w = Math.floor(Number(a.width) || 0);
      respond(e, null, {
        url:
          proxy.baseUrl() +
          "/img/" +
          proxy.base64Url(u) +
          (w > 0 ? "?w=" + w : ""),
      });
    });
  }),
  service.register("liveChannels", function (e) {
    if (needModule(e, magis, "./magis")) {
      var r = e.payload || {};
      magis.getLiveChannels(
        r.columnId,
        r.pageNum,
        r.pageSize,
        function (a, s, t) {
          if (a) return fail(e, a);
          respond(e, null, {
            channels: s || [],
            pageNum: Math.max(1, parseInt(r.pageNum, 10) || 1),
            hasMore: !!t,
          });
        }
      );
    }
  }),
  service.register("liveCategories", function (e) {
    needModule(e, magis, "./magis") &&
      magis.getLiveCategories(function (r, a) {
        if (r) return fail(e, r);
        respond(e, null, { categories: a || [] });
      });
  }),
  service.register("fetchM3u", function (e) {
    if (needModule(e, magis, "./magis")) {
      var r = e.payload || {};
      if (!r.url) return fail(e, new Error("url requerida"));
      magis.fetchM3u(r.url, function (r, a) {
        if (r) return fail(e, r);
        respond(e, null, { channels: a || [] });
      });
    }
  }),
  service.register("resolveLive", function (e) {
    if (
      needModule(e, magis, "./magis") &&
      needModule(e, proxy, "./proxy") &&
      needModule(e, dnsx, "./dnsx")
    ) {
      var r = e.payload || {};
      var sUrl = r.streamUrl || "";
      var cCode = r.channelCode || "";
      var tvCode = null;
      if (/^tvplus:/i.test(sUrl)) {
        tvCode = sUrl.replace(/^tvplus:/i, "");
      } else if (/^tvplus:/i.test(cCode)) {
        tvCode = cCode.replace(/^tvplus:/i, "");
      }

      var resolveMagis = function (targetCode) {
        /* Firma de vivo con renovación real: si el CDN sigue en 409 tras
           re-firmar, proxy.js llama a sign.refresh y aquí se pide una sesión
           nueva al portal (force=true) con URL, cabeceras y firma frescas. */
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
          function (r2, a2) {
            if (r2) return fail(e, r2);
            var s = urlmod.parse(a2.url || "").hostname || "";
            dnsx.resolve(s, function (r3, s3) {
              var t = (s3 && s3.ips && s3.ips[0]) || "";
              proxy.start(function (r4) {
                if (r4) return fail(e, r4);
                var chName = String((a2 && a2.name) || (r && r.name) || "");
                var is247 = /24[\s\/-]?7/i.test(chName);
                var liveSign = buildLiveSign(a2.sign, refreshLive);
                var s4 = proxy.add(
                  a2.url,
                  a2.headers,
                  0,
                  t,
                  a2.backupUrls,
                  !0,
                  is247,
                  liveSign
                );
                a2.proxyPath = proxy.baseUrl() + "/media/" + s4 + "/stream.m3u8";
                a2.isHls = !0;
                /* El contexto de firma es interno del servicio; no viaja a
                   la app en la respuesta de Luna. */
                var livePayload = {};
                for (var pk in a2)
                  Object.prototype.hasOwnProperty.call(a2, pk) &&
                    "sign" !== pk &&
                    (livePayload[pk] = a2[pk]);
                respond(e, null, livePayload);
              });
            });
          },
          !!r.force
        );
      };

      if (tvCode) {
        if (!needModule(e, tvplus, "./tvplus")) return;
        return tvplus.resolve(
          tvCode,
          function (err, tvRes) {
            if (err || !tvRes || !tvRes.url) {
              if (cCode && !/^tvplus:/i.test(cCode)) {
                return resolveMagis(cCode);
              }
              return fail(e, err || new Error("Señal TvPlus no disponible: " + tvCode));
            }
            var sHost = urlmod.parse(tvRes.url || "").hostname || "";
            var startTvProxy = function (ip) {
              proxy.start(function (pErr) {
                if (pErr) return fail(e, pErr);
                var chName = String(r.name || tvCode || "");
                var is247 = /24[\s\/-]?7/i.test(chName);
                var tToken = proxy.add(tvRes.url, tvRes.headers || {}, 0, ip, null, !0, is247);
                respond(e, null, {
                  url: tvRes.url,
                  proxyPath: proxy.baseUrl() + "/media/" + tToken + "/stream.m3u8",
                  isHls: !0,
                });
              });
            };
            return sHost
              ? dnsx.resolve(sHost, function (e2, r2) {
                  var ip = (r2 && r2.ips && r2.ips[0]) || "";
                  startTvProxy(ip);
                })
              : startTvProxy("");
          },
          { force: !!r.force }
        );
      }

      if (r.streamUrl) {
        var a = r.streamUrl,
          s = urlmod.parse(a || "").hostname || "",
          t = function (r) {
            proxy.start(function (s) {
              if (s)
                return respond(e, null, { url: a, proxyPath: a, isHls: !0 });
              var chName = String((r && r.name) || "");
              var is247 = /24[\s\/-]?7/i.test(chName);
              var t = proxy.add(a, {}, 0, r, null, !0, is247);
              respond(e, null, {
                url: a,
                proxyPath: proxy.baseUrl() + "/media/" + t + "/stream.m3u8",
                isHls: !0,
              });
            });
          };
        return s
          ? dnsx.resolve(s, function (e, r) {
              var a = (r && r.ips && r.ips[0]) || "";
              t(a);
            })
          : t("");
      }
      if (!r.channelCode) return fail(e, new Error("channelCode requerido"));
      resolveMagis(r.channelCode);
    }
  }),
  service.register("abortMedia", function (e) {
    try {
      relay.stop();
    } catch (e) {}
    try {
      proxy.killActiveStreams();
    } catch (e) {}
    e.respond({ returnValue: !0 });
  }),
  service.register("prewarm", function (e) {
    if (!needModule(e, magis, "./magis")) return;
    var r = e.payload || {};
    /* force:1 reinicia la sesión y obliga una activación REAL (v8/active) en
       lugar de devolver una semilla prestada. Lo usa el diagnóstico para ver
       el error exacto del portal cuando la TV está en un país bloqueado. */
    if (r.force) {
      ((magis.session.ready = !1),
        (magis.session.userId = ""),
        (magis.session.userToken = ""),
        (magis.session.snToken = ""),
        (magis.session.seed = null),
        (magis.session.usesSeed = !1),
        (magis.session.at = 0),
        (magis.session.lastError = ""));
    }
    magis.ensureSession(function (r) {
      if (r) return fail(e, r);
      e.respond({
        returnValue: !0,
        sn: magis.session.sn,
        userId: magis.session.userId,
        usingSeed: !!magis.session.usesSeed,
        lastError: magis.session.lastError || "",
      });
    });
  }),
  service.register("netdiag", function (e) {
    if (
      needModule(e, magis, "./magis") &&
      needModule(e, netdiag, "./netdiag") &&
      needModule(e, dnsx, "./dnsx")
    ) {
      var r = e.payload || {},
        a = [],
        s = magis.constants || {};
      s.HOSTS && s.HOSTS.length && (a = s.HOSTS.slice(0));
      for (var t = dnsx.summary(), n = 0; n < t.length; n++)
        t[n] &&
          t[n].host &&
          t[n].ageMs < 12e4 &&
          -1 === a.indexOf(t[n].host) &&
          a.push(t[n].host);
      r.hosts && r.hosts.length && (a = r.hosts.concat(a));
      var o = null;
      Number(r.screenW) > 0 &&
        Number(r.screenH) > 0 &&
        (o = {
          w: Number(r.screenW),
          h: Number(r.screenH),
          scale: Number(r.screenScale) || 0,
          panelW: Number(r.panelW) || 0,
          panelH: Number(r.panelH) || 0,
        });
      var i = null,
        l = null,
        u = !1;
      netdiag.run({ hosts: a, screen: o }, function (e, r) {
        ((i =
          e || !r ? { verdict: "incompleto", hosts: [], providers: [] } : r),
          c());
      });
      var d = setTimeout(function () {
        if (!l) {
          var e = magis.session || {};
          ((l = {
            portal: { ok: !1, error: "sin respuesta del portal" },
            session: {
              userId: e.userId ? "✓" : "?",
              token: e.userToken ? "✓" : "?",
              ready: !!e.ready,
              error: "sin sesión: el portal no respondió",
            },
          }),
            c());
        }
      }, 24e3);
      magis.ensureSession(function (e) {
        var a = magis.session || {},
          s =
            (magis.constants &&
              magis.constants.HOSTS &&
              magis.constants.HOSTS[0]) ||
            "",
          t = {
            portalUrl: s ? "https://" + s + "/api/portalCore/v8/active" : "",
            session: {
              userId: a.userId || "",
              userToken: a.userToken || "",
              ready: !!a.ready,
              usingSeed: !!a.usesSeed,
              lastError: a.lastError || "",
              error: e ? e.message || "error" : "",
            },
            liveUrl: r.liveUrl || "",
            liveHeaders: r.liveHeaders || {},
            vodUrl: r.vodUrl || "",
            vodHeaders: r.vodHeaders || {},
          };
        netdiag.runLayers(t, function (e, r) {
          (clearTimeout(d), (l = r || {}), c());
        });
      });
    }
    function c() {
      !u &&
        i &&
        l &&
        ((u = !0),
        (i.version = pkg.version),
        (i.layers = l),
        (i.relay = relay.state ? relay.state() : null),
        (i.liveLog = liveLogRing.slice(-24)),
        (i.proxyStats = safeValue(function () {
          return proxy.stats ? proxy.stats() : null;
        }, null)),
        (i.codec = {
          h264: r.codecH264 || "",
          hevc: r.codecHEVC || "",
          hls: r.codecHLS || "",
        }),
        respond(e, null, i));
    }
  }),
  service.register("checkUpdate", function (e) {
    if (needModule(e, updater, "./updater")) {
      var r = pkg.version;
      updater.checkUpdate(r, function (r, a) {
        if (r) return fail(e, r);
        respond(e, null, a);
      });
    }
  }),
  service.register("applyUpdate", function (e) {
    if (needModule(e, updater, "./updater")) {
      var r = (e.payload || {}).ipkUrl;
      if (!r) return fail(e, new Error("URL de actualizacion no especificada"));
      var targetVer = (e.payload || {}).targetVersion || (e.payload || {}).version || "";
      var expectedSha256 = (e.payload || {}).sha256 || "";
      updater.applyUpdate(
        r,
        function (r, a, s) {
          try {
            e.respond({ returnValue: !0, state: r, percent: a, message: s });
          } catch (e) {}
        },
        function (r, a) {
          if (r) return fail(e, r);
          respond(e, null, { success: !0, finished: !0 });
        },
        targetVer,
        expectedSha256
      );
    }
  }),
  service.register("setSession", function (e) {
    if (needModule(e, magis, "./magis")) {
      var p = e.payload || {};
      if (p.action === "reset" || p.reset) {
        var onResetDone = function (err, res) {
          if (err) return respond(e, err, null);
          respond(e, null, { ok: !0, reset: !0, identity: res });
        };
        return magis.resetIdentity(onResetDone);
      }
      if (p.action === "shared" || p.useShared) {
        var onSharedDone = function (err, res) {
          if (err) return respond(e, err, null);
          respond(e, null, { ok: !0, shared: !0, session: res });
        };
        return magis.loginSharedAccount(onSharedDone);
      }
      var uid = p.userId && String(p.userId).trim();
      var tok = p.userToken && String(p.userToken).trim();
      var sn = (p.sn && String(p.sn).trim()) || "";
      if (!uid || !tok) {
        return respond(e, new Error("Faltan userId o userToken"), null);
      }
      var ok = magis.setManualSession({ userId: uid, userToken: tok, sn: sn });
      respond(e, null, { ok: ok, userId: uid });
    }
  }),
  service.register("setBearer", function (e) {
    if (needModule(e, magis, "./magis")) {
      var p = e.payload || {};
      var b = p.bearer && String(p.bearer).trim();
      if (!b) {
        return respond(e, new Error("Falta bearer"), null);
      }
      magis.setKinoBearer(b);
      respond(e, null, { ok: true, bearer: b.slice(0, 8) + "..." });
    }
  }),
  service.register("devModeStatus", function (e) {
    if (needModule(e, devmode, "./devmode")) {
      respond(e, null, devmode.status());
    }
  }),
  service.register("devModeRenew", function (e) {
    if (needModule(e, devmode, "./devmode")) {
      devmode.checkAndRenew(function (err, st) {
        if (err) return fail(e, err);
        respond(e, null, st || devmode.status());
      });
    }
  }),
  /* v3.1.137 — Envío de reportes de diagnóstico (logs) desde cualquier TV.
     Si se configura REPORT_WEBHOOK_URL (p. ej. un Cloudflare Worker que reenvía
     al bot de Telegram), hace POST JSON con el reporte. Si está vacío, sube
     el reporte anonimizado a paste.rs y devuelve un enlace corto + código. */
  service.register("sendReport", function (e) {
    var p = e.payload || {};
    var text = String(p.report || "").slice(0, 32768);
    if (!text) return fail(e, new Error("Reporte vacío"));
    var REPORT_WEBHOOK_URL = "https://xuper-telegram-report.cristianco139.workers.dev/";
    var targetUrl = String(p.endpointUrl || REPORT_WEBHOOK_URL || "").trim();
    var mode = targetUrl ? "webhook" : "paste";
    if (!targetUrl) targetUrl = "https://paste.rs/";
    var parsed = urlmod.parse(targetUrl);
    if (!parsed || !parsed.hostname)
      return fail(e, new Error("Destino de reporte inválido"));
    var rptId =
      "RPT-" + Math.random().toString(36).slice(2, 6).toUpperCase();
    var bodyStr =
      "webhook" === mode
        ? JSON.stringify({
            id: rptId,
            version: pkg.version,
            report: text,
          })
        : "ID: " + rptId + "\n" + text + "\n";
    var sendToIpList = function (ips, idx) {
      var ip = ips && idx < ips.length ? ips[idx] : "";
      var secure = "https:" === parsed.protocol;
      var mod = secure ? httpsMod : httpMod;
      if (!mod) return fail(e, new Error("Módulo HTTP no disponible"));
      var port = parsed.port || (secure ? 443 : 80);
      var settled = !1;
      var retryOrFail = function (err) {
        if (settled) return;
        settled = !0;
        if (ips && idx + 1 < ips.length) {
          return sendToIpList(ips, idx + 1);
        }
        fail(e, err || new Error("Error de red al enviar el reporte"));
      };
      var req = mod.request(
        {
          hostname: ip || parsed.hostname,
          servername: parsed.hostname,
          rejectUnauthorized: !1,
          port: port,
          path: parsed.path || "/",
          method: "POST",
          headers: {
            Host: parsed.host || parsed.hostname,
            "Content-Type":
              "webhook" === mode
                ? "application/json; charset=utf-8"
                : "text/plain; charset=utf-8",
            "Content-Length": Buffer.byteLength(bodyStr, "utf8"),
            "User-Agent": "XuperTV-webOS/" + pkg.version,
          },
        },
        function (res) {
          var chunks = [];
          res.on("data", function (c) {
            chunks.push(c);
          });
          res.on("end", function () {
            if (settled) return;
            settled = !0;
            var raw = Buffer.concat(chunks).toString("utf8").trim();
            if (res.statusCode >= 200 && res.statusCode < 300) {
              var outUrl = "";
              if ("paste" === mode) {
                var m = raw.match(/https?:\/\/\S+/);
                outUrl = m ? m[0] : raw.slice(0, 120);
              } else {
                try {
                  var j = JSON.parse(raw);
                  outUrl = (j && (j.url || j.id)) || "";
                } catch (ex) {}
              }
              respond(e, null, {
                ok: !0,
                id: rptId,
                mode: mode,
                url: outUrl,
              });
            } else {
              fail(
                e,
                new Error(
                  "No se pudo enviar (" +
                    res.statusCode +
                    ")" +
                    (raw ? ": " + raw.slice(0, 80) : "")
                )
              );
            }
          });
        }
      );
      req.setTimeout(12e3, function () {
        try {
          req.abort();
        } catch (ex) {}
        retryOrFail(new Error("Tiempo agotado al enviar el reporte"));
      });
      req.on("error", function (err) {
        retryOrFail(err);
      });
      req.write(bodyStr);
      req.end();
    };
    if (dnsx && dnsx.resolve) {
      dnsx.resolve(parsed.hostname, function (err, res) {
        var ips = !err && res && res.ips && res.ips.length ? res.ips.slice(0, 3) : [""];
        sendToIpList(ips, 0);
      });
    } else {
      sendToIpList([""], 0);
    }
  }),
  console.log("[xuper-service] started " + pkg.name + " v" + pkg.version));

/* API local de respaldo: se arranca después de registrar todos los métodos. */
try {
  startHttpApi();
} catch (e) {
  console.log(
    "[xuper-service] no se pudo arrancar la api local: " +
      ((e && e.message) || e)
  );
}
