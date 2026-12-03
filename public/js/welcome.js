/* ============================================================
   welcome.js — Bienvenida la primera vez
   Pocas pantallas, una idea en cada una, y se PRUEBA el aviso
   de verdad: así la persona lo reconoce cuando llegue.
   ============================================================ */

import { Dictation } from "./speech.js";
import { Install, iosStepsHTML } from "./install.js";
import { $, esc, picto, go, home, lockOverlay, haptic, toast } from "./ui.js";

let app = null;
let step = 0;
let running = false;

const needsPermission = () => {
  if (app.isNative) return true;
  return "Notification" in window && Notification.permission === "default";
};

/* Cada paso: html() + bind(el). Algunos se saltan si no hacen falta. */
const STEPS = [
  {
    id: "hola",
    html: () => `
      <img class="w-pic" src="./img/p/waving-hand.svg" alt="">
      <h1 data-focus>¡Hola! Soy RecuérdaME</h1>
      <p>Te aviso de lo importante: las pastillas, el médico, llamar a alguien…</p>
      <p>Mis avisos se <b>ven</b>, se <b>notan</b> y se <b>oyen</b>.</p>
      <div class="w-actions">
        <button type="button" class="btn btn-primary" data-next><span>Empezar</span></button>
      </div>`,
  },
  {
    // En el iPhone, sin estar en la pantalla de inicio no hay avisos con la
    // app cerrada. Y lo que se apunte en Safari no pasa al icono: mejor
    // instalar ANTES de configurar nada.
    id: "iphone",
    when: () => !app.isNative && Install.iosNeedsInstall(),
    html: () => `
      <img class="w-pic w-pic-sm" src="./img/p/house.svg" alt="">
      <h1 data-focus>Primero, ponme en tu pantalla de inicio</h1>
      <p>En el iPhone, solo así podré avisarte con la app cerrada.</p>
      ${iosStepsHTML()}
      <p class="w-small">Después, sigue desde el icono nuevo.</p>
      <div class="w-actions">
        <button type="button" class="btn" data-next><span>Seguir aquí de todos modos</span></button>
      </div>`,
  },
  {
    id: "letra",
    html: () => {
      const cur = app.settings.font || "1";
      const opt = (v, px, label) => `<button type="button" role="radio" aria-checked="${cur === v}" data-font="${v}">
        <span style="font-size:${px}px;display:block">Así se lee</span><span style="font-size:18px;color:var(--ink-2)">${label}</span></button>`;
      return `
        <img class="w-pic" src="./img/p/glasses.svg" alt="">
        <h1 data-focus>¿Qué letra lees mejor?</h1>
        <div class="sizes" role="radiogroup" aria-label="Tamaño de la letra">
          ${opt("1", 22, "Normal")}${opt("1.25", 28, "Grande")}${opt("1.5", 34, "Enorme")}
        </div>
        <div class="w-actions"><button type="button" class="btn btn-primary" data-next><span>Seguir</span></button></div>`;
    },
    bind: (el) => el.querySelectorAll("[data-font]").forEach((b) => b.addEventListener("click", async () => {
      haptic();
      await app.setSetting("font", b.dataset.font);
      app.applyTheme();
      el.querySelectorAll("[data-font]").forEach((x) => x.setAttribute("aria-checked", String(x === b)));
    })),
  },
  {
    id: "aviso",
    html: () => `
      <img class="w-pic" src="./img/p/bell.svg" alt="">
      <h1 data-focus>Así te aviso</h1>
      <p>Cuando sea la hora, la pantalla se pondrá <b>amarilla</b>, el móvil <b>vibrará</b> y sonará un <b>din-don grave</b>, fácil de oír.</p>
      <p>Tú solo tienes que pulsar el botón verde.</p>
      <div class="w-actions">
        <button type="button" class="btn btn-primary" id="wTry">${picto("bell", "btn-picto")}<span>Probarlo ahora</span></button>
        <button type="button" class="btn btn-ghost" data-next><span>Ahora no</span></button>
      </div>`,
    bind: (el) => el.querySelector("#wTry").addEventListener("click", async () => {
      haptic();
      await app.testAlert();
      render("oido");
    }),
  },
  {
    id: "oido",
    skip: true, // solo se llega aquí después de probar el aviso
    html: () => `
      <img class="w-pic" src="./img/p/ear-with-hearing-aid.svg" alt="">
      <h1 data-focus>¿Lo has notado bien?</h1>
      <div class="w-actions">
        <button type="button" class="btn btn-ok" data-next>${picto("thumbs-up", "btn-picto")}<span>Sí, muy bien</span></button>
        <button type="button" class="btn" id="wLoud">${picto("speaker-high-volume", "btn-picto")}<span>Lo he oído poco</span></button>
      </div>
      <p class="w-tip">${picto("light-bulb")}<span>Consejo: sube el volumen del móvil con los botones del lateral.</span></p>`,
    bind: (el) => el.querySelector("#wLoud").addEventListener("click", async () => {
      haptic();
      await app.setSetting("loud", true);
      await app.setSetting("sound", true);
      await app.setSetting("haptics", true);
      await app.setSetting("flash", true);
      toast("He puesto el aviso más fuerte.");
      next();
    }),
  },
  {
    id: "nombre",
    html: () => `
      <img class="w-pic" src="./img/p/smiling-face.svg" alt="">
      <h1 data-focus>¿Cómo te llamas?</h1>
      <p>Para saludarte cada día. No hace falta si no quieres.</p>
      <input class="input" id="wName" type="text" autocomplete="given-name" placeholder="Tu nombre" value="${esc(app.settings.name || "")}" style="max-width:520px;text-align:center">
      <div class="w-actions">
        ${Dictation.supported() ? `<button type="button" class="btn" id="wDict">${picto("studio-microphone", "btn-picto")}<span>Decirlo en voz alta</span></button>` : ""}
        <button type="button" class="btn btn-primary" id="wNameOk"><span>Seguir</span></button>
      </div>`,
    bind: (el) => {
      const inp = el.querySelector("#wName");
      const save = async () => { await app.setSetting("name", inp.value.trim().slice(0, 40)); next(); };
      el.querySelector("#wNameOk").addEventListener("click", () => { haptic(); save(); });
      inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); save(); } });
      const d = el.querySelector("#wDict");
      if (d) d.addEventListener("click", () => {
        haptic();
        const label = d.querySelector("span");
        Dictation.listen({
          onStart: () => { label.textContent = "Te escucho…"; },
          onEnd: () => { label.textContent = "Decirlo en voz alta"; },
          onError: () => { label.textContent = "Decirlo en voz alta"; toast("No te he entendido. Prueba otra vez."); },
          onResult: (t) => { inp.value = t.replace(/^(me llamo|soy)\s+/i, "").replace(/[.!]$/, "").trim(); },
        });
      });
    },
  },
  {
    id: "permiso",
    when: needsPermission,
    html: () => `
      <img class="w-pic" src="./img/p/bell.svg" alt="">
      <h1 data-focus>Una última cosa</h1>
      <p>Ahora el móvil te preguntará si puedo avisarte. Pulsa <b>«Permitir»</b>.</p>
      ${app.isNative ? "" : `<p class="w-small">Así te avisaré aunque cierres la app. Para eso guardo una copia de tus avisos en internet.</p>`}
      <div class="perm-demo" aria-hidden="true">
        ¿Permitir que <b>RecuérdaME</b> te envíe notificaciones?
        <div class="pd-row"><span class="pd-btn">No permitir</span><span class="pd-btn yes">Permitir</span></div>
      </div>
      <div class="w-actions" style="margin-top:34px">
        <button type="button" class="btn btn-primary" id="wPerm"><span>Vale, que me pregunte</span></button>
      </div>`,
    bind: (el) => el.querySelector("#wPerm").addEventListener("click", async () => {
      haptic();
      const ok = await app.requestNotify();
      if (!ok && !app.isNative) toast("Sin permiso, solo podré avisarte con RecuérdaME abierta.");
      next();
    }),
  },
  {
    id: "icono",
    when: () => !app.isNative && Install.canPrompt(),
    html: () => `
      <img class="w-pic w-app" src="./icons/icon-192.png" alt="">
      <h1 data-focus>¿Pongo mi icono en tu pantalla de inicio?</h1>
      <p>Así me encontrarás fácil, como el teléfono o el WhatsApp.</p>
      <div class="w-actions">
        <button type="button" class="btn btn-primary" id="wInstall"><span>Sí, ponlo</span></button>
        <button type="button" class="btn" data-next><span>Ahora no</span></button>
      </div>`,
    bind: (el) => el.querySelector("#wInstall").addEventListener("click", async () => {
      haptic();
      const ok = await Install.prompt();
      if (ok) toast("¡Hecho! Ya tienes mi icono en la pantalla de inicio.");
      next();
    }),
  },
  {
    id: "listo",
    html: () => {
      const name = (app.settings.name || "").trim();
      return `
        <img class="w-pic" src="./img/p/party-popper.svg" alt="">
        <h1 data-focus>¡Todo listo${name ? ", " + esc(name) : ""}!</h1>
        <p>Para apuntar algo, pulsa el botón azul:</p>
        <div class="add-btn" aria-hidden="true" style="pointer-events:none;flex:none;width:100%;max-width:420px"><span class="add-plus">+</span><span>Añadir un aviso</span></div>
        <div class="w-actions">
          <button type="button" class="btn btn-primary" id="wFirst"><span>Apuntar mi primer aviso</span></button>
          <button type="button" class="btn" id="wHome"><span>Ir al inicio</span></button>
        </div>`;
    },
    bind: (el) => {
      el.querySelector("#wFirst").addEventListener("click", () => { haptic(); finish(true); });
      el.querySelector("#wHome").addEventListener("click", () => { haptic(); finish(false); });
    },
  },
];

const visible = () => STEPS.filter((s) => !s.skip && (!s.when || s.when()));

export function startWelcome(appRef) {
  app = appRef;
  if (!running) lockOverlay(true);
  running = true;
  go("welcome");
  render("hola");
}

function render(id) {
  const s = STEPS.find((x) => x.id === id);
  step = STEPS.indexOf(s);
  const vis = visible();
  const pos = Math.max(0, vis.findIndex((x) => x.id === (s.skip ? "aviso" : s.id)));
  const body = $("#welcomeBody");
  body.innerHTML = `<div class="welcome" data-step="${s.id}">${s.html()}
    <div class="dots" aria-hidden="true">${vis.map((_, i) => `<i class="${i === pos ? "on" : ""}"></i>`).join("")}</div></div>`;
  body.scrollTop = 0;
  const el = body.firstElementChild;
  el.querySelectorAll("[data-next]").forEach((b) => b.addEventListener("click", () => { haptic(); next(); }));
  s.bind && s.bind(el);
  const t = el.querySelector("[data-focus]");
  if (t) { t.setAttribute("tabindex", "-1"); try { t.focus({ preventScroll: true }); } catch {} }
}

function next() {
  for (let i = step + 1; i < STEPS.length; i++) {
    const s = STEPS[i];
    if (s.skip || (s.when && !s.when())) continue;
    return render(s.id);
  }
  finish(false);
}

async function finish(openNew) {
  if (running) lockOverlay(false);
  running = false;
  await app.setSetting("tutorialDone", true);
  // Si ya había permiso (no hizo falta preguntar), activar igualmente los
  // avisos con la app cerrada.
  app.enableBackground && app.enableBackground().catch(() => {});
  home();
  if (openNew) app.newReminder();
}
