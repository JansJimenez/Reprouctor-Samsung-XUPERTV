"use strict";
var http = require("http"),
  https = require("https"),
  urlmod = require("url"),
  fs = require("fs"),
  crypto = require("crypto"),
  path = require("path"),
  spawn = require("child_process").spawn,
  dnsx = require("./dnsx"),
  UPDATE_MANIFEST_URLS = [
    "https://raw.githubusercontent.com/cristianco7/XUPER-HYDRA-PORT-WEBOS/main/version.json",
    "https://raw.githubusercontent.com/cristianco7/XUPER-HYDRA-PORT-WEBOS/feature/catalog-webos-compat/version.json",
    "https://cdn.jsdelivr.net/gh/cristianco7/XUPER-HYDRA-PORT-WEBOS@main/version.json",
  ],
  TARGET_IPK_PATH = "/tmp/xuper-ota.ipk",
  APP_ID = "com.webosflux.xuptertv.fidelity",
  INSTALLED_APPINFO_PATHS = [
    "/media/developer/apps/usr/palm/applications/" + APP_ID + "/appinfo.json",
    "/media/cryptofs/apps/usr/palm/applications/" + APP_ID + "/appinfo.json",
    "/usr/palm/applications/" + APP_ID + "/appinfo.json",
  ],
  lunaService = null;
function setLunaService(e) {
  lunaService = e;
}
function parseVer(e) {
  for (
    var t = String(e || "")
        .replace(/^[^\d]*/, "")
        .split("."),
      n = [],
      r = 0;
    r < t.length;
    r++
  ) {
    var a = parseInt(t[r], 10);
    n.push(isNaN(a) ? 0 : a);
  }
  return n;
}
function compareSemVer(e, t) {
  for (
    var n = parseVer(e),
      r = parseVer(t),
      a = Math.max(n.length, r.length),
      o = 0;
    o < a;
    o++
  ) {
    var s = n[o] || 0,
      i = r[o] || 0;
    if (s > i) return 1;
    if (s < i) return -1;
  }
  return 0;
}
/* webOS cierra el servicio al reemplazarlo y applyUpdate() no llega a borrar el
   IPK: 23 MB que quedan en /tmp, que es memoria RAM. Solo se borran los de una
   version ya instalada, nunca uno mas nuevo que podria estar instalandose. */
function removeOldInstallers(current, dir) {
  var names;
  try {
    names = fs.readdirSync(dir);
  } catch (e) {
    return;
  }
  names.forEach(function (name) {
    var m = /^com\.webosflux\.xuptertv\.fidelity_(\d+(?:\.\d+)+)_all\.ipk$/.exec(
      name
    );
    if (!m || compareSemVer(m[1], current) > 0) return;
    try {
      fs.unlinkSync(path.join(dir, name));
    } catch (e) {}
  });
}
function expectedVersionFromUrl(e) {
  var s = String(e || "");
  var t = /fidelity_([^_/?]+)_all\.ipk(?:[?#]|$)/i.exec(s);
  if (t && t[1]) return t[1];
  t = /v([0-9]+(?:\.[0-9]+)+)/i.exec(s);
  if (t && t[1]) return t[1];
  t = /([0-9]+\.[0-9]+\.[0-9]+)/.exec(s);
  return t && t[1] ? t[1] : "";
}
function sha256Matches(e, t) {
  var n = String(e || "").toLowerCase(),
    r = String(t || "").toLowerCase();
  return /^[0-9a-f]{64}$/.test(r) && n === r;
}
function installedAppVersion() {
  for (var e = 0; e < INSTALLED_APPINFO_PATHS.length; e++)
    try {
      var t = JSON.parse(fs.readFileSync(INSTALLED_APPINFO_PATHS[e], "utf8"));
      if (t && t.version) return String(t.version);
    } catch (e) {}
  return "";
}
var resolveHostIp = function (e, t) {
    if (!e || (dnsx && dnsx.isIpv4 && dnsx.isIpv4(e))) return t(null, e);
    if (!dnsx || "function" != typeof dnsx.resolve) return t(null, e);
    var n = "function" == typeof dnsx.cached ? dnsx.cached(e) : null;
    if (n && n.ips && n.ips.length) {
      var r = "function" == typeof dnsx.dial ? dnsx.dial(e, n.ips) : n.ips[0];
      return t(null, r || e);
    }
    dnsx.resolve(e, function (n, r) {
      if (!n && r && r.ips && r.ips.length) {
        var a = "function" == typeof dnsx.dial ? dnsx.dial(e, r.ips) : r.ips[0];
        return t(null, a || e);
      }
      t(null, e);
    });
  },
  fetchJson = function (e, t, n) {
    if ((void 0 === n && (n = 5), n < 0))
      return t(new Error("Demasiadas redirecciones HTTP"));
    var r;
    try {
      r = urlmod.parse(e);
    } catch (e) {
      return t(e);
    }
    resolveHostIp(r.hostname, function (a, o) {
      var s = "http:" === r.protocol ? http : https,
        i = {
          protocol: r.protocol,
          hostname: o || r.hostname,
          port: r.port || ("http:" === r.protocol ? 80 : 443),
          path: r.path,
          servername: r.hostname,
          rejectUnauthorized: !1,
          headers: {
            Host: r.hostname,
            "User-Agent":
              "Mozilla/5.0 (SmartHub; SMART-TV; webOS) XuperTV-OTA/1.0",
            Accept: "application/json, text/plain, */*",
          },
          timeout: 12e3,
        },
        c = s.get(i, function (r) {
          if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
            var a = urlmod.resolve(e, r.headers.location);
            return fetchJson(a, t, n - 1);
          }
          if (404 === r.statusCode)
            return t(
              new Error(
                'No se encontró version.json en GitHub (HTTP 404). Debes hacer "git push" a tu repositorio.'
              )
            );
          if (r.statusCode < 200 || r.statusCode >= 300)
            return t(
              new Error("HTTP " + r.statusCode + " al consultar actualización")
            );
          var o = "";
          (r.setEncoding("utf8"),
            r.on("data", function (e) {
              o += e;
            }),
            r.on("end", function () {
              var e;
              try {
                e = JSON.parse(o);
              } catch (e) {
                return t(
                  new Error(
                    "Formato JSON inválido en servidor de actualización: " +
                      (e && e.message)
                  )
                );
              }
              t(null, e);
            }));
        });
      (c.on("error", function (e) {
        t(e);
      }),
        c.on("timeout", function () {
          try {
            c.abort();
          } catch (e) {}
          t(
            new Error(
              "Tiempo de espera agotado al consultar servidor de actualización"
            )
          );
        }));
    });
  },
  checkManifestInList = function (e, t, n, r) {
    if (t >= e.length) {
      var a =
        (n && n.message) ||
        "No se pudo contactar con los servidores de actualización";
      return r(new Error(a));
    }
    var o = e[t] + "?t=" + Date.now();
    fetchJson(o, function (a, o) {
      if (!a && o && o.version) return r(null, o);
      checkManifestInList(e, t + 1, a || n, r);
    });
  };
function checkUpdate(e, t) {
  checkManifestInList(UPDATE_MANIFEST_URLS, 0, null, function (n, r) {
    if (n) return t(n);
    var a = r.version || "0.0.0",
      o = compareSemVer(a, e) > 0;
    t(null, {
      updateAvailable: o,
      currentVersion: e,
      latestVersion: a,
      ipkUrl: r.ipkUrl || "",
      sha256: r.sha256 || "",
      changelog: r.changelog || "",
      releaseDate: r.releaseDate || "",
    });
  });
}
var downloadFile = function (e, t, n, r, a, expectedSha256) {
    if ((void 0 === a && (a = 6), a < 0))
      return r(new Error("Demasiadas redirecciones descargando el archivo"));
    var parsedUrl;
    try {
      parsedUrl = urlmod.parse(e);
    } catch (e) {
      return r(e);
    }
    resolveHostIp(parsedUrl.hostname, function (s, i) {
      var client = "http:" === parsedUrl.protocol ? http : https,
        requestOptions = {
          protocol: parsedUrl.protocol,
          hostname: i || parsedUrl.hostname,
          port: parsedUrl.port || ("http:" === parsedUrl.protocol ? 80 : 443),
          path: parsedUrl.path,
          servername: parsedUrl.hostname,
          rejectUnauthorized: !1,
          headers: {
            Host: parsedUrl.hostname,
            "User-Agent":
              "Mozilla/5.0 (SmartHub; SMART-TV; webOS) AppleWebKit/537.36 (KHTML, like Gecko)",
            Accept: "*/*",
          },
          timeout: 45e3,
        },
        request = client.get(requestOptions, function (response) {
          if (
            response.statusCode >= 300 &&
            response.statusCode < 400 &&
            response.headers.location
          ) {
            var redirectUrl = urlmod.resolve(e, response.headers.location);
            return downloadFile(redirectUrl, t, n, r, a - 1, expectedSha256);
          }
          if (response.statusCode < 200 || response.statusCode >= 300)
            return r(
              new Error("HTTP " + response.statusCode + " al descargar el paquete")
            );
          var contentLength = parseInt(response.headers["content-length"], 10) || 0,
            received = 0,
            lastPercent = -1;
          try {
            fs.existsSync(t) && fs.unlinkSync(t);
          } catch (e) {}
          var output = fs.createWriteStream(t),
            hash = expectedSha256 ? crypto.createHash("sha256") : null,
            settled = !1,
            done = function (e, t) {
              settled || ((settled = !0), r(e, t));
            };
          (output.on("error", function (e) {
            try {
              request.abort();
            } catch (e) {}
            done(e);
          }),
            response.on("data", function (e) {
              if ((hash && hash.update(e), (received += e.length), contentLength > 0)) {
                var percent = Math.floor((received / contentLength) * 100);
                percent !== lastPercent &&
                  ((lastPercent = percent), n && n(percent, received, contentLength));
              } else n && n(-1, received, 0);
            }),
            response.on("error", function (e) {
              try {
                output.close();
              } catch (e) {}
              done(e);
            }),
            response.pipe(output),
            output.on("finish", function () {
              output.close(function () {
                var actualSha256 = hash ? hash.digest("hex") : "";
                if (expectedSha256 && !sha256Matches(actualSha256, expectedSha256)) {
                  try {
                    fs.existsSync(t) && fs.unlinkSync(t);
                  } catch (e) {}
                  return done(new Error("El SHA-256 del paquete descargado no coincide"));
                }
                done(null, t);
              });
            }));
        });
      (request.on("error", function (e) {
        r(e);
      }),
        request.on("timeout", function () {
          try {
            request.abort();
          } catch (e) {}
          r(new Error("Tiempo de espera agotado descargando la actualización"));
        }));
    });
  },
  installViaLunaSend = function (e, t, n, o) {
    var r,
      a = JSON.stringify({ id: APP_ID, ipkUrl: e, subscribe: !0 }),
      p = fs.existsSync("/usr/bin/luna-send-pub")
        ? "/usr/bin/luna-send-pub"
        : "luna-send-pub";
    try {
      r = spawn(p, [
        "-i",
        "-f",
        "luna://com.webos.appInstallService/dev/install",
        a,
      ]);
    } catch (e) {
      return n(
        new Error("No se pudo ejecutar luna-send-pub: " + (e && e.message))
      );
    }
    var s = !1,
      i = o || expectedVersionFromUrl(e),
      c = null,
      u = null,
      l = "",
      d = function (e, t) {
        if (!s) {
          s = !0;
          c && clearTimeout(c);
          u && clearInterval(u);
          try {
            r.kill("SIGKILL");
          } catch (e) {}
          n(e, t);
        }
      },
      f = function () {
        var e = installedAppVersion();
        if (e) {
          if (i) {
            if (compareSemVer(e, i) >= 0)
              return d(null, { state: "installed", version: e });
          } else {
            return d(null, { state: "installed", version: e });
          }
        }
        return !1;
      };
    ((u = setInterval(f, 1500)),
      (c = setTimeout(function () {
        var e = installedAppVersion();
        if (e && (!i || compareSemVer(e, i) >= 0))
          return d(null, { state: "installed", version: e });
        d(new Error("La TV no confirmó la versión " + (i || "nueva") + " tras instalarla"));
      }, 18e4)),
      f(),
      r.stdout.on("data", function (e) {
        var r = (l += e.toString()).split(/\r?\n/);
        l = r.pop();
        for (var a = 0; a < r.length; a++) {
          var o = r[a];
          if (o) {
            if (/installed/i.test(o))
              (t && t("La TV confirmó la instalación; verificando versión..."),
                f());
            if (
              /FAILED_IPKG_INSTALL/i.test(o) ||
              (/"returnValue":\s*false/i.test(o) && /errorCode/i.test(o))
            )
              return d(new Error("La TV rechazó la instalación: " + o));
            t && t(o);
          }
        }
      }),
      r.on("error", function (e) {
        d(e);
      }),
      r.on("close", function (e) {
        if (s) return;
        if (0 !== e)
          return d(
            new Error("El instalador finalizó con código " + e + ": " + l)
          );
        t && t("Esperando confirmación de webOS...");
        setTimeout(function () {
          f();
          if (!s && /installed/i.test(l)) {
            d(null, { state: "installed", version: installedAppVersion() || i });
          }
        }, 1500);
      }));
  },
  relaunchApp = function () {
    var e = fs.existsSync("/usr/bin/luna-send-pub")
        ? "/usr/bin/luna-send-pub"
        : "luna-send-pub",
      t = JSON.stringify({ id: APP_ID });
    try {
      var n = spawn(
        e,
        ["-n", "1", "-f", "luna://com.webos.applicationManager/launch", t],
        { detached: !0, stdio: "ignore" }
      );
      n.unref && n.unref();
    } catch (e) {
      console.error("[updater] error relanzando app:", e);
    }
  };
function applyUpdate(e, t, n, r, a) {
  var targetVer = r || expectedVersionFromUrl(e),
    savePath = targetVer
      ? "/tmp/com.webosflux.xuptertv.fidelity_" + targetVer + "_all.ipk"
      : TARGET_IPK_PATH;
  if (!/^[0-9a-f]{64}$/i.test(String(a || "")))
    return n(new Error("La actualización no incluye un SHA-256 válido"));
  (t("downloading", 0, "Iniciando descarga de la actualización..."),
    downloadFile(
      e,
      savePath,
      function (e, n, r) {
        var a =
          e >= 0
            ? "Descargando paquete: " + e + "%"
            : "Descargando paquete (" + Math.round(n / 1048576) + " MB)...";
        t("downloading", e >= 0 ? e : 0, a);
      },
      function (err, downloadedPath) {
        if (err) {
          try {
            fs.existsSync(savePath) && fs.unlinkSync(savePath);
          } catch (e) {}
          return n(new Error("Error en la descarga: " + (err && err.message)));
        }
        (t("installing", 100, "Instalando actualización en el televisor..."),
          installViaLunaSend(
            downloadedPath,
            function (e) {
              t("installing", 100, "Instalando en webOS: " + e);
            },
            function (e) {
              try {
                fs.existsSync(savePath) && fs.unlinkSync(savePath);
                fs.existsSync(TARGET_IPK_PATH) && fs.unlinkSync(TARGET_IPK_PATH);
              } catch (e) {}
              if (e)
                return n(
                  new Error("Error en instalación: " + (e && e.message))
                );
              (t(
                "success",
                100,
                "¡Instalación completada! Reiniciando XuperTV..."
              ),
                setTimeout(function () {
                  try {
                    "function" == typeof process.reallyExit
                      ? process.reallyExit(0)
                      : process.kill(process.pid, "SIGKILL");
                  } catch (e) {}
                }, 6e3),
                setTimeout(function () {
                  relaunchApp();
                }, 1e3),
                n(null, { success: !0 }));
            },
            targetVer
          ));
      },
      6,
      a
    ));
}
module.exports = {
  init: setLunaService,
  checkUpdate: checkUpdate,
  applyUpdate: applyUpdate,
  removeOldInstallers: removeOldInstallers,
  compareSemVer: compareSemVer,
  downloadFile: downloadFile,
  sha256Matches: sha256Matches,
};
