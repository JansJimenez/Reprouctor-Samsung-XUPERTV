# Manual de Instalación y Uso — XuperTV Samsung Tizen (UN50MU6103)

Esta guía explica paso a paso cómo iniciar el servidor auxiliar en tu PC Windows, instalar el paquete firmado **`XUPER-HYDRA-SAMSUNG.wgt`** en tu televisor **Samsung UN50MU6103** (Tizen 3.0) y configurar la conexión en la red local (LAN).

---

## 1. Requisitos previos

* **Televisor Samsung UN50MU6103** (Tizen 3.0) y **PC Windows** conectados a la **misma red Wi-Fi / LAN**.
* **Tizen Studio** instalado en `C:\tizen-studio` con el perfil de certificado **`SamsungTV`** (que incluye el DUID de tu televisor).
* **Modo Desarrollador activado en el TV:**
  1. Abre **Apps** en el televisor.
  2. Presiona `1 2 3 4 5` en el control remoto.
  3. Activa **Developer Mode = ON** e introduce la IP de tu PC Windows (actualmente detectada: **`192.168.1.40`**).
  4. Reinicia el televisor manteniendo presionado el botón de encendido del mando hasta que reaparezca el logo de Samsung.

---

## 2. Iniciar el servidor auxiliar en Windows (LAN)

El servidor auxiliar ejecuta la lógica Node.js, el proxy local de medios/HLS y el relay FFmpeg dentro de tu red doméstica (no se expone a Internet: bloquea cualquier IP externa gracias a `"lanOnly": true`).

1. Haz doble clic en **`INICIAR-SERVIDOR-TIZEN.bat`** en la raíz del proyecto (o ejecuta en PowerShell):
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File tools\..\tizen-server\start-server.ps1 -OpenFirewall
   ```
   *(La primera vez, usa `-OpenFirewall` desde una terminal de PowerShell como Administrador para abrir el puerto TCP `8910` solo en tu red Privada/LAN).*
2. La ventana mostrará la URL activa en tu red, por ejemplo:
   ```text
   -> http://192.168.1.40:8910  (Wi-Fi)
   FFmpeg Relay: ACTIVO
   ```
3. Para detener el servidor, pulsa `Ctrl + C` en esa ventana o ejecuta:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File tizen-server\stop-server.ps1
   ```

### Puertos y configuración (`tizen-server/config.json`)

| Parámetro | Valor por defecto | Descripción |
|---|---|---|
| `host` | `0.0.0.0` | Escucha en las interfaces locales de red |
| `port` | `8910` | **Único puerto LAN** necesario entre el TV y el PC (API + `/proxy/*` + `/relay/*`) |
| `relayPort` | `8787` | Puerto interno loopback (`127.0.0.1`) del relay FFmpeg |
| `lanOnly` | `true` | Rechaza con HTTP 403 cualquier conexión fuera de LAN/loopback |
| `ffmpegPath` | `""` (auto) | Detecta automáticamente `ffmpeg.exe` en Windows |

---

## 3. Compilar e instalar `XUPER-HYDRA-SAMSUNG.wgt` en el televisor

El paquete firmado ya está compilado en **`dist-tizen\XUPER-HYDRA-SAMSUNG.wgt`**.

### Instalación rápida

1. Haz doble clic en **`COMPILAR-E-INSTALAR-TIZEN.bat`** y elige la opción **`2`** (Compilar e instalar), o ejecuta en PowerShell:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File tools\tizen\install-tv.ps1 -TvIp <IP_DE_TU_TV>
   ```
2. El script:
   * Se conecta por SDB (`<IP_DE_TU_TV>:26101`).
   * Verifica en tiempo real el modelo y la versión de Tizen del televisor (`sdb capability`).
   * Instala `dist-tizen\XUPER-HYDRA-SAMSUNG.wgt`.
   * Lanza automáticamente **XuperTV Samsung** (`XupHydra01.XuperTV`).

---

## 4. Controles del mando Samsung y cambio de IP del servidor

* **Flechas + OK (Enter):** Navegación completa por las 7 pantallas, carruseles y menús.
* **Return (`10009`):** Volver / cerrar modales / salir de la app desde Inicio.
* **Play / Pause / Rewind / FastForward / Stop:** Control directo sobre AVPlay.
* **CH+ / CH-:** Cambio de canal en TV en vivo.
* **Tecla AMARILLA:** Agregar o quitar canal de favoritos.
* **Tecla AZUL / INFO:** Mostrar telemetría en el reproductor.
* **Tecla ROJA (en Inicio o Ajustes):** Abre el modal **Servidor Auxiliar LAN** para cambiar la IP del PC (p. ej. si tu router asigna otra IP por DHCP), probar la conexión (`/health`) y guardarla en el televisor.

---

## 5. Solución de problemas frecuentes

* **La app abre pero no carga el catálogo en vivo:** Verifica que `INICIAR-SERVIDOR-TIZEN.bat` esté abierto en el PC y que el Firewall de Windows permita el puerto TCP `8910` en red privada. Pulsa la **tecla ROJA** en Inicio y haz clic en **Probar**.
* **Error de certificado al instalar con `install-tv.ps1`:** Confirma en Tizen Studio Certificate Manager que el perfil `SamsungTV` tiene registrado el DUID exacto de tu UN50MU6103.
* **Pantalla negra al reproducir en Tizen:** Asegúrate de no sobrescribir `tizen/css/tizen.css`, ya que AVPlay requiere fondo transparente (`html.tizen-avplay-active`) mientras reproduce.
