# Flujo de trabajo, pruebas, Releases y trabajo en Cloud / Celular

Guía práctica del flujo completo para desarrollar, probar, hacer PRs y publicar versiones de **XuperTV webOS** (tanto en PC como desde el celular / cloud).

---

## 1. Reglas base y contexto (para pasarle a un agente nuevo)

- **Reglas del repo:** [`AGENTS.md`](../AGENTS.md) — define las zonas protegidas (reproducción, Modo Fluido, TV en vivo, carrusel, `proxy.js`, DoH), compatibilidad ES5/V8 3.28 (webOS 3.x), `services.json` con `"public": false` y la regla de entregar el `.ipk` antes de publicar una Release.
- **Proyecto en Engram (memoria persistente):** `xuper-hydra-port-webos`
  - Si abrís una sesión desde el celular/cloud sin historial, decile al agente:
    > *"Lee `AGENTS.md` y consultá Engram en el proyecto `xuper-hydra-port-webos` antes de tocar código."*

### Zonas protegidas (requieren autorización explícita)
- Reproducción / Modo Fluido → requiere decir **"modificar reproducción"** o **"modificar Modo Fluido"**.
- TV en vivo / favoritos / `rewriteHlsManifest` en `proxy.js` → requiere decir **"modificar TV en vivo"**.
- Carrusel de catálogo → requiere decir **"modificar carrusel"**.

---

## 2. Flujo de ramas y Pull Requests (PR)

La rama `main` está protegida: **no se puede hacer `git push` directo a `main`**. Todo cambio entra por PR:

1. Crear rama desde `main`:
   - `fix/vX.X.XX-descripcion` (correcciones)
   - `feat/descripcion` (nuevas funciones)
   - `ci/descripcion` o `docs/descripcion` (workflows / documentación)
2. Al subir versión, actualizar siempre la misma versión en los 4 archivos:
   - `webos/fidelity/appinfo.json` (`"version"`)
   - `webos/services/com.webosflux.xuptertv.fidelity.service/package.json` (`"version"`)
   - `webos/fidelity/js/app.js` (`APP_VERSION`)
   - `version.json` (`"version"`, `"ipkUrl"`, `"sha256"`, `"changelog"`, `"releaseDate"`, `"releasedAt"`)
3. Hacer commit con Conventional Commits (`fix(...)`, `feat(...)`, `ci(...)`, `docs(...)`), pushear la rama, abrir PR y mergear a `main`.

---

## 3. Pruebas y verificaciones obligatorias antes del PR / Release

Antes de subir un cambio o compilar el `.ipk`, correr siempre:

1. **Sintaxis JS de todos los archivos modificados:**
   ```bash
   node --check webos/fidelity/js/app.js
   node --check webos/services/com.webosflux.xuptertv.fidelity.service/index.js
   node --check webos/services/com.webosflux.xuptertv.fidelity.service/proxy.js
   node --check webos/services/com.webosflux.xuptertv.fidelity.service/magis.js
   ```
2. **Compatibilidad ES5 pura para webOS 3.x (Node 0.12 / V8 3.28) en archivos del servicio:**
   ```bash
   npx acorn@8 --ecma5 --silent webos/services/com.webosflux.xuptertv.fidelity.service/<archivo>.js
   ```
   *(Sin `const`, `let`, arrow functions, template strings ni `function` dentro de bloques `if/try/for`).*
3. **Verificador automático de reglas de `AGENTS.md` (17 comprobaciones):**
   ```bash
   node scratch/verify_agents_rule.js
   ```
   Debe terminar en `SUCCESS: All AGENTS.md rules verified!`.

---

## 4. Cómo compilar y publicar una Release

### Opción A — 100% en la nube / desde el celular (GitHub Actions)
El repo tiene dos workflows encadenados:
1. **[`.github/workflows/release-ipk.yml`](../.github/workflows/release-ipk.yml) (*Compilar y Publicar IPK*):**
   - Se dispara automáticamente al pushear un tag **`vX.X.XX`** (siempre con **`v` minúscula**, aunque si se ejecuta manual con `V` mayúscula o sin `v` ya lo normaliza).
   - Restaura y verifica `ffmpeg` (`chmod 0755`), ejecuta `ares-package`, normaliza permisos con `tools/fix_ipk_modes.py`, verifica `0755` dentro del `.ipk` y crea/actualiza la Release en GitHub adjuntando el `.ipk`.
   - También podés lanzarlo manualmente desde **GitHub → Actions → Compilar y Publicar IPK → Run workflow** indicando el tag (ej. `v3.1.149`).
2. **[`.github/workflows/notify-telegram-release.yml`](../.github/workflows/notify-telegram-release.yml) (*Notificar Release en Telegram*):**
   - Se dispara automáticamente cuando termina con éxito *Compilar y Publicar IPK* (`workflow_run`), cuando se publica una Release manual (`release: published`), o manualmente (`workflow_dispatch`).
   - Publica en el tema/canal de Telegram la versión, el changelog, el enlace directo al `.ipk` y el enlace a la Release.
   - Requiere los secrets en GitHub: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` y `TELEGRAM_THREAD_ID`.

### Opción B — Desde PC (Windows)
1. Compilar y normalizar permisos del `.ipk`:
   ```powershell
   powershell -ExecutionPolicy Bypass -File tools/build-ipk.ps1
   ```
2. Actualizar `sha256` en `version.json` con el hash que imprime `build-ipk.ps1`.
3. Entregar/probar el `.ipk` de `dist/`.
4. Tras confirmar la prueba, mergear el PR a `main`, crear el tag `vX.X.XX` y publicar la Release:
   ```bash
   git tag -a vX.X.XX -m "XuperTV vX.X.XX"
   git push origin vX.X.XX
   ```
   *(Al pushear `vX.X.XX`, GitHub Actions compila y publica el `.ipk` y luego avisa a Telegram automáticamente).*

---

## 5. Diagnóstico remoto desde cualquier TV

Para depurar fallos reportados por usuarios en distintos modelos de LG webOS:
1. El usuario abre **Diagnóstico → Enviar reporte** en la TV.
2. El servicio (`sendReport` en `index.js`, con respaldo `XHR` en `app.js`) envía modelo de TV, versión de webOS, errores JS, `liveLog`, `proxyStats`, últimos `HLS:`/`SEG:` y estado de `ffmpeg` al Cloudflare Worker ([`tools/telegram-report-worker.js`](../tools/telegram-report-worker.js)).
3. El reporte llega a Telegram con un código `RPT-XXXX`.
