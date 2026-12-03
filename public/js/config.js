/* ============================================================
   config.js — Dónde está el servidor
   En la web, la app y la API viven en el mismo sitio (Worker de
   Cloudflare), así que basta con rutas relativas. Dentro del APK
   la app se carga desde el propio móvil, y hay que decir la
   dirección completa del servidor para la copia en la nube.
   ============================================================ */

const Cap = typeof window !== "undefined" ? window.Capacitor : null;

/** ¿Estamos dentro del APK (Capacitor)? */
export const IS_NATIVE = !!(Cap && typeof Cap.isNativePlatform === "function" && Cap.isNativePlatform());

export const SERVER = "https://recuerdame.adriagimenez238.workers.dev";
export const API = IS_NATIVE ? SERVER : "";
