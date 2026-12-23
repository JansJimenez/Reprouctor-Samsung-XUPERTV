const fs = require('fs');

const app = fs.readFileSync('webos/fidelity/js/app.js', 'utf8');
const srv = fs.readFileSync('webos/services/com.webosflux.xuptertv.fidelity.service/index.js', 'utf8');
const proxy = fs.readFileSync('webos/services/com.webosflux.xuptertv.fidelity.service/proxy.js', 'utf8');
const dnsx = fs.readFileSync('webos/services/com.webosflux.xuptertv.fidelity.service/dnsx.js', 'utf8');
const servicesJson = JSON.parse(fs.readFileSync('webos/services/com.webosflux.xuptertv.fidelity.service/services.json', 'utf8'));
const relay = fs.readFileSync('webos/services/com.webosflux.xuptertv.fidelity.service/ffmpeg-relay.js', 'utf8');
const magis = fs.readFileSync('webos/services/com.webosflux.xuptertv.fidelity.service/magis.js', 'utf8');

const checks = [
  { name: '1. forceRelay present in app.js', ok: app.indexOf('forceRelay') !== -1 },
  { name: '2. resolveSmooth call in app.js', ok: app.indexOf('resolveSmooth') !== -1 },
  { name: '3. resolveSmooth registered in index.js', ok: /service\.register\(["']resolveSmooth["']/.test(srv) },
  { name: '4. relay.register called in index.js', ok: srv.indexOf('relay.register') !== -1 },
  { name: '5. resolveHostIp mandatory in proxy.js', ok: proxy.indexOf('function resolveHostIp') !== -1 },
  { name: '6. Real SNI with CacheFly fallback in proxy.js', ok: proxy.indexOf('servername:') !== -1 && /["']cachefly\.net["']/.test(proxy) },
  { name: '7. Multi-cloud DoH pool in dnsx.js', ok: dnsx.indexOf('doh.dns.sb') !== -1 && dnsx.indexOf('dns.alidns.com') !== -1 },
  { name: '8. Modo Fluido reads the local proxy first in index.js', ok: /proxyUrl\s*:\s*\w+/.test(srv) && /proxy\.baseUrl\(\)\s*\+\s*["']\/media\//.test(srv) },
  { name: '9. services.json declares only private commands (Luna compatibility)', ok: !!(servicesJson.services && servicesJson.services[0] && servicesJson.services[0].commands && servicesJson.services[0].commands.length) && servicesJson.services[0].commands.every(function (command) { return command && command.public === false; }) },
  { name: '10. ffmpeg self-test deferred until after Luna', ok: /setTimeout\([\s\S]{0,160}ensureExecutable\(/.test(relay) },
  { name: '11. Seed pool rescue for regional blocks (portal100024)', ok: magis.indexOf('portal100024') !== -1 && magis.indexOf('function rescueSeed') !== -1 && magis.indexOf('markSeedDead') !== -1 },
  { name: '12. No function declarations inside blocks (webOS 3.x V8 3.28)', ok: (function () {    const dir = 'webos/services/com.webosflux.xuptertv.fidelity.service';
    const control = /^\s*(if|else|try|catch|for|while|switch|case)\b[^\n]*\{\s*$/;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.js')) continue;
      const lines = fs.readFileSync(dir + '/' + name, 'utf8').split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        if (!/^\s+function\s+\w+\s*\(/.test(lines[i])) continue;
        for (let j = i - 1; j >= 0 && j >= i - 4; j--) {
          if (!lines[j].trim()) continue;
          if (control.test(lines[j])) return false;
          break;
        }
      }
    }
    return true;
  })() },
  { name: '13. Modo Fluido: fMP4 en todas las versiones (como XuperMH), watchdog anti-pantalla-negra', ok: (function () {
    const relay = fs.readFileSync('webos/services/com.webosflux.xuptertv.fidelity.service/ffmpeg-relay.js', 'utf8');
    const app = fs.readFileSync('webos/fidelity/js/app.js', 'utf8');
    const index = fs.readFileSync('webos/services/com.webosflux.xuptertv.fidelity.service/index.js', 'utf8');
    const parts = [
      /["']ts["']\s*===\s*t\.container/.test(relay),
      /["']\/t\/["']/.test(relay),
      /["']mpegts["']/.test(relay),
      /aresample=async=1/.test(relay),
      /avoid_negative_ts/.test(relay),
      /i\.container\s*=\s*n/.test(app),
      /function kr\(/.test(app),
      /Watchdog: Modo Fluido/.test(app),
      /container\s*:\s*d/.test(index),
      /return\s*["']mp4["']/.test(app),
      /smoothSeekRetryKey/.test(app),
      /xSmoothSeekRestart/.test(app),
      !/e > 0 && e < 4 \? ["']ts["']/.test(app)
    ];
    return parts.every(Boolean);
  })() },
  { name: '14. TV en vivo: liveFavorites, botones Buscar/Filtrar/Favoritos/Todos y foco estable', ok: (function () {
    const app = fs.readFileSync('webos/fidelity/js/app.js', 'utf8');
    const parts = [
      app.indexOf('liveFavorites') !== -1,
      app.indexOf('liveFavoritesOnly') !== -1,
      /f-fav/.test(app) || /pc-channel-fav/.test(app),
      /f-all/.test(app) || /selectAllLiveChannels/.test(app),
      /f-srch/.test(app) || /openLiveChannelSearch/.test(app),
      /ColorF2Yellow/.test(app) || /toggleChannelFavoriteDirect/.test(app)
    ];
    return parts.every(Boolean);
  })() },
  { name: '15. Carrusel de Catálogo: riel .catalog-rail y loop horizontal estilo Netflix', ok: (function () {
    const app = fs.readFileSync('webos/fidelity/js/app.js', 'utf8');
    const css = fs.existsSync('webos/fidelity/css/clean.css') ? fs.readFileSync('webos/fidelity/css/clean.css', 'utf8') : '';
    const parts = [
      app.indexOf('catalog-rail') !== -1,
      /rail\.scrollLeft\s*=\s*0/.test(app) || /scrollLeft/.test(app),
      css.indexOf('.catalog-rail') !== -1
    ];
    return parts.every(Boolean);
  })() },
  { name: '16. TV en vivo: sin seeks ni currentTime forzado en canales 24/7', ok: (function () {
    const app = fs.readFileSync('webos/fidelity/js/app.js', 'utf8');
    const parts = [
      /liveRecoverFromError/.test(app),
      !/liveLatencyGuard/.test(app) || !/currentTime\s*=\s*\w*liveLatencyGuard/.test(app),
      !/is247[\s\S]{0,120}currentTime\s*=\s*0/.test(app)
    ];
    return parts.every(Boolean);
  })() },
  { name: '17. HLS: MEDIA-SEQUENCE monotonica en todo canal en vivo (24/7 con ventana corta + EXT-X-START; normales completos; VOD/ENDLIST intactos)', ok: (function () {
    const parts = [
      proxy.indexOf('hlsSeqMap') !== -1,
      proxy.indexOf('hlsSeqNext') !== -1,
      proxy.indexOf('#EXT-X-START:TIME-OFFSET=-15') !== -1,
      /segStarts\.length\s*>=\s*5/.test(proxy),
      /EXT-X-PLAYLIST-TYPE:VOD/.test(proxy) && /EXT-X-ENDLIST/.test(proxy),
      /is247/.test(proxy),
      /if \(is247 && !finite\) \{/.test(proxy),
      /if \(!finite && (!isMaster && )?state && state\.isLive\) \{/.test(proxy)
    ];
    return parts.every(Boolean);
  })() }
];

let allOk = true;
checks.forEach(c => {
  console.log(`${c.name}: ${c.ok ? 'PASS' : 'FAIL'}`);
  if (!c.ok) allOk = false;
});

if (allOk) {
  console.log('\nSUCCESS: All AGENTS.md rules verified!');
  process.exit(0);
} else {
  console.error('\nFAILURE: Missing critical components!');
  process.exit(1);
}
