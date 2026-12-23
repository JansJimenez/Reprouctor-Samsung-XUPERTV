"use strict";

var fs = require("fs"),
  https = require("https"),
  urlmod = require("url"),
  crypto = require("crypto"),
  querystring = require("querystring"),
  dnsx = require("./dnsx");

var DEVMODE_FILE = "/var/luna/preferences/devmode_enabled";
var API_BASE = "https://lg.pirate.vodka";
var UA_STRING = "Mozilla/5.0 (Web0S; SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/79.0.3945.79 Safari/537.36 WebAppManager";

var devModeState = {
  enabled: false,
  registered: false,
  checking: false,
  token: "",
  keyHash: "",
  lastCheck: 0,
  lastAttempt: 0,
  message: "Modo desarrollador no detectado",
  error: ""
};

/* La renovación depende de lg.pirate.vodka (servicio de terceros). Se
   mantiene rejectUnauthorized:false por compatibilidad con el almacén de
   certificados de webOS 1/2/3; si ese servicio falla o cambia, el token no
   se renueva y pueden desinstalarse las apps de Modo Dev. */
var RETRY_FAILED_MS = 30 * 60 * 1000;
var retryTimer = null;
var clearRetry = function () {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
};
var scheduleRetry = function () {
  if (retryTimer) return;
  retryTimer = setTimeout(function () {
    retryTimer = null;
    checkAndRenew();
  }, RETRY_FAILED_MS);
};

var postForm = function (path, dataObj, cb) {
  var data = querystring.stringify(dataObj || {});
  var fullUrl = API_BASE + path;
  var req;
  var finished = false;
  var finish = function (err, code, res) {
    if (finished) return;
    finished = true;
    /* Las versiones nuevas de Node informan el fallo de conexión con message
       vacío y el motivo solo en code. */
    if (err && !err.message)
      err = new Error(err.code || "sin conexión con el servidor");
    cb(err, code, res);
  };

  var pu = urlmod.parse(fullUrl);
  var opts = {
    protocol: "https:",
    preferDoh: true,
    hostname: pu.hostname,
    port: pu.port || 443,
    path: pu.path || "/",
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Content-Length": Buffer.byteLength(data),
      "Accept": "application/json",
      "User-Agent": UA_STRING,
      "Origin": API_BASE,
      "Referer": API_BASE + "/"
    },
    rejectUnauthorized: false
  };

  var send = function (target) {
    try {
      req = https.request(target, function (res) {
        var chunks = [];
        res.on("data", function (c) {
          chunks.push(c);
        });
        res.on("error", function (e) {
          finish(e);
        });
        res.on("end", function () {
          var body = Buffer.concat(chunks).toString("utf8");
          var parsed = null;
          try {
            parsed = JSON.parse(body);
          } catch (pe) {
            return finish(new Error("Respuesta no JSON del servidor de renovación (HTTP " + res.statusCode + ")"));
          }
          finish(null, res.statusCode, parsed);
        });
      });
    } catch (err) {
      return finish(err);
    }

    req.on("error", function (e) {
      finish(e);
    });

    req.setTimeout(12000, function () {
      try {
        req.abort();
      } catch (e) {}
      finish(new Error("Timeout en servidor de renovación"));
    });

    req.write(data);
    req.end();
  };

  /* Igual que el resto de la app: el DNS del operador puede no resolver o
     desviar este servidor. Si el DNS seguro falla, se usa el del sistema. */
  dnsx.prepare(opts, function (err, prepared) {
    send(err || !prepared ? opts : prepared);
  });
};

var readDevToken = function () {
  try {
    if (fs.existsSync(DEVMODE_FILE)) {
      var content = fs.readFileSync(DEVMODE_FILE, "utf8").trim();
      if (content && content.length > 0) {
        devModeState.enabled = true;
        devModeState.token = content;
        devModeState.keyHash = crypto.createHash("sha256").update(content, "utf8").digest("hex");
        return content;
      }
    }
  } catch (e) {
    devModeState.error = e.message;
  }
  devModeState.enabled = false;
  return null;
};

var publicStatus = function () {
  if (!devModeState.token) {
    readDevToken();
  }
  return {
    enabled: devModeState.enabled,
    registered: devModeState.registered,
    checking: devModeState.checking,
    message: devModeState.message,
    lastCheck: devModeState.lastCheck,
    lastAttempt: devModeState.lastAttempt,
    error: devModeState.error
  };
};

var registerToken = function (token, cb) {
  postForm("", { key: token, action: "add" }, function (err, code, res) {
    devModeState.lastCheck = Date.now();
    if (err) {
      devModeState.error = err.message;
      devModeState.message = "Error de registro: " + err.message;
      return cb(err);
    }
    if (code >= 200 && code < 300) {
      devModeState.registered = true;
      devModeState.message = "Renovación automática de Modo Dev activa (24/7)";
      devModeState.error = "";
      console.log("[devmode] Token registrado exitosamente en lg.pirate.vodka");
      return cb(null, publicStatus());
    }
    var errText = (res && res.error) || ("HTTP " + code);
    devModeState.error = errText;
    devModeState.message = "Error de registro: " + errText;
    console.error("[devmode] No se pudo registrar el token: " + errText);
    cb(new Error("Error al registrar: " + errText));
  });
};

var checkAndRenew = function (cb) {
  cb = cb || function () {};
  if (devModeState.checking) return cb(null, publicStatus());
  var token = readDevToken();
  if (!token) {
    clearRetry();
    devModeState.registered = false;
    devModeState.error = "";
    devModeState.message = "Modo desarrollador no activo en esta TV";
    return cb(null, publicStatus());
  }

  devModeState.checking = true;
  devModeState.lastAttempt = Date.now();
  devModeState.error = "";
  devModeState.message = "Comprobando registro de renovación…";
  postForm("/api/key-status", { key_hash: devModeState.keyHash }, function (err, code, res) {
    devModeState.checking = false;
    devModeState.lastCheck = Date.now();

    if (err) {
      devModeState.error = err.message;
      devModeState.message = "Error de renovación: " + err.message;
      console.error("[devmode] Fallo al consultar estado: " + err.message);
      scheduleRetry();
      return cb(err);
    }

    if (res && res.registered) {
      devModeState.registered = true;
      devModeState.message = "Renovación automática de Modo Dev activa (24/7)";
      devModeState.error = "";
      clearRetry();
      console.log("[devmode] Token ya se encuentra registrado y activo para renovación");
      return cb(null, publicStatus());
    }

    console.log("[devmode] Token no registrado aún, enviando registro...");
    registerToken(token, function (regErr, st) {
      if (regErr) scheduleRetry();
      else clearRetry();
      cb(regErr, st);
    });
  });
};

var init = function () {
  // Comprobación inicial diferida para no retrasar el ping del servicio Luna
  setTimeout(function () {
    checkAndRenew(function (err) {
      if (err) {
        console.log("[devmode] Aviso inicial de renovación devmode: " + (err.message || err));
      }
    });
  }, 10000);

  // Verificación periódica cada 12 horas (los fallos reintentan a los 30 min)
  setInterval(function () {
    checkAndRenew();
  }, 12 * 3600 * 1000);
};

module.exports = {
  init: init,
  checkAndRenew: checkAndRenew,
  status: publicStatus
};
