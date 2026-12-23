/* Capa de compatibilidad AVPlay (Samsung Tizen 3.0 / UN50MU6103).
 *
 * Envuelve webapis.avplay con la misma interfaz que un elemento <video> HTML5
 * para conservar intactos todos los controles visuales, barras de progreso,
 * subtítulos HTML (#player-subtitles), navegación de episodios y manejo de
 * errores de XuperTV.
 *
 * En navegadores de escritorio (sin webapis.avplay) devuelve el <video> real
 * sin alterar su comportamiento.
 */
(function () {
  "use strict";

  function hasAvPlay() {
    return (
      typeof window.webapis !== "undefined" &&
      window.webapis &&
      typeof window.webapis.avplay !== "undefined"
    );
  }

  function setAvPlayVisualActive(active) {
    try {
      document.documentElement.classList.toggle("tizen-avplay-active", !!active);
      document.body.classList.toggle("tizen-avplay-active", !!active);
    } catch (e) {}
  }

  function createAvPlayProxy(videoEl) {
    if (!hasAvPlay()) return videoEl;

    var av = window.webapis.avplay;
    var listeners = {};
    var state = {
      src: "",
      currentTime: 0,
      duration: NaN,
      paused: true,
      ended: false,
      readyState: 0,
      videoWidth: 0,
      videoHeight: 0,
      error: null,
      volume: 1,
      muted: false,
      playbackRate: 1,
      mode: "live",
      isLive: true,
      aspectMode: "contain",
      prepared: false,
      opening: false,
      sourceChild: null,
    };

    function emit(name, detail) {
      var ev = { type: name, target: proxy, detail: detail };
      var handler = proxy["on" + name];
      if (typeof handler === "function") {
        try {
          handler.call(proxy, ev);
        } catch (e) {}
      }
      var list = listeners[name] || [];
      for (var i = 0; i < list.length; i++) {
        try {
          list[i].call(proxy, ev);
        } catch (e) {}
      }
    }

    function safeState() {
      try {
        return av.getState();
      } catch (e) {
        return "NONE";
      }
    }

    function stopAndClose() {
      state.prepared = false;
      state.opening = false;
      state.paused = true;
      state.readyState = 0;
      try {
        var st = safeState();
        if (st === "PLAYING" || st === "PAUSED" || st === "READY") {
          av.stop();
        }
      } catch (e) {}
      try {
        av.close();
      } catch (e) {}
      setAvPlayVisualActive(false);
    }

    function applyDisplayRect() {
      var w = (window.screen && window.screen.width) || 1920;
      var h = (window.screen && window.screen.height) || 1080;
      /* En TVs UHD Tizen 3.0 (UN50MU6103), el plano de coordenadas de AVPlay
         trabaja en base 1920x1080 aunque el panel sea 3840x2160. */
      if (w > 1920 || h > 1080) {
        w = 1920;
        h = 1080;
      }
      try {
        av.setDisplayRect(0, 0, w, h);
      } catch (e) {}
    }

    function setAspectMode(mode) {
      state.aspectMode = mode || "contain";
      var map = {
        original: "PLAYER_DISPLAY_MODE_LETTER_BOX",
        contain: "PLAYER_DISPLAY_MODE_LETTER_BOX",
        fill: "PLAYER_DISPLAY_MODE_FULL_SCREEN",
        cover: "PLAYER_DISPLAY_MODE_CROPPED_FULL",
        zoom: "PLAYER_DISPLAY_MODE_CROPPED_FULL",
      };
      var tizenMode = map[state.aspectMode] || "PLAYER_DISPLAY_MODE_LETTER_BOX";
      try {
        var st = safeState();
        if (st === "IDLE" || st === "READY" || st === "PLAYING" || st === "PAUSED") {
          av.setDisplayMethod(tizenMode);
        }
      } catch (e) {}
    }

    function updateVideoDimensions() {
      var foundW = 0, foundH = 0;
      try {
        var cur = av.getCurrentStreamInfo ? av.getCurrentStreamInfo() : null;
        if (cur && cur.length) {
          for (var c = 0; c < cur.length; c++) {
            if (cur[c] && cur[c].type === "VIDEO" && cur[c].extra_info) {
              var ci = JSON.parse(cur[c].extra_info);
              if (ci && Number(ci.Width) > 0 && Number(ci.Height) > 0) {
                foundW = Number(ci.Width);
                foundH = Number(ci.Height);
                break;
              }
            }
          }
        }
      } catch (e) {}
      if (!foundW) {
        try {
          var tracks = av.getTotalTrackInfo ? av.getTotalTrackInfo() : [];
          for (var i = 0; i < tracks.length; i++) {
            if (tracks[i] && tracks[i].type === "VIDEO" && tracks[i].extra_info) {
              var info = JSON.parse(tracks[i].extra_info);
              if (info && Number(info.Width) > 0 && Number(info.Height) > 0) {
                foundW = Number(info.Width);
                foundH = Number(info.Height);
                break;
              }
            }
          }
        } catch (e) {}
      }
      if (foundW > 0 && foundH > 0) {
        state.videoWidth = foundW;
        state.videoHeight = foundH;
      }
    }

    function openAndPrepare(url) {
      stopAndClose();
      state.src = String(url || "");
      state.error = null;
      state.ended = false;
      state.currentTime = 0;
      state.duration = NaN;
      state.videoWidth = 0;
      state.videoHeight = 0;
      if (window.__xuper && window.__xuper.state && window.__xuper.state.playerMode) {
        state.mode = window.__xuper.state.playerMode;
      }
      state.isLive = state.mode === "live";

      if (!state.src) return;

      state.opening = true;
      setAvPlayVisualActive(true);
      emit("waiting");

      try {
        av.open(state.src);
        applyDisplayRect();
        setAspectMode(state.aspectMode);
        try {
          av.setBufferingParam("PLAYER_BUFFER_FOR_PLAY", "PLAYER_BUFFER_SIZE_IN_SECOND", state.isLive ? 2 : 4);
          av.setBufferingParam("PLAYER_BUFFER_FOR_RESUME", "PLAYER_BUFFER_SIZE_IN_SECOND", state.isLive ? 3 : 6);
        } catch (e) {}

        av.setListener({
          onbufferingstart: function () {
            if (state.readyState < 3) state.readyState = 2;
            emit("waiting");
          },
          onbufferingprogress: function () {},
          onbufferingcomplete: function () {
            state.readyState = 4;
            if (!state.videoWidth) updateVideoDimensions();
            emit("canplay");
            if (!state.paused) emit("playing");
          },
          oncurrentplaytime: function (ms) {
            state.currentTime = Math.max(0, (Number(ms) || 0) / 1000);
            if (state.readyState < 3) state.readyState = 3;
            if (!state.videoWidth && state.currentTime > 0.5) updateVideoDimensions();
            emit("timeupdate");
          },
          onevent: function () {},
          onerror: function (eventType) {
            state.opening = false;
            state.error = {
              code: 3,
              message: "AVPlay error: " + String(eventType || "desconocido"),
            };
            emit("error");
          },
          onstreamcompleted: function () {
            state.ended = true;
            state.paused = true;
            try {
              av.stop();
            } catch (e) {}
            emit("ended");
          },
        });

        av.prepareAsync(
          function () {
            state.opening = false;
            state.prepared = true;
            state.readyState = 3;
            /* Reaplicar superficie y modo de aspecto en estado READY
               (requerido por varios firmwares Samsung Tizen 3.0 en VOD). */
            applyDisplayRect();
            setAspectMode(state.aspectMode);
            try {
              var durMs = av.getDuration();
              state.duration = durMs > 0 ? durMs / 1000 : Infinity;
            } catch (e) {
              state.duration = Infinity;
            }
            updateVideoDimensions();
            emit("loadedmetadata");
            emit("canplay");
            try {
              av.play();
              state.paused = false;
              emit("playing");
            } catch (playErr) {
              state.error = { code: 3, message: "AVPlay play error: " + playErr.message };
              emit("error");
            }
          },
          function (prepErr) {
            state.opening = false;
            state.error = {
              code: 4,
              message: "AVPlay prepareAsync error: " + ((prepErr && prepErr.message) || String(prepErr || "")),
            };
            emit("error");
          }
        );
      } catch (openErr) {
        state.opening = false;
        state.error = {
          code: 4,
          message: "AVPlay open error: " + ((openErr && openErr.message) || String(openErr || "")),
        };
        emit("error");
      }
    }

    /* Suspensión limpia obligatoria en Tizen al pasar a segundo plano */
    document.addEventListener("visibilitychange", function () {
      try {
        if (document.hidden) {
          var st = safeState();
          if (st === "PLAYING" || st === "PAUSED") av.suspend();
        } else {
          av.restore();
        }
      } catch (e) {}
    });

    var proxy = {
      id: "player-video",
      classList: videoEl.classList,
      style: videoEl.style,
      get firstChild() {
        return state.sourceChild;
      },
      get src() {
        return state.src;
      },
      set src(v) {
        state.src = String(v || "");
      },
      get currentSrc() {
        return state.src;
      },
      get currentTime() {
        return state.currentTime;
      },
      set currentTime(sec) {
        if (state.isLive) return;
        var targetSec = Math.max(0, Number(sec) || 0);
        if (!state.prepared) return;
        try {
          var st = safeState();
          if (st === "PLAYING" || st === "PAUSED" || st === "READY") {
            av.seekTo(
              Math.round(targetSec * 1000),
              function () {
                state.currentTime = targetSec;
                emit("timeupdate");
              },
              function () {}
            );
          }
        } catch (e) {}
      },
      get duration() {
        return state.duration;
      },
      get paused() {
        return state.paused;
      },
      get ended() {
        return state.ended;
      },
      get readyState() {
        return state.readyState;
      },
      get videoWidth() {
        return state.videoWidth;
      },
      get videoHeight() {
        return state.videoHeight;
      },
      get error() {
        return state.error;
      },
      get buffered() {
        return {
          length: state.prepared ? 1 : 0,
          start: function () { return 0; },
          end: function () { return state.currentTime + 8; },
        };
      },
      get volume() {
        return state.volume;
      },
      set volume(v) {
        state.volume = v;
      },
      get muted() {
        return state.muted;
      },
      set muted(v) {
        state.muted = !!v;
      },
      get playbackRate() {
        return state.playbackRate;
      },
      set playbackRate(v) {
        state.playbackRate = Number(v) || 1;
      },
      getAttribute: function (attr) {
        if (attr === "src") return state.src;
        return videoEl.getAttribute(attr);
      },
      removeAttribute: function (attr) {
        if (attr === "src") {
          state.src = "";
          state.sourceChild = null;
        } else {
          videoEl.removeAttribute(attr);
        }
      },
      appendChild: function (child) {
        state.sourceChild = child;
        if (child && typeof child.getAttribute === "function") {
          var s = child.getAttribute("src");
          if (s) state.src = s;
        }
        return child;
      },
      removeChild: function () {
        state.sourceChild = null;
      },
      addEventListener: function (name, fn) {
        if (!listeners[name]) listeners[name] = [];
        listeners[name].push(fn);
      },
      removeEventListener: function (name, fn) {
        if (!listeners[name]) return;
        listeners[name] = listeners[name].filter(function (f) { return f !== fn; });
      },
      load: function () {
        if (!state.src) {
          stopAndClose();
        }
      },
      play: function () {
        if (!state.src) return;
        var st = safeState();
        if (state.prepared && st === "PAUSED") {
          try {
            av.play();
            state.paused = false;
            emit("playing");
          } catch (e) {}
          return;
        }
        if (!state.prepared && !state.opening) {
          openAndPrepare(state.src);
        }
      },
      pause: function () {
        if (!state.src) {
          stopAndClose();
          return;
        }
        try {
          if (safeState() === "PLAYING") {
            av.pause();
            state.paused = true;
            emit("pause");
          }
        } catch (e) {}
      },
      setMode: function (m) {
        state.mode = m === "vod" ? "vod" : "live";
        state.isLive = state.mode === "live";
      },
      setAspectMode: setAspectMode,
      selectAudioTrack: function (trackIdx) {
        try {
          var st = safeState();
          if (st !== "PLAYING" && st !== "PAUSED") return false;
          var tracks = av.getTotalTrackInfo() || [];
          var audioTracks = [];
          for (var i = 0; i < tracks.length; i++) {
            if (tracks[i] && tracks[i].type === "AUDIO") audioTracks.push(tracks[i]);
          }
          var target = audioTracks[trackIdx];
          if (target && typeof target.index !== "undefined") {
            av.setSelectTrack("AUDIO", target.index);
            return true;
          }
        } catch (e) {}
        return false;
      },
      stopAndClose: stopAndClose,
      isAvPlayProxy: true,
    };

    window.XuperAVPlay.stopAll = stopAndClose;
    window.XuperAVPlay.activeProxy = proxy;
    return proxy;
  }

  window.XuperAVPlay = {
    available: hasAvPlay,
    createProxy: createAvPlayProxy,
    stopAll: function () {},
    activeProxy: null,
  };
})();
