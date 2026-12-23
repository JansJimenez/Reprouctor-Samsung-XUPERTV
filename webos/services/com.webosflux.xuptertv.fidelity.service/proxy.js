"use strict";
var http = require("http"),
  https = require("https"),
  crypto = require("crypto"),
  urlmod = require("url"),
  tsIndexer = require("./ts-indexer"),
  dnsx = require("./dnsx"),
  upstream = require("./upstream"),
  imageResize = require("./image-resize"),
  MAX_RESIZE_BYTES = 8388608,
  MAX_TOKENS = 6,
  tokens = {},
  order = [],
  subtitleTokens = {},
  subtitleOrder = [],
  MAX_SUBTITLES = 12,
  server = null,
  port = 0,
  httpAgent = new http.Agent({
    keepAlive: !0,
    maxSockets: 4,
    keepAliveMsecs: 15e3,
  }),
  httpsAgent = new https.Agent({
    keepAlive: !0,
    maxSockets: 4,
    keepAliveMsecs: 15e3,
    rejectUnauthorized: !1,
  }),
  activeToken = null,
  activeUpstreams = [],
  /* Diferencia entre la hora del CDN (header Date) y la del televisor.
     El CDN de vivo valida start_moment/sign2 con su propio reloj; firmar
     con el reloj de la TV por adelantado devuelve 409. Se calibra con la
     primera respuesta real del CDN, sin pedidos extra. */
  clockSkewMs = 0,
  /* Reloj del CDN por host: los manifiestos (Cloudflare) y los segmentos
     (CacheFly) tienen relojes distintos con desfases de 1-2 s. Si un
     segmento recalibra el reloj del manifiesto, start_moment queda atrasado y
     el manifiesto responde 409. Cada host se firma con su propio Date. */
  clockByHost = {},
  TS_PACKET_BYTES = 188,
  HLS_SEGMENT_SECONDS = 10,
  /* Contadores de diagnóstico: permiten saber desde la app si los cortes son
     de red (errores/timeouts del CDN) o del reproductor (sin errores aquí). */
  stats = {
    reqs: 0,
    errors: 0,
    timeouts: 0,
    badStatus: 0,
    re409: 0,
    lastError: "",
    lastStatus: 0,
    lastAt: 0,
    /* Últimos manifiestos HLS vistos: segundos de ventana, tipo, ENDLIST,
       target duration y MEDIA-SEQUENCE. Diagnóstico de saltos en vivo. */
    hls: [],
    /* Últimos segmentos pedidos por el reproductor: hora, estado HTTP,
       bytes, tiempo de respuesta y error. Solo diagnóstico: permite saber si
       un congelamiento viene de un segmento que no llegó o llegó tarde.
       No altera la entrega ni el manifiesto. */
    seg: [],
    /* Ultimos rechazos 403/409/451 en vivo y resultado de las renovaciones.
       Sin URLs, credenciales ni huellas. */
    auth: [],
    live: { kind: "", renewOk: 0, renewFail: 0, sameSession: 0, sameToken: 0 },
  };

function destroyConnection(e) {
  if (e) {
    if (e.up) {
      try {
        e.up.unpipe();
      } catch (e) {}
      try {
        "function" == typeof e.up.destroy && e.up.destroy();
      } catch (e) {}
      try {
        e.up.socket && e.up.socket.destroy();
      } catch (e) {}
      e.up = null;
    }
    try {
      e.upstream && e.upstream.abort();
    } catch (e) {}
    try {
      e.upstream && e.upstream.socket && e.upstream.socket.destroy();
    } catch (e) {}
    try {
      e.res && !e.res.finished && e.res.destroy();
    } catch (e) {}
    ((e.upstream = null), (e.res = null), (e.req = null));
  }
}
function killActiveStreams() {
  for (; activeUpstreams.length > 0;) {
    destroyConnection(activeUpstreams.shift());
  }
}
function noteClock(e, host) {
  if (!e || !e.date) return;
  var t = Date.parse(e.date);
  /* El CDN valida start_moment contra el reloj de su edge y devuelve 409 si la
     firma llega atrasada; el header Date solo tiene precisión de segundos y la
     latencia del DoH/edge puede superar 1-2 s. Un margen de +30 s absorbe la
     truncación, la latencia y el desfase entre edges (el CDN acepta hasta +1 h
     comprobado en pruebas reales). */
  if (t > 0) {
    var skew = t + 3e4 - Date.now();
    clockSkewMs = skew;
    host && (clockByHost[String(host).toLowerCase()] = skew);
  }
}
function liveSkewFor(host) {
  return Object.prototype.hasOwnProperty.call(clockByHost, host)
    ? clockByHost[host]
    : clockSkewMs;
}
function noteAuthReject(r, res, host, step, sentAt, skew) {
  var date = Date.parse((res.headers && res.headers.date) || ""),
    rec = {
      at: Date.now(),
      k: /\.m3u8(?:$|\?)/i.test(String(r.url || "")) ? "m3u8" : "ts",
      host: String(host || "").slice(0, 60),
      code: res.statusCode || 0,
      step: step,
      /* Segundos que la firma iba adelantada al reloj del CDN. */
      lead: date > 0 ? Math.round((sentAt + skew - date) / 1e3) : null,
      /* Segundos que el reloj de la TV difiere del reloj del CDN. */
      tv: date > 0 ? Math.round((Date.now() - date) / 1e3) : null,
      why: "",
    };
  stats.auth.push(rec);
  while (stats.auth.length > 6) stats.auth.shift();
  return rec;
}
function safeReason(text) {
  return String(text || "")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/<[^>]*>/g, " ")
    .replace(/[A-Za-z0-9+\/=_-]{20,}/g, "[oculto]")
    .replace(/\s+/g, " ")
    .slice(0, 60);
}
function noteRenewal(before, err, fresh) {
  var live = stats.live,
    after = fresh && fresh.sign && fresh.sign.info;
  if (err || !fresh) {
    live.renewFail++;
    return;
  }
  live.renewOk++;
  if (!after) return;
  live.kind = after.kind || live.kind;
  if (!before) return;
  if (before.sid && before.sid === after.sid) live.sameSession++;
  if (before.cred && before.cred === after.cred) live.sameToken++;
}
/* Renueva el token de la sesión de TV en vivo por el portal cuando el CDN
   rechaza la firma incluso después de re-firmar (el token de reproducción
   caduca o queda bloqueado a los ~40-60 s). La URL del proxy no cambia: se
   actualiza la entrada del token para que manifiesto y segmentos sigan
   usando la misma ruta del reproductor. */
function refreshLiveToken(r, n, cb) {
  var entry = tokens[n] || r,
    sign = (r && r.sign) || (entry && entry.sign);
  if (!entry || !sign || "function" != typeof sign.refresh)
    return cb(new Error("sin renovación de token"));
  if (entry._refreshWaiters) {
    entry._refreshWaiters.push(cb);
    return;
  }
  entry._refreshWaiters = [cb];
  var infoBefore = sign.info || null;
  var done = function (err, fresh) {
    var waiters = entry._refreshWaiters || [];
    entry._refreshWaiters = null;
    noteRenewal(infoBefore, err, fresh);
    if (!err && fresh) {
      if (fresh.url) {
        rememberStaleOrigin(entry, entry.url, fresh.url);
        entry.url = fresh.url;
        entry.resolvedIp = "";
      }
      if (fresh.headers) entry.headers = fresh.headers;
      if (fresh.sign) entry.sign = fresh.sign;
      if (fresh.backupUrls) {
        var nb = normalizeBackups(fresh.backupUrls);
        if (entry.url && nb.length) {
          var has = !1;
          for (var bi = 0; bi < nb.length; bi++)
            if (nb[bi] && nb[bi].url === entry.url) {
              has = !0;
              break;
            }
          has || nb.push({ url: entry.url, headers: null });
        }
        entry.backupUrls = nb;
        entry.backupIndex = 0;
      }
      entry._maskSni = !1;
      entry._retriedProtocol = !1;
      entry._dnsRetry = !1;
      console.log("[proxy] token de TV en vivo renovado por el portal");
    } else {
      console.log(
        "[proxy] no se pudo renovar el token de TV en vivo: " +
          ((err && err.message) || "sin respuesta")
      );
    }
    for (var i = 0; i < waiters.length; i++)
      try {
        waiters[i](err, fresh);
      } catch (e) {}
  };
  try {
    sign.refresh(function (err, fresh) {
      done(err, fresh);
    });
  } catch (e) {
    done(e);
  }
}
function remember(e, t) {
  for (tokens[e] = t, order.push(e); order.length > MAX_TOKENS;) {
    var r = order.shift();
    r && delete tokens[r];
  }
}
function isCacheFlyIp(e) {
  return (
    !!e &&
    (/^66\.225\./.test(e) || /^205\.234\./.test(e) || /^167\.99\./.test(e))
  );
}
function resolveHostIp(e, t) {
  if (!e) return t("");
  if (e.resolvedIp && dnsx.isIpv4(e.resolvedIp)) return t(e.resolvedIp);
  var r = urlmod.parse(e.url || "").hostname;
  if (!r || dnsx.isIpv4(r)) return ((e.resolvedIp = r || ""), t(e.resolvedIp));
  var n = dnsx.cached(r);
  if (n && n.ips && n.ips.length)
    return ((e.resolvedIp = dnsx.dial(r, n.ips)), t(e.resolvedIp));
  dnsx.resolve(r, function (n, o) {
    (!n && o && o.ips && o.ips.length
      ? (e.resolvedIp = dnsx.dial(r, o.ips))
      : (e.resolvedIp = r),
      t(e.resolvedIp));
  });
}
function normalizeBackups(e) {
  var t = [];
  if (!Array.isArray(e)) return t;
  for (var r = 0; r < e.length; r++) {
    var n = e[r];
    n &&
      ("string" == typeof n
        ? t.push({ url: n, headers: null })
        : n.url && t.push({ url: n.url, headers: n.headers || null }));
  }
  return t;
}
function add(e, t, r, n, o, live, is247, sign) {
  var bList = normalizeBackups(o);
  if (live && e && bList.length) {
    var hasPrimary = !1;
    for (var bi = 0; bi < bList.length; bi++)
      if (bList[bi] && bList[bi].url === e) {
        hasPrimary = !0;
        break;
      }
    hasPrimary || bList.push({ url: e, headers: null });
  }
  var s = crypto.randomBytes(12).toString("hex"),
    a = {
      url: e,
      backupUrls: bList,
      backupIndex: 0,
      headers: t || {},
      sign: sign || null,
      duration: Number(r) || 0,
      contentLength: 0,
      lengthWaiters: null,
      resolvedIp: n || "",
      /* TV en vivo: sus segmentos se piden de nuevo cada pocos segundos y el
         CDN a veces cierra el socket justo al reutilizarlo (ECONNRESET). */
      isLive: !!live,
      is247: !!is247,
      manifestCount: 0,
      at: Date.now(),
    };
  remember(s, a);
  if (live) stats.live.kind = (sign && sign.info && sign.info.kind) || "";
  var i = urlmod.parse(e || "");
  if (i.hostname && !dnsx.isIpv4(i.hostname) && !a.resolvedIp) {
    var l = dnsx.cached(i.hostname);
    (l &&
      l.ips &&
      l.ips.length &&
      (a.resolvedIp = dnsx.dial(i.hostname, l.ips)),
      dnsx.resolve(i.hostname, function (e, t) {
        !e &&
          t &&
          t.ips &&
          t.ips.length &&
          (a.resolvedIp = dnsx.dial(i.hostname, t.ips));
      }));
  }
  return s;
}
function addSubtitle(e) {
  var t = crypto.randomBytes(12).toString("hex");
  for (
    subtitleTokens[t] = { url: e, at: Date.now() }, subtitleOrder.push(t);
    subtitleOrder.length > MAX_SUBTITLES;
  ) {
    var r = subtitleOrder.shift();
    r && delete subtitleTokens[r];
  }
  return baseUrl() + "/sub/" + t + ".srt";
}
function sendSubtitle(e, t, r) {
  resolveHostIp(r, function (e) {
    var n = urlmod.parse(r.url || ""),
      o = "https:" === n.protocol,
      s = n.hostname,
      a = e || s,
      i = o ? 443 : 80,
      l = n.port || i,
      u = {
        hostname: a,
        host: a,
        servername: s,
        rejectUnauthorized: !1,
        port: l,
        path: n.path,
        method: "GET",
        headers: {
          "User-Agent": "Ranger/4.9.4-17294ac0",
          Accept: "*/*",
          Host: n.host || s + (l !== i ? ":" + l : ""),
        },
        agent: upstream.agentFor(o, a, l) || (o ? httpsAgent : httpAgent),
      },
      c = !1,
      p = (o ? https : http).request(u, function (e) {
        var r = [];
        (e.on("data", function (e) {
          r.push(e);
        }),
          e.on("end", function () {
            if (!c) {
              var n = Buffer.concat(r),
                o = e.statusCode >= 200 && e.statusCode < 300;
              (t.writeHead(o ? 200 : 502, {
                "Content-Type": "text/plain; charset=utf-8",
                "Content-Length": n.length,
                "Access-Control-Allow-Origin": "*",
                "Cache-Control": "private, max-age=300",
              }),
                t.end(n));
            }
          }));
      });
    (p.setTimeout(2e4, function () {
      try {
        p.abort();
      } catch (e) {}
    }),
      p.on("error", function () {
        if (!c) {
          c = !0;
          try {
            (t.writeHead(502, {
              "Content-Type": "text/plain",
              "Access-Control-Allow-Origin": "*",
            }),
              t.end("subtitle upstream error"));
          } catch (e) {}
        }
      }),
      p.end());
  });
}
function isCacheFlyHost(e, t) {
  return (
    !!isCacheFlyIp(t) ||
    /swzablvpm|kyalbhxgw|m3x8o50te|qnrgmzpcw|faolmbghu/i.test(String(e || ""))
  );
}
/* v3.1.115 — Sirve una carátula a través del proxy local. Resuelve el host por
   DoH (resolveHostIp), igual que el vídeo, para que el DNS secuestrado del
   operador no rompa las imágenes del portal. No usa tokens ni activeStreams:
   cargar carátulas nunca interrumpe la reproducción. */
function imageError(t, code, msg) {
  try {
    t.writeHead(code, {
      "Content-Type": "text/plain",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
    });
    t.end(msg || "image error");
  } catch (e) {}
}
function sendImage(t, type, data) {
  try {
    t.writeHead(200, {
      "Content-Type": type,
      "Content-Length": data.length,
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "private, max-age=86400",
    });
    t.end(data);
  } catch (e) {}
}
/* Junta la imagen y la entrega reducida; si no se puede, va la original. */
function sendResized(t, res, type, key, width) {
  var parts = [];
  res.on("data", function (d) {
    parts.push(d);
  });
  res.on("end", function () {
    var data = Buffer.concat(parts);
    imageResize.resize(key, data, width, function (small) {
      small ? sendImage(t, "image/jpeg", small) : sendImage(t, type, data);
    });
  });
}
function serveImage(e, t, r, depth) {
  var u = fromBase64Url(r || ""),
    wm = /[?&]w=(\d{2,4})(?:&|$)/.exec(e.url || ""),
    width = wm ? Number(wm[1]) : 0,
    key = width + "|" + u,
    ready = width ? imageResize.cached(key) : null;
  if (ready) return sendImage(t, "image/jpeg", ready);
  if (!/^https?:\/\//i.test(u)) return imageError(t, 400, "url invalida");
  if ((depth || 0) > 2) return imageError(t, 502, "demasiadas redirecciones");
  var rec = {
    url: u,
    headers: {
      "User-Agent": "Ranger/4.9.4-17294ac0",
      Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    },
    resolvedIp: "",
  };
  resolveHostIp(rec, function (ip) {
    var q = mediaRequest(rec, "GET", {}, ip),
      done = !1,
      req = (q.secure ? https : http).request(
        q.options,
        function (res) {
          var st = res.statusCode || 0;
          if (st >= 300 && st < 400 && res.headers.location) {
            res.resume();
            done = !0;
            try {
              req.abort();
            } catch (err) {}
            var next = "";
            try {
              next = urlmod.resolve(u, String(res.headers.location));
            } catch (err) {}
            return next
              ? serveImage(e, t, base64Url(next), (depth || 0) + 1)
              : imageError(t, 502, "redireccion invalida");
          }
          var ct = String(res.headers["content-type"] || "").toLowerCase();
          if (st >= 400 || 0 !== ct.indexOf("image/")) {
            res.resume();
            done = !0;
            return imageError(t, st >= 400 ? 502 : 415, "sin imagen");
          }
          if (
            width &&
            !(Number(res.headers["content-length"]) > MAX_RESIZE_BYTES)
          )
            return sendResized(t, res, ct, key, width);
          var h = {
            "Content-Type": ct,
            "Access-Control-Allow-Origin": "*",
            "Cache-Control": "private, max-age=86400",
          };
          if (res.headers["content-length"])
            h["Content-Length"] = res.headers["content-length"];
          t.writeHead(200, h);
          res.pipe(t);
        }
      );
    req.setTimeout(15e3, function () {
      if (!done) {
        done = !0;
        try {
          req.abort();
        } catch (err) {}
        imageError(t, 504, "timeout de imagen");
      }
    });
    req.on("error", function () {
      if (!done) {
        done = !0;
        imageError(t, 502, "fallo de red");
      }
    });
    req.end();
  });
}
function mediaRequest(e, t, r, n) {
  var o = urlmod.parse(e.url || ""),
    s = o.hostname,
    a = n || e.resolvedIp;
  if (!a && s) {
    var i = dnsx.cached(s);
    i &&
      i.ips &&
      i.ips.length &&
      ((a = dnsx.dial(s, i.ips)), (e.resolvedIp = a));
  }
  a || (a = s);
  var l = "https:" === o.protocol,
    u = !(!e._maskSni || !isCacheFlyHost(s, a));
  u && (l = !0);
  var c,
    p = {};
  for (c in e.headers)
    Object.prototype.hasOwnProperty.call(e.headers, c) && (p[c] = e.headers[c]);
  for (c in r || {})
    Object.prototype.hasOwnProperty.call(r, c) && (p[c] = r[c]);
  /* TV en vivo: re-firma Content-Auth en cada petición con el reloj del CDN
     calibrado por header Date (clockSkewMs). La firma estática de resolveLive
     vence a los ~30-70 s (el CDN responde 403/409/451 o 5xx como 530/503), y
     firmar siempre evita quedar atrapado en una firma caducada o en un
     fallback pegajoso a la firma original. */
  if (e.sign && "function" == typeof e.sign.headers) {
    var signHost = String(o.hostname || "").toLowerCase(),
      skew = liveSkewFor(signHost),
      sg = e.sign.headers(e.url, Date.now() + skew);
    if (sg)
      for (c in sg)
        Object.prototype.hasOwnProperty.call(sg, c) && (p[c] = sg[c]);
  }
  var d = l ? 443 : 80,
    h = u && "80" === o.port ? 443 : o.port || d;
  (p.Host = o.host || s + (h !== d ? ":" + h : ""));
  var ag = upstream.agentFor(l, a, h);
  /* Mantener el pool moderado de la ruta directa de 2.2.45: evita crear un
     socket por cada segmento HLS sin almacenar segmentos ni alterar sus
     timestamps. Los reintentos de red siguen bajo control de forward(). */
  ag || (ag = l ? httpsAgent : httpAgent);
  return {
    secure: l,
    options: {
      hostname: a,
      host: a,
      servername: u ? "cachefly.net" : s,
      rejectUnauthorized: !1,
      port: h,
      path: o.path,
      method: t,
      headers: p,
      agent: ag,
    },
  };
}
function sourceLength(e, t) {
  if (e.contentLength > 0) return t(null, e.contentLength);
  e.lengthWaiters
    ? e.lengthWaiters.push(t)
    : ((e.lengthWaiters = [t]),
      resolveHostIp(e, function (t) {
        var r = mediaRequest(e, "GET", { Range: "bytes=0-0" }, t),
          n = (r.secure ? https : http).request(r.options, function (t) {
            var r = /\/(\d+)$/.exec(String(t.headers["content-range"] || "")),
              n = r
                ? parseInt(r[1], 10)
                : parseInt(t.headers["content-length"], 10);
            t.resume();
            var o = e.lengthWaiters || [];
            ((e.lengthWaiters = null), n > 0 && (e.contentLength = n));
            for (var s = 0; s < o.length; s++)
              o[s](n > 0 ? null : new Error("el CDN no informó el tamaño"), n);
          });
        (n.setTimeout(15e3, function () {
          try {
            n.abort();
          } catch (e) {}
        }),
          n.on("error", function (t) {
            var r = e.lengthWaiters || [];
            e.lengthWaiters = null;
            for (var n = 0; n < r.length; n++) r[n](t);
          }),
          n.end());
      }));
}
function readRange(e, t, r, n) {
  resolveHostIp(e, function (o) {
    var s = mediaRequest(e, "GET", { Range: "bytes=" + t + "-" + r }, o),
      a = (s.secure ? https : http).request(s.options, function (e) {
        var t = [];
        (e.on("data", function (e) {
          t.push(e);
        }),
          e.on("end", function () {
            n(
              e.statusCode >= 200 && e.statusCode < 300
                ? null
                : new Error("rango rechazado"),
              Buffer.concat(t)
            );
          }));
      });
    (a.setTimeout(25e3, function () {
      try {
        a.abort();
      } catch (e) {}
    }),
      a.on("error", function (e) {
        n(e);
      }),
      a.end());
  });
}
function sendVirtualHls(e, t, r, n) {
  sourceLength(n, function (o, s) {
    if (o)
      return (
        t.writeHead(502, {
          "Content-Type": "text/plain",
          "Access-Control-Allow-Origin": "*",
        }),
        void t.end("no se pudo crear el manifiesto HLS")
      );
    n.indexer ||
      ((n.indexer = tsIndexer.create(s, function (e, t, r) {
        readRange(n, e, t, r);
      })),
      n.indexer.start());
    var a = n.indexer;
    if (a.segments.length || a.complete) {
      for (
        var i = [
            "#EXTM3U",
            "#EXT-X-VERSION:4",
            "#EXT-X-PLAYLIST-TYPE:VOD",
            "#EXT-X-TARGETDURATION:" + HLS_SEGMENT_SECONDS,
            "#EXT-X-MEDIA-SEQUENCE:0",
          ],
          l = 0;
        l < a.segments.length;
        l++
      ) {
        var u = a.segments[l];
        (i.push("#EXTINF:" + u.duration.toFixed(3) + ","),
          i.push("#EXT-X-BYTERANGE:" + (u.end - u.start + 1) + "@" + u.start),
          i.push("stream.ts"));
      }
      a.complete && i.push("#EXT-X-ENDLIST");
      var c = i.join("\n") + "\n";
      (t.writeHead(200, {
        "Content-Type": "application/vnd.apple.mpegurl",
        "Content-Length": Buffer.byteLength(c),
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-store",
      }),
        t.end(c));
    } else
      a.when(function () {
        sendVirtualHls(e, t, r, n);
      });
  });
}
function base64Url(e) {
  return new Buffer(String(e), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}
function fromBase64Url(e) {
  for (var t = String(e).replace(/-/g, "+").replace(/_/g, "/"); t.length % 4;)
    t += "=";
  return new Buffer(t, "base64").toString("utf8");
}
function hlsChildUrl(e, t, r) {
  return r && 0 !== r.indexOf("data:")
    ? baseUrl() + "/hls/" + e + "/" + base64Url(urlmod.resolve(t, r))
    : r;
}
function manifestOrigin(u) {
  var p = urlmod.parse(u || "");
  return p.protocol && p.host ? p.protocol + "//" + p.host : "";
}
function rememberStaleOrigin(entry, oldUrl, newUrl) {
  if (!entry || !oldUrl || !newUrl) return;
  var from = manifestOrigin(oldUrl),
    to = manifestOrigin(newUrl);
  if (!from || !to || from === to) return;
  entry._hlsStaleOrigins || (entry._hlsStaleOrigins = []);
  var list = entry._hlsStaleOrigins,
    i;
  for (i = 0; i < list.length; i++) if (list[i] === from) return;
  list.push(from);
  while (list.length > 6) list.shift();
}
/* Un segmento pedido con el manifiesto anterior conserva el origen viejo.
   Solo se reescribe el origen si coincide con un origen que este token ya
   dejó atrás (renovación de token o rotación de CDN), para no alterar URLs
   ajenas ni recortar su ruta/query. */
function rebaseHlsChild(e, staleOrigins, freshUrl) {
  var a = urlmod.parse(e || ""),
    n = urlmod.parse(freshUrl || ""),
    childOrigin = manifestOrigin(e),
    freshOrigin = manifestOrigin(freshUrl);
  if (!childOrigin || !freshOrigin || childOrigin === freshOrigin) return e;
  var allowed = !1;
  if (staleOrigins && staleOrigins.length) {
    for (var i = 0; i < staleOrigins.length; i++)
      if (staleOrigins[i] === childOrigin) {
        allowed = !0;
        break;
      }
  }
  if (!allowed) return e;
  return freshOrigin + (a.pathname || "/") + (a.search || "");
}
/* Pasa a un segmento en curso la sesion ya renovada de su token. Si cambia de
   origen se descarta la IP fijada: era la del host anterior. */
function adoptLiveSession(r, entry) {
  if (!entry || r === entry) return;
  r.headers = entry.headers;
  r.sign = entry.sign;
  var next = rebaseHlsChild(r.url, entry._hlsStaleOrigins, entry.url);
  if (next !== r.url) {
    r.url = next;
    r.resolvedIp = "";
  }
}
function noteHls(lines, is247, outText) {
  var segs = 0,
    type = "LIVE",
    target = 0,
    ms = "",
    endlist = 0,
    startTag = "",
    outSegs,
    outMs,
    outLines,
    oi,
    i,
    s,
    m;
  for (i = 0; i < lines.length; i++) {
    s = lines[i] || "";
    if (s && "#" !== s.charAt(0)) segs++;
    else {
      if (0 === s.indexOf("#EXT-X-PLAYLIST-TYPE:"))
        type = s.slice(22).trim();
      if (0 === s.indexOf("#EXT-X-ENDLIST")) endlist = 1;
      m = /^#EXT-X-TARGETDURATION:\s*([\d.]+)/.exec(s);
      if (m) target = parseFloat(m[1]) || 0;
      if (0 === s.indexOf("#EXT-X-MEDIA-SEQUENCE:"))
        ms = s.slice(22).trim();
      if (0 === s.indexOf("#EXT-X-START:")) startTag = s.slice(13).trim();
    }
  }
  outSegs = segs;
  outMs = ms;
  if (outText) {
    outLines = String(outText || "").split(/\r?\n/);
    outSegs = 0;
    for (oi = 0; oi < outLines.length; oi++) {
      if (outLines[oi] && "#" !== outLines[oi].charAt(0)) outSegs++;
      if (0 === (outLines[oi] || "").indexOf("#EXT-X-MEDIA-SEQUENCE:"))
        outMs = outLines[oi].slice(22).trim();
    }
  }
  stats.hls.push({
    at: Date.now(),
    segs: segs,
    out: outSegs,
    type: String(type || "LIVE").slice(0, 8),
    end: endlist,
    tgt: target,
    ms: String(ms || "").slice(0, 14),
    oms: String(outMs || "").slice(0, 14),
    st: String(startTag || "").slice(0, 22),
    l247: is247 ? 1 : 0,
  });
  while (stats.hls.length > 6) stats.hls.shift();
}
/* Un canal cuyo origen pierde la senal esconde el hueco dentro de un segmento:
   sus marcas de tiempo saltan decenas de segundos y el reproductor de webOS se
   congela ahi para siempre. El portal publica el inicio de cada segmento
   (#EXT-SEGMENT ... rd=ms), asi que ese segmento se reconoce y no se entrega; el
   siguiente queda anotado para llevar #EXT-X-DISCONTINUITY. Sin rd, o sin
   huecos, la lista no cambia. */
function skipSourceGaps(lines, state) {
  var gaps = state.hlsGaps || (state.hlsGaps = { skip: {}, tag: {} }),
    out = [],
    block = [],
    present = {},
    start = -1,
    duration = 0,
    expected = -1,
    pending = !1,
    left = 0,
    has = function (map, k) {
      return Object.prototype.hasOwnProperty.call(map, k);
    },
    i,
    line,
    m,
    k;
  for (i = 0; i < lines.length; i++)
    lines[i] && "#" !== lines[i].charAt(0) && left++;
  for (i = 0; i < lines.length; i++) {
    line = lines[i] || "";
    m = /^#EXT-SEGMENT:.*\brd=(\d+)/.exec(line);
    if (m) start = Number(m[1]);
    m = /^#EXTINF:\s*([\d.]+)/.exec(line);
    if (m) duration = parseFloat(m[1]) || 0;
    if (!line || "#" === line.charAt(0)) {
      block.push(lines[i]);
      continue;
    }
    present[line] = !0;
    /* 3 s de tolerancia: en canales sanos la diferencia es de milisegundos. */
    if (start >= 0 && expected >= 0 && start - expected > 3e3)
      gaps.skip[line] = !0;
    if (has(gaps.skip, line) && left > 3) {
      left--;
      pending = !0;
      block = block.filter(function (t) {
        return 0 !== t.indexOf("#EXT-SEGMENT:") && 0 !== t.indexOf("#EXTINF");
      });
      out = out.concat(block);
    } else {
      if (pending && !has(gaps.tag, line)) gaps.tag[line] = 1;
      pending = !1;
      out = out.concat(block, line);
    }
    expected = start >= 0 ? start + duration * 1e3 : -1;
    start = -1;
    block = [];
  }
  for (k in gaps.skip) has(present, k) || delete gaps.skip[k];
  for (k in gaps.tag) 2 === gaps.tag[k] && !has(present, k) && delete gaps.tag[k];
  return out.concat(block);
}
function rewriteHlsManifest(e, t, r, is247, isFirst, state) {
  var n = String(e || "")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/);
  for (var o = 0; o < n.length; o++) {
    var s = n[o];
    if (s) {
      if ("#" !== s.charAt(0)) {
        n[o] = hlsChildUrl(t, r, s);
      } else if (-1 !== s.indexOf("URI=")) {
        n[o] = s.replace(/URI=("|')([^"']+)\1/g, function (e, n, o) {
          return "URI=" + n + hlsChildUrl(t, r, o) + n;
        });
      }
    }
  }
  /* Detección común a todos los manifiestos: un manifiesto finito (VOD o con
     #EXT-X-ENDLIST) no se modifica nunca. */
  var finite = !1,
    target = 0,
    i2,
    s2,
    m2,
    segStarts = [],
    isMaster = !1;
  for (i2 = 0; i2 < n.length; i2++) {
    s2 = n[i2] || "";
    if (
      0 === s2.indexOf("#EXT-X-PLAYLIST-TYPE:VOD") ||
      0 === s2.indexOf("#EXT-X-ENDLIST")
    )
      finite = !0;
    /* Un manifiesto maestro lista variantes, no segmentos: nunca se renumera
       (insertar #EXT-X-MEDIA-SEQUENCE ahí sería inválido). */
    if (-1 !== s2.indexOf("-STREAM-INF") || 0 === s2.indexOf("#EXT-X-MEDIA:"))
      isMaster = !0;
    m2 = /^#EXT-X-TARGETDURATION:\s*([\d.]+)/.exec(s2);
    if (m2) target = parseFloat(m2[1]) || 0;
    if (0 === s2.indexOf("#EXTINF")) segStarts.push(i2);
  }
  if (!finite && !isMaster && state && state.isLive) {
    n = skipSourceGaps(n, state);
    segStarts = [];
    for (i2 = 0; i2 < n.length; i2++)
      if (0 === (n[i2] || "").indexOf("#EXTINF")) segStarts.push(i2);
  }
  /* Canales 24/7 en vivo: el reproductor nativo de webOS arranca en el primer
     segmento del manifiesto, no en el borde en vivo. Si la ventana del CDN es
     corta (p. ej. 6 segmentos de 5 s), ese primer segmento sale de la ventana
     a los pocos segundos y el vídeo se congela y salta hacia adelante.
     Solución: se entregan solo los últimos segmentos de la ventana, dejando
     margen detrás del borde en vivo, y se añade #EXT-X-START como refuerzo.
     Este recorte se aplica solo a los 24/7; los canales en vivo normales se
     entregan completos. */
  if (is247 && !finite) {
    if (segStarts.length >= 5) {
      var drop = Math.ceil(10 / (target || 5)),
        cutAt,
        head,
        keyTag = "",
        mapTag = "";
      if (drop < 1) drop = 1;
      if (drop > 3) drop = 3;
      if (drop > segStarts.length - 3) drop = segStarts.length - 3;
      if (drop > 0) {
        cutAt = segStarts[drop];
        head = n.slice(0, segStarts[0]);
        var discDropped = 0;
        for (i2 = segStarts[0]; i2 < cutAt; i2++) {
          s2 = n[i2] || "";
          if (0 === s2.indexOf("#EXT-X-KEY:")) keyTag = s2;
          if (0 === s2.indexOf("#EXT-X-MAP:")) mapTag = s2;
          if (0 === s2.indexOf("#EXT-X-DISCONTINUITY")) discDropped++;
        }
        /* La secuencia debe corresponder al primer segmento entregado. */
        for (i2 = 0; i2 < head.length; i2++) {
          s2 = head[i2] || "";
          if (0 === s2.indexOf("#EXT-X-MEDIA-SEQUENCE:"))
            head[i2] =
              "#EXT-X-MEDIA-SEQUENCE:" +
              ((parseInt(s2.slice(22), 10) || 0) + drop);
          if (0 === s2.indexOf("#EXT-X-DISCONTINUITY-SEQUENCE:"))
            head[i2] =
              "#EXT-X-DISCONTINUITY-SEQUENCE:" +
              ((parseInt(s2.slice(30), 10) || 0) + discDropped);
        }
        if (keyTag) head.push(keyTag);
        if (mapTag) head.push(mapTag);
        n = head.concat(n.slice(cutAt));
      }
    }
    if (!finite) {
      var startAt = -1,
        headerAt = 0;
      for (i2 = 0; i2 < n.length; i2++) {
        s2 = n[i2] || "";
        if (0 === s2.indexOf("#EXT-X-START:")) startAt = i2;
        if (
          0 === s2.indexOf("#EXT-X-VERSION:") ||
          0 === s2.indexOf("#EXT-X-TARGETDURATION:") ||
          0 === s2.indexOf("#EXT-X-MEDIA-SEQUENCE:") ||
          0 === s2.indexOf("#EXT-X-PLAYLIST-TYPE:")
        )
          headerAt = i2;
      }
      if (startAt >= 0) {
        n.splice(startAt, 1);
        if (startAt < headerAt) headerAt--;
      }
      n.splice(headerAt + 1, 0, "#EXT-X-START:TIME-OFFSET=-15");
    }
  }
  /* La CDN replica los canales en vivo en varios orígenes y cada uno devuelve
     un #EXT-X-MEDIA-SEQUENCE con un desfase distinto (salta -1, -43, +47…).
     El reproductor nativo interpreta esos saltos como un cambio de posición:
     la imagen se congela, se adelanta y retrocede. Se renumera de forma
     monotónica por segmento (clave = URI del segmento) para que la secuencia
     siempre avance y sea coherente. Se aplica a todos los canales en vivo
     (24/7 y normales) y nunca a VOD, ENDLIST ni reproducción no en vivo. */
  if (!finite && !isMaster && state && state.isLive) {
    var segKeys = [],
      k2,
      key,
      firstKey,
      newMs,
      msLineAt = -1,
      mk,
      occ = {};
    for (i2 = 0; i2 < n.length; i2++) {
      s2 = n[i2] || "";
      if (s2 && "#" !== s2.charAt(0)) {
        /* Un URI repetido en el mismo manifiesto (p. ej. segmentos por
           #EXT-X-BYTERANGE) se distingue por su orden de aparición, que es
           estable entre refrescos. */
        if (!Object.prototype.hasOwnProperty.call(occ, s2)) occ[s2] = 0;
        occ[s2]++;
        segKeys.push(occ[s2] > 1 ? s2 + "#" + occ[s2] : s2);
      }
      if (0 === s2.indexOf("#EXT-X-MEDIA-SEQUENCE:")) msLineAt = i2;
    }
    if (segKeys.length) {
      var seqState = state || {};
      if (!seqState.hlsSeqMap) {
        seqState.hlsSeqMap = {};
        seqState.hlsSeqNext = msLineAt >= 0
          ? parseInt(n[msLineAt].slice(22), 10) || 0
          : 0;
      }
      for (k2 = 0; k2 < segKeys.length; k2++) {
        key = segKeys[k2];
        if (!Object.prototype.hasOwnProperty.call(seqState.hlsSeqMap, key))
          seqState.hlsSeqMap[key] = seqState.hlsSeqNext++;
      }
      firstKey = segKeys[0];
      newMs = seqState.hlsSeqMap[firstKey];
      if (msLineAt >= 0) n[msLineAt] = "#EXT-X-MEDIA-SEQUENCE:" + newMs;
      else n.splice(1, 0, "#EXT-X-MEDIA-SEQUENCE:" + newMs);
      for (mk in seqState.hlsSeqMap)
        Object.prototype.hasOwnProperty.call(seqState.hlsSeqMap, mk) &&
          seqState.hlsSeqMap[mk] < newMs - 60 &&
          delete seqState.hlsSeqMap[mk];
      /* Si hubo rotación de CDN en vivo a mitad de reproducción, se inserta
         #EXT-X-DISCONTINUITY en el primer segmento del CDN nuevo mientras
         siga en la ventana para que Starfish reinicie PTS/PCR sin err=3. */
      if (seqState._cdnSwitched) {
        seqState._cdnSwitched = !1;
        seqState._discStartKey = segKeys[0] || "";
      }
      if (seqState._discStartKey) {
        var discIdx = segKeys.indexOf(seqState._discStartKey);
        if (discIdx > 0) {
          var seenSeg = 0,
            insAt = -1;
          for (i2 = 0; i2 < n.length; i2++) {
            s2 = n[i2] || "";
            if (s2 && "#" !== s2.charAt(0)) {
              if (seenSeg === discIdx) {
                insAt = i2;
                break;
              }
              seenSeg++;
            }
          }
          if (insAt > 0) {
            if (0 === (n[insAt - 1] || "").indexOf("#EXTINF")) insAt--;
            if (0 !== (n[insAt - 1] || "").indexOf("#EXT-X-DISCONTINUITY"))
              n.splice(insAt, 0, "#EXT-X-DISCONTINUITY");
          }
        } else if (discIdx < 0) {
          seqState._discStartKey = "";
          seqState._discBaseSeq = (seqState._discBaseSeq || 0) + 1;
        }
      }
      /* Corte de linea de tiempo tras un segmento salteado. La marca acompana a
         su segmento mientras se entrega; al salir pasa a la secuencia base. */
      var gapTags = (seqState.hlsGaps && seqState.hlsGaps.tag) || {};
      for (i2 = n.length - 1; i2 >= 0; i2--) {
        s2 = n[i2] || "";
        if (!s2 || "#" === s2.charAt(0) || 1 !== gapTags[s2]) continue;
        for (k2 = i2; k2 > 0; k2--)
          if (
            0 !== (n[k2 - 1] || "").indexOf("#EXTINF") &&
            0 !== (n[k2 - 1] || "").indexOf("#EXT-SEGMENT:")
          )
            break;
        if (0 !== (n[k2 - 1] || "").indexOf("#EXT-X-DISCONTINUITY"))
          n.splice(k2, 0, "#EXT-X-DISCONTINUITY");
      }
      for (key in gapTags)
        if (1 === gapTags[key] && segKeys.indexOf(key) < 0) {
          gapTags[key] = 2;
          seqState._discBaseSeq = (seqState._discBaseSeq || 0) + 1;
        }
      if (seqState._discBaseSeq > 0) {
        var dsLine = -1;
        for (i2 = 0; i2 < n.length; i2++)
          if (0 === (n[i2] || "").indexOf("#EXT-X-DISCONTINUITY-SEQUENCE:")) {
            dsLine = i2;
            break;
          }
        if (dsLine >= 0) {
          var baseDs = parseInt(n[dsLine].slice(30), 10) || 0;
          n[dsLine] = "#EXT-X-DISCONTINUITY-SEQUENCE:" + (baseDs + seqState._discBaseSeq);
        } else {
          n.splice(msLineAt >= 0 ? msLineAt + 1 : 1, 0, "#EXT-X-DISCONTINUITY-SEQUENCE:" + seqState._discBaseSeq);
        }
      }
    }
  }
  return n.join("\n");
}
/* Una falla breve de la CDN llegaba al reproductor como error y cortaba el
   canal. Durante LIVE_HOLD_MS se repite la ultima lista buena: para HLS es una
   lista sin segmentos nuevos, asi que el reproductor espera y vuelve a pedir. */
var LIVE_HOLD_MS = 2e4;
function isLiveManifest(r) {
  return !!(r && r.isLive && !r.hlsState && /\.m3u8(?:[?#]|$)/i.test(r.url || ""));
}
/* Anota por que fallo un servidor de vivo. Los reintentos seguidos contra el
   mismo servidor cuentan una vez, para no tapar el resto del diagnostico. */
function noteLiveDown(r, res, host, sentAt, skew, why) {
  var last = stats.auth[stats.auth.length - 1];
  if (
    !isLiveManifest(r) ||
    (last &&
      "caida" === last.step &&
      last.host === String(host || "").slice(0, 60) &&
      last.code === (res.statusCode || 0) &&
      Date.now() - last.at < 5e3)
  )
    return;
  noteAuthReject(r, res, host, "caida", sentAt, skew).why = safeReason(why);
}
function holdLiveManifest(e, t, r, n) {
  var last = tokens[n] && tokens[n].lastManifest;
  if (!isLiveManifest(r) || "GET" !== e.method || t.headersSent) return !1;
  if (!last || Date.now() - last.at > LIVE_HOLD_MS) return !1;
  try {
    t.writeHead(200, {
      "Content-Type": "application/vnd.apple.mpegurl",
      "Content-Length": Buffer.byteLength(last.text),
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-cache, no-store",
    });
    t.end(last.text);
  } catch (err) {
    return !1;
  }
  return !0;
}
function forward(e, t, r, n, resignTried, backupTries, refreshTried) {
  if (activeToken !== n) {
    var curTok = activeToken && tokens[activeToken],
      newTok = tokens[n];
    /* Al cambiar de canal pueden quedar peticiones en vuelo del token
       anterior. Si una llega después de que arrancó el canal nuevo, no debe
       robar activeToken ni matar las conexiones del canal actual: solo un
       token más nuevo (o el primero) reemplaza al activo. */
    if (!curTok || (newTok && newTok.at >= curTok.at)) {
      killActiveStreams();
      activeToken = n;
    }
  }
  var o = {};
  (e.headers.range && (o.Range = e.headers.range),
    e.headers["if-range"] && (o["If-Range"] = e.headers["if-range"]),
    resolveHostIp(r, function (s) {
      if (!t.finished) {
        var reqHost = String(urlmod.parse(r.url || "").hostname || "").toLowerCase(),
          usedSign = r.sign,
          sentAt = Date.now(),
          usedSkew = liveSkewFor(reqHost),
          authRec = null,
          a = mediaRequest(r, "HEAD" === e.method ? "HEAD" : "GET", o, s),
          i = a.secure,
          l = a.options;
        if (t.socket)
          try {
            t.socket.setNoDelay(!0);
          } catch (e) {}
        var u = { upstream: null, res: t, req: e, up: null };
        (activeUpstreams.push(u),
          e.on("close", p),
          e.on("aborted", p),
          t.on("close", p),
          t.on("finish", p),
          t.on("error", p));
        var retryUpstream = null,
          c = (i ? https : http).request(l, function (o) {
          if (((u.up = o), o.socket))
            try {
              o.socket.setNoDelay(!0);
            } catch (e) {}
          noteClock(o.headers, reqHost);
          (stats.reqs++,
            (stats.lastStatus = o.statusCode || 0),
            (stats.lastAt = Date.now()),
            o.statusCode >= 400 &&
              (stats.badStatus++,
              (stats.lastError = "HTTP " + o.statusCode)));
          if ((c.setTimeout(0), c.socket))
            try {
              c.socket.setTimeout(0);
            } catch (e) {}
          /* Si el CDN falla (403/409/451 o 5xx como 502/503/530):
             1) En 403/409/451 con firma: recalibra el reloj con el header Date y
                reintenta una vez la misma URL re-firmada. En 5xx (502/503) no se
                pierde tiempo re-firmando sobre el mismo host caído.
             2) Si 403/409/451 sigue fallando tras re-firmar, renueva el token
                de sesión en vivo una vez (refreshLiveToken).
             3) CacheFly: reintenta la misma URL una vez con SNI camuflado
                (cachefly.net) e IP rotada, sin cambiar de host.
             4) Si el manifiesto sigue rechazado (403/409/451/5xx), rota a
                backupUrls y fija el host de respaldo en tokens[n] para no
                volver a golpear el CDN caído en cada refresco cada 5 s. */
          var isAuthErr =
              403 === o.statusCode ||
              409 === o.statusCode ||
              451 === o.statusCode,
            isServerErr = o.statusCode >= 500,
            isDeadManifest =
              (404 === o.statusCode || 410 === o.statusCode) &&
              !r.hlsState &&
              r.url &&
              /\.m3u8/i.test(r.url);
          if (isAuthErr && r.isLive && usedSign)
            authRec = noteAuthReject(
              r,
              o,
              reqHost,
              refreshTried ? "renovada" : resignTried ? "refirmada" : "primera",
              sentAt,
              usedSkew
            );
          if (isServerErr || isDeadManifest)
            noteLiveDown(r, o, reqHost, sentAt, usedSkew, "");
          if (isAuthErr || isServerErr || isDeadManifest) {
            /* Otra peticion ya renovo la sesion mientras esta viajaba con la
               firma anterior: se usa esa renovacion. Pedir otra al portal
               abriria una sesion mas y podria invalidar la recien creada. */
            var liveEntry = tokens[n];
            if (
              isAuthErr &&
              r.isLive &&
              usedSign &&
              liveEntry &&
              liveEntry.sign &&
              liveEntry.sign !== usedSign
            ) {
              409 === o.statusCode && stats.re409++;
              o.resume();
              p();
              adoptLiveSession(r, liveEntry);
              return forward(e, t, r, n, !1, backupTries, refreshTried);
            }
            if (
              isAuthErr &&
              r.sign &&
              "function" == typeof r.sign.headers &&
              !resignTried
            ) {
              noteClock(o.headers, reqHost);
              409 === o.statusCode && stats.re409++;
              o.resume();
              p();
              return forward(e, t, r, n, !0, backupTries, refreshTried);
            }
            if (
              isAuthErr &&
              r.isLive &&
              r.sign &&
              "function" == typeof r.sign.refresh &&
              !refreshTried
            ) {
              409 === o.statusCode && stats.re409++;
              console.log(
                "[proxy] CDN respondió " +
                  o.statusCode +
                  " tras re-firmar; renovando token de sesión en vivo..."
              );
              o.resume();
              p();
              return refreshLiveToken(r, n, function (re, fresh) {
                var entry = tokens[n];
                adoptLiveSession(r, entry);
                return forward(
                  e,
                  t,
                  r,
                  n,
                  !re && fresh ? !1 : !0,
                  backupTries,
                  !0
                );
              });
            }
            if (
              !r._maskSni &&
              isCacheFlyHost(urlmod.parse(r.url || "").hostname, s)
            ) {
              console.log(
                "[proxy] CDN CacheFly respondió " +
                  o.statusCode +
                  ", reintentando con SNI camuflado..."
              );
              o.resume();
              p();
              r._maskSni = !0;
              r.resolvedIp = "";
              return forward(e, t, r, n, resignTried, backupTries, refreshTried);
            }
            if (
              !t.headersSent &&
              !r.hlsState &&
              r.url &&
              /\.m3u8/i.test(r.url) &&
              r.backupUrls &&
              r.backupUrls.length &&
              (backupTries || 0) < r.backupUrls.length
            ) {
              if (r.backupIndex >= r.backupUrls.length) r.backupIndex = 0;
              var bItem = r.backupUrls[r.backupIndex++],
                bUrl =
                  bItem && "string" == typeof bItem ? bItem : bItem && bItem.url;
              if (bUrl) {
                console.log(
                  "[proxy] CDN respondió " +
                    o.statusCode +
                    "; rotando manifiesto a CDN alternativa: " +
                    bUrl
                );
                /* Fijar el respaldo en tokens[n] evita volver a golpear el CDN
                   caído en cada refresco de manifiesto cada 5 s (que vaciaba el
                   buffer y causaba lag). */
                if (tokens[n] && tokens[n].isLive) {
                  rememberStaleOrigin(tokens[n], tokens[n].url, bUrl);
                  tokens[n].url = bUrl;
                  bItem && bItem.headers && (tokens[n].headers = bItem.headers);
                  tokens[n].resolvedIp = "";
                  tokens[n]._cdnSwitched = !0;
                }
                var subR = {};
                for (var rk in r)
                  Object.prototype.hasOwnProperty.call(r, rk) &&
                    (subR[rk] = r[rk]);
                subR.url = bUrl;
                bItem && bItem.headers && (subR.headers = bItem.headers);
                subR.resolvedIp = "";
                subR._retriedProtocol = !1;
                subR._maskSni = !1;
                subR._dnsRetry = !1;
                subR.hlsState && (subR.hlsState._cdnSwitched = !0);
                o.resume();
                p();
                return forward(
                  e,
                  t,
                  subR,
                  n,
                  !1,
                  (backupTries || 0) + 1,
                  refreshTried
                );
              }
            }
          }
          /* Un error del CDN no es un manifiesto HLS. No lo reescribas como
             playlist: varios errores 404 en texto/HTML acababan convertidos
             en URIs locales y el diagnóstico los contaba como HLS tgt=0. */
          if (
            o.statusCode >= 400 &&
            r.url &&
            /\.m3u8(?:[?#]|$)/i.test(r.url)
          ) {
            var manifestErrorHeaders = {
              "Content-Type": o.headers["content-type"] || "text/plain",
              "Access-Control-Allow-Origin": "*",
              "Cache-Control": "no-store",
            };
            if ("HEAD" === e.method) {
              t.writeHead(o.statusCode, manifestErrorHeaders);
              t.end();
              return void o.resume();
            }
            o.on("error", p);
            if (holdLiveManifest(e, t, r, n)) return void o.resume();
            if (authRec)
              o.once("data", function (chunk) {
                authRec.why = safeReason(chunk.toString("utf8", 0, 400));
              });
            t.writeHead(o.statusCode, manifestErrorHeaders);
            return void o.pipe(t);
          }
          var a = (o.headers["content-type"] || "").toLowerCase(),
            i = "video/mp2t";
          -1 !== a.indexOf("mp4")
            ? (i = "video/mp4")
            : (-1 !== a.indexOf("mpegurl") ||
                (r.url && -1 !== r.url.indexOf(".m3u8"))) &&
              (i = "application/vnd.apple.mpegurl");
          var l = "application/vnd.apple.mpegurl" === i,
            d = {
              "Content-Type": i,
              "Accept-Ranges": o.headers["accept-ranges"] || "bytes",
              "Access-Control-Allow-Origin": "*",
              "Cache-Control": l
                ? "no-cache, no-store"
                : "private, max-age=120",
              Connection: "keep-alive",
            };
          if (
            (o.headers["content-length"] &&
              (d["Content-Length"] = o.headers["content-length"]),
            o.headers["content-range"] &&
              (d["Content-Range"] = o.headers["content-range"]),
            "HEAD" === e.method)
          )
            return (
              t.writeHead(o.statusCode || 200, d),
              t.end(),
              void o.resume()
            );
          if (l) {
            var h = [];
            return (
              o.on("data", function (e) {
                h.push(e);
              }),
              o.on("error", function () {
                p();
              }),
              void o.on("end", function () {
                var isFirst = !r.manifestCount;
                r.manifestCount = (r.manifestCount || 0) + 1;
                var rawManifest = Buffer.concat(h).toString("utf8");
                var e = rewriteHlsManifest(
                  rawManifest,
                  n,
                  r.url,
                  r.isLive && r.is247,
                  isFirst,
                  r.hlsState || r
                );
                if (isLiveManifest(r) && tokens[n] && 200 === o.statusCode)
                  tokens[n].lastManifest = { text: e, at: Date.now() };
                noteHls(
                  String(rawManifest || "").replace(/^\uFEFF/, "").split(/\r?\n/),
                  r.isLive && r.is247,
                  e
                );
                (delete d["Content-Length"],
                  delete d["Content-Range"],
                  (d["Content-Length"] = Buffer.byteLength(e)));
                try {
                  (t.writeHead(o.statusCode || 200, d), t.end(e));
                } catch (e) {
                  p();
                }
              })
            );
          }
          (t.writeHead(o.statusCode || 200, d),
            o.on("error", function () {
              p();
            }),
            o.pipe(t));
        });
        if (((u.upstream = c), c.socket))
          try {
            c.socket.setNoDelay(!0);
          } catch (e) {}
        (c.setTimeout(15e3, function () {
          /* Antes, un CDN con la IP filtrada se quedaba 25 s colgado y luego
             devolvía 504 sin probar nada más. Ahora el tiempo agotado entra
             en la misma cadena de rescate que un error de conexión. */
          (stats.timeouts++, (stats.lastError = "tiempo agotado"));
          if (retryUpstream) return retryUpstream(new Error("tiempo agotado"));
          try {
            c.abort();
          } catch (e) {}
          p();
        }),
          (retryUpstream = function (o) {
            (stats.errors++,
              (stats.lastError = String((o && (o.code || o.message)) || "error")),
              (stats.lastAt = Date.now()));
            noteLiveDown(
              r,
              { statusCode: 0, headers: {} },
              reqHost,
              sentAt,
              usedSkew,
              (o && (o.code || o.message)) || "error"
            );
            if (r && r.url) {
              var s = urlmod.parse(r.url).hostname,
                a = dnsx.cached(s);
              a &&
                a.ips &&
                a.ips.length > 1 &&
                (r.resolvedIp = dnsx.dial(s, a.ips));
            }
            if (
              !t.headersSent &&
              r &&
              !r._maskSni &&
              isCacheFlyHost(urlmod.parse(r.url || "").hostname, r.resolvedIp)
            )
              return (
                console.log(
                  "[proxy] upstream CacheFly falló (" +
                    (o && (o.code || o.message)) +
                    "), reintentando con SNI camuflado cachefly.net..."
                ),
                (r._maskSni = !0),
                (r.resolvedIp = ""),
                p(),
                forward(e, t, r, n, resignTried, backupTries, refreshTried)
              );
            if (
              !t.headersSent &&
              r &&
              !r._retriedProtocol &&
              /^https?:\/\//i.test(r.url || "")
            )
              return (
                (r._retriedProtocol = !0),
                (r._dnsRetry = !1),
                /^https:\/\//i.test(r.url)
                  ? (console.log(
                      "[proxy] upstream HTTPS falló (" +
                        (o && (o.code || o.message)) +
                        "), reintentando con HTTP compatible..."
                    ),
                    (r.url = r.url.replace(/^https:\/\//i, "http://")),
                    (r.resolvedIp = ""),
                    p(),
                    forward(e, t, r, n, resignTried, backupTries, refreshTried))
                  : (console.log(
                      "[proxy] upstream HTTP falló (" +
                        (o && (o.code || o.message)) +
                        "), reintentando con HTTPS por posible bloqueo DPI..."
                    ),
                    (r.url = r.url.replace(/^http:\/\//i, "https://")),
                    (r.resolvedIp = ""),
                    p(),
                    forward(e, t, r, n, resignTried, backupTries, refreshTried))
              );
            /* El DNS del operador puede devolver una IP envenenada que no
               conecta (bloqueo de anoche). Se descarta la caché y se vuelve a
               resolver, forzando DoH, una sola vez por petición. */
            if (
              !t.headersSent &&
              r &&
              !r._dnsRetry &&
              r.url &&
              /^https?:\/\//i.test(r.url)
            ) {
              var dh = urlmod.parse(r.url).hostname;
              if (dh && !dnsx.isIpv4(dh)) {
                return (
                  (r._dnsRetry = !0),
                  dnsx.clearCache(dh),
                  (r.resolvedIp = ""),
                  console.log(
                    "[proxy] upstream falló en " +
                      dh +
                      " (" +
                      (o && (o.code || o.message)) +
                      "), renovando DNS por DoH..."
                  ),
                  p(),
                  forward(e, t, r, n, resignTried, backupTries, refreshTried)
                );
              }
            }
            /* Solo los manifiestos rotan a los hosts de respaldo del portal.
               Los segmentos /hls/ nunca: esos hosts no sirven la ruta del
               segmento y el fallo transitorio quedaría pegado en hlsState.url. */
            if (
              !t.headersSent &&
              r &&
              !r.hlsState &&
              r.backupUrls &&
              r.backupUrls.length &&
              (backupTries || 0) < r.backupUrls.length
            ) {
              if (r.backupIndex >= r.backupUrls.length) r.backupIndex = 0;
              var i = r.backupUrls[r.backupIndex++],
                l = i && "string" == typeof i ? i : i && i.url;
              if (l)
                return (
                  console.log(
                    "[proxy] upstream falló (" +
                      (o && (o.code || o.message)) +
                      "), reintentando con CDN alternativa: " +
                      l
                  ),
                  (function () {
                    var subErr = {};
                    for (var ek in r)
                      Object.prototype.hasOwnProperty.call(r, ek) &&
                        (subErr[ek] = r[ek]);
                    subErr.url = l;
                    i && i.headers && (subErr.headers = i.headers);
                    subErr.resolvedIp = "";
                    subErr._retriedProtocol = !1;
                    subErr._maskSni = !1;
                    subErr._dnsRetry = !1;
                    p();
                    return forward(e, t, subErr, n, !1, (backupTries || 0) + 1, refreshTried);
                  })()
                );
            }
            if (t.headersSent)
              try {
                t.destroy();
              } catch (e) {}
            else if (!holdLiveManifest(e, t, r, n))
              try {
                (t.writeHead(502, {
                  "Content-Type": "text/plain",
                  "Access-Control-Allow-Origin": "*",
                }),
                  t.end("upstream error"));
              } catch (e) {}
            p();
          }),
          c.on("error", retryUpstream),
          c.end());
      }
      function p() {
        var e;
        if (
          (-1 !== (e = activeUpstreams.indexOf(u)) &&
            activeUpstreams.splice(e, 1),
          u.up)
        ) {
          try {
            u.up.unpipe();
          } catch (e) {}
          try {
            "function" == typeof u.up.destroy && u.up.destroy();
          } catch (e) {}
          try {
            u.up.socket && u.up.socket.destroy();
          } catch (e) {}
          u.up = null;
        }
        try {
          u.upstream && u.upstream.abort();
        } catch (e) {}
        try {
          u.upstream && u.upstream.socket && u.upstream.socket.destroy();
        } catch (e) {}
        ((u.upstream = null), (u.res = null), (u.req = null));
      }
    }));
}
/* Instrumentación de diagnóstico (solo lectura): apunta cada segmento que pide
   el reproductor con su estado, tamaño y latencia. No modifica la respuesta. */
function noteSegBegin(path, res) {
  var bw = 0;
  try {
    bw = (res && res.socket && res.socket.bytesWritten) || 0;
  } catch (e) {}
  var rec = {
    at: Date.now(),
    p: String(path || "").slice(-26),
    k: /\.m3u8(?:$|\?)/i.test(String(path || "")) ? "m3u8" : "ts",
    code: 0,
    len: 0,
    ms: 0,
    err: "",
  };
  stats.seg.push(rec);
  while (stats.seg.length > 12) stats.seg.shift();
  return {
    rec: rec,
    t0: rec.at,
    bw0: bw,
    /* Al terminar la respuesta Node suelta el socket: sin esta referencia los
       segmentos sin Content-Length salían como 0KB en el reporte. */
    sock: res && res.socket,
    res: res,
  };
}
function noteSegEnd(h, res, failed) {
  if (!h || !h.rec) return;
  h.rec.ms = Date.now() - h.t0;
  h.rec.code = (res && res.statusCode) || h.rec.code || 0;
  try {
    var cl = res && res.getHeader ? res.getHeader("content-length") : 0;
    h.rec.len = parseInt(cl, 10) || 0;
  } catch (e) {}
  if (!h.rec.len)
    try {
      var sock = (res && res.socket) || h.sock,
        bw = (sock && sock.bytesWritten) || 0;
      h.rec.len = bw > h.bw0 ? bw - h.bw0 : 0;
    } catch (e) {}
  h.rec.err = failed ? String(failed).slice(0, 24) : "";
}
function handler(e, t) {
  try {
    e.setTimeout(0);
  } catch (e) {}
  try {
    t.setTimeout(0);
  } catch (e) {}
  if ("OPTIONS" === e.method)
    return (
      t.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Range",
      }),
      void t.end()
    );
  if ("/media/abort" === e.url)
    return (
      killActiveStreams(),
      (activeToken = null),
      t.writeHead(200, {
        "Content-Type": "text/plain",
        "Access-Control-Allow-Origin": "*",
      }),
      void t.end("aborted")
    );
  /* v3.1.115 — Carátulas por el proxy local (DoH). El DNS nativo del operador
     devuelve NXDOMAIN o respuestas envenenadas para los hosts de imágenes del
     portal; este camino resuelve igual que el vídeo y NO toca el registro de
     tokens ni la lista de streams activos, así que nunca corta la reproducción. */
  var imgRoute = /^\/img\/([A-Za-z0-9_-]+)$/.exec((e.url || "").split("?")[0]);
  if (imgRoute) return void serveImage(e, t, imgRoute[1]);
  var r = /^\/sub\/([a-f0-9]{24})\.srt$/.exec(e.url || "");
  if (r) {
    var n = subtitleTokens[r[1]];
    return n
      ? void sendSubtitle(e, t, n)      : (t.writeHead(410, {
          "Content-Type": "text/plain",
          "Access-Control-Allow-Origin": "*",
        }),
        void t.end("expired"));
  }
  var o = /^\/hls\/([a-f0-9]{24})\/([A-Za-z0-9_-]+)$/.exec(
    (e.url || "").split("?")[0]
  );
  if (o) {
    var s = tokens[o[1]];
    if (!s)
      return (
        t.writeHead(410, {
          "Content-Type": "text/plain",
          "Access-Control-Allow-Origin": "*",
        }),
        void t.end("expired")
      );
    var a = fromBase64Url(o[2]);
    if (!/^https?:\/\//i.test(a))
      return (
        t.writeHead(400, {
          "Content-Type": "text/plain",
          "Access-Control-Allow-Origin": "*",
        }),
        void t.end("invalid hls child")
      );
    var childHost = urlmod.parse(a).hostname,
      pinnedIp = "";
    s.childIps || (s.childIps = {});
    if (s.childIps[childHost]) {
      pinnedIp = s.childIps[childHost];
    } else {
      var cd = dnsx.cached(childHost);
      if (cd && cd.ips && cd.ips.length) {
        pinnedIp = cd.ips[0];
        s.childIps[childHost] = pinnedIp;
      }
    }
    var segH = noteSegBegin(a, t);
    t.on("finish", function () {
      noteSegEnd(segH, t, "");
    });
    t.on("close", function () {
      if (!t.writableFinished) noteSegEnd(segH, t, "cortado");
    });
    return void forward(
      e,
      t,
      {
        url: a,
        headers: s.headers,
        duration: 0,
        resolvedIp: pinnedIp,
        isLive: s.isLive,
        is247: s.is247,
        hlsState: s,
        sign: s.sign || null,
      },
      o[1]
    );
  }
  var i = /^\/media\/([a-f0-9]{24})(?:\/([^\?#]*))?(?:[?#].*)?$/.exec(
    e.url || ""
  );
  if (!i)
    return (
      t.writeHead(404, {
        "Content-Type": "text/plain",
        "Access-Control-Allow-Origin": "*",
      }),
      void t.end("not found")
    );
  var l = i[1],
    u = i[2] || "",
    c = tokens[l];
  if (!c)
    return (
      t.writeHead(410, {
        "Content-Type": "text/plain",
        "Access-Control-Allow-Origin": "*",
      }),
      void t.end("expired")
    );
  -1 !== c.url.indexOf(".m3u8") || -1 === u.indexOf(".m3u8")
    ? forward(e, t, c, l)
    : sendVirtualHls(e, t, l, c);
}
function start(e) {
  if (server && port) return e(null, port);
  (((server = http.createServer(handler)).timeout = 0),
    "function" == typeof server.setTimeout && server.setTimeout(0),
    server.on("error", function (t) {
      e(t);
    }),
    server.listen(0, "127.0.0.1", function () {
      ((port = server.address().port), e(null, port));
    }));
}
function baseUrl() {
  return port ? "http://127.0.0.1:" + port : "";
}
module.exports = {
  start: start,
  add: add,
  addSubtitle: addSubtitle,
  base64Url: base64Url,
  baseUrl: baseUrl,
  port: function () {
    return port;
  },
  killActiveStreams: killActiveStreams,
  stats: function () {
    return {
      reqs: stats.reqs,
      errors: stats.errors,
      timeouts: stats.timeouts,
      badStatus: stats.badStatus,
      re409: stats.re409,
      lastError: stats.lastError,
      lastStatus: stats.lastStatus,
      lastAt: stats.lastAt,
      hls: stats.hls.slice(),
      seg: stats.seg.slice(),
      auth: stats.auth.slice(),
      live: stats.live,
    };
  },
};
