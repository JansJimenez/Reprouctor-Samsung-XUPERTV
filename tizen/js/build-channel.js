/* Canal del build (marca de agua de distribución).
   tools/build-ipk.ps1 -Channel <id> sobrescribe este archivo antes de
   empaquetar; al terminar lo restaura al valor por defecto. Si un IPK
   reempaquetado por terceros lo borra, la app muestra "desconocido", que ya
   es una señal. No editar a mano. */
window.__XUPER_BUILD = { channel: "oficial", built: "" };