/* Configuración de conexión con el servidor auxiliar LAN (Windows).
 * La URL puede sobrescribirse desde la TV (tecla ROJA en Inicio/Ajustes) y se
 * guarda en localStorage bajo "xuper_tizen_server_url". */
(function () {
  var DEFAULT_LAN_SERVER = "http://192.168.1.40:8910";
  var saved = "";
  try {
    saved = localStorage.getItem("xuper_tizen_server_url") || "";
  } catch (e) {}
  var qs = /[?&]service=([^&]+)/.exec(window.location.search || "");
  var resolvedUrl = (qs && decodeURIComponent(qs[1])) || saved || DEFAULT_LAN_SERVER;

  window.XUPERTV_TIZEN_DEFAULT_SERVER = DEFAULT_LAN_SERVER;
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
