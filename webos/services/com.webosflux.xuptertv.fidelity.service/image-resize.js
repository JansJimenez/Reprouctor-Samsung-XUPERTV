"use strict";
/* Reduce caratulas y banners muy grandes con el ffmpeg incluido. Un banner de
   1920x1080 ocupa 8 MB decodificado aunque se muestre en 436x218. Una sola
   conversion a la vez; si algo falla, quien llama entrega la original. El
   resultado (unos 40 KB) queda en /tmp para no repetir la descarga y la
   conversion cuando el servicio se reinicia. */
var child = require("child_process"),
  crypto = require("crypto"),
  fs = require("fs"),
  os = require("os"),
  path = require("path"),
  DIR = path.join(os.tmpdir(), "xuper-img"),
  MAX_CACHE = 60,
  MAX_QUEUE = 16,
  TIMEOUT_MS = 8e3,
  queue = [],
  busy = !1;
function fileOf(key) {
  return path.join(
    DIR,
    crypto.createHash("md5").update(key).digest("hex") + ".jpg"
  );
}
function cached(key) {
  try {
    var data = fs.readFileSync(fileOf(key));
    return data.length ? data : null;
  } catch (e) {
    return null;
  }
}
function trimCache() {
  var files = fs.readdirSync(DIR).map(function (name) {
    var file = path.join(DIR, name);
    return { file: file, at: fs.statSync(file).mtime.getTime() };
  });
  files.sort(function (a, b) {
    return a.at - b.at;
  });
  for (; files.length > MAX_CACHE; ) fs.unlinkSync(files.shift().file);
}
function keep(key, data) {
  var file = fileOf(key);
  try {
    fs.existsSync(DIR) || fs.mkdirSync(DIR);
    /* Renombrar evita leer un archivo a medio escribir. */
    fs.writeFileSync(file + ".tmp", data);
    fs.renameSync(file + ".tmp", file);
    trimCache();
  } catch (e) {}
}
function convert(job, done) {
  var p,
    timer = null,
    out = [],
    ended = !1,
    finish = function (data) {
      if (ended) return;
      ended = !0;
      timer && clearTimeout(timer);
      done(data && data.length ? data : null);
    };
  try {
    p = child.spawn(
      require("./ffmpeg-relay").path(),
      [
        "-hide_banner", "-loglevel", "error", "-threads", "1",
        "-i", "pipe:0",
        "-vf", "scale=min(" + job.width + "\\,iw):-2",
        "-frames:v", "1", "-q:v", "4",
        "-f", "image2pipe", "-c:v", "mjpeg", "pipe:1",
      ],
      { stdio: ["pipe", "pipe", "ignore"] }
    );
  } catch (e) {
    return finish(null);
  }
  timer = setTimeout(function () {
    try {
      p.kill("SIGKILL");
    } catch (e) {}
    finish(null);
  }, TIMEOUT_MS);
  p.stdout.on("data", function (d) {
    out.push(d);
  });
  p.on("error", function () {
    finish(null);
  });
  p.on("close", function (code) {
    finish(0 === code ? Buffer.concat(out) : null);
  });
  /* ffmpeg puede cerrar la entrada antes de leerla entera (EPIPE). */
  p.stdin.on("error", function () {});
  p.stdin.end(job.data);
}
function next() {
  if (busy || !queue.length) return;
  busy = !0;
  var job = queue.shift();
  convert(job, function (data) {
    busy = !1;
    data && keep(job.key, data);
    try {
      job.done(data);
    } catch (e) {}
    next();
  });
}
function resize(key, data, width, done) {
  var ready = cached(key);
  if (ready) return done(ready);
  if (queue.length >= MAX_QUEUE) return done(null);
  queue.push({ key: key, data: data, width: width, done: done });
  next();
}
module.exports = { cached: cached, resize: resize };
