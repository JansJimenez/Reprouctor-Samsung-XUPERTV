"use strict";
/* Integridad del paquete: calcula el sha256 del app.js REALMENTE instalado en
   la TV. La app compara ese valor contra el publicado en version.json para
   detectar builds modificados o reempaquetados por terceros.
   Si no puede localizar la carpeta, responde returnValue:false con los rutas
   probadas; nunca lanza excepciones para no afectar al resto del servicio. */
var fs = require("fs");
var path = require("path");
var crypto = require("crypto");
var APP_ID = "com.webosflux.xuptertv.fidelity";

var roots = function () {
  var list = [];
  try {
    list.push(path.resolve(__dirname, "../../applications/" + APP_ID));
  } catch (e) {}
  list.push("/media/developer/apps/usr/palm/applications/" + APP_ID);
  list.push("/usr/palm/applications/" + APP_ID);
  list.push("/media/cryptofs/apps/usr/palm/applications/" + APP_ID);
  return list;
};

var findAppDir = function () {
  var candidates = roots();
  for (var i = 0; i < candidates.length; i++) {
    try {
      if (fs.existsSync(path.join(candidates[i], "js", "app.js"))) {
        return candidates[i];
      }
    } catch (e) {}
  }
  return "";
};

var digestFile = function (file) {
  var buf = fs.readFileSync(file);
  var hash = crypto.createHash("sha256");
  hash.update(buf);
  return { digest: hash.digest("hex"), bytes: buf.length };
};

var appVersion = function (dir) {
  try {
    var info = JSON.parse(
      fs.readFileSync(path.join(dir, "appinfo.json"), "utf8")
    );
    return (info && info.version) || "";
  } catch (e) {
    return "";
  }
};

var report = function () {
  var dir = findAppDir();
  if (!dir) {
    return {
      returnValue: false,
      errorText: "no se encontro la app instalada",
      appId: APP_ID,
      tried: roots(),
    };
  }
  var res = digestFile(path.join(dir, "js", "app.js"));
  return {
    returnValue: true,
    appId: APP_ID,
    appDir: dir,
    version: appVersion(dir),
    digest: res.digest,
    bytes: res.bytes,
  };
};

module.exports = {
  appId: APP_ID,
  locate: findAppDir,
  digest: digestFile,
  report: report,
};
