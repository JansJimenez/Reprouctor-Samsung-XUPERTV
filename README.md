# Reproductor Samsung XuperTV (Tizen OS)

Port comunitario de **XuperTV** migrado desde LG webOS hacia **Samsung Smart TV (Tizen OS)**, conservando intacta la versión original de LG webOS y manteniendo el diseño visual, las 7 pantallas y la navegación completa con el control remoto Samsung.

---

## 1. Descripción de XuperTV

Este repositorio integra:
* Una aplicación web **Samsung Tizen (`.wgt`)** con reproducción nativa mediante **Samsung AVPlay** (`webapis.avplay`).
* Un **servidor auxiliar Node.js** en la red local (LAN) que resuelve el catálogo, opera el proxy multimedia HLS/TS/MP4/subtítulos y ejecuta un relay **FFmpeg** bajo demanda.
* La implementación original de **LG webOS** preservada intacta en `webos/` como referencia y respaldo.

---

## 2. Características principales

* **Interfaz original de 7 pantallas:** Bienvenida, Inicio (7 pestañas), Detalle VOD, Búsqueda con teclado en pantalla, Sección completa ("Ver más"), Ajustes y Reproductor a pantalla completa.
* **Televisión en vivo:** Categorías, búsqueda, favoritos persistentes (tecla amarilla), cambio rápido con `CH+`/`CH-` y soporte de listas M3U externas.
* **Películas y Series (VOD):** Carruseles horizontales, selector de temporadas y episodios, historial de reproducción y subtítulos personalizables (tamaño, color y fondo).
* **Reproducción nativa Samsung AVPlay:** Capa de compatibilidad (`tizen/js/avplay-adapter.js`) con gestión de superficie `1920×1080`, relación de aspecto, selección de pistas de audio y suspensión limpia en segundo plano.
* **Relay FFmpeg bajo demanda (Modo Fluido):** Remuxing/rescate desde el servidor auxiliar cuando un título VOD lo requiere, sin forzar transcodificación innecesaria.
* **Configuración de servidor desde el televisor:** Modal accesible con la **tecla ROJA** para cambiar y probar la dirección del servidor sin recompilar la app.

---

## 3. Compatibilidad con Samsung Tizen

| Componente | Estado verificado |
|---|---|
| **Televisor probado físicamente** | **Samsung UN50MU6103** |
| **Sistema operativo probado** | **Samsung Tizen 3.0** (arquitectura **ARMv7**, motor Chromium 47) |
| **Application ID** | `XupHydra01.XuperTV` |
| **Otros modelos / versiones de Tizen** | *No probados físicamente en este repositorio; no se garantiza compatibilidad sin validación previa en el equipo destino.* |

---

## 4. Arquitectura del proyecto

```text
┌────────────────────────────────────────────────────────────────────┐
│  Samsung Smart TV (Tizen 3.0 · UN50MU6103)                         │
│  App WGT: XupHydra01.XuperTV (tizen/)                              │
│  ├─ index.html + css/ + js/app.js      UI 1920×1080 y foco D-Pad   │
│  ├─ js/tizen-compat.js                 Mando Samsung y ProductInfo │
│  └─ js/avplay-adapter.js               Capa nativa webapis.avplay  │
└──────────────────────────────────┬─────────────────────────────────┘
                                   │ HTTP en red local (puerto 8910)
                                   ▼
┌────────────────────────────────────────────────────────────────────┐
│  Servidor Auxiliar LAN (Windows · tizen-server/)                   │
│  ├─ server.js          API + túnel /proxy/* + túnel /relay/*       │
│  ├─ lan-relay.js       Relay FFmpeg bajo demanda (puerto interno)  │
│  └─ Módulos compartidos desde webos/services/...                   │
│     (magis.js, proxy.js, dnsx.js, tvplus.js, ts-seek.js, etc.)     │
└──────────────────────────────────┬─────────────────────────────────┘
                                   │ HTTPS / DoH
                                   ▼
                         Fuentes de contenido
```

---

## 5. Estructura de directorios

```text
.
├─ tizen/                          Aplicación Samsung Tizen (config.xml, UI, AVPlay)
├─ tizen-server/                   Servidor auxiliar Node.js para Windows LAN
│  ├─ server.js                    API HTTP, proxy LAN y seguridad lanOnly
│  ├─ lan-relay.js                 Relay FFmpeg adaptado a Windows
│  ├─ config.json                  Configuración de puertos y acceso LAN
│  ├─ start-server.ps1             Script de inicio con detección de Node.js
│  └─ stop-server.ps1              Script de apagado limpio
├─ webos/                          Implementación original LG webOS (intacta; módulos compartidos)
├─ tools/
│  └─ tizen/
│     ├─ build-wgt.ps1             Compila y firma dist-tizen/XUPER-HYDRA-SAMSUNG.wgt
│     └─ install-tv.ps1            Conecta vía SDB, verifica Tizen e instala el WGT
├─ dist-tizen/                     Paquete WGT compilado (XUPER-HYDRA-SAMSUNG.wgt)
├─ docs/tizen/                     Manual de instalación e informe técnico de pruebas
├─ INICIAR-SERVIDOR-TIZEN.bat      Acceso directo para iniciar el servidor auxiliar
├─ COMPILAR-E-INSTALAR-TIZEN.bat   Acceso directo para compilar e instalar el WGT
└─ .env.example                    Plantilla de variables de entorno admitidas
```

---

## 6. Requisitos de instalación

* **PC con Windows 10/11** en la misma red local (LAN/Wi-Fi) que el televisor.
* **Tizen Studio** (con *TV Extensions* y un perfil de certificado Samsung configurado con el DUID del televisor).
* **Node.js 18+** (o el binario Node.js incluido en Tizen Studio, detectado automáticamente por `start-server.ps1`).
* **FFmpeg** instalado en Windows (opcional para VOD Normal y TV en vivo; necesario para Modo Fluido / rescate VOD).
* **Modo Desarrollador** activado en el televisor Samsung.

---

## 7. Configuración del servidor auxiliar

El archivo `tizen-server/config.json` controla los parámetros principales:

| Parámetro | Valor por defecto | Descripción |
|---|---|---|
| `host` | `0.0.0.0` | Interfaz de escucha en la red local |
| `port` | `8910` | Puerto único HTTP para la comunicación con el TV |
| `relayPort` | `8787` | Puerto interno loopback para el relay FFmpeg |
| `lanOnly` | `true` | Restringe el acceso únicamente a IPs de la red local |
| `ffmpegPath` | `""` | Ruta manual a FFmpeg (vacío = autodetección) |

También puedes sobrescribir estos valores mediante variables de entorno documentadas en `.env.example` (`TIZEN_SERVER_HOST`, `TIZEN_SERVER_PORT`, `FFMPEG_PATH`).

Para iniciar el servidor:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tizen-server\start-server.ps1 -OpenFirewall
```
*(O haz doble clic en `INICIAR-SERVIDOR-TIZEN.bat`. El parámetro `-OpenFirewall` solo es necesario la primera vez desde PowerShell como Administrador para abrir el puerto TCP `8910` en red privada).*

Para detener el servidor:
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tizen-server\stop-server.ps1
```

---

## 8. Configuración de FFmpeg

`tizen-server/lan-relay.js` busca `ffmpeg.exe` automáticamente en:
1. `config.json` (`ffmpegPath`) o variable `FFMPEG_PATH`.
2. `PATH` del sistema (`where.exe ffmpeg`).
3. Paquetes de WinGet (`Gyan.FFmpeg.*`).
4. `C:\ffmpeg\bin\ffmpeg.exe`.

Para instalarlo fácilmente en Windows:
```powershell
winget install Gyan.FFmpeg.Essentials
```

---

## 9. Compilación de la aplicación Tizen

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File tools\tizen\build-wgt.ps1 -Profile <NOMBRE_PERFIL_TIZEN>
```
El script empaqueta `tizen/`, firma el paquete con tu certificado de autor/distribuidor de Tizen Studio, verifica `author-signature.xml` y `signature1.xml`, y genera `dist-tizen\XUPER-HYDRA-SAMSUNG.wgt`.

---

## 10. Instalación en el televisor

1. Activa **Developer Mode** en tu televisor Samsung (`Apps` → `1 2 3 4 5` → `Developer Mode: ON` → ingresa la IP local de tu PC → reinicia el TV).
2. Ejecuta:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File tools\tizen\install-tv.ps1 -TvIp <IP_DEL_TV>
   ```
   *(También disponible desde `COMPILAR-E-INSTALAR-TIZEN.bat`).*

---

## 11. Configuración de la conexión entre el televisor y el servidor

1. Inicia el servidor en tu PC (`INICIAR-SERVIDOR-TIZEN.bat`) y anota la URL que muestra en consola (`http://<IP_LOCAL_PC>:8910`).
2. Abre **XuperTV Samsung** en el televisor.
3. Si la IP de tu PC cambia, pulsa la **tecla ROJA** del control remoto en la pantalla de Inicio o Ajustes, escribe `http://<IP_LOCAL_PC>:8910`, pulsa **Probar** y luego **Guardar y conectar**.

---

## 12. Solución de problemas frecuentes

* **La app no carga canales ni películas:** Verifica que el servidor auxiliar esté activo en tu PC y que el Firewall de Windows permita el puerto TCP `8910` en perfil de red privada.
* **Error de certificado al instalar el WGT:** Comprueba en Tizen Studio *Certificate Manager* que el perfil activo contiene el DUID exacto del televisor.
* **Puerto `8787` ocupado:** `lan-relay.js` cambia automáticamente a un puerto loopback efímero y sigue funcionando a través del puerto `8910`.
* **Película con audio pero sin imagen:** El reproductor activa automáticamente el rescate por Modo Fluido (`resolveSmooth`) usando FFmpeg desde el servidor auxiliar.

---

## 13. Estado actual del proyecto

Verificado físicamente en **Samsung UN50MU6103 (Tizen 3.0, ARMv7)**:
* ✅ Televisión en vivo (imagen y audio).
* ✅ Películas (imagen y audio).
* ✅ Series y cambio de episodios (imagen y audio).
* ✅ Reproducción mediante AVPlay.
* ✅ Servidor auxiliar Node.js + Proxy multimedia + FFmpeg Relay en LAN.
* ✅ Versión original LG webOS intacta en `webos/`.

---

## 14. Posibles mejoras futuras (versión independiente en la nube)

La siguiente evolución planificada busca eliminar la dependencia de mantener encendida la laptop mediante una arquitectura remota:

```text
GitHub → VPS Linux (Docker / systemd + Nginx HTTPS TLS 1.2)
       → Node.js + Proxy + FFmpeg → Samsung Tizen (UN50MU6103)
```

Objetivos de esa fase futura:
* Servicio permanente 24/7 sin encender la laptop.
* Dominio estable con HTTPS compatible con TLS 1.2 (Tizen 3.0) y autenticación por token.
* Actualización del backend en el servidor sin reinstalar la aplicación en el televisor.

---

## Aviso legal y licencia

Proyecto comunitario sin afiliación con Samsung, LG ni XuperTV. No aloja ni distribuye contenido audiovisual. Código propio bajo licencia MIT (ver [LICENSE](LICENSE)) y avisos de terceros en [THIRD_PARTY.md](THIRD_PARTY.md).
