<div align="center">

# XuperTV para LG webOS

**Port comunitario de XuperTV para televisores LG webOS** — aplicación HTML/CSS/JS con catálogo, TV en vivo, navegación con mando, reproducción directa y relay FFmpeg local para títulos que lo necesitan.

![webOS](https://img.shields.io/badge/webOS-1–6-a50034?style=flat-square&logo=lg&logoColor=white)
![compatibilidad](https://img.shields.io/badge/webOS-1.x%20a%20versiones%20modernas-4285F4?style=flat-square&logo=lg&logoColor=white)
![1920x1080](https://img.shields.io/badge/render-1920%C3%971080-0b7285?style=flat-square)
![versión](https://img.shields.io/badge/IPK-3.1.109-c91923?style=flat-square)
![licencia](https://img.shields.io/badge/c%C3%B3digo-MIT-2ea44f?style=flat-square)

[Instalación](#instalación-en-el-televisor) ·
[Compilar](#compilar-el-ipk) ·
[Arquitectura](#arquitectura) ·
[Desarrollo local](#desarrollo-local) ·
[Problemas frecuentes](#problemas-frecuentes) ·
[Contribuir](#contribuir)

</div>

![Inicio con el catálogo real](docs/screenshots/home.jpg)

---

## Qué es esto

Una implementación comunitaria para televisores LG con webOS. La interfaz está
reescrita en HTML/CSS/JavaScript para los navegadores antiguos y modernos de
webOS, y un servicio Node local del televisor resuelve catálogo, búsqueda,
detalle, canales en vivo y URLs de reproducción.

El objetivo es que en un LG de 2019 se sienta como la app de Android TV:
misma disposición, mismos recursos gráficos, mismo mando a distancia.

| | |
|---|---|
| **Compatibilidad objetivo** | webOS 1.x · 2.x · 3.x/3.5 · 4.x · 5.x · 6.x y generaciones posteriores |
| **ID de paquete** | `com.webosflux.xuptertv.fidelity` |
| **Versión actual** | `3.1.109` |
| **Runtime** | Chromium (web app) + servicio Node del TV |
| **Dependencias en el TV** | ninguna: FFmpeg viaja dentro del IPK |

## Estado actual

| Área | Estado |
|---|---|
| Inicio, detalle, búsqueda, historial, favoritos y ajustes | ✅ funcionando con datos reales |
| TV en vivo | ✅ categorías, búsqueda, favoritos y navegación con mando |
| Addons M3U | ✅ se añaden desde el panel de TV |
| Catálogo VOD (películas, series, anime y novelas) | ✅ filas ligeras, paginación y «Ver más» |
| Reproductor VOD (HLS/TS/MP4) | ✅ funcionando |
| Audio y subtítulos reales del portal | ✅ selector en el panel y en «Ajuste de reproducir» |
| Series: temporadas y episodios | ✅ navegador tipo Netflix dentro del reproductor |
| «Modo fluido» (relay FFmpeg local) | ✅ por título; fMP4 en todas las versiones y rescate de audio sin imagen (H.264 → TS → Normal) |
| Anti-lag en películas largas | ✅ detector de congelamiento del decodificador + hasta 6 rescates por título |
| Letterbox | ✅ franjas de películas anchas/angostas en negro puro |
| Audio y subtítulos | ✅ preferencia de audio por serie y selección de subtítulos |
| DNS alterado por la operadora | ✅ DNS-over-HTTPS multi-resolvedor + diagnóstico |
| TV en vivo con timestamps HLS absolutos | ✅ normalización y colchón de segmentos desde 3.0.4 |
| Modo desarrollador / instalación por IPK | ✅ |
| DRM, geobloqueo, control parental del portal | ❌ fuera de alcance (no se elude nada) |

Detalle fino de lo que falta en
[`DIFERENCIAS_PENDIENTES.md`](webos/fidelity/DIFERENCIAS_PENDIENTES.md).

## Novedades de la 3.1.109

- **Se termina el cambio automático a Modo Fluido**: en webOS 4+ y modelos
  modernos la app ya no se pasa sola a Fluido. Si Normal da imagen —aunque se vea
  con tirones— se queda en Normal. Antes, un rescate automático la pasaba a Fluido
  y el título quedaba en negro.
- **El rescate automático se mantiene solo donde hace falta**: webOS 1/2/3 y
  modelos UB/UF/UG/LF, que necesitan el relay para decodificar. Si en esas TVs
  Normal da imagen, tampoco salta.
- **El cambio de idioma ya no cambia de modo** en TVs modernas: avisa que esa TV
  no puede cambiar el idioma en ese título.
- **Diagnóstico → Ver Modo Fluido** agrega **«Motivo del modo actual»** y el
  estado real del automático: `permitido (solo si Normal no da imagen)`,
  `bloqueado` o `desactivado en esta TV (solo manual)`.

## Novedades de la 3.1.108

- **Modo Fluido «siempre activado» en un título**: se purgan una sola vez las
  preferencias por título que dejaron las activaciones automáticas de versiones
  anteriores. Ese valor le ganaba al ajuste global, por eso una misma película
  abría siempre en Fluido aunque el ajuste estuviera en Normal.
- **Si Modo Fluido no se puede resolver**, la app guarda Normal para ese título,
  bloquea las reactivaciones automáticas y deja de mostrar «Fluido» mientras
  reproduce por el camino Normal.
- **Tras un fallo ya no se pierde el motivo**: el `errorText` del servicio se
  muestra en el aviso y en Diagnóstico.
- **Diagnóstico → Ver Modo Fluido** agrega el modo guardado del título, el ajuste
  global y **«Último intento de abrir un título»** con el error exacto.

## Novedades de la 3.1.107

- **Diagnóstico → «Ver Modo Fluido»**: un botón nuevo que muestra al instante el
  estado del relay, si `ffmpeg` es ejecutable en esa TV, su ruta, los módulos que
  no cargaron y las últimas líneas del log. Antes había que generar el reporte
  completo (red + sesión, hasta 45 s).
- También indica si el **Modo Fluido automático quedó bloqueado** para el título
  que se está viendo.

## Novedades de la 3.1.106

- **Modo Fluido deja de ser obligatorio.** La app forzaba y guardaba
  `Modo Fluido = Sí` en las TVs que detectaba como antiguas; ese valor quedaba
  como si fuera de fábrica y abría todos los títulos en Fluido. Ahora el ajuste
  por defecto es **Normal** en todas las TVs y el valor forzado se restaura una
  sola vez.
- **No se reactiva solo.** Cuando el Modo Fluido automático falla en un título,
  la app no lo vuelve a activar por su cuenta: queda en Normal y el espectador
  lo prende a mano si quiere.

## Novedades de la 3.1.105

- **Modo Fluido no puede quedar en pantalla negra sin avanzar.** El vigilante de
  arranque (15 s sin imagen) ahora se arma en **cada** intento, no una sola vez
  por título. Antes, si el primer intento caía a Normal, el segundo intento del
  relay quedaba sin vigilante y la pantalla se quedaba negra para siempre.
- **Se corta el bucle Normal → Fluido → Normal.** Cuando el relay no arranca, el
  título queda en Modo Normal y no se reactiva Modo Fluido solo.
- Reportado en webOS 22 (7.6.0-1902) con una película H.265: el relay y FFmpeg
  estaban sanos (fMP4 HEVC válido); el fallo era la lógica de rescate de la app.

## Novedades de la 3.1.104

- **Modo Fluido ya no rebota a Normal al instante.** El servicio podía responder
  «ffmpeg no es ejecutable en esta TV» mientras todavía estaba verificando o
  copiando el binario. Ahora espera y reintenta.
- **Audio sin imagen corregido.** En varias TVs (sobre todo webOS 3.x) el fMP4
  sonaba pero la pantalla quedaba negra. La app reintenta sola: primero pide
  **H.264**, luego **MPEG-TS** y recién después vuelve a Normal.
- **Menos lag en películas largas.** Si el decodificador nativo se congela con
  red y buffer sanos, se reabre el flujo en la posición actual; hasta 6 rescates
  por título en lugar de 2.
- **Letterbox negro.** Las franjas de arriba/abajo de películas más anchas o
  angostas que la pantalla ya no se ven grises.

Historial completo y archivos IPK en
[Releases](https://github.com/cristianco7/XUPER-HYDRA-PORT-WEBOS/releases).

## Versiones y pruebas

- **Release estable:** descarga siempre desde [Releases](https://github.com/cristianco7/XUPER-HYDRA-PORT-WEBOS/releases). Solo las versiones con tag y archivo IPK en esa página están disponibles para actualización dentro de la TV.
- **Build de prueba:** puede existir una versión superior en el código o en `dist/` antes de que se publique. Se prueba primero de forma manual; no se debe configurar como actualización automática hasta tener confirmación.
- **Reporte de TV en vivo:** si un canal salta, se congela o vuelve atrás, abre **Ajustes → Diagnóstico → Ver TV en vivo** tras reproducirlo. La pantalla registra tiempo, buffer, estado del reproductor y errores del proxy sin mostrar URL, token ni cabeceras.

## Capturas

| Inicio · Destacados | Películas (carrusel por categorías) |
|---|---|
| ![Destacados](docs/screenshots/featured.jpg) | ![Películas](docs/screenshots/movies.jpg) |

| TV en vivo · canales y favoritos | Ajustes · cuenta y diagnóstico |
|---|---|
| ![TV en vivo](docs/screenshots/live.jpg) | ![Ajustes](docs/screenshots/settings.jpg) |

## Funcionalidades

- **Inicio con 7 pestañas** (TV, Destacados, Película, Series, Kids, Anime,
  Explorar) y carrusel destacado, con el catálogo real del portal.
- **TV en vivo**: lista de canales, categorías, búsqueda, filtro, favoritos
  persistentes y atajo con tecla amarilla. El foco se mantiene en el canal
  visible al aplicar una búsqueda o filtro.
- **Detalle VOD**: sinopsis, reparto, géneros, temporadas, episodios y
  recomendaciones; el botón «Idioma» abre el mismo diálogo de audio/subtítulos
  que el reproductor.
- **Reproductor**: barra con auto-ocultado, seek, pausa, salto ±10 s, panel de
  ajustes, cambio de audio por el relay y subtítulos por el proxy local.
- **Series**: navegador de episodios a pantalla completa; elegir el episodio 6
  reproduce el episodio 6 y el detalle queda sincronizado al volver.
- **«Modo fluido»**: por título (`seriesId || id`), por defecto **Normal**;
  una película no hereda el modo de otra y una serie conserva la preferencia
  entre episodios.
- **Búsqueda** con teclado en pantalla, historial y resultados paginados.
- **Ajustes**: cuenta local, mi lista, compartir, bloqueo, configuración global,
  ayuda y «sobre nosotros».
- **Navegación completa con D-pad**, foco visible, botón Back y atajos de mando.
- **Sin dependencias externas en el televisor**: el binario FFmpeg (7.0.2 armhf,
  estático) se instala junto con la app.

## Instalación en el televisor

### La forma fácil (sin comandos)

Pensado para quien solo tiene el archivo y no quiere tocar una terminal:

1. Descarga el ZIP de la [última release](https://github.com/cristianco7/XUPER-HYDRA-PORT-WEBOS/releases/latest), o compila tu propio kit con `tools/make-kit.ps1`.
2. Extráela y haz **doble clic en `INSTALAR-XUPERTV.bat`**.
3. Escribe la **IP** del televisor y la **clave** que muestra la app
   *Developer Mode* (se pide una sola vez: el instalador la comprueba con la TV
   antes de copiar nada).
   Si no sabes la IP —o ha cambiado al reiniciar la TV— escribe **`B`** y el
   instalador la busca solo en tu red local (puerto 9922 o 22).
4. Espera a que diga **LISTO**: la app se abre sola en la TV.

No hace falta Node.js ni `ares-cli`: usa el cliente SSH que ya trae Windows
10/11. El instalador sube el IPK, lo instala con el servicio de webOS, verifica
la versión, comprueba que `ffmpeg` quedó ejecutable y abre la app. También avisa
si el PC y la TV están en redes distintas.

Detalles que resuelve solo, porque son la causa habitual de que falle:

- **Puerto**: las TV LG tienen el SSH del modo desarrollador en el **9922**
  (no en el 22). Prueba 9922 y 22 y usa el que responda.
- **Criptografía antigua**: webOS 4 lleva OpenSSH 6.1, que solo ofrece
  `ssh-rsa`/SHA-1 y OpenSSH 9 de Windows rechaza por defecto. El instalador
  reactiva esos algoritmos **solo para esa conexión**.
- **Copia**: usa el subsistema **SFTP** del modo desarrollador (la TV no trae
  `scp` ni `sftp-server` en el `PATH`); si fallara, reintenta con `scp -O`.
- **Cuenta**: el nombre de usuario cambia según el firmware (`prisoner` en la
  mayoría, `prisioner` en algunas TV). Se prueban los dos y se recuerda el que
  funcione en `tools/instalar-config.json`.
- **KEY SERVER**: si la TV lo tiene activado no acepta la clave como contraseña.
  En ese caso publica una clave privada cifrada en `http://IP:9991/webos_rsa`
  (lo mismo que hace `ares-novacom --getkey`). El instalador la descarga, la
  descifra con la passphrase de Developer Mode y entra con `ssh -i`. Se prueba
  primero la contraseña y, si falla, la llave; la clave se borra al terminar.

- Guía visual paso a paso (se abre sin internet, incluye **modo presentación**
  para grabar): [`docs/instalar/index.html`](docs/instalar/index.html)
- Guion del vídeo tutorial: [`docs/instalar/guion-video.md`](docs/instalar/guion-video.md)

### Instalación manual (ares-cli)

Requisitos:

- LG con **webOS 4.0 o superior** (probado en 4.10.2-29) y 1 GB de RAM.
- PC en la misma red que el televisor.
- [Node.js 18+](https://nodejs.org/) y `@webos-tools/cli`:
  ```bash
  npm i -g @webos-tools/cli
  ```
- Modo desarrollador activado en el televisor (app **Developer Mode** de LG,
  sesión con cuenta LG Developer, reinicio).

### 1. Emparejar el televisor

```bash
ares-setup-device            # añade el TV por IP; usuario: prisoner
ares-novacom --device tv --getkey   # instala la clave SSH
ares-device-info --device tv
```

### 2. Instalar el IPK

```bash
ares-install --device tv dist/com.webosflux.xuptertv.fidelity_<versión>_all.ipk
ares-launch  --device tv com.webosflux.xuptertv.fidelity
```

Si `ares-install` falla **después** de subir el paquete (pasa en algunos
webOS 4: el `ls`/`md5` posterior al upload no responde), usa el instalador
directo por SSH + Luna que incluye el repo:

```bash
TV_HOST=192.168.1.50 TV_PASS=tu_clave node tools/tv_deploy.mjs dist/com.webosflux.xuptertv.fidelity_<versión>_all.ipk
```

`tv_deploy.mjs` sube el IPK por SFTP a `/media/developer/temp/` y llama a
`com.webos.appInstallService/dev/install`. Es el camino que se usa a diario en
este proyecto porque es el único estable en el televisor de pruebas.

### 3. Comprobar que el relay quedó ejecutable

El empaquetado en Windows puede perder el bit de ejecución de FFmpeg. El script
de build lo repara (`tools/fix_ipk_modes.py`), pero si el «Modo fluido» no
arranca, verifícalo:

```bash
node tools/tv_exec.mjs "ls -l /media/developer/apps/usr/palm/services/com.webosflux.xuptertv.fidelity.service/ffmpeg"
# esperado: -rwxr-xr-x
```

Si aparece `-rw-r--r--`, reinstala el IPK generado con
`tools/build-ipk.ps1` (o aplica `chmod 755` por SSH).

Guía extendida, desinstalación y notas de red:
[`webos/INSTRUCCIONES_INSTALACION.md`](webos/INSTRUCCIONES_INSTALACION.md).

## Compilar el IPK

```bash
git clone https://github.com/cristianco7/XUPER-HYDRA-PORT-WEBOS.git
cd XUPER-HYDRA-PORT-WEBOS

# Windows (PowerShell): restaura FFmpeg si falta, empaqueta app + servicio y
# reescribe data.tar.gz para conservar el bit 0755 del binario.
powershell -NoProfile -ExecutionPolicy Bypass -File tools/build-ipk.ps1

# Linux/macOS
powershell -NoProfile -ExecutionPolicy Bypass -File tools/setup-ffmpeg.ps1 2>/dev/null || \
  tar -xJf tools/vendor/ffmpeg-7.0.2-armhf-static.tar.xz -C /tmp
ares-package webos/fidelity webos/services/com.webosflux.xuptertv.fidelity.service -o dist -e shots -e '*.md'
python3 tools/fix_ipk_modes.py dist/com.webosflux.xuptertv.fidelity_<versión>_all.ipk
```

Salida de referencia: el número y el hash cambian en cada compilación.

| Dato | Valor |
|---|---|
| Archivo | `dist/com.webosflux.xuptertv.fidelity_<versión>_all.ipk` |
| Tamaño | ~22 MiB |
| SHA-256 | mostrado al final de `tools/build-ipk.ps1` |

El IPK incluye la web app, el servicio Luna, `ffmpeg` (31,8 MB) y
`ffmpeg-LICENSE.txt`. Por eso pesa ~22 MB: es una instalación de un solo paso,
sin descargas en el televisor.

## Arquitectura

```
┌──────────────────────────── televisor LG (webOS) ──────────────────────────────┐
│                                                                                │
│  com.webosflux.xuptertv.fidelity            (web app · navegador webOS)         │
│  ├─ index.html + css/style.css              pantallas y foco D-pad             │
│  ├─ js/app.js                               navegación, panel, reproductor     │
│  ├─ data/portal.js                          snapshot del catálogo (pinta ya)   │
│  └─ config/api.js                           modo portal / estático / backend   │
│                    │  Luna (webOS.service)                                     │
│                    ▼                                                           │
│  com.webosflux.xuptertv.fidelity.service    (Node del TV · ES5)                │
│  ├─ magis.js        3DES + POST /api/portalCore  (home, search, detail,        │
│  │                  resolve, liveCategories, liveChannels, resolveLive)        │
│  ├─ proxy.js        proxy loopback para HLS/TS y subtítulos                    │
│  ├─ ffmpeg-relay.js relay local: TS/HEVC → fMP4 (hvc1) para «Modo fluido»      │
│  ├─ ts-indexer.js   índice de segmentos para seek                              │
│  └─ ffmpeg          binario 7.0.2 armhf estático (GPLv3)                       │
│                                                                                │
└────────────────────────────────────────────────────────────────────────────────┘
                    │ HTTPS (protocolo del portal, sesión anónima)
                    ▼
             portal Magis de XuperTV
```

Puntos clave:

- El portal **no manda cabeceras CORS** y el cuerpo va cifrado
  (`hex(base64(3DES-EDE/ECB/PKCS7(JSON)))`), así que el protocolo vive en el
  servicio Node, nunca en la página.
- La página pinta al instante con `data/portal.js` y luego refresca desde el
  servicio; búsqueda, detalle y `resolve` siempre van en vivo.
- `resolve` devuelve `{base}/vod/{mediaId}_media.{ts|mp4}`. Los TS se sirven a
  través del proxy loopback como HLS; el «Modo fluido» añade el relay FFmpeg
  para que el decodificador del TV reciba fMP4 en lugar de MPEG-TS.
- En el televisor no se descarga nada: FFmpeg y el servicio viajan en el IPK.

## Desarrollo local

La app detecta `?service=http://127.0.0.1:8910` y usa un espejo HTTP del
servicio en lugar de Luna, así que se puede trabajar en el PC con Chromium.

```bash
# terminal 1 — espejo del servicio (catálogo, vivo, resolve, proxy de medios)
node tools/dev_service.mjs 8910

# terminal 2 — web app
cd webos/fidelity
python -m http.server 8899 --bind 127.0.0.1
```

Abre `http://127.0.0.1:8899/index.html?service=http://127.0.0.1:8910`.

Enlaces directos:

```
?screen=welcome
?screen=home&tab=0..6
?screen=detail&vod=1
?screen=search&q=dragon
?screen=settings&panel=0..6
?screen=player                       (TV en vivo)
?screen=player&channels=1            (panel de canales abierto)
?screen=player&mode=vod&vod=3        (VOD)
```

Consola del navegador (`window.__xuper`):

```js
__xuper.state                  // pantalla, foco, canal, episodio, modo…
__xuper.vod                    // catálogo cargado
__xuper.channels               // canales en vivo del portal
__xuper.service('search', {value: 'dragon'}, console.log)
__xuper.key(38)                // simula una tecla del mando
__xuper.show('player')
__xuper.openPlayer('vod', 3)
```

> En Chromium de escritorio no hay decodificador H.265: el vídeo real solo se
> valida en el televisor. Todo lo demás (foco, filtros, listas, paneles) se
> puede probar en el PC.

## Modo fluido (relay FFmpeg)

Algunos VOD del portal llegan en MPEG-TS con HEVC y el reproductor de webOS 4
los entrecorta. El «Modo fluido» arranca un FFmpeg local que copia los streams
(`-c copy`) a un fMP4 con etiqueta `hvc1` y lo sirve en
`http://127.0.0.1:8787/s/<token>.mp4`.

- Se elige **por título**: una película no hereda el ajuste de otra y una
  serie lo mantiene entre episodios.
- El modo Normal usa el proxy directo. El modo Fluido resuelve una URL local
  del relay y entrega **MP4 fragmentado** en todas las versiones de webOS.
- Si el fMP4 entrega **audio sin imagen**, la app reintenta ese título pidiendo
  H.264, después MPEG-TS y, solo si ninguno funciona, vuelve a Normal una vez.
  Esto cubre TVs que aceptan el contenedor pero rechazan la pista de vídeo.
- El audio se cambia a través del relay (`&a=<índice>`) porque el pipeline
  nativo no permite cambiar de pista en caliente; `start=` y `aac=1` también
  funcionan en la variante MPEG-TS.
- Si el relay no llega a estado reproducible en 15 segundos, la app vuelve una
  vez a Normal para evitar una pantalla negra.
- Si FFmpeg no está o no es ejecutable, reinstala el IPK y revisa el paso 3 de
  la instalación. El relay reutiliza la copia de `/tmp/xuper-ffmpeg` cuando ya
  existe, lo que evita verificaciones lentas en TVs de 2016.

Contrato que **no se debe romper** al tocar la app (está descrito en
[`AGENTS.md`](AGENTS.md)): Normal usa el proxy directo; Modo Fluido usa
obligatoriamente `resolveSmooth` y una URL local `127.0.0.1:8787/s/<token>.mp4`.

## Bloqueos de operador (DNS) y diagnóstico de red

En países como Chile las operadoras bloquean el servicio envenenando el DNS:
el televisor pregunta por el dominio del portal/CDN y recibe una dirección
muerta, así que el vídeo falla aunque los servidores estén funcionando. No es
una VPN ni un bloqueo de puerto, es la respuesta DNS.

El servicio incluye `dnsx.js`, un resolutor **DNS-over-HTTPS**:

- Consulta varios proveedores independientes de DoH por HTTPS y utiliza una
  dirección IPv4 resuelta antes de abrir la conexión al portal o CDN. La
  petición conserva el `Host` y el SNI correspondiente al servidor.
- El resultado se conserva en caché y el proxy puede renovar la resolución o
  probar el respaldo de CDN ante un error real de conexión. No almacena enlaces
  de reproducción ni credenciales en disco.

En **Ajustes → Diagnóstico** la app muestra, por cada dominio, lo que dice el
DNS del televisor, lo que dice el DNS seguro, y si la conexión TCP/HTTPS
funciona. Los estados posibles son: *Correcto*, *DNS alterado* (la operadora
intercepta el nombre pero la app conecta por la dirección real), *Bloqueado*
(el DNS del televisor no resuelve nada y el DNS seguro lo esquiva), *Sin
conexión* (no hay salida a internet) y *DNS seguro bloqueado*. Un CDN rotativo
que no conteste en ese instante se muestra como aviso ámbar, no como fallo
total. La última línea del panel resume
`Pantalla · panel · escala · versión`, útil para diagnosticar recortes de
interfaz con una simple foto.

## Estructura del repositorio

```
webosflux/
├─ INSTALAR-XUPERTV.bat              instalador de doble clic para usuarios
├─ webos/
│  ├─ fidelity/                     app web final (la que se empaqueta)
│  │  ├─ index.html, css/, js/, data/, config/, assets/, images/
│  │  └─ *.md                       auditoría, mapa de pantallas, diferencias…
│  ├─ services/                     servicio Luna + FFmpeg + proxy + relay
│  └─ …                             prototipo antiguo (histórico, no es la app)
├─ tools/
│  ├─ instalar-tv.ps1               motor del instalador (SSH + Luna, sin Node)
│  ├─ make-kit.ps1                  empaqueta el ZIP que se comparte
│  ├─ build-ipk.ps1                 build de un paso (app + servicio + modos)
│  ├─ setup-ffmpeg.ps1              restaura el binario desde tools/vendor
│  ├─ fix_ipk_modes.py              fuerza 0755 en ffmpeg dentro del IPK
│  ├─ dev_service.mjs               espejo HTTP del servicio para el PC
│  ├─ tv_deploy.mjs                 sube e instala el IPK por SFTP + Luna
│  ├─ tv_exec.mjs / tv_luna.mjs     utilidades SSH para depurar el televisor
│  ├─ ssh2-loader.mjs               localiza ssh2 sin rutas absolutas
│  └─ vendor/                       FFmpeg 7.0.2 armhf estático (tar.xz)
├─ docs/
│  ├─ instalar/                     guía visual + guion del vídeo
│  └─ screenshots/                  capturas usadas en este README
└─ dist/                            IPKs y kits generados (no versionados)
```

## Documentación

| Documento | Contenido |
|---|---|
| [`docs/instalar/index.html`](docs/instalar/index.html) | Guía visual de instalación para usuarios (sin comandos) |
| [`docs/instalar/guion-video.md`](docs/instalar/guion-video.md) | Guion del vídeo tutorial, escena por escena |
| [`webos/fidelity/README_FIDELITY.md`](webos/fidelity/README_FIDELITY.md) | Estado del port y estructura interna |
| [`webos/fidelity/MAPA_PANTALLAS.md`](webos/fidelity/MAPA_PANTALLAS.md) | Pantalla → layout del APK → recursos → CSS/JS |
| [`webos/fidelity/COMPARACION_VISUAL.md`](webos/fidelity/COMPARACION_VISUAL.md) | Medidas XML frente al render 1920×1080 |
| [`webos/fidelity/DIFERENCIAS_PENDIENTES.md`](webos/fidelity/DIFERENCIAS_PENDIENTES.md) | Lo que falta, con motivo y condición de cierre |
| [`webos/fidelity/INVENTARIO_RECURSOS.md`](webos/fidelity/INVENTARIO_RECURSOS.md) | Recursos originales y procedencia |
| [`webos/fidelity/AUDITORIA_IPK.md`](webos/fidelity/AUDITORIA_IPK.md) | Auditoría del IPK y del APK |
| [`webos/INSTRUCCIONES_INSTALACION.md`](webos/INSTRUCCIONES_INSTALACION.md) | Instalación paso a paso y desinstalación |
| [`AGENTS.md`](AGENTS.md) | Reglas del proyecto (zona protegida de reproducción) |

## Problemas frecuentes

| Síntoma | Causa y solución |
|---|---|
| `ares-install` termina con error tras subir | `ls`/`md5` posterior al upload falla en webOS 4. Usa `node tools/tv_deploy.mjs <ipk>`. |
| `Bad configuration option: pubkeyacceptedalgorithms` al instalar | Windows 10 20H2 trae OpenSSH 8.1 (solo entiende `PubkeyAcceptedKeyTypes`) y se estaba usando un `instalar-tv.ps1` viejo. El instalador actual detecta el nombre válido con `ssh -G`; extrae el ZIP completo en una carpeta limpia. |
| La interfaz se ve recortada en TV 720p, 2K o 4K | La app escala el lienzo de 1920×1080 al viewport real y, si el panel es menor que la ventana, se ajusta al panel. Revisa **Ajustes → Imagen → Relación de aspecto → Solo escaneo**. Para un modelo concreto, envía una foto de **Ajustes → Diagnóstico** (incluye `Pantalla · panel · escala`). |
| «No se pudo abrir el stream» en todos los canales | El servicio no está corriendo o el portal no responde. Comprueba `node tools/tv_luna.mjs luna://com.webosflux.xuptertv.fidelity.service/ping`. |
| «No se pudo abrir el stream (código 4)» en un país con bloqueos | Abre **Ajustes → Diagnóstico**. Si un dominio figura como *DNS alterado*, la app intentará resolverlo por DNS seguro; envía el reporte antes de cambiar ajustes de red. |
| El Modo fluido no arranca | `ffmpeg` sin permiso de ejecución (paso 3) o relay ocupado; mira los logs del servicio. |
| Pantalla en negro al abrir la app | IPK antiguo o instalación a medias: reinstala la versión actual y lanza con `ares-launch`. |
| Los canales no filtran / no se puede ir a categorías o favoritos | Actualiza a la última release y abre de nuevo la sección TV. Si persiste, adjunta una foto de Diagnóstico y el modelo/versión de webOS. |
| «Unexpected token» en el servicio | Algún JSON se guardó con BOM; el Node del televisor no lo tolera. Guarda sin BOM. |
| El TV no aparece en `ares-device-info` | Modo desarrollador caducado (hay que renovarlo cada 50 h) o IP cambiada. |

## Contribuir

Las contribuciones son bienvenidas: informes de fallos en otros modelos LG,
capturas de referencia de Android TV, mejoras de foco/accesibilidad y
correcciones de compatibilidad con Chromium 53.

Antes de enviar un PR:

1. `node --check` sobre cada `.js` tocado.
2. Probar en `http://127.0.0.1:8899` con `?service=http://127.0.0.1:8910`.
3. **No** tocar la zona protegida de reproducción (`streamMode`, `forceRelay`,
   `resolveSmooth`, `restartCurrentPlayback`, `playUrl`, seek, cambio de
   episodio) sin autorización explícita: está documentada en
   [`AGENTS.md`](AGENTS.md).
4. Si cambias versión, sube a la vez `webos/fidelity/appinfo.json` y
   `webos/services/…/package.json` (el build avisa si no coinciden).

## Aviso legal y licencia

- Proyecto **no oficial**, sin relación con XuperTV ni con LG. No incluye ni
  aloja contenido audiovisual: reproduce lo que el portal autorizado del
  usuario devuelve.
- No se elude DRM, geobloqueo, autenticación ni control parental; no se
  extraen tokens ni sesiones de otras apps; no se modifica el APK original.
- Los recursos gráficos reutilizados del APK (`webos/fidelity/assets/original`)
  siguen siendo propiedad de sus autores y se usan aquí con fines de
  interoperabilidad y estudio; **no** están cubiertos por la licencia del
  código.
- El binario FFmpeg se distribuye bajo **GPLv3**; su licencia viaja en
  `ffmpeg-LICENSE.txt` dentro del IPK.
- El código propio de este repositorio se publica bajo **MIT** (ver
  [`LICENSE`](LICENSE)). Detalles de terceros en
  [`THIRD_PARTY.md`](THIRD_PARTY.md).
