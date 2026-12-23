"use strict";
var http = require("http"),
  fs = require("fs"),
  crypto = require("crypto"),
  urlmod = require("url"),
  spawn = require("child_process").spawn,
  dnsx = require("./dnsx"),
  tsSeek = require("./ts-seek"),
  FFMPEG_SRC = __dirname + "/ffmpeg",
  FFMPEG = FFMPEG_SRC,
  FFMPEG_TMP = "/tmp/xuper-ffmpeg",
  HOST = "127.0.0.1",
  PORT = 8787,
  execState = "pending",
  execError = "",
  sessions = {},
  current = null,
  /* Tiempo máximo total para que algún plan de ffmpeg empiece a emitir. Un
     presupuesto largo se traducía en "Conectando" de casi dos minutos antes de
     que la app volviera a Modo Normal: ahora el peor caso queda acotado y el
     espectador ve vídeo (Normal) en segundos. */
  START_BUDGET_MS = 28e3,
  /* Limite para ubicar el minuto antes de lanzar ffmpeg; pasado ese tiempo se
     usa la busqueda propia de ffmpeg. */
  LOCATE_BUDGET_MS = 6e3,
  MEASURE_BUDGET_MS = 6000,
  startDeadline = 0,
  /* Últimas líneas del relay (solo diagnóstico). Se muestran en
     Diagnóstico → Modo Fluido para saber por qué no arrancó el vídeo. */
  relayLog = [];
function log() {
  var e = Array.prototype.slice.call(arguments),
    line = e.join(" ");
  (relayLog.push(line),
    relayLog.length > 40 && relayLog.shift(),
    (function () {
      try {
        fs.appendFileSync("/tmp/xuper-relay.log", line + "\n");
      } catch (e) {}
    })());
  console.log.apply(console, ["[relay]"].concat(e));
}
/* Una línea de diagnóstico nunca debe llevar enlaces ni tokens a la pantalla
   de la TV: se recorta la URL y se limita el largo. */
function safeLine(t) {
  return String(t || "")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/[A-Za-z0-9+/=_-]{28,}/g, "[token]")
    .slice(0, 150);
}
function setExecState(e, t) {
  ((execState = e),
    log(
      "ffmpeg " +
        e +
        ((execError = t || "") ? ": " + execError : "") +
        " (" +
        FFMPEG +
        ")"
    ));
}
function verifyExecutable(e, t) {
  var r,
    o = !1;
  function n(e, r) {
    o || ((o = !0), t(e, r));
  }
  try {
    r = spawn(e, ["-version"], { stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    return n(!1, e.code || e.message);
  }
  var a = setTimeout(function () {
    try {
      r.kill("SIGKILL");
    } catch (e) {}
    n(!1, "timeout");
  }, 5e3);
  (r.stdout.on("data", function () {}),
    r.on("error", function (e) {
      (clearTimeout(a), n(!1, e.code || e.message));
    }),
    r.on("close", function (e) {
      (clearTimeout(a), n(0 === e, 0 === e ? "" : "exit " + e));
    }));
}
function copyExecutable(e) {
  /* Copia asíncrona (streams): un copyFileSync de 31 MB bloquea el event loop
     del servicio en TVs de 1 GB y hace que la primera reproducción expire. */
  var t = !1;
  function done(r) {
    t || ((t = !0), e(r || ""));
  }
  var r, o;
  try {
    ((r = fs.createReadStream(FFMPEG_SRC)),
      (o = fs.createWriteStream(FFMPEG_TMP)));
  } catch (n) {
    return done(n.message);
  }
  (r.on("error", function (e) {
    try {
      o.destroy();
    } catch (e) {}
    done(e.message);
  }),
    o.on("error", function (e) {
      try {
        r.destroy();
      } catch (e) {}
      done(e.message);
    }),
    o.on("finish", function () {
      try {
        (fs.chmodSync(FFMPEG_TMP, parseInt("755", 8)), done(""));
      } catch (e) {
        done(e.message);
      }
    }),
    r.pipe(o));
}
function useTmpExecutable(e) {
  /* Si ya copiamos ffmpeg a /tmp en un arranque anterior, reutilizarlo evita
     volver a copiar 31 MB en cada inicio del servicio. */
  verifyExecutable(FFMPEG_TMP, function (t) {
    return t
      ? ((FFMPEG = FFMPEG_TMP), setExecState("ok", "tmp"), e(!0, ""))
      : copyExecutable(function (t) {
          if (t) return (setExecState("noexec", t), e(!1, execError));
          verifyExecutable(FFMPEG_TMP, function (t, r) {
            return t
              ? ((FFMPEG = FFMPEG_TMP), setExecState("ok", "tmp"), e(!0, ""))
              : (setExecState("noexec", r || t || "no ejecutable"),
                e(!1, execError));
          });
        });
  });
}
function ensureFromAppDir(e) {
  verifyExecutable(FFMPEG_SRC, function (t) {
    if (t)
      return ((FFMPEG = FFMPEG_SRC), setExecState("ok", ""), e(!0, ""));
    try {
      fs.chmodSync(FFMPEG_SRC, parseInt("755", 8));
    } catch (e) {}
    verifyExecutable(FFMPEG_SRC, function (t) {
      return t
        ? ((FFMPEG = FFMPEG_SRC), setExecState("ok", ""), e(!0, ""))
        : useTmpExecutable(e);
    });
  });
}
function ensureExecutable(e, t) {
  e = e || function () {};
  if ("ok" === execState) return e(!0, "");
  if (t || "pending" === execState) {
    /* Si /tmp ya tiene la copia de un arranque anterior, se prueba primero:
       en TVs cuyo directorio de aplicaciones está montado sin permiso de
       ejecución se ahorran dos verificaciones de 5 s antes de llegar aquí. */
    var tmpExists = !1;
    try {
      tmpExists = !!fs.statSync(FFMPEG_TMP).size;
    } catch (n) {}
    if (tmpExists)
      return void verifyExecutable(FFMPEG_TMP, function (t) {
        return t
          ? ((FFMPEG = FFMPEG_TMP), setExecState("ok", "tmp"), e(!0, ""))
          : ensureFromAppDir(e);
      });
    return void ensureFromAppDir(e);
  }
  return e(!1, execError);
}
function stopCurrent() {
  if (current) {
    try {
      current.ff.kill("SIGKILL");
    } catch (e) {}
    current = null;
  }
}
function splitHeaders(e) {
  var t = null,
    r = [];
  return (
    Object.keys(e || {}).forEach(function (o) {
      "user-agent" === o.toLowerCase()
        ? (t = e[o])
        : r.push(o + ": " + e[o] + "\r\n");
    }),
    { ua: t, rest: r.join("") }
  );
}
function register(e, t) {
  t = t || {};
  var r = crypto.randomBytes(8).toString("hex"),
    o = "ts" === t.container ? "ts" : "mp4";
  return (
    (sessions[r] = {
      url: e.url,
      headers: e.headers || {},
      proxyUrl: t.proxyUrl || "",
      duration: Number(e.duration) || 0,
      seekCache: {},
      audio: t.audio || 0,
      hevc: !!t.hevc,
      container: o,
    }),
    "http://" +
      HOST +
      ":" +
      PORT +
      ("ts" === o ? "/t/" : "/s/") +
      r +
      ("ts" === o ? ".ts" : ".mp4")
  );
}
function audioMap(e, t) {
  return "0:a:" + Math.max(0, Number(e) || 0) + (t ? "?" : "");
}
function buildArgs(e, t, r, o, n) {
  var a = "ts" === n,
    s = !(!(o = o || {}).viaProxy || !e.proxyUrl),
    c = s ? e.proxyUrl : e.url,
    i = s ? { ua: null, rest: "" } : splitHeaders(e.headers),
    u = [
      "-hide_banner",
      "-loglevel",
      /* Los cuadros previos al primer cuadro clave generan avisos sin valor. */
      o.at && o.at.deep ? "fatal" : "warning",
      "-nostdin",
      /* Sondear 1 MB retrasaba el primer fragmento varios segundos en un CDN
         lento: el espectador veía "Conectando" y el relay se rendía. Con
         ~384 KB basta para detectar vídeo/audio de una señal ya conocida. */
      "-probesize",
      o.at && o.at.deep ? "24M" : "1024K",
      "-analyzeduration",
      o.at && o.at.deep ? "15000000" : "1000000",
    ];
  return (
    /^https?:\/\//i.test(c) &&
      (u.push("-rw_timeout", "15000000"),
      /* Un CDN que corta la conexión a mitad de película no debe terminar la
         reproducción: se reintenta la lectura. */
      s || u.push("-reconnect", "1", "-reconnect_streamed", "1",
        "-reconnect_delay_max", "4", "-reconnect_at_eof", "0"),
      /^https:/i.test(c) && u.push("-tls_verify", "0"),
      i.ua && u.push("-user_agent", i.ua),
      i.rest && u.push("-headers", i.rest)),
    /* Con el byte ya ubicado ffmpeg abre una sola conexion. El -ss de salida
       recorta hasta el segundo exacto para no desfasar los subtitulos. */
    o.at
      ? u.push("-seekable", "0", "-offset", String(o.at.offset))
      : t > 0 && u.push("-ss", String(t)),
    u.push("-i", c, "-map", "0:v:0"),
    o.at && o.at.skip > 0 && u.push("-ss", String(o.at.skip)),
    o.aac
      ? u.push(
          "-map",
          audioMap(r, !0),
          "-c:v",
          "copy",
          "-af",
          "aresample=async=1",
          "-c:a",
          "aac",
          "-ac",
          "2",
          "-b:a",
          "160k",
          "-ar",
          "48000",
          "-avoid_negative_ts",
          "make_zero"
        )
      : (u.push("-map", audioMap(r, !r), "-c", "copy"),
        a || !1 === o.bsf || u.push("-bsf:a", "aac_adtstoasc"),
        a || u.push("-avoid_negative_ts", "make_zero")),
    e.hevc && !a && u.push("-tag:v", "hvc1"),
    /* Entrega cada paquete al instante: el <video> recibe el primer fragmento
       antes y el tiempo de arranque tras un seek se reduce. */
    u.push("-flush_packets", "1"),
    a
      ? u.push("-mpegts_flags", "+resend_headers", "-f", "mpegts", "pipe:1")
      : u.push(
          "-movflags",
          "frag_keyframe+empty_moov+default_base_moof",
          "-f",
          "mp4",
          "pipe:1"
        ),
    u
  );
}
/* Ubica el byte del minuto pedido, solo en el primer plan y via proxy. Llama
   siempre a next(), salvo que el espectador ya haya pedido otra cosa. */
function locateStart(session, plan, first, start, res, next) {
  if (!first || !(start > 0) || !plan.viaProxy || !session.proxyUrl)
    return next(null);
  var began = Date.now(),
    job = { ff: null },
    cancel = tsSeek.locateUrl(
      session.proxyUrl,
      start,
      session.duration,
      session.seekCache,
      LOCATE_BUDGET_MS,
      function (err, at) {
        res.removeListener("close", stop);
        current === job && (current = null);
        log(
          err
            ? "minuto no ubicado (" + err.message + "); busca ffmpeg"
            : "minuto ubicado en " + (Date.now() - began) + " ms con " + at.reads + " lecturas"
        );
        next(err ? null : at);
      }
    ),
    stop = function () {
      cancel();
      res.removeListener("close", stop);
      if (res.finished) return;
      try {
        res.writeHead(502, { "Access-Control-Allow-Origin": "*" });
        res.end();
      } catch (e) {}
    };
  job.ff = { kill: stop };
  current = job;
  res.on("close", stop);
}
/* GET /d/<token>: duracion real en segundos, o 0 si no se pudo saber. No toca
   el ffmpeg en curso. */
function sendDuration(session, res) {
  var send = function () {
    try {
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(JSON.stringify({ duration: session.realDuration || 0 }));
    } catch (e) {}
  };
  if (session.realDuration || !session.proxyUrl) return send();
  tsSeek.measureUrl(
    session.proxyUrl,
    session.seekCache,
    MEASURE_BUDGET_MS,
    function (err, length) {
      var listed = session.duration;
      /* Un archivo con saltos de reloj daria un valor absurdo. */
      if (!err && listed > 60 && (length < listed / 2 || length > listed * 2))
        err = new Error("no coincide con el portal");
      err || (session.realDuration = session.duration = Math.floor(length));
      log(
        err
          ? "duracion no medida (" + err.message + ")"
          : "duracion medida: " + session.realDuration + " s"
      );
      send();
    }
  );
}
function resolveForFfmpeg(e, t) {
  var r = urlmod.parse(e.url || "");
  if (
    !/^https?:$/i.test(r.protocol || "") ||
    !r.hostname ||
    /^\d+\.\d+\.\d+\.\d+$/.test(r.hostname)
  )
    return t(e);
  dnsx.resolve(r.hostname, function (o, n) {
    var a,
      s = (n && n.ips && n.ips[0]) || "";
    if (!o && s) {
      var c = {};
      return (
        Object.keys(e.headers || {}).forEach(function (t) {
          "host" !== t.toLowerCase() && (c[t] = e.headers[t]);
        }),
        (c.Host = r.host),
        (r.hostname = s),
        (r.host = s + (r.port ? ":" + r.port : "")),
        (r.href = null),
        log(
          "CDN resuelto por DoH (" +
            (n && n.source) +
            ") para ffmpeg: " +
            r.hostname +
            " -> " +
            s
        ),
        t({ url: urlmod.format(r), headers: c, audio: e.audio, hevc: e.hevc })
      );
    }
    log(
      "DoH no devolvio IP para " +
        r.hostname +
        " (" +
        (o && o.message) +
        "), probando DNS nativo..."
    );
    try {
      a = spawn("/usr/bin/getent", ["ahostsv4", r.hostname]);
    } catch (r) {
      return t(e);
    }
    var i = "";
    (a.stdout.on("data", function (e) {
      i += String(e);
    }),
      a.on("error", function () {
        t(e);
      }),
      a.on("close", function () {
        var o = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/.exec(i);
        if (!o)
          return (log("DNS nativo no devolvio IPv4; se usa hostname"), t(e));
        var n = {};
        (Object.keys(e.headers || {}).forEach(function (t) {
          "host" !== t.toLowerCase() && (n[t] = e.headers[t]);
        }),
          (n.Host = r.host),
          (r.hostname = o[1]),
          (r.host = o[1] + (r.port ? ":" + r.port : "")),
          (r.href = null),
          log("CDN resuelto por webOS para ffmpeg"),
          t({
            url: urlmod.format(r),
            headers: n,
            audio: e.audio,
            hevc: e.hevc,
          }));
      }));
  });
}
setTimeout(function () {
  ensureExecutable(function () {});
}, 4e3);
var server = http.createServer(function (e, t) {
  var r = urlmod.parse(e.url, !0);
  if ("OPTIONS" === e.method)
    return (
      t.writeHead(200, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "*",
      }),
      t.end()
    );
  if ("/abort" === r.pathname || "/media/abort" === r.pathname)
    return (
      stopCurrent(),
      t.writeHead(200, {
        "Content-Type": "text/plain",
        "Access-Control-Allow-Origin": "*",
      }),
      t.end("aborted")
    );
  var asked = /^\/d\/([0-9a-f]+)$/.exec(r.pathname || "");
  if (asked && sessions[asked[1]]) return sendDuration(sessions[asked[1]], t);
  var o = /^\/(s|t)\/([0-9a-f]+)\.(mp4|ts)$/.exec(r.pathname || ""),
    n = o && sessions[o[2]];
  if (!n)
    return (t.writeHead(404, { "Access-Control-Allow-Origin": "*" }), t.end());
  var a = "ts" === n.container ? "ts" : "mp4",
    s = "ts" === a ? "video/mp2t" : "video/mp4";
  if ("HEAD" === e.method)
    return (
      t.writeHead(200, {
        "Content-Type": s,
        "Accept-Ranges": "none",
        "Access-Control-Allow-Origin": "*",
      }),
      t.end()
    );
  var c = Math.max(0, Number(r.query.start) || 0),
    i = Number(null != r.query.a ? r.query.a : n.audio) || 0,
    u = "1" === String(r.query.aac || ""),
    l = [];
  /* Orden de planes pensado para un CDN lento: primero el camino que se midió
     funcionando (proxy + remultiplexado con aac_adtstoasc), y solo después los
     rescates. En MP4 se omite la variante sin bsf porque el muxer rechaza el
     AAC en ADTS ("Malformed AAC bitstream"): ese plan quemaba 15 s de espera
     para fallar siempre. Para TS (compatibilidad) se mantiene la lista corta. */
  function f(e) {
    n.proxyUrl &&
      l.push({ audio: e.audio, aac: e.aac, bsf: e.bsf, viaProxy: !0 }),
      l.push({ audio: e.audio, aac: e.aac, bsf: e.bsf, viaProxy: !1 });
  }
  /* Modo Fluido transcodifica solo el audio a AAC estereo (aresample=async=1)
     manteniendo el video en copy: evita pantallas sin audio (AC3/EAC3/DTS)
     y corrige la deriva de PTS en peliculas largas. Si fallara, cae a copia. */
  (u
    ? f({ audio: i, aac: !0, bsf: !1 })
    : (f({ audio: i, aac: !0, bsf: !1 }),
      f({ audio: i, aac: !1, bsf: !0 })),
    stopCurrent(),
    (startDeadline = Date.now() + START_BUDGET_MS),
    (function e(r) {
      var o = l[r];
      if (!o || Date.now() >= startDeadline)
        return (
          log("ningún plan de ffmpeg arrancó dentro del tiempo; se entrega Normal"),
          t.finished ||
            (t.writeHead(502, { "Access-Control-Allow-Origin": "*" }), t.end())
        );
      ensureExecutable(function (i, u) {
        if (i)
          locateStart(n, o, 0 === r, c, t, function (at) {
          o.at = at;
          resolveForFfmpeg(
            o.viaProxy && n.proxyUrl
              ? { url: n.proxyUrl, headers: {}, audio: n.audio, hevc: n.hevc }
              : n,
            function (n) {
              if (!t.finished) {
                var i = spawn(FFMPEG, buildArgs(n, c, o.audio, o, a), {
                  stdio: ["ignore", "pipe", "pipe"],
                });
                current = { ff: i };
                var startedAt = Date.now(),
                  u = !1,
                  f = !1,
                  planTxt =
                    "plan " +
                    (r + 1) +
                    "/" +
                    l.length +
                    " (" +
                    (o.viaProxy ? "proxy" : "directo") +
                    (o.audio ? " a=" + o.audio : "") +
                    (o.aac ? " AAC" : " copia") +
                    (o.bsf ? " bsf" : "") +
                    ")";
                log(
                  "ffmpeg " + planTxt + (c > 0 ? " desde " + c + "s" : "")
                );
                var planCap = r === 0 ? 18e3 : 10e3,
                  planWait = Math.max(4e3, Math.min(planCap, startDeadline - Date.now()));
                var p = setTimeout(function () {
                  if (!u && current && current.ff === i) {
                    (log(
                      "ffmpeg no emitió en " +
                        Math.round(planWait / 1000) +
                        " s con " +
                        planTxt +
                        "; probando el siguiente"
                    ),
                      (function () {
                        try {
                          i.kill("SIGKILL");
                        } catch (e) {}
                      })());
                  }
                }, planWait);
                (i.on("error", function (e) {
                  (clearTimeout(p),
                    log("no se pudo lanzar ffmpeg:", e.message),
                    u ||
                      (t.writeHead(500, { "Access-Control-Allow-Origin": "*" }),
                      (u = !0)),
                    t.end());
                }),
                  i.stderr.on("data", function (e) {
                    log("ffmpeg:", String(e).trim());
                  }),
                  i.stdout.on("data", function (e) {
                    (u ||
                      (clearTimeout(p),
                      log("ffmpeg primer fragmento en", Date.now() - startedAt, "ms"),
                      t.writeHead(200, {
                        "Content-Type": s,
                        "Accept-Ranges": "none",
                        "Cache-Control": "no-cache",
                        Connection: "close",
                        "Access-Control-Allow-Origin": "*",
                      }),
                      (u = !0)),
                      t.write(e) ||
                        (i.stdout.pause(),
                        t.once("drain", function () {
                          i.stdout.resume();
                        })));
                  }),
                  i.on("close", function (o) {
                    if (
                      (clearTimeout(p),
                      current && current.ff === i && (current = null),
                      !u && !f && r + 1 < l.length && !t.finished)
                    )
                      return (
                        (f = !0),
                        log(
                          "ffmpeg no emitió con el plan " +
                            (r + 1) +
                            "/" +
                            l.length +
                            " (código " +
                            o +
                            "); reintentando audio=" +
                            l[r + 1].audio +
                            (l[r + 1].aac ? " AAC" : "")
                        ),
                        e(r + 1)
                      );
                    u ||
                      t.finished ||
                      (t.writeHead(502, { "Access-Control-Allow-Origin": "*" }),
                      (u = !0));
                    try {
                      t.end();
                    } catch (e) {}
                    o && log("ffmpeg termino con codigo", o);
                  }),
                  t.on("close", function () {
                    try {
                      i.kill("SIGKILL");
                    } catch (e) {}
                  }));
              }
            }
          );
          });
        else if (
          (log("no se puede ejecutar ffmpeg en esta TV:", u), !t.finished)
        )
          try {
            (t.writeHead(503, {
              "Content-Type": "text/plain",
              "Access-Control-Allow-Origin": "*",
            }),
              t.end("ffmpeg no ejecutable: " + u));
          } catch (e) {}
      });
    })(0));
});
(server.on("error", function (e) {
  log("error del servidor:", e.message);
}),
  server.listen(PORT, HOST, function () {
    log("escuchando en", HOST + ":" + PORT);
  }),
  (module.exports = {
    register: register,
    stop: stopCurrent,
    available: function () {
      if ("ok" === execState) return !0;
      if ("noexec" === execState || "missing" === execState) return !1;
      /* Estado "pending": el autotest diferido todavía está verificando o
         copiando ffmpeg a /tmp (en TVs de 2016 eso puede tardar más que el
         tiempo que el espectador tarda en dar play). Rechazar Modo Fluido aquí
         lo mandaba a Normal al instante; el handler HTTP ya espera a que la
         verificación termine antes de lanzar ffmpeg. */
      return !0;
    },
    state: function () {
      var out = [],
        i;
      for (i = Math.max(0, relayLog.length - 14); i < relayLog.length; i++)
        out.push(safeLine(relayLog[i]));
      return {
        state: execState,
        error: execError,
        path: FFMPEG,
        tmp: FFMPEG_TMP,
        running: !!current,
        log: out,
      };
    },
    selfTest: function (e) {
      ensureExecutable(e, !0);
    },
    path: function () {
      return FFMPEG;
    },
    port: function () {
      return PORT;
    },
  }));
