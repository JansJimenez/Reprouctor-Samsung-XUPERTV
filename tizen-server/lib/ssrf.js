"use strict";
/* Validación anti-SSRF para el backend serverless (Vercel).
 * Bloquea protocolos no HTTP(S) y cualquier host o IP privada/loopback/metadata
 * (127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, ::1).
 */
var urlmod = require("url"),
  net = require("net");

function isBlockedIp(ip) {
  var s = String(ip || "").trim().toLowerCase();
  if (!s) return true;
  if (s.indexOf("::ffff:") === 0) s = s.slice(7);
  if (s === "::1" || s === "::" || s.indexOf("fc") === 0 || s.indexOf("fd") === 0 || s.indexOf("fe80:") === 0) {
    return true;
  }
  if (net.isIPv4(s)) {
    var p = s.split(".").map(function (n) { return parseInt(n, 10); });
    if (p[0] === 0 || p[0] === 10 || p[0] === 127) return true;
    if (p[0] === 169 && p[1] === 254) return true; // Link-local / AWS & Cloud metadata
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true; // CGNAT
    if (p[0] >= 224) return true; // Multicast / reserved
    return false;
  }
  return false;
}

function validateExternalUrl(rawUrl) {
  var s = String(rawUrl || "").trim();
  if (!s || s.length > 2048) {
    return { ok: false, error: "URL vacía o demasiado larga" };
  }
  var parsed;
  try {
    parsed = urlmod.parse(s);
  } catch (e) {
    return { ok: false, error: "URL malformada" };
  }
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
    return { ok: false, error: "Solo se permiten URLs http:// o https://" };
  }
  var host = String(parsed.hostname || "").toLowerCase();
  if (!host) {
    return { ok: false, error: "Hostname faltante" };
  }
  if (
    host === "localhost" ||
    host === "metadata.google.internal" ||
    /\.local$/i.test(host) ||
    /\.internal$/i.test(host) ||
    /\.localhost$/i.test(host)
  ) {
    return { ok: false, error: "Host local o interno no permitido" };
  }
  if (net.isIP(host) && isBlockedIp(host)) {
    return { ok: false, error: "Dirección IP privada o reservada no permitida" };
  }
  return { ok: true, parsed: parsed, url: s };
}

module.exports = {
  isBlockedIp: isBlockedIp,
  validateExternalUrl: validateExternalUrl,
};
