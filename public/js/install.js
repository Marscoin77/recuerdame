/* ============================================================
   install.js — Poner RecuérdaME en la pantalla de inicio
   ------------------------------------------------------------
   · Android (Chrome): el navegador ofrece instalarla; guardamos
     esa oferta para hacerla en el momento oportuno, con nuestras
     palabras («¿Pongo mi icono…?»).
   · iPhone: solo avisa con la app cerrada si está en la pantalla
     de inicio (iOS 16.4 o posterior). Allí no hay botón: hay que
     explicar los pasos con dibujos.
   ============================================================ */

let offer = null;

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); offer = e; });
  window.addEventListener("appinstalled", () => { offer = null; });
}

export const Install = {
  /** ¿Se está usando ya desde el icono de la pantalla de inicio? */
  isStandalone() {
    try {
      return window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
    } catch { return false; }
  },

  isIOS() {
    const ua = navigator.userAgent || "";
    return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  },

  /** iPhone/iPad en Safari, sin instalar: los avisos con la app cerrada no funcionarán. */
  iosNeedsInstall() {
    return this.isIOS() && !this.isStandalone();
  },

  /** ¿Podemos ofrecer instalarla con un botón? (Android/Chrome) */
  canPrompt() { return !!offer; },

  /** Muestra la pregunta del sistema. Devuelve true si la ha instalado. */
  async prompt() {
    const o = offer;
    if (!o) return false;
    offer = null;
    try {
      await o.prompt();
      const choice = await o.userChoice;
      return !!choice && choice.outcome === "accepted";
    } catch { return false; }
  },
};

/* Los pasos del iPhone, con los mismos dibujos que verá en Safari. */
const SHARE_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 10H6.5A1.5 1.5 0 0 0 5 11.5v8A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-8a1.5 1.5 0 0 0-1.5-1.5H16"/><path d="M12 15V3"/><path d="M8 7l4-4 4 4"/></svg>`;
const ADD_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8.5v7M8.5 12h7"/></svg>`;

export function iosStepsHTML() {
  return `<ol class="ios-steps">
    <li><span class="ios-ico" aria-hidden="true">${SHARE_SVG}</span><span>Toca el botón <b>Compartir</b>. Si no lo ves, toca antes los tres puntos <b>···</b></span></li>
    <li><span class="ios-ico" aria-hidden="true">${ADD_SVG}</span><span>Elige <b>«Añadir a pantalla de inicio»</b>. Quizá tengas que bajar un poco.</span></li>
    <li><span class="ios-ico" aria-hidden="true"><img src="./icons/icon-180.png" alt=""></span><span>Abre <b>RecuérdaME</b> desde su icono nuevo.</span></li>
  </ol>`;
}
