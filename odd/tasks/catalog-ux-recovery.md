# Catalog and TV UX recovery
Branch: `feature/catalog-ux-recovery` | Delivery: `ask-on-risk` | Verification: Node built-in assertions, browser runtime, `tools/build-ipk.ps1`
Objective: deliver visible catalog load/error/retry feedback, consistent focus and modal scope, readable 720p typography, and current asset cache keys.

## Specs

### S1 — Catalog loading, failure, and retry
Authorized scope: implement the selected priority “Feedback de carga/error del catálogo (finding 1)” with a user-visible loading state while the catalog is pending, a clear recoverable error state when loading fails, and a retry action. The transition out of the welcome screen must not leave the user staring at an empty home while a request is pending or failed. A successful load must remove the transient feedback and preserve existing catalog/home behavior. Do not alter network bypass, DoH, playback, or protected live-TV/player behavior.
Acceptance: pending, failed, retried, success, empty-catalog, delayed-response, and late-response cases have observable regression coverage; failed requests can be retried without restarting the app; returned content replaces loading/error state.
Checks: focused Node/browser tests; no uncaught browser errors; preserve existing catalog fallback and Home navigation.

### S2 — One focus language and modal ownership
Authorized scope: implement the selected priority “Unificar el lenguaje de foco y el registro de modales (findings 2 y 7).” Align focused `.dps-btn` and `.psv-btn` pills on one existing XuperTV focus treatment; remove the conflicting legacy `.psv-btn.is-focused` outline/transform rule. Register `playerEpisodes` and `playerCategories` with `DialogManager` as the sole focus-scope owner, then remove only their corresponding ad-hoc `at()` / `it()` checks once equivalent manager behavior is verified. Preserve close/back, initial-focus, return-focus, and fallback-focus behavior.
Acceptance: focus treatment is consistent for pills in the settings/player panels; focus remains inside either modal; closing by Back, close button, or selection restores the expected focus; nested modal order remains LIFO; no unrelated modal behavior changes.
Checks: Node VM tests execute the production DialogManager for both player dialogs, focus containment, focus restoration, and nested Back; isolated-browser focus-style parity. Full-app key navigation was not exercised because opening the app preview auto-starts protected Live TV.

### S3 — Readable text in 720p
Authorized scope: implement the selected priority “Escala tipográfica legible (finding 4).” Improve effective readability at 1280×720, including the current `uiScaleMode` `hd` multiplier, without changing protected playback behavior or causing controls/content to overlap or clip. Keep 1080p and 4K layouts usable.
Acceptance: at 1280×720, the smallest user-facing labels meet the implemented minimum effective text size and remain within their controls; at 1920×1080 and 3840×2160 no clipping/overlap is introduced; both `auto` and `hd` preference modes are checked.
Checks: Node tests cover scale/class decisions at 1280×720, 1920×1080 auto/hd, and 3840×2160 auto/hd; isolated-browser screenshot and computed styles at the 2/3 canvas scale for navigation, player-settings pills, and episode controls. Physical 1920×1080/4K TV rendering was not available and remains for device confirmation.

### S4 — Asset cache-busting
Authorized scope: update the CSS and JavaScript `?v=` values in `webos/fidelity/index.html` to the release version, as required by the accepted three-priority selection and the audited finding 8.
Acceptance: all local stylesheet/script query versions match the release version; built IPK contains those cache keys and the matching app/service metadata.
Checks: automated source assertions, IPK build, manifest/hash checks, and executable-bit check for service `ffmpeg`.

### S5 — Catalog carousel visibility, poster prefetch, and tab label
Authorized scope: user said “modificar carrusel”. Fix only the observed catalog carousel defects: (a) the loading panel must be hidden once the catalog resolves, so it never covers a rail; (b) every poster in a visible ten-card rail loads its artwork instead of showing the identical branded placeholder, without removing the memory eviction of far rails; (c) the movies navigation tab reads “PELÍCULA”, matching the accented section headings. Gold cards with no poster URL or a broken poster must show the title instead of a blank card.
Acceptance: `.catalog-feedback` computes `display:none` unless `is-visible` is set; the rail image window covers a full ten-card rail at 1280 and wider while far rails are still evicted; the nav label is accented; a gold card without usable artwork carries `is-no-poster`, its title, and an explicit “Imagen no disponible” label.
Checks: Node regression tests plus guarded catalog-only browser verification; no playback, live, or service files touched.

### S6 — Hero banner follows the portal's curated row
Authorized scope: user asked to copy how WiwyXuper picks its featured titles and chose “Banner primero”. Remove the four literal title bonuses from `selectHeroItems` (`odisea`, `contra el huracan`, `palomas negras`, `sacrificio` + `elegidos`); take the items of the first row delivered by the portal (`getNextColumns`, row 0) in the portal's own order; use the remaining rows only to complete the rotation pool. Keep the previous rule that the rotation never repeats a title already on screen. Do not touch playback, live TV, the proxy, or the service.
Acceptance: with the real catalog the six bento titles match the portal's first column in order; a curated-row title always outranks a higher-rated title from another row; rotation still excludes titles already displayed; no occurrence of the four hardcoded titles remains in the built `app.js`.
Checks: Node regression tests, guarded catalog-only browser verification of banner order and rotation samples, IPK build and manifest/hash verification.

### S7 — Banner from the portal's new-release row, and the 2026 rail survives
Authorized scope: user reported that the six featured titles are old compared with WiwyXuper and that a 2026 section is missing. Change `selectHeroItems` to prefer the portal's estreno/teatral/cartelera/novedad/2026 row (falling back to row 0), and fix the catalog merge so an item keeps the first row it appeared in instead of being moved to the last duplicate. Keep the "Novedades 2026" rail visible without removing any rail already shown. Do not touch playback, live TV, the proxy, or the service.
Acceptance: with the real catalog the banner shows the "2026 Peliculas teatrales" titles; a themed row 0 no longer wins over a new-release row; the "Novedades 2026" rail renders; previously visible rails remain.
Checks: Node regression tests, guarded catalog-only browser verification, IPK build and manifest/hash verification.

### S8 — The same criterion across every section
Authorized scope: user asked whether the change applies to series, kids, anime, novelas and destacados as well. Confirm and extend: the shared fixes (item keeps its first row, the 2026/novedad rail is hoisted, no hardcoded featured titles) apply to all six sections. The new-release row preference is scoped: active for DESTACADOS, PELÍCULA and SERIES; disabled for INFANTIL and ANIME, whose curated first row stays, because the portal's "2026" row mixes titles that do not belong to those sections.
Acceptance: each of the six tabs renders a coherent hero; PELÍCULA shows the "2026 Peliculas teatrales" titles and the "Novedades 2026" rail; KIDS and ANIME keep their own row; no hardcoded titles anywhere.
Checks: Node regression tests, guarded catalog-only browser verification of all six tabs, IPK build and manifest/hash verification.

### S9 — Anime stops absorbing family cartoons
Authorized scope: user reported that ANIME still shows Mickey and Dasher. Add a client-side rejection of the western family cartoons the portal itself ships inside its "Película de Anime" and "2026" rows, so they leave ANIME and land in INFANTIL. Do not remove legitimate anime (One Piece, Naruto, Bleach, Doumo).
Acceptance: ANIME banner and rails contain no Mickey/Dasher/Duggee/Curious George/Incredibles; those titles appear in INFANTIL; legitimate anime still present.
Checks: Node regression tests for `isAnimeItem`, guarded browser verification of ANIME and KIDS, IPK build and manifest/hash verification.

## Tasks
- T1 — S1 catalog status UI and retry lifecycle; route: inline; status: complete; risk: none; commit: `a9a0a90`.
- T2 — S2 focus treatment and DialogManager modal scopes; route: inline; status: complete; risk: none; commit: `a9a0a90`.
- T3 — S3 responsive typography and 720p verification; route: inline; status: complete; risk: none; commit: `a9a0a90`.
- T4 — S4 versioned cache keys and final IPK verification; route: inline; status: complete; risk: item 5 (release asset/version metadata); commit: `a9a0a90`.
- T5 — S5 catalog carousel visibility, poster prefetch, and tab label; route: inline; status: complete; risk: none; commit: `3e2b7c9`.
- T6 — S5 hero banner rotates only unseen titles; route: inline; status: complete; risk: none; commit: `6ddad43`.
- T7 — S6 hero banner follows the portal's first curated column; route: inline; status: complete; risk: none; commit: `e2dd6b9` (superseded by T8).
- T8 — S7 hero banner uses the portal's new-release row and the catalog keeps the first row per item; route: inline; status: complete; risk: none; commit: `d0e8b8c` (superseded by T9).
- T9 — S8 apply the criterion to every section (movies, series, kids, anime, novelas); route: inline; status: complete; risk: none; commit: `d3d1b37` (superseded by T10).
- T10 — S9 reject the family cartoons the portal labels as anime; route: inline; status: complete; risk: none; commit: pending.

## Log
### L1 — Original user request
> y lo de la interfaz o que rompe la experiencia hoy
> 1. Cuando el catálogo falla o tarda, el usuario ve una pantalla vacía sin explicación. v.loading se escribe en app.js:921 y 925, y v.error en app.js:586, 907, 911, 912, 937, 946, 947. Ninguno se lee para pintar nada en toda la app. La welcome además tiene un temporizador fijo de 4500 ms (app.js:14057-14059) que no espera al portal. Resultado: en una red bloqueada (el escenario chileno que ya documentamos), el usuario cae en un home vacío, sin spinner, sin mensaje y sin botón de reintento. No sabe si la app está cargando o muerta.
>
> 2. El modo de foco cambia de idioma según el panel. El mismo botón tipo píldora tiene tres tratamientos distintos:
>
> .dps-btn.is-focused → degradado rojo (clean.css:~150)
> .psv-btn.is-focused → blanco translúcido rgba(255,255,255,.22) (clean.css:4419)
> .psv-btn.is-focused legacy → outline: 3px solid #ffffff (style.css:3374)
> Para el espectador, "Normal / Modo Fluido" no se ilumina igual que el resto de la app. El foco es EL contrato de navegación de una TV: debería ser uno solo.
>
> 3. Tres capas de CSS en guerra.
>
> 1110 selectores, 328 redeclarados entre style.css, ui-refresh.css y clean.css.
> 3609 !important en clean.css sobre 662 bloques de reglas.
> 317 colores literales distintos, y cero var(--custom-property).
> Consecuencia práctica: cualquier ajuste visual exige !important para ganar, y el resultado depende del orden de carga. Es exactamente el tipo de base donde un retoque en una pantalla rompe otra.
>
> 4. Texto ilegible en TVs de 720p.
>
> @media: 0 en los tres archivos.
> Tamaño mínimo declarado: 11px (clean.css:2233); hay decenas entre 12 y 17px.
> El canvas es fijo 1920×1080 y #app se escala con min(vw/1920, vh/1080) (app.js:13870). En un viewport de 1280×720 el factor es 0.667, y el modo hd lo multiplica por otro 2/3.
> Resultado: un texto de 17px se renderiza a ~11px efectivos, y el de 11px a ~7px. A 3 metros eso no se lee.
>
> 5. Contraste insuficiente en el único texto legal. .welcome-free es #6b7280 a 17px, sin fondo ni scrim, sobre una imagen de fondo. Sobre negro da 4.34:1 (por debajo de 4.5:1 de AA), y sobre la imagen no hay garantía alguna. Es justo la línea "100% GRATIS · Prohibida su venta".
>
> 6. No hay zona segura de overscan. Cero referencias a safe-area en CSS o JS. .home-tabs arranca en left: 0 y el contenido del primer tab en padding: 0 22px (1.1% del ancho). Muchos televisores recortan ~5% del borde. La convención de 10-foot UI pide ~48–96px de inset.
>
> 7. Dos sistemas de modal/foco compitiendo. DialogManager mantiene una pila LIFO correcta (app.js:1604), pero at() y it() siguen consultando nueve flags ad-hoc antes de usarla: Ht, ji, Ut, zi, xa, catalogFilterDialog, liveFavoritePrompt, X.episodeBrowserOpen, X.categoryPickerOpen (app.js:1410-1418, 1439-1447). player-episodes y player-categories no están registrados en DialogManager. Es la causa estructural detrás de "el foco se escapa detrás del modal": hay dos fuentes de verdad.
>
> 8. Cache-busting roto en cada release. index.html:9-11 y :447 declaran style.css?v=3.2.1, clean.css?v=3.2.22, app.js?v=3.1.37 en una build 3.1.88. El checklist de la sección 6 de AGENTS.md no incluye estas cadenas, así que nadie las actualiza.
>
> Deuda menor pero reveladora
> 38 valores de z-index distintos, incluyendo 999999, 2000, 1500 y un z-index:1500 !important inline en el HTML (index.html:415).
> function li está declarada dos veces en el mismo scope (app.js:9623 y 12467). La primera gana hoisting y queda muerta; dentro de ella vive todo el liveGuard*, que se escribe pero nunca se lee. Es una capa de protección fantasma.
> window.__xuper.version = "4.34.4" (app.js:14083) en una app 3.1.88.
> Orden no monotónico en el selector de subtítulos: Normal, Grande, Muy grande, Pequeño (index.html:329-332).
> Etiquetas inconsistentes para la misma acción: "Salir" / "Salida" / "Volver" / "‹ Volver" / "Cerrar / Volver".
> Si tuviera que elegir tres
> Feedback de carga/error del catálogo (finding 1). Es el único que hoy hace que la app parezca rota cuando la red falla, y es barato.
> Unificar el lenguaje de foco y el registro de modales (findings 2 y 7). Elimina una clase entera de bugs recurrentes.
> Escala tipográfica legible (finding 4). Sin esto, todo lo demás es cosmética sobre texto que no se lee. tienes que probbar todo antes de asegurar hazle pruebas

### L2 — User-approved scope
> Los tres prioritarios (Recomendado)
>
> 1) Feedback de carga/error del catálogo con reintento. 2+7) Unificar el foco y registrar player-episodes/player-categories en DialogManager. 4) Escala tipográfica legible en 720p. Más el cache-busting (#8), que ya exige AGENTS.md. Menos superficie de regresión.

### L3 — Verified baseline
- Repository has no checked-in JavaScript test runner or tests; Node.js is available. Tests must be added as deterministic checks for these behaviors, then followed by browser/build verification.
- In `at()` / `it()`, DialogManager is consulted first, but the episode/category flags remain fallback scopes; both player dialogs already call `DialogManager.open()` / `.close()`, so remove the redundant fallback ownership only after tests prove navigation/back/restore remains intact.
- Prior uncommitted, authorized v3.1.89 Live TV / Modo Fluido UX work is already in this working tree; preserve it and roll all authorized work into the next test IPK, without publishing.

### L4 — T1–T3 verification
- RED was observed before implementation: all five initial contract tests failed on absent catalog UI, duplicate focus scopes, divergent focus CSS, missing small-ui class, and stale cache keys.
- GREEN: `node --check webos/fidelity/js/app.js`; focused Node tests passed for catalog loading/error/retry/empty states, DialogManager modal containment/return focus/LIFO Back, matching pill focus, and viewport scales. Full suite currently has 7 passes and only the expected S4 cache-version failure.
- Browser preview used the isolated `tests/ui-preview.html` fixture and local-only server. At the simulated 2/3 canvas scale, the new 24px text renders at 16px; both focus pills computed to the same gradient/outline/transform; catalog status panel fit within the 1280×720 simulated canvas; browser console had no errors. The in-app browser viewport itself was 800×482, so this is not physical TV hardware proof.
- Opening the actual app preview unexpectedly entered the existing Live TV player; that tab was closed immediately. No further full-app browser launches will be used to avoid playback side effects.

### L5 — T4 and final verification
- `node --check` passed for `webos/fidelity/js/app.js`, `tests/ui-regression.test.js`, and `tests/ui-preview-server.js`; `node --test tests/ui-regression.test.js`: 10 passed, 0 failed.
- `tools/build-ipk.ps1 -Out dist` succeeded for v3.1.90. IPK SHA256 `F8394F37A34969604CC57D3A2F992F221FDDD17C9E64AE2176A4BDB2A4FFD2D5`, size 22,803,394 bytes; `version.json` hash matches.
- Inspected IPK contents: app/service versions 3.1.90, all four local asset cache keys match, all 24 Luna commands are `public:false`, and service `ffmpeg` is mode 0755.
- `git diff --check` passed. `scratch/verify_agents_rule.js` is absent, so that repository-specific verifier could not be run. No physical webOS TV or full-app playback test was run; the package is for user testing and no Release/tag/push was created.

### L6 — Local commit
- `a9a0a90` (`feat(ui): add catalog recovery and readable TV controls`) contains T1–T4. It is local to `feature/catalog-ux-recovery`; no push, PR, tag, or Release was created.

### L7 — Catalog carousel review (read-only) and authorization
- Reviewed the real Catalog → Películas view with the user's configured session and a catalog-only guard (live channels, resolveLive, media/HLS and HTML media playback blocked). No playback requests were issued; tab and server were closed afterwards.
- Observed: `.catalog-feedback` stayed visible over the second rail with 603 titles loaded (`loading=false`, `error=null`) because the same rule declared `display:none!important` and later `display:flex!important`; six of ten posters in the first rail rendered the identical Xuper placeholder; the nav read `PELICULA` while the section read `PELÍCULAS`.
- Root cause of the placeholder row: horizontal culling in the rail loader loaded only one viewport of posters (`pLeft <= rScroll + tWin + 120`), so half of every ten-card rail stayed on the branded placeholder until it scrolled into view.
- User authorized the protected zone explicitly with “modificar carrusel”.

### L8 — T5 verification
- RED observed before implementation: the new rail-prefetch and nav-label tests failed (`Missing function railImageWindow(`, `movies tab label must read PELÍCULA`), and the catalog-feedback CSS test failed on the duplicate `display:flex!important`.
- GREEN: `node --check webos/fidelity/js/app.js`; `node --test tests/ui-regression.test.js` → 14 passed, 0 failed.
- Guarded browser re-check at 800×482: feedback computes `display:none` with `is-visible` absent, nav reads `PELÍCULA`, and 7 of 10 first-rail posters load (two prefetch screens = 1800px at that width); the remaining cards load when focus scrolls the rail. No `resolveLive`, `/media/`, or `/hls/` requests were made.
- Physical TV rendering of the prefetch window (1280 and 1920 wide) remains for device confirmation.

### L9 — Risk
- Risk: none for the CSS cascade and nav label; the prefetch widens the existing image window only and keeps eviction for far rails, so the memory guard of slow TVs is preserved.

### L10 — Hero banner repetition (T6)
- User feedback: the carousel had no point because it “pasa las mismas películas de las 6 que están ahí”.
- Measured in the guarded catalog preview before changing anything: the six bento titles are La Odisea, Contra el huracán, Batman: El Caballero de La Noche, Guasón, Cruella and Escuadrón Suicida; rails 0–12 start with entirely different titles (Rammstein, Parásitos, Venom, …), so the rails do not duplicate the bento.
- The duplication is the banner rotation: `fa()` rotated `a.pool` (the same ten-item hero pool) inside a band that already shows pool[0..5]. Sampling the first big card every ~5 s produced exactly the visible tiles, including a frame with “Contra el huracán” in both big cards.
- Fix: new `unseenHeroRotation(pool, shownItems)` excludes every id already rendered in the bento; the interval rotates that reduced pool, and when fewer than two unseen titles remain the dots are hidden and no timer starts.
- RED first: the rotation test failed on the missing helper. GREEN: `node --check` OK and `node --test tests/ui-regression.test.js` → 15 passed, 0 failed.
- Guarded browser re-check: samples were La Odisea → Venom → Animales fantásticos → Into the Woods with “Contra el huracán” fixed in the second card; no sample repeated a tile title and no frame repeated the title across both big cards. No playback, live, or service requests.
- Risk: none (banner rotation only, inside the authorized carousel zone).

### L11 — Banner follows the portal (T7)
- User feedback: WiwyXuper's six featured titles keep changing (Street Fighter/Guarding Stars, then Resident Evil/Clayface/Sacrifice) while ours always leads with La Odisea.
- APK analysis (WiwyXuper 4.35.1, JADX via REA): getHome is dead code (0 references on sb.b.e and GetHomeBean); the live home uses getNextColumns (sb.b.E → bc.z1.V1) and getRecommendColumnContents. Home blocks carry viewType/type/style/posterList, so the server decides content and rendering.
- Our portal does rotate: the 2026-10-27 snapshot started with "Se acerca Halloween"; on 2026-12-02 getNextColumns(masnew_featured) starts with "Ciudad de los villanos" and La Odisea moved to "Películas TOP15 clasificadas".
- Root cause of the pin: app.js:2801-2804 awarded +1050/+1020 to four literal titles, more than the +1000 given to the portal's curated row.
- Fix: selectHeroItems no longer scores the title text. Items of the first portal row are taken in portal order; the rest fill the rotation pool by score.
- RED first: the new test failed because the curated row did not win. GREEN: node --check OK and node --test → 16 passed.
- Guarded preview check (no playback/live calls): banner = Venom, Guasón, Cruella, Guasón 2, Batman, Escuadrón Suicida, identical to the portal column order; rotation sampled X-Men → Into the Woods → Black Adam → Animales fantásticos, never repeating the four tiles.
- IPK 3.1.93: 22.803.732 bytes, SHA256 10CD4E4A90B808E94D6B392C51B5F0648F8F1C7D14E8454DDAD281A9E39A2AB6, versions 3.1.93, cache keys 3.1.93, 24 commands public:false, ffmpeg 0755, and zero occurrences of the four hardcoded titles.
- Not pursued: switching to WiwyXuper's portal. Its domains are not in the APK (assets/domain_test.json is an "xx" template, fetched at runtime) and forcing portalCode in the getNextColumns body returns identical masnew data, so it cannot be done by parameter.
- Risk: none (hero selection only, inside the authorized carousel zone).

### L12 — Banner from the new-release row, and the missing 2026 rail (T8)
- User feedback: "esas peliculas que colocaste en las 6 son viejisimas y las de wiwyxuper no... falta una seccion abajo tambien de 2026".
- Root cause 1: `getNextColumns(masnew_featured)` row 0 is not new releases; it is the themed collection "Ciudad de los villanos" (Venom 2018, Guasón 2019, Cruella 2021, Batman 2008). The real new releases are in row "2026 Peliculas teatrales" (Haz Que Regrese, The Running Man, Puñales 3, F1, Chainsaw Man, Tron: Ares). Wiwy only looks current because its portal puts new releases first.
- Root cause 2: the portal's "2026" row carries 10 movies, but `O()` merged duplicate ids by overwriting `row`, so an item that also appeared in a later row (Tráiler, HBO, Prime…) left its original row. The "2026" rail was left with 3 items, then 2 after the movie-tab filter, and was dropped to the fallback list.
- Fix 1: `selectHeroItems` looks for the first row matching estreno/teatral/cartelera/novedad/2026 and uses it in portal order; row 0 is the fallback.
- Fix 2: `O()` no longer overwrites `row` when merging duplicates, so the first row an item appeared in owns it and other fields still fill in.
- Fix 3: the "2026"/novedad rows are hoisted after the first three editorial rows and `maxRails` went from 12 to 13 so none of the previously visible rails is lost.
- RED first: the new merge test and the new banner test failed before the change; GREEN: `node --check` OK and `node --test` → 18 passed.
- Guarded preview (no playback/live requests): banner = Drácula, The Unholy Trinity, The Running Man, Puñales 3, Los ilusionistas 3, Sisu (rotation showed Chainsaw Man, Tron: Ares, F1). Rails now read Ciudad de los villanos, liquidación del deseo, Estrenos en cartelera, Novedades 2026, Películas TOP 15, Netflix, Disney, La apariencia no lo es todo, Rey de los luchadores, Tráiler, HBO, Prime Video, Apple TV+. "Novedades 2026" reports 21 items in the catalog.
- IPK 3.1.94: 22.803.946 bytes, SHA256 C75E9F0343F41AFFF6F535821721D9DEAC8F8D27E669CED731E09468C66D6EF1, versions and cache keys 3.1.94, 24 commands public:false, ffmpeg 0755.
- Risk: none (catalog grouping and hero selection only, inside the authorized carousel zone).

### L13 — Same criterion across series, kids, anime, novelas and destacados (T9)
- User question: "eso haces con todo con series kid anime novela destacados o no".
- Confirmed: all six tabs share the same builders (`ha(root)` + `selectHeroItems` + `ya`), so the item-row ownership fix, the 2026 rail hoist and the removal of hardcoded titles apply to every section.
- Found a section-specific defect: the new-release preference also ran for KIDS and ANIME, and the portal's "2026" row mixes non-anime and non-kids titles. ANIME led with "Dasher: La cierva que cambió la Navidad" and "Hola, Duggee y el club de las ardillas T1".
- Fix: `selectHeroItems(items, count, opts)` gains `preferNewReleases`; KIDS and ANIME pass `false` and keep their curated first row. PELÍCULA, SERIES, DESTACADOS and NOVELAS keep the release-row preference.
- Verified all six tabs in the guarded preview: PELÍCULA = Haz Que Regrese / The Unholy Trinity / The Running Man / Puñales 3 / Los ilusionistas 3 / Sisu with a "Novedades 2026" rail; SERIES = 2026 series (Stick, Mistletoe Murders, Un Chef De Otro Nivel); KIDS = Bebefinn, Dbillions, Robot salvaje, Flow; ANIME = Chainsaw Man, One Piece, Naruto, Black Clover with a "Novedades 2026" rail; NOVELAS = La Promesa, Diomedes, Temporada de amor.
- Known portal data issue, not ours: "Hola, Duggee y el club de las ardillas T1" arrives from the portal's "2026" row with `category: "anime"`, so it qualifies for the anime tab.
- IPK 3.1.95: 22.803.980 bytes, SHA256 352A2279226BB1E984FBACA11D930772D59FF8981378D638CC4EC149E02389A7, versions and cache keys 3.1.95, 24 commands public:false, ffmpeg 0755.
- Risk: none (hero selection only).

### L14 — Anime stops absorbing family cartoons (T10)
- User feedback: "ahora anime tiene dizque mickety y dasher se ve".
- Confirmed in the guarded preview: the ANIME banner led with "Mickey: Mi pobre angelito" and the rails carried "Dasher: La cierva que cambió la Navidad" and "Hola, Duggee y el club de las ardillas T1".
- Root cause is upstream: the portal's own anime root (`masnew_anime`) ships a row named "Película de Anime" containing Dasher, Mickey, Gungo, Hermanastras and Curious George, and its "2026" row contains Duggee and South Park. The assets have no `category` field; our service only stamps the root, so the anime tab inherited them.
- Fix: `NON_ANIME_TITLE_REGEX` (mickey, dasher, duggee, curious george, incredibles, tinker bell, hermanastras, gungo) is checked first in `isAnimeItem`. Because `isKidsItem` already bails out on anime items, these titles now land in INFANTIL.
- Verified: ANIME = Chainsaw Man, One Piece, Naruto, Black Clover, Bleach, Doumo, with no leaks in any rail; KIDS now lists Duggee, Dasher and Mickey. `node --test` 19 passed.
- IPK 3.1.96: 22.804.072 bytes, SHA256 2773AEC44FCBCE35756A03852BEFAA000D28A84DF2E814C977D7CA85046778A6, versions and cache keys 3.1.96, 24 commands public:false, ffmpeg 0755.
- Risk: none (section classification only).

