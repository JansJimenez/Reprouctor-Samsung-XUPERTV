"use strict";
/* Relay FFmpeg para Windows (servidor auxiliar LAN para Samsung Tizen).
 * Reutiliza la lógica de remuxing fMP4/TS y búsqueda rápida por rango de bytes
 * (ts-seek.js) del proyecto original, usando el binario ffmpeg.exe de Windows.
 */
var http = require("http"),
  fs = require("fs"),
  os = require("os"),
  path = require("path"),
  crypto = require("crypto"),
  urlmod = require("url"),
  cp = require("child_process"),
  spawn = cp.spawn,
  WEBOS_SVC_DIR = path.resolve(
    __dirname,
    "..",
    "webos",
    "services",
    "com.webosflux.xuptertv.fidelity.service"
  ),
  tsSeek = require(path.join(WEBOS_SVC_DIR, "ts-seek.js")),
  HOST = "127.0.0.1",
  PORT = 8787,
  FFMPEG = "",
  execState = "pending",
  execError = "",
  sessions = {},
  current = null,
  START_BUDGET_MS = 28000,
  LOCATE_BUDGET_MS = 6000,
  MEASURE_BUDGET_MS = 6000,
  relayLog = [],
  server = null,
  LOG_FILE = path.join(os.tmpdir(), "xupertv-tizen-relay.log");

function log() {
  var args = Array.prototype.slice.call(arguments),
    line = new Date().toISOString().slice(11, 19) + " " + args.join(" ");
  relayLog.push(line);
  if (relayLog.length > 50) relayLog.shift();
  try {
    fs.appendFileSync(LOG_FILE, line + "\n");
  } catch (e) {}
  console.log("[tizen-relay]", args.join(" "));
}

function safeLine(t) {
  return String(t || "")
    .replace(/https?:\/\/\S+/gi, "[url]")
    .replace(/[A-Za-z0-9+/=_-]{28,}/g, "[token]")
    .slice(0, 150);
}

function detectWindowsFfmpeg(configuredPath) {
  var candidates = [];
  if (configuredPath) candidates.push(configuredPath);
  if (process.env.FFMPEG_PATH) candidates.push(process.env.FFMPEG_PATH);
  candidates.push("ffmpeg.exe", "ffmpeg");

  if (process.platform === "win32") {
    try {
      var res = cp.spawnSync("where.exe", ["ffmpeg"], { encoding: "utf8", timeout: 3000 });
      if (res && res.status === 0 && res.stdout) {
        res.stdout.split(/\r?\n/).forEach(function (l) {
          l = l.trim();
          if (l) candidates.unshift(l);
        });
      }
    } catch (e) {}
    var localApp = process.env.LOCALAPPDATA || "";
    if (localApp) {
      var wingetDir = path.join(localApp, "Microsoft", "WinGet", "Packages");
      try {
        if (fs.existsSync(wingetDir)) {
          fs.readdirSync(wingetDir).forEach(function (entry) {
            if (/ffmpeg/i.test(entry)) {
              var base = path.join(wingetDir, entry);
              try {
                fs.readdirSync(base).forEach(function (sub) {
                  var bin = path.join(base, sub, "bin", "ffmpeg.exe");
                  if (fs.existsSync(bin)) candidates.push(bin);
                });
              } catch (e) {}
            }
          });
        }
      } catch (e) {}
    }
    candidates.push("C:\\ffmpeg\\bin\\ffmpeg.exe");
  }

  for (var i = 0; i < candidates.length; i++) {
    var c = candidates[i];
    try {
      var check = cp.spawnSync(c, ["-version"], {
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 4000,
      });
      if (check && check.status === 0) {
        FFMPEG = c;
        execState = "ok";
        execError = "";
        log("FFmpeg detectado:", c);
        return true;
      }
    } catch (e) {}
  }

  execState = "noexec";
  execError = "ffmpeg no encontrado en el sistema";
  log("FFmpeg no disponible:", execError);
  return false;
}

function stopCurrent() {
  if (current) {
    try {
      current.ff && current.ff.kill && current.ff.kill("SIGKILL");
    } catch (e) {}
    current = null;
  }
}

function splitHeaders(h) {
  var ua = null,
    rest = [];
  Object.keys(h || {}).forEach(function (k) {
    if ("user-agent" === k.toLowerCase()) ua = h[k];
    else rest.push(k + ": " + h[k] + "\r\n");
  });
  return { ua: ua, rest: rest.join("") };
}

function register(stream, opts) {
  opts = opts || {};
  var token = crypto.randomBytes(8).toString("hex"),
    container = "ts" === opts.container ? "ts" : "mp4";
  sessions[token] = {
    url: stream.url,
    headers: stream.headers || {},
    proxyUrl: opts.proxyUrl || "",
    duration: Number(stream.duration) || 0,
    seekCache: {},
    audio: opts.audio || 0,
    hevc: !!opts.hevc,
    container: container,
    realDuration: 0,
  };
  return (
    "http://" +
    HOST +
    ":" +
    PORT +
    ("ts" === container ? "/t/" : "/s/") +
    token +
    ("ts" === container ? ".ts" : ".mp4")
  );
}

function audioMap(idx, optional) {
  return "0:a:" + Math.max(0, Number(idx) || 0) + (optional ? "?" : "");
}

function buildArgs(session, startSec, audioIdx, opts, container) {
  opts = opts || {};
  var isTs = "ts" === container,
    viaProxy = !!(opts.viaProxy && session.proxyUrl),
    inputUrl = viaProxy ? session.proxyUrl : session.url,
    hdrs = viaProxy ? { ua: null, rest: "" } : splitHeaders(session.headers),
    args = [
      "-hide_banner",
      "-loglevel",
      opts.at && opts.at.deep ? "fatal" : "warning",
      "-nostdin",
      "-probesize",
      opts.at && opts.at.deep ? "24M" : "1024K",
      "-analyzeduration",
      opts.at && opts.at.deep ? "15000000" : "1000000",
    ];

  if (/^https?:\/\//i.test(inputUrl)) {
    args.push("-rw_timeout", "15000000");
    if (!viaProxy) {
      args.push(
        "-reconnect",
        "1",
        "-reconnect_streamed",
        "1",
        "-reconnect_delay_max",
        "4",
        "-reconnect_at_eof",
        "0"
      );
    }
    if (/^https:/i.test(inputUrl)) args.push("-tls_verify", "0");
    if (hdrs.ua) args.push("-user_agent", hdrs.ua);
    if (hdrs.rest) args.push("-headers", hdrs.rest);
  }

  if (opts.at) {
    args.push("-seekable", "0", "-offset", String(opts.at.offset));
  } else if (startSec > 0) {
    args.push("-ss", String(startSec));
  }

  args.push("-i", inputUrl, "-map", "0:v:0");
  if (opts.at && opts.at.skip > 0) args.push("-ss", String(opts.at.skip));

  if (opts.h264) {
    args.push(
      "-map",
      audioMap(audioIdx, true),
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-crf",
      "23",
      "-pix_fmt",
      "yuv420p",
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
    );
  } else if (opts.aac) {
    args.push(
      "-map",
      audioMap(audioIdx, true),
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
    );
  } else {
    args.push("-map", audioMap(audioIdx, !audioIdx), "-c", "copy");
    if (!isTs && opts.bsf !== false) args.push("-bsf:a", "aac_adtstoasc");
    if (!isTs) args.push("-avoid_negative_ts", "make_zero");
  }

  if (session.hevc && !isTs && !opts.h264) args.push("-tag:v", "hvc1");
  args.push("-flush_packets", "1");

  if (isTs) {
    args.push("-mpegts_flags", "+resend_headers", "-f", "mpegts", "pipe:1");
  } else {
    args.push(
      "-movflags",
      "frag_keyframe+empty_moov+default_base_moof",
      "-f",
      "mp4",
      "pipe:1"
    );
  }
  return args;
}

function sendDuration(session, res) {
  var finish = function () {
    try {
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(JSON.stringify({ duration: session.realDuration || 0 }));
    } catch (e) {}
  };
  if (session.realDuration || !session.proxyUrl) return finish();
  tsSeek.measureUrl(session.proxyUrl, session.seekCache, MEASURE_BUDGET_MS, function (err, len) {
    if (!err && len > 0) session.realDuration = Math.round(len);
    finish();
  });
}

function streamWithPlans(session, req, res, container, startSec, audioIdx, wantAac, wantH264) {
  var plans = [];
  if (session.proxyUrl) {
    plans.push({ viaProxy: true, aac: wantAac, h264: wantH264, bsf: true });
    if (!wantAac && !wantH264) plans.push({ viaProxy: true, aac: true, h264: false, bsf: false });
  }
  plans.push({ viaProxy: false, aac: wantAac, h264: wantH264, bsf: true });

  var deadline = Date.now() + START_BUDGET_MS;
  var closed = false;
  req.on("close", function () {
    closed = true;
    stopCurrent();
  });

  function tryPlan(idx) {
    if (closed || res.finished) return;
    if (idx >= plans.length || Date.now() > deadline) {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "text/plain", "Access-Control-Allow-Origin": "*" });
      }
      return res.end("relay failed");
    }

    var plan = plans[idx];
    var runFf = function (at) {
      if (closed || res.finished) return;
      stopCurrent();
      plan.at = at || null;
      var args = buildArgs(session, startSec, audioIdx, plan, container);
      var ff;
      try {
        ff = spawn(FFMPEG, args, { stdio: ["ignore", "pipe", "pipe"] });
      } catch (e) {
        log("spawn error:", e.message);
        return tryPlan(idx + 1);
      }

      var job = { ff: ff };
      current = job;
      var emitted = false;
      var errBuf = "";
      var startTimer = setTimeout(function () {
        if (!emitted) {
          log("timeout esperando datos de ffmpeg (plan " + idx + ")");
          try { ff.kill("SIGKILL"); } catch (e) {}
        }
      }, Math.max(4000, deadline - Date.now()));

      ff.stderr.on("data", function (chunk) {
        errBuf += chunk.toString("utf8");
        if (errBuf.length > 2000) errBuf = errBuf.slice(-2000);
      });

      ff.stdout.on("data", function (chunk) {
        if (!emitted) {
          emitted = true;
          clearTimeout(startTimer);
          if (!res.headersSent) {
            res.writeHead(200, {
              "Content-Type": container === "ts" ? "video/mp2t" : "video/mp4",
              "Cache-Control": "no-store",
              "Access-Control-Allow-Origin": "*",
            });
          }
        }
        if (!res.finished && !closed) {
          if (!res.write(chunk)) {
            ff.stdout.pause();
            res.once("drain", function () {
              try { ff.stdout.resume(); } catch (e) {}
            });
          }
        }
      });

      ff.on("close", function (code) {
        clearTimeout(startTimer);
        if (current === job) current = null;
        if (emitted) {
          try { res.end(); } catch (e) {}
          return;
        }
        if (errBuf) log("plan " + idx + " exit " + code + ":", safeLine(errBuf.trim().split(/\r?\n/).pop()));
        tryPlan(idx + 1);
      });

      ff.on("error", function (err) {
        clearTimeout(startTimer);
        if (current === job) current = null;
        if (!emitted) tryPlan(idx + 1);
      });
    };

    if (idx === 0 && startSec > 0 && plan.viaProxy && session.proxyUrl) {
      tsSeek.locateUrl(session.proxyUrl, startSec, session.duration, session.seekCache, LOCATE_BUDGET_MS, function (err, at) {
        runFf(err ? null : at);
      });
    } else {
      runFf(null);
    }
  }

  tryPlan(0);
}

function start(opts, cb) {
  opts = opts || {};
  if (opts.port) PORT = Number(opts.port) || 8787;
  detectWindowsFfmpeg(opts.ffmpegPath || "");
  if (server) return cb && cb(null, PORT);

  server = http.createServer(function (req, res) {
    if (req.method === "OPTIONS") {
      res.writeHead(204, { "Access-Control-Allow-Origin": "*" });
      return res.end();
    }
    var u = urlmod.parse(req.url || "/", true);
    var p = u.pathname || "/";
    var mDur = /^\/d\/([a-f0-9]{16})$/.exec(p);
    if (mDur) {
      var sd = sessions[mDur[1]];
      if (!sd) {
        res.writeHead(404, { "Access-Control-Allow-Origin": "*" });
        return res.end('{"duration":0}');
      }
      return sendDuration(sd, res);
    }

    var m = /^\/([st])\/([a-f0-9]{16})\.(mp4|ts)$/.exec(p);
    if (!m) {
      res.writeHead(404, { "Access-Control-Allow-Origin": "*" });
      return res.end("not found");
    }
    var session = sessions[m[2]];
    if (!session) {
      res.writeHead(410, { "Access-Control-Allow-Origin": "*" });
      return res.end("expired");
    }
    if (execState !== "ok") {
      res.writeHead(503, { "Access-Control-Allow-Origin": "*" });
      return res.end("ffmpeg unavailable");
    }

    var container = m[3] === "ts" ? "ts" : "mp4";
    var startSec = Math.max(0, Number(u.query.start || u.query.t || 0) || 0);
    var audioIdx = u.query.a !== undefined ? Number(u.query.a) || 0 : session.audio || 0;
    var wantAac = u.query.aac === "1" || u.query.aac === "true";
    var wantH264 = u.query.h264 === "1" || u.query.h264 === "true";

    streamWithPlans(session, req, res, container, startSec, audioIdx, wantAac, wantH264);
  });

  server.timeout = 0;
  var retriedEphemeral = false;
  server.on("error", function (err) {
    if (err && err.code === "EADDRINUSE" && !retriedEphemeral && PORT !== 0) {
      retriedEphemeral = true;
      log("puerto " + PORT + " ocupado; usando puerto loopback efímero automáticamente");
      try {
        server.listen(0, HOST);
        return;
      } catch (e) {}
    }
    log("error en servidor relay:", err.message);
    if (cb) {
      var fn = cb;
      cb = null;
      fn(err);
    }
  });
  server.listen(PORT, HOST, function () {
    PORT = server.address().port;
    log("relay loopback activo en http://" + HOST + ":" + PORT);
    if (cb) {
      var fn = cb;
      cb = null;
      fn(null, PORT);
    }
  });
}

function shutdown() {
  stopCurrent();
  if (server) {
    try { server.close(); } catch (e) {}
    server = null;
  }
}

module.exports = {
  start: start,
  shutdown: shutdown,
  register: register,
  stop: stopCurrent,
  available: function () {
    return execState === "ok";
  },
  port: function () {
    return PORT;
  },
  path: function () {
    return FFMPEG;
  },
  state: function () {
    return {
      state: execState,
      error: execError,
      path: FFMPEG,
      port: PORT,
      log: relayLog.slice(-15),
    };
  },
};
