# Guía de Despliegue en Vercel y Configuración Samsung Tizen 3.0

Esta guía documenta la arquitectura serverless de **XuperTV Samsung Tizen** en la rama `feat/vercel-serverless`, conservando intacta la versión LAN en `main` y la versión LG webOS en `webos/`.

---

## 1. Arquitectura en Vercel (y separación de streaming)

```text
Samsung UN50MU6103 (Tizen 3.0 · AVPlay)
  ├─ Modo "Vercel (Nube)" ──► https://tizen-server.vercel.app (api/index.js)
  │     ├─ API completa: /health, /ping, /home, /shelf, /search, /detail,
  │     │                /mediaInfo, /liveCategories, /liveChannels, /fetchM3u
  │     ├─ Resolución:   /resolve (VOD directo + subtítulos proxied),
  │     │                /resolveLive (HLS stateless vía /sproxy/m3u8)
  │     └─ Proxy stateless (con validación anti-SSRF y Range 206):
  │                      /sproxy/img, /sproxy/sub, /sproxy/m3u8, /sproxy/seg (≤4 MB)
  │
  ├─ Modo "LAN (Laptop)"  ──► http://<IP_LOCAL_PC>:8910 (server.js + lan-relay.js)
  │     └─ Proxy persistente completo + FFmpeg Relay (Modo Fluido / audio sin imagen)
  │
  └─ Modo "Personalizado" ──► URL de tu servidor externo persistente gratuito
                              (p. ej. Oracle Cloud Free Tier / Raspberry Pi / VPS)
```

### Compatibilidad real con Vercel Hobby (Plan Gratuito)

| Funcionalidad | ¿Funciona en Vercel? | Motivo técnico |
|---|---|---|
| Catálogo, Inicio, Películas, Series, Búsqueda, Detalle, Categorías/Canales TV, Addons M3U | ✅ Sí | Peticiones JSON stateless (< 10 s). |
| Imágenes (`/sproxy/img`) y Subtítulos (`/sproxy/sub`) con CORS | ✅ Sí | Archivos pequeños con caché y protección anti-SSRF. |
| Resolución VOD (`/resolve`) y subtítulos | ✅ Sí (URL directa) | Los archivos VOD de 1–4 GB superan el límite de 4.5 MB / 10 s de Vercel; se entrega la URL directa a AVPlay. |
| TV en vivo HLS (`/resolveLive` + `/sproxy/m3u8` + `/sproxy/seg`) | ⚠️ Parcial | Funciona para segmentos HLS < 4 MB y < 10 s; no mantiene estado entre invocaciones (sin renumeración stateful de secuencias 24/7). |
| **Modo Fluido / FFmpeg Relay (`resolveSmooth`)** | ❌ **Requiere servidor persistente** | Vercel Serverless no permite procesos permanentes, puerto 8787 ni binario FFmpeg persistente. Devuelve `FFMPEG_UNAVAILABLE_ON_VERCEL` de forma explícita. |

---

## 2. Variables de entorno en Vercel (todas opcionales)

En el panel de Vercel → **Settings → Environment Variables**:

| Variable | Requerida | Descripción |
|---|---|---|
| `MEDIA_SERVER_URL` | Opcional | URL de un servidor multimedia externo persistente (para delegar FFmpeg / VOD progresivo en el futuro). |
| `ADMIN_API_KEY` | Opcional | Clave secreta para autorizar endpoints administrativos (`/setSession`) mediante la cabecera `X-Admin-Key`. |

---

## 3. Despliegue en Vercel

1. Asegúrate de que en Vercel el **Root Directory** del proyecto esté configurado en **`tizen-server`**.
2. Al hacer push de la rama `feat/vercel-serverless`, Vercel genera automáticamente una **URL de Preview** para probar antes de pasar a producción.
3. Cuando verifiques los endpoints en Preview, fusiona `feat/vercel-serverless` en `main` (vía Pull Request en GitHub) para actualizar **`https://tizen-server.vercel.app`**.
4. Comprueba el despliegue real en producción:
   ```powershell
   Invoke-RestMethod "https://tizen-server.vercel.app/health"
   Invoke-RestMethod "https://tizen-server.vercel.app/liveCategories"
   ```

---

## 4. Configurar el televisor Samsung UN50MU6103

1. Instala el paquete actualizado `dist-tizen\XUPER-HYDRA-SAMSUNG.wgt`:
   ```powershell
   powershell -NoProfile -ExecutionPolicy Bypass -File tools\tizen\install-tv.ps1 -TvIp <IP_DE_TU_TV>
   ```
2. Al abrir la app, se conectará automáticamente a **`https://tizen-server.vercel.app`**.
3. **Nota sobre TLS en Samsung Tizen 3.0 (2017):** Si tu firmware del UN50MU6103 rechazara el certificado HTTPS de Vercel por antigüedad de CA raíz, puedes comprobarlo en 2 segundos pulsando la **tecla ROJA → Probar**.

---

## 5. Cómo volver al servidor LAN en cualquier momento (sin recompilar)

1. Enciende el servidor en tu laptop con `INICIAR-SERVIDOR-TIZEN.bat`.
2. En el televisor (pantalla de Inicio o Ajustes), pulsa la **tecla ROJA**.
3. Selecciona el botón **`LAN (Laptop)`** (conserva automáticamente tu IP local guardada).
4. Pulsa **`Probar`** y luego **`Guardar y conectar`**.
5. Si deseas volver al código exacto anterior en Git: `git checkout main`.
