"use strict";
/* Ubica un minuto dentro de un MPEG-TS con pocas lecturas por rango.
   ffmpeg busca a tientas y abre una conexion por intento: se midieron 18 para
   llegar a 6:30 y 31 para llegar a 1:06:40 (12 y 20 s en webOS 4). Aqui se
   estima el byte por bitrate, se corrige con los PTS leidos y se devuelve el
   ultimo cuadro clave anterior al minuto pedido. Si la lectura no trae ninguno
   (calidad alta), se empieza en la ultima tabla PAT previa y se avisa con
   "deep" para que ffmpeg sondee hasta el siguiente. Ante cualquier duda se
   informa un error y el relay usa la busqueda propia de ffmpeg. */
var http = require("http"),
  urlmod = require("url"),
  PACKET = 188,
  WINDOW = PACKET * 2800,
  MAX_READS = 5,
  LEAD_SECONDS = 5,
  TAIL_SECONDS = 1.5,
  WRAP = 8589934592;

function ptsAt(b, i) {
  return (
    536870912 * (14 & b[i]) +
    4194304 * b[i + 1] +
    16384 * (254 & b[i + 2]) +
    128 * b[i + 3] +
    (254 & b[i + 4]) / 2
  );
}
/* Cuadro clave segun el primer NAL. El byte de cabecera HEVC siempre es par;
   los NAL 5 y 7 de H.264 siempre son impares, asi que no se confunden. */
function hasKeyNal(b, i, end) {
  for (; i + 3 < end; i++)
    if (0 === b[i] && 0 === b[i + 1] && 1 === b[i + 2]) {
      var h = b[i + 3],
        hevc = (h >> 1) & 63;
      if (h & 1 ? 5 === (31 & h) || 7 === (31 & h) : (hevc >= 16 && hevc <= 21) || 32 === hevc || 33 === hevc)
        return !0;
    }
  return !1;
}
/* Lee los paquetes de una ventana alineada. Devuelve el primer PTS de cada
   pista y los cuadros clave con la tabla PAT que los precede. */
function scan(b) {
  var out = { first: -1, starts: [], keys: [], tables: [] },
    seen = {},
    pat = -1;
  for (var i = 0; i + PACKET <= b.length; i += PACKET) {
    if (71 !== b[i]) return null;
    var pid = ((31 & b[i + 1]) << 8) | b[i + 2],
      afc = (b[i + 3] >> 4) & 3,
      p = i + 4,
      random = !1;
    if (0 === pid) pat = i;
    if (!(64 & b[i + 1]) || !(1 & afc)) continue;
    if (3 === afc) {
      random = b[p] > 0 && !!(64 & b[p + 1]);
      p += 1 + b[p];
    }
    if (p + 14 > i + PACKET || b[p] || b[p + 1] || 1 !== b[p + 2]) continue;
    var id = b[p + 3],
      video = 224 === (240 & id);
    if (!(video || 192 === (224 & id) || 189 === id) || !(128 & b[p + 7]))
      continue;
    var pts = ptsAt(b, p + 9);
    out.starts.push({ off: i, pid: pid, pts: pts });
    if (video && pat >= 0) out.tables.push({ off: pat, pts: pts });
    if (!seen[pid]) {
      seen[pid] = !0;
      if (out.first < 0 || pts < out.first) out.first = pts;
    }
    if (video && pat >= 0 && (random || hasKeyNal(b, p + 9 + b[p + 8], i + PACKET)))
      out.keys.push({ off: pat, pts: pts });
  }
  return out;
}
/* Mismo criterio que start_time de ffmpeg: el menor PTS, contando los cuadros
   reordenados que siguen al cuadro clave pero se muestran antes. */
function startFrom(s, off) {
  var min = -1;
  s.starts.forEach(function (e) {
    if (e.off >= off && (min < 0 || e.pts < min)) min = e.pts;
  });
  return min;
}
function seconds(pts, origin) {
  var d = pts - origin;
  if (d < -WRAP / 2) d += WRAP;
  return d / 9e4;
}
/* read(desde, hasta, cb(err, buffer, tamanoTotal)) */
function locate(read, target, duration, cache, done) {
  var reads = 0,
    lo = 0,
    hi = 0,
    lead = LEAD_SECONDS;
  cache = cache || {};
  /* Si el cuadro clave quedo al final de la ventana falta el audio que le
     corresponde: se vuelve a leer desde ahi para conocer el tiempo inicial. */
  function finish(s, pos, key, deep) {
    var last = s.starts[s.starts.length - 1],
      at = pos + key.off,
      give = function (from, off) {
        done(null, {
          offset: at,
          skip: Math.max(0, target - seconds(startFrom(from, off), cache.origin)),
          reads: reads,
          deep: deep,
        });
      };
    if (seconds(last.pts, key.pts) >= TAIL_SECONDS || at + WINDOW > cache.length)
      return give(s, key.off);
    reads++;
    read(at, at + WINDOW - 1, function (err, b) {
      var more = err ? null : scan(b);
      more && more.starts.length ? give(more, 0) : give(s, key.off);
    });
  }
  function step(pos) {
    if (reads >= MAX_READS) return done(new Error("sin converger"));
    pos = Math.floor(Math.max(0, Math.min(pos, cache.length - WINDOW)) / PACKET) * PACKET;
    reads++;
    read(pos, pos + WINDOW - 1, function (err, b) {
      if (err) return done(err);
      var s = scan(b);
      if (!s || s.first < 0) return done(new Error("sin marcas de tiempo"));
      var at = seconds(s.first, cache.origin),
        before = function (list) {
          var best = null;
          list.forEach(function (k) {
            var left = target - seconds(k.pts, cache.origin);
            if (left >= 0 && left <= 2 * LEAD_SECONDS) best = k;
          });
          return best;
        },
        key = before(s.keys),
        table = key || before(s.tables);
      if (table) return finish(s, pos, table, !key);
      if (at < target - lead) lo = Math.max(lo, pos);
      else hi = Math.min(hi, pos);
      var rate = at > 30 ? pos / at : cache.rate,
        next = pos + (target - lead - at) * rate;
      if (next <= lo && lo > 0) next = lo + WINDOW;
      if (next >= hi && hi < cache.length) next = hi - WINDOW;
      step(next);
    });
  }
  function begin() {
    hi = cache.length;
    /* Con calidad alta la ventana dura poco: conviene caer mas cerca. */
    if (WINDOW / cache.rate < 3) lead = 1;
    step((target - lead) * cache.rate);
  }
  if (cache.length) return begin();
  reads++;
  read(0, WINDOW - 1, function (err, b, total) {
    if (err) return done(err);
    var s = scan(b);
    if (!s || s.first < 0 || !(total > 4 * WINDOW))
      return done(new Error("no es un MPEG-TS indexable"));
    var last = s.starts[s.starts.length - 1],
      span = seconds(last.pts, s.first);
    cache.origin = s.first;
    cache.rate = duration > 60 ? total / duration : last.off / Math.max(1, span);
    cache.length = total;
    begin();
  });
}
/* Duracion real: del primer PTS al ultimo, con dos lecturas. El portal informa
   0 en muchas series y la TV no la conoce en Modo Fluido. */
function measure(read, cache, done) {
  read(0, WINDOW - 1, function (err, head, total) {
    if (err) return done(err);
    var s = scan(head);
    if (!s || s.first < 0 || !(total > 4 * WINDOW))
      return done(new Error("no es un MPEG-TS medible"));
    var pos = Math.floor((total - WINDOW) / PACKET) * PACKET;
    read(pos, pos + WINDOW - 1, function (err, tail) {
      if (err) return done(err);
      var e = scan(tail),
        length = 0;
      e &&
        e.starts.forEach(function (k) {
          length = Math.max(length, seconds(k.pts, s.first));
        });
      if (!(length > 60 && length < 43200))
        return done(new Error("duracion no valida"));
      cache.origin = s.first;
      cache.rate = total / length;
      cache.length = total;
      done(null, length);
    });
  });
}
/* Lector por rango contra el proxy local, que ya resuelve DoH, SNI y firma. */
function httpReader(url, live) {
  return function (from, to, cb) {
    var o = urlmod.parse(url),
      over = !1,
      req,
      finish = function (err, b, total) {
        if (over) return;
        over = !0;
        cb(err, b, total);
      };
    req = http.get(
      {
        hostname: o.hostname,
        port: o.port,
        path: o.path,
        headers: { Range: "bytes=" + from + "-" + to },
        agent: !1,
      },
      function (res) {
        var m = /\/(\d+)$/.exec(String(res.headers["content-range"] || "")),
          parts = [];
        if (206 !== res.statusCode || !m) {
          req.abort();
          return finish(new Error("rango no soportado: " + res.statusCode));
        }
        res.on("data", function (d) {
          parts.push(d);
        });
        res.on("end", function () {
          var b = Buffer.concat(parts);
          finish(
            b.length < to - from + 1 ? new Error("lectura incompleta") : null,
            b,
            Number(m[1])
          );
        });
        res.on("error", finish);
      }
    );
    req.on("error", finish);
    live.abort = function () {
      over = !0;
      req.abort();
    };
  };
}
/* Da a run() un lector con limite de tiempo. Devuelve una funcion para cancelar. */
function timed(url, timeoutMs, done, run) {
  var live = {},
    over = !1,
    timer,
    end = function (err, r) {
      if (over) return;
      over = !0;
      clearTimeout(timer);
      done(err, r);
    };
  timer = setTimeout(function () {
    live.abort && live.abort();
    end(new Error("tiempo agotado"));
  }, timeoutMs);
  run(httpReader(url, live), end);
  return function () {
    over = !0;
    clearTimeout(timer);
    live.abort && live.abort();
  };
}
function locateUrl(url, target, duration, cache, timeoutMs, done) {
  return timed(url, timeoutMs, done, function (read, end) {
    locate(read, target, duration, cache, end);
  });
}
function measureUrl(url, cache, timeoutMs, done) {
  return timed(url, timeoutMs, done, function (read, end) {
    measure(read, cache, end);
  });
}
module.exports = {
  scan: scan,
  locate: locate,
  locateUrl: locateUrl,
  measure: measure,
  measureUrl: measureUrl,
};
