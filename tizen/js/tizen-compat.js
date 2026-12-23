/* Capa de compatibilidad LG webOS -> Samsung Tizen 3.0+ (UN50MU6103).
 *
 * Responsabilidades:
 * 1. Registrar teclas del control remoto Samsung (tizen.tvinputdevice).
 * 2. Proveer shim de window.webOS / window.webOSTV usando webapis.productinfo
 *    y tizen.application (sin PalmServiceBridge, para usar el servidor LAN).
 * 3. Gestionar el modal de configuración de la URL del servidor LAN (tecla ROJA).
 */
(function () {
  "use strict";

  var isTizen = typeof window.tizen !== "undefined";
  var hasWebApis = typeof window.webapis !== "undefined";

  var TIZEN_KEYS = [
    "MediaPlay",
    "MediaPause",
    "MediaPlayPause",
    "MediaStop",
    "MediaFastForward",
    "MediaRewind",
    "ColorF0Red",
    "ColorF1Green",
    "ColorF2Yellow",
    "ColorF3Blue",
    "ChannelUp",
    "ChannelDown",
    "Info",
    "0",
    "1",
    "2",
    "3",
    "4",
    "5",
    "6",
    "7",
    "8",
    "9",
  ];

  function registerSamsungKeys() {
    if (!isTizen || !window.tizen.tvinputdevice) return;
    for (var i = 0; i < TIZEN_KEYS.length; i++) {
      try {
        window.tizen.tvinputdevice.registerKey(TIZEN_KEYS[i]);
      } catch (e) {}
    }
  }

  function exitSamsungApp() {
    try {
      if (window.XuperAVPlay && window.XuperAVPlay.stopAll) {
        window.XuperAVPlay.stopAll();
      }
    } catch (e) {}
    try {
      if (isTizen && window.tizen.application) {
        window.tizen.application.getCurrentApplication().exit();
        return;
      }
    } catch (e) {}
    try {
      window.close();
    } catch (e) {}
  }

  function getTizenDeviceInfo(cb) {
    var info = {
      modelName: "Samsung Tizen TV",
      version: "3.0",
      sdkVersion: "3.0",
      versionMajor: 3,
      versionMinor: 0,
      versionDot: 0,
      uhd: true,
      screenWidth: (window.screen && window.screen.width) || 1920,
      screenHeight: (window.screen && window.screen.height) || 1080,
      brandName: "Samsung",
      manufacturer: "Samsung Electronics",
      platformBizType: "Tizen",
    };

    try {
      if (hasWebApis && window.webapis.productinfo) {
        var pi = window.webapis.productinfo;
        if (typeof pi.getRealModel === "function") {
          info.modelName = pi.getRealModel() || info.modelName;
        } else if (typeof pi.getModel === "function") {
          info.modelName = pi.getModel() || info.modelName;
        }
        if (typeof pi.getFirmware === "function") {
          info.firmware = pi.getFirmware() || "";
        }
        if (typeof pi.isUdPanelSupported === "function") {
          info.uhd = !!pi.isUdPanelSupported();
        }
      }
    } catch (e) {}

    try {
      if (isTizen && window.tizen.systeminfo && typeof window.tizen.systeminfo.getCapability === "function") {
        var tvVer = window.tizen.systeminfo.getCapability("http://tizen.org/feature/platform.version");
        if (tvVer) {
          info.version = String(tvVer);
          info.sdkVersion = String(tvVer);
          var parts = info.version.split(".");
          info.versionMajor = parseInt(parts[0], 10) || 3;
          info.versionMinor = parseInt(parts[1], 10) || 0;
          info.versionDot = parseInt(parts[2], 10) || 0;
        }
      }
    } catch (e) {}

    if (typeof cb === "function") {
      setTimeout(function () {
        cb(info);
      }, 0);
    }
    return info;
  }

  /* Shim de window.webOS / window.webOSTV sin PalmServiceBridge */
  window.webOS = {
    libVersion: "tizen-compat-1.0",
    platform: { tv: true, tizen: isTizen },
    fetchAppId: function () {
      return "XupHydra01.XuperTV";
    },
    fetchAppInfo: function (cb) {
      if (typeof cb === "function") {
        cb({ id: "XupHydra01.XuperTV", version: "3.1.174", title: "XuperTV Samsung" });
      }
    },
    platformBack: exitSamsungApp,
    deviceInfo: getTizenDeviceInfo,
    systemInfo: function () {
      return { country: "CO", timezone: "" };
    },
    keyboard: {
      isShowing: function () {
        return false;
      },
    },
    service: {
      request: function (_uri, opts) {
        if (opts && opts.onFailure) {
          opts.onFailure({
            returnValue: false,
            errorCode: -1,
            errorText: "Luna no disponible en Samsung Tizen; usando servidor LAN",
          });
        }
      },
    },
  };

  window.webOSTV = {
    platformBack: exitSamsungApp,
  };

  /* Modal selector de servidor (Vercel / LAN / Personalizado — tecla ROJA: 403 / ColorF0Red) */
  var serverModalOpen = false;
  var modalFocusIdx = 0;
  var selectedMode = "vercel";

  function getServerCfg() {
    return window.XUPERTV_TIZEN_SERVERS || {
      vercel: "https://tizen-server.vercel.app",
      lan: "http://192.168.1.40:8910",
      custom: "",
      mode: "vercel",
      active: "https://tizen-server.vercel.app",
    };
  }

  function getModalItems() {
    var box = document.getElementById("dialog-tizen-server");
    if (!box) return [];
    return Array.prototype.slice.call(box.querySelectorAll(".dts-focusable"));
  }

  function focusModalItem(idx) {
    var items = getModalItems();
    if (!items.length) return;
    if (idx < 0) idx = 0;
    if (idx >= items.length) idx = items.length - 1;
    modalFocusIdx = idx;
    for (var i = 0; i < items.length; i++) {
      items[i].classList.toggle("is-focused", i === idx);
    }
    try {
      items[idx].focus();
    } catch (e) {}
  }

  function setModalStatus(msg, kind) {
    var el = document.getElementById("dts-status");
    if (!el) return;
    el.textContent = msg || "";
    el.className = "dts-status" + (kind ? " is-" + kind : "");
  }

  function updatePresetButtons(mode) {
    selectedMode = mode || "vercel";
    var btns = document.querySelectorAll("#dialog-tizen-server .dts-preset");
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle("is-selected", btns[i].getAttribute("data-mode") === selectedMode);
    }
  }

  function applyPreset(mode) {
    var cfg = getServerCfg();
    var input = document.getElementById("dts-input");
    updatePresetButtons(mode);
    if (!input) return;
    if (mode === "vercel") {
      input.value = cfg.vercel;
      setModalStatus("Modo Vercel (Nube): sin depender de tu laptop.", "");
    } else if (mode === "lan") {
      input.value = cfg.lan || "http://192.168.1.40:8910";
      setModalStatus("Modo LAN: incluye proxy completo y FFmpeg Relay en tu PC.", "");
    } else {
      input.value = cfg.custom || input.value || "";
      setModalStatus("Modo Personalizado: ingresa la URL de tu servidor.", "");
    }
  }

  function normalizeServerUrl(raw) {
    var s = String(raw || "").trim().replace(/\/+$/, "");
    if (!s) return "";
    if (!/^https?:\/\//i.test(s)) s = "http://" + s;
    return s;
  }

  function testServerConnection(url, cb) {
    var target = normalizeServerUrl(url);
    if (!target) return cb(new Error("Ingresa una dirección válida (ej. https://tizen-server.vercel.app)"));
    setModalStatus("Probando conexión con " + target + "...", "");
    var xhr = new XMLHttpRequest();
    xhr.timeout = 7000;
    xhr.open("GET", target + "/health", true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          var data = JSON.parse(xhr.responseText);
          if (data && data.ok) {
            var modeTag = data.mode === "vercel-serverless" ? "Vercel Serverless" : "Servidor LAN";
            var ff = data.relayAvailable ? "FFmpeg OK" : "Sin FFmpeg local";
            setModalStatus("Conectado · " + modeTag + " (" + data.version + " · " + ff + ")", "ok");
            return cb(null, data);
          }
        } catch (e) {}
      }
      setModalStatus("No se pudo conectar (HTTP " + xhr.status + "). Revisa la URL o prueba otro modo.", "err");
      cb(new Error("HTTP " + xhr.status));
    };
    xhr.onerror = function () {
      setModalStatus("Sin respuesta de " + target + ". Verifica Internet o el servidor LAN.", "err");
      cb(new Error("network error"));
    };
    xhr.ontimeout = function () {
      setModalStatus("Tiempo agotado conectando con " + target, "err");
      cb(new Error("timeout"));
    };
    try {
      xhr.send(null);
    } catch (e) {
      setModalStatus("Error: " + e.message, "err");
      cb(e);
    }
  }

  function openServerModal() {
    var overlay = document.getElementById("dialog-tizen-server");
    var input = document.getElementById("dts-input");
    if (!overlay || !input) return;
    var cfg = getServerCfg();
    serverModalOpen = true;
    updatePresetButtons(cfg.mode || "vercel");
    input.value = (window.XUPERTV_API && window.XUPERTV_API.devServiceUrl) || cfg.vercel;
    setModalStatus("Servidor activo (" + selectedMode + "): " + input.value, "");
    overlay.classList.add("is-open");
    focusModalItem(0);
  }

  function closeServerModal() {
    var overlay = document.getElementById("dialog-tizen-server");
    if (!overlay) return;
    serverModalOpen = false;
    overlay.classList.remove("is-open");
    var input = document.getElementById("dts-input");
    try { input && input.blur(); } catch (e) {}
  }

  function saveServerUrl() {
    var input = document.getElementById("dts-input");
    var url = normalizeServerUrl(input && input.value);
    if (!url) {
      setModalStatus("URL inválida", "err");
      return;
    }
    var cfg = getServerCfg();
    var modeToSave = selectedMode;
    if (url === cfg.vercel) modeToSave = "vercel";
    else if (modeToSave === "lan") {
      cfg.lan = url;
      try { localStorage.setItem("xuper_tizen_lan_url", url); } catch (e) {}
    } else if (modeToSave === "custom") {
      cfg.custom = url;
      try { localStorage.setItem("xuper_tizen_custom_url", url); } catch (e) {}
    }
    cfg.mode = modeToSave;
    cfg.active = url;
    try {
      localStorage.setItem("xuper_tizen_server_mode_v2", modeToSave);
      localStorage.setItem("xuper_tizen_server_url", url);
    } catch (e) {}
    if (window.XUPERTV_API) window.XUPERTV_API.devServiceUrl = url;
    testServerConnection(url, function (err) {
      if (!err) {
        setTimeout(function () {
          closeServerModal();
          window.location.reload();
        }, 700);
      }
    });
  }

  function bindServerModal() {
    var btnTest = document.getElementById("dts-btn-test");
    var btnSave = document.getElementById("dts-btn-save");
    var btnClose = document.getElementById("dts-btn-close");
    var input = document.getElementById("dts-input");
    var pVercel = document.getElementById("dts-preset-vercel");
    var pLan = document.getElementById("dts-preset-lan");
    var pCustom = document.getElementById("dts-preset-custom");
    if (pVercel) pVercel.onclick = function () { applyPreset("vercel"); };
    if (pLan) pLan.onclick = function () { applyPreset("lan"); };
    if (pCustom) pCustom.onclick = function () { applyPreset("custom"); };
    if (btnTest) btnTest.onclick = function () { testServerConnection(input && input.value, function () {}); };
    if (btnSave) btnSave.onclick = saveServerUrl;
    if (btnClose) btnClose.onclick = closeServerModal;
  }

  /* Captura temprana para tecla ROJA (configurar servidor LAN) y navegación del modal */
  document.addEventListener(
    "keydown",
    function (ev) {
      var code = ev.keyCode || ev.which;
      var key = ev.key || "";

      if (serverModalOpen) {
        if (code === 10009 || code === 27 || key === "Back" || key === "Escape") {
          ev.preventDefault();
          ev.stopPropagation();
          closeServerModal();
          return;
        }
        var active = document.activeElement;
        var inInput = active && active.id === "dts-input";
        if (code === 38) {
          ev.preventDefault();
          ev.stopPropagation();
          if (modalFocusIdx >= 4) focusModalItem(3);
          else if (modalFocusIdx === 3) focusModalItem(0);
          return;
        }
        if (code === 40) {
          ev.preventDefault();
          ev.stopPropagation();
          if (modalFocusIdx <= 2) focusModalItem(3);
          else if (modalFocusIdx === 3) focusModalItem(4);
          return;
        }
        if (!inInput && (code === 37 || code === 39)) {
          ev.preventDefault();
          ev.stopPropagation();
          focusModalItem(modalFocusIdx + (code === 39 ? 1 : -1));
          return;
        }
        if (code === 13 && !inInput) {
          ev.preventDefault();
          ev.stopPropagation();
          var items = getModalItems();
          if (items[modalFocusIdx] && items[modalFocusIdx].click) items[modalFocusIdx].click();
          return;
        }
        return;
      }

      /* Tecla ROJA (403) en pantallas que no son el reproductor abre el diálogo de servidor LAN */
      if (code === 403 || key === "ColorF0Red") {
        var playerScreen = document.getElementById("screen-player");
        var inPlayer = playerScreen && playerScreen.classList.contains("is-active");
        if (!inPlayer) {
          ev.preventDefault();
          ev.stopPropagation();
          openServerModal();
        }
      }
    },
    true
  );

  window.XuperTizen = {
    isTizen: isTizen,
    hasWebApis: hasWebApis,
    openServerModal: openServerModal,
    closeServerModal: closeServerModal,
    getDeviceInfo: getTizenDeviceInfo,
    exitApp: exitSamsungApp,
  };

  registerSamsungKeys();
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bindServerModal, false);
  } else {
    bindServerModal();
  }
})();
