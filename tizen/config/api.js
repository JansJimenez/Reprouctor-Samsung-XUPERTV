/* Configuración de conexión del backend para Samsung Tizen 3.0 (UN50MU6103).
 *
 * Modos disponibles (cambiables desde el TV con la tecla ROJA sin recompilar):
 *  - "vercel" (predeterminado): https://tizen-server.vercel.app
 *  - "lan"    (alternativa local): http://192.168.1.40:8910 (o la IP LAN guardada)
 *  - "custom" (personalizado): cualquier URL HTTP/HTTPS guardada por el usuario
 *
 * También respeta ?service=<URL> en la barra de dirección para pruebas locales.
 */
(function () {
  var VERCEL_SERVER = "https://tizen-server.vercel.app";
  var DEFAULT_LAN_SERVER = "http://192.168.1.40:8910";
  var MODE_KEY = "xuper_tizen_server_mode_v2";
  var URL_KEY = "xuper_tizen_server_url";
  var LAN_KEY = "xuper_tizen_lan_url";
  var CUSTOM_KEY = "xuper_tizen_custom_url";

  var mode = "vercel";
  var savedLan = DEFAULT_LAN_SERVER;
  var savedCustom = "";
  var resolvedUrl = VERCEL_SERVER;

  try {
    var prevLegacyUrl = localStorage.getItem(URL_KEY) || "";
    var storedMode = localStorage.getItem(MODE_KEY) || "";
    var storedLan = localStorage.getItem(LAN_KEY) || "";
    var storedCustom = localStorage.getItem(CUSTOM_KEY) || "";

    if (storedLan) savedLan = storedLan;
    else if (prevLegacyUrl && /^http:\/\/(192\.168\.|10\.|172\.)/i.test(prevLegacyUrl)) {
      savedLan = prevLegacyUrl;
      localStorage.setItem(LAN_KEY, savedLan);
    }

    if (storedCustom) savedCustom = storedCustom;

    /* Migración única v2: evita que una IP LAN antigua guardada impida usar
       Vercel como servidor predeterminado, conservando la IP LAN en LAN_KEY. */
    if (!storedMode) {
      mode = "vercel";
      localStorage.setItem(MODE_KEY, mode);
      localStorage.setItem(URL_KEY, VERCEL_SERVER);
    } else {
      mode = storedMode;
    }

    if (mode === "lan") resolvedUrl = savedLan || DEFAULT_LAN_SERVER;
    else if (mode === "custom" && savedCustom) resolvedUrl = savedCustom;
    else {
      mode = "vercel";
      resolvedUrl = VERCEL_SERVER;
    }
  } catch (e) {}

  var qs = /[?&]service=([^&]+)/.exec(window.location.search || "");
  if (qs && qs[1]) {
    resolvedUrl = decodeURIComponent(qs[1]).replace(/\/+$/, "");
  }

  window.XUPERTV_TIZEN_SERVERS = {
    vercel: VERCEL_SERVER,
    lan: savedLan,
    custom: savedCustom,
    mode: mode,
    active: resolvedUrl,
  };
  window.XUPERTV_TIZEN_DEFAULT_SERVER = VERCEL_SERVER;

  window.XUPERTV_API = {
    enabled: true,
    mode: "portal",
    serviceId: "XupHydra01.XuperTV",
    refresh: true,
    devServiceUrl: resolvedUrl,
    useBundledCatalog: true,
    baseUrl: "",
    catalogPath: "",
    detailPath: "",
    searchPath: "",
    headers: {},
    imageBaseUrl: "",
    timeoutMs: 20000,
    session: {
      userId: "",
      userToken: "",
      portalCode: "",
      homePageCode: "",
      version: "4.34.4",
    },
  };
})();
