/* ============================================================
   wizard.js — Crear o cambiar un aviso, con preguntas de una
   en una: ¿Qué? → ¿Cuándo? → ¿A qué hora? → ¡Listo!
   Sin teclado: todo se elige con dibujos grandes.
   ============================================================ */

import * as R from "./reminders.js";
import { KINDS, kindById, kindOf, MOMENTS, PICTO } from "./kinds.js";
import { Recorder, playBlob, stopPlayback, fmtDuration } from "./audio.js";
import { Dictation } from "./speech.js";
import { $, esc, picto, go, home, onScreen, currentScreen, ask, sheet, toast, haptic } from "./ui.js";

let app = null;
let wz = null;

// En qué tramo de la barra de progreso está cada paso.
const SEG = { what: 0, text: 0, when: 1, weekday: 1, date: 1, in: 1, hour: 2, clock: 2, summary: 3, saved: 3 };
const IN_OPTIONS = [10, 15, 30, 60, 120];

/* =========================================================
   ABRIR
   ========================================================= */
export function openWizard(appRef, { note = null, preset = null } = {}) {
  app = appRef;
  wz = {
    editId: null, kind: null, title: "", customTitle: false,
    mode: null, day: null, weekday: null, inMin: null, h: null, m: null, monthly: false,
    photo: {}, audio: {}, preAlert: false, important: false,
    step: "what", stack: [], fromSummary: false, dirty: false, saved: null,
  };
  if (note) fillFromNote(note);
  if (preset) Object.assign(wz, preset);
  render();
  go("wizard");
  // La foto de un aviso que se cambia puede no estar cargada todavía.
  const pid = wz.photo && wz.photo.id;
  if (pid && !app.photoUrls.has(pid)) {
    app.photoUrl(pid).then(() => { if (wz && wz.step === "summary") render(); }).catch(() => {});
  }
}

function fillFromNote(n) {
  const r = n.reminder;
  const now = Date.now();
  wz.editId = n.id;
  wz.kind = kindById(n.kind) ? n.kind : null;
  wz.legacy = wz.kind ? null : kindOf(n); // notas de la versión anterior
  wz.title = n.title || "";
  const k = kindById(n.kind);
  wz.customTitle = !k || (n.title || "") !== k.title;
  wz.photo = n.photoId ? { id: n.photoId } : {};
  wz.audio = n.audioId ? { id: n.audioId, duration: n.audioDuration } : {};
  if (r && r.at) {
    const a = new Date(r.at);
    wz.h = a.getHours(); wz.m = a.getMinutes();
    wz.preAlert = !!r.preAlert; wz.important = !!r.important;
    if (r.repeat === "daily") wz.mode = "daily";
    else if (r.repeat === "weekly") { wz.mode = "weekly"; wz.weekday = a.getDay(); }
    else if (r.repeat === "monthly") { wz.mode = "date"; wz.day = R.startOfDay(r.at); wz.monthly = true; wz.dom = r.dom || a.getDate(); }
    else if (R.sameDay(r.at, now)) wz.mode = "today";
    else if (R.sameDay(r.at, R.addDays(now, 1))) wz.mode = "tomorrow";
    else { wz.mode = "date"; wz.day = R.startOfDay(r.at); }
  }
  wz.step = "summary";
  wz.fromSummary = true;
}

/** El tipo (dibujo y colores) que se está usando ahora mismo. */
function curKind() {
  return (wz.kind && kindById(wz.kind)) || wz.legacy || kindById("otra");
}

/* =========================================================
   NAVEGACIÓN ENTRE PASOS
   ========================================================= */
function next(step) {
  wz.stack.push(wz.step);
  wz.step = step;
  render();
}
function stepBack() {
  if (wz.step === "saved") { home(); return; }
  if (wz.stack.length) { wz.step = wz.stack.pop(); render(); return; }
  exit();
}
async function exit() {
  if (wz && wz.dirty) {
    const ok = await ask({
      icon: "warning", title: "¿Salir sin guardar?",
      text: "Este aviso todavía no está guardado.",
      buttons: [
        { label: "Sí, salir", value: true, kind: "danger" },
        { label: "No, seguir aquí", value: false, kind: "primary" },
      ],
    });
    if (!ok) return;
  }
  stopPlayback();
  home();
}

/** Tras elegir algo: o seguimos el camino, o volvemos al resumen si veníamos de él. */
function afterWhat() {
  const k = kindById(wz.kind);
  if (k && (k.custom || k.id === "llamar") && (!wz.customTitle || !wz.title)) return next("text");
  if (wz.fromSummary) return toSummary();
  next("when");
}
function afterWhenChain() {
  if (wz.mode === "in") return toSummary();
  const sch = computeSchedule();
  if (wz.fromSummary && wz.h != null && sch && sch.at > Date.now()) return toSummary();
  next("hour");
}
function toSummary() {
  wz.fromSummary = true;
  const i = wz.stack.indexOf("summary");
  // Si volvemos a un resumen que ya estaba, quitamos los pasos intermedios;
  // si es la primera vez, "Atrás" debe llevar al paso anterior.
  if (i >= 0) wz.stack = wz.stack.slice(0, i);
  else if (wz.step !== "summary") wz.stack.push(wz.step);
  wz.step = "summary";
  render();
}

onScreen("wizard", {
  onBack: () => { stepBack(); return true; },
});

/* =========================================================
   CÁLCULO DE LA FECHA
   ========================================================= */
function computeSchedule(now = Date.now()) {
  if (!wz) return null;
  const today = R.startOfDay(now);
  const { h, m } = wz;
  switch (wz.mode) {
    case "in":
      return wz.inMin ? { at: now + wz.inMin * R.MIN, repeat: "none" } : null;
    case "today":
      return h == null ? null : { at: R.atTime(today, h, m), repeat: "none" };
    case "tomorrow":
      return h == null ? null : { at: R.atTime(R.addDays(today, 1), h, m), repeat: "none" };
    case "daily": {
      if (h == null) return null;
      let at = R.atTime(today, h, m);
      if (at <= now) at = R.atTime(R.addDays(today, 1), h, m);
      return { at, repeat: "daily" };
    }
    case "weekly": {
      if (h == null || wz.weekday == null) return null;
      for (let i = 0; i <= 7; i++) {
        const day = R.addDays(today, i);
        if (new Date(day).getDay() !== wz.weekday) continue;
        const at = R.atTime(day, h, m);
        if (at > now) return { at, repeat: "weekly" };
      }
      return null;
    }
    case "date": {
      if (h == null || wz.day == null) return null;
      const at = R.atTime(wz.day, h, m);
      if (wz.monthly) {
        const dom = wz.dom || new Date(wz.day).getDate();
        const first = at > now ? at : R.nextOccurrence({ at, repeat: "monthly", dom, since: 0 }, now);
        return first ? { at: first, repeat: "monthly", dom } : null;
      }
      return { at, repeat: "none" };
    }
  }
  return null;
}

function whenLabel() {
  const now = Date.now();
  switch (wz.mode) {
    case "today": return "Hoy";
    case "tomorrow": return "Mañana";
    case "daily": return "Todos los días";
    case "weekly": return wz.weekday != null ? "Cada " + R.DIAS[wz.weekday] : "Una vez por semana";
    case "in": return wz.inMin ? "Dentro de " + inText(wz.inMin) : "Dentro de un rato";
    case "date": {
      if (wz.day == null) return "Otro día";
      if (wz.monthly) return "Cada mes, el día " + (wz.dom || new Date(wz.day).getDate());
      return R.weekdayName(wz.day) + " " + R.dateText(wz.day, new Date(wz.day).getFullYear() !== new Date(now).getFullYear());
    }
  }
  return "Sin elegir";
}
function inText(min) { return min < 60 ? min + " minutos" : min === 60 ? "1 hora" : (min / 60) + " horas"; }

/* =========================================================
   PINTAR
   ========================================================= */
function render() {
  if (!wz) return;
  const body = $("#wzBody");
  const dock = $("#wzDock");
  dock.hidden = true; dock.innerHTML = "";
  const seg = SEG[wz.step] ?? 0;
  [...$("#wzProgress").children].forEach((el, i) => {
    el.className = wz.step === "saved" ? "done" : i < seg ? "done" : i === seg ? "on" : "";
  });
  $("#wzBack").hidden = wz.step === "saved";
  $("#wzClose").hidden = wz.step === "saved";
  const fn = STEPS[wz.step];
  body.innerHTML = `<div class="wz">${fn.html()}</div>`;
  body.scrollTop = 0;
  fn.bind && fn.bind(body, dock);
  const q = body.querySelector("[data-focus]");
  if (q) { q.setAttribute("tabindex", "-1"); try { q.focus({ preventScroll: true }); } catch {} }
}

function setDock(html, bind) {
  const dock = $("#wzDock");
  dock.innerHTML = html;
  dock.hidden = false;
  bind && bind(dock);
}

const opt = ({ value, icon, label, sub = "", big = "", sel = false, disabled = false, attr = "data-v" }) =>
  `<button type="button" class="opt ${sel ? "sel" : ""}" ${attr}="${esc(value)}" ${disabled ? "disabled" : ""}>
    ${picto(icon)}<span class="o-main"><span class="o-label">${esc(label)}</span>${sub ? `<span class="o-sub">${esc(sub)}</span>` : ""}</span>
    ${big ? `<span class="o-big">${esc(big)}</span>` : ""}</button>`;

const STEPS = {
  /* ---------- 1. ¿Qué? ---------- */
  what: {
    html: () => `<h1 class="wz-q" data-focus>¿Qué quieres recordar?</h1>
      <div class="kind-grid">${KINDS.map((k) => `
        <button type="button" class="kind ${wz.kind === k.id ? "sel" : ""}" data-kind="${k.id}" style="--tint:${k.tint};--kink:${k.ink}">
          ${picto(k.picto)}<span>${esc(k.label)}</span></button>`).join("")}
      </div>`,
    bind: (body) => body.querySelectorAll("[data-kind]").forEach((b) => b.addEventListener("click", () => {
      haptic();
      const k = kindById(b.dataset.kind);
      const changed = wz.kind !== k.id;
      wz.kind = k.id; wz.dirty = true;
      if (changed && !k.custom && k.id !== "llamar") { wz.title = k.title; wz.customTitle = false; }
      if (changed && (k.custom || k.id === "llamar")) { wz.title = k.id === "llamar" ? "Llamar a " : ""; wz.customTitle = false; }
      afterWhat();
    })),
  },

  /* ---------- 1b. Escribir o dictar el texto ---------- */
  text: {
    html: () => {
      const call = wz.kind === "llamar";
      return `<h1 class="wz-q" data-focus>${call ? "¿A quién tienes que llamar?" : "¿Qué quieres recordar?"}</h1>
        <p class="wz-help">${Dictation.supported() ? "Escríbelo, o pulsa el micrófono y dilo en voz alta." : "Escríbelo con el teclado."}</p>
        <textarea class="textarea" id="wzText" maxlength="90" aria-label="Texto del aviso"
          placeholder="${call ? "Por ejemplo: Llamar a mi hija" : "Por ejemplo: Felicitar a Pepe"}">${esc(wz.title)}</textarea>
        ${Dictation.supported() ? `<button type="button" class="btn btn-wide" id="wzDict">${picto("studio-microphone", "btn-picto")}<span>Decirlo en voz alta</span></button>` : ""}`;
    },
    bind: (body) => {
      const ta = body.querySelector("#wzText");
      const ok = () => (ta.value || "").trim().length > 0 && ta.value.trim() !== "Llamar a";
      const accept = () => {
        if (!ok()) { toast("Escribe o di qué quieres recordar."); ta.focus(); return; }
        wz.title = ta.value.trim(); wz.customTitle = true; wz.dirty = true;
        if (wz.fromSummary) toSummary(); else next("when");
      };
      setDock(`<button type="button" class="add-btn" id="wzTextOk"><span>Seguir</span><span class="add-plus" aria-hidden="true">→</span></button>`,
        (d) => d.querySelector("#wzTextOk").addEventListener("click", () => { haptic(); accept(); }));
      ta.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); accept(); } });
      setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 120);
      const dict = body.querySelector("#wzDict");
      if (dict) dict.addEventListener("click", () => dictateInto(ta, dict));
    },
  },

  /* ---------- 2. ¿Cuándo? ---------- */
  when: {
    html: () => {
      const now = Date.now();
      const tom = R.addDays(now, 1);
      return `<h1 class="wz-q" data-focus>¿Cuándo?</h1>
        <div class="opts">
          ${opt({ value: "today", icon: "sun", label: "Hoy", sub: R.weekdayName(now) + " " + new Date(now).getDate(), sel: wz.mode === "today" })}
          ${opt({ value: "tomorrow", icon: "sunrise", label: "Mañana", sub: R.weekdayName(tom) + " " + new Date(tom).getDate(), sel: wz.mode === "tomorrow" })}
          ${opt({ value: "daily", icon: "repeat-button", label: "Todos los días", sub: "A la misma hora", sel: wz.mode === "daily" })}
          ${opt({ value: "weekly", icon: "spiral-calendar", label: "Una vez por semana", sub: "Por ejemplo, cada lunes", sel: wz.mode === "weekly" })}
          ${opt({ value: "in", icon: "hourglass-not-done", label: "Dentro de un rato", sub: "En 10 minutos, en 1 hora…", sel: wz.mode === "in" })}
          ${opt({ value: "date", icon: "calendar", label: "Otro día", sub: "Elegir en el calendario", sel: wz.mode === "date" })}
        </div>`;
    },
    bind: (body) => body.querySelectorAll("[data-v]").forEach((b) => b.addEventListener("click", () => {
      haptic();
      const v = b.dataset.v;
      wz.mode = v; wz.dirty = true;
      if (v !== "date") wz.monthly = false;
      if (v === "weekly") return next("weekday");
      if (v === "date") return next("date");
      if (v === "in") return next("in");
      afterWhenChain();
    })),
  },

  weekday: {
    html: () => {
      const order = [1, 2, 3, 4, 5, 6, 0];
      return `<h1 class="wz-q" data-focus>¿Qué día de la semana?</h1>
        <div class="grid2">${order.map((d) => `<button type="button" class="daybtn ${d === 0 || d === 6 ? "weekend" : ""} ${wz.weekday === d ? "sel" : ""}" data-wd="${d}">
          <span class="d-n" style="font-size:1.35rem">${R.cap(R.DIAS[d])}</span></button>`).join("")}</div>`;
    },
    bind: (body) => body.querySelectorAll("[data-wd]").forEach((b) => b.addEventListener("click", () => {
      haptic(); wz.weekday = +b.dataset.wd; wz.dirty = true; afterWhenChain();
    })),
  },

  date: {
    html: () => {
      const now = Date.now();
      let html = "", month = -1;
      for (let i = 2; i <= 75; i++) {
        const day = R.addDays(R.startOfDay(now), i);
        const d = new Date(day);
        if (d.getMonth() !== month) { month = d.getMonth(); html += `<p class="month-h">${R.MESES[month]}${d.getFullYear() !== new Date(now).getFullYear() ? " de " + d.getFullYear() : ""}</p>`; }
        const sel = wz.day != null && R.sameDay(wz.day, day);
        html += `<button type="button" class="daybtn ${d.getDay() === 0 || d.getDay() === 6 ? "weekend" : ""} ${sel ? "sel" : ""}" data-day="${day}"
          aria-label="${R.weekdayName(day)} ${d.getDate()} de ${R.MESES[d.getMonth()]}">
          <span class="d-wd">${R.DIAS[d.getDay()]}</span><span class="d-n">${d.getDate()}</span></button>`;
      }
      return `<h1 class="wz-q" data-focus>¿Qué día?</h1><div class="grid2">${html}</div>`;
    },
    bind: (body) => body.querySelectorAll("[data-day]").forEach((b) => b.addEventListener("click", () => {
      haptic(); wz.day = +b.dataset.day; wz.dom = null; wz.dirty = true; afterWhenChain();
    })),
  },

  in: {
    html: () => {
      const now = Date.now();
      return `<h1 class="wz-q" data-focus>¿Dentro de cuánto?</h1>
        <div class="opts">${IN_OPTIONS.map((min) => opt({
          value: min, icon: min <= 15 ? "hourglass-not-done" : "alarm-clock",
          label: "En " + inText(min), sub: "A las " + R.hm(now + min * R.MIN), sel: wz.inMin === min,
        })).join("")}</div>`;
    },
    bind: (body) => body.querySelectorAll("[data-v]").forEach((b) => b.addEventListener("click", () => {
      haptic(); wz.inMin = +b.dataset.v; wz.dirty = true; toSummary();
    })),
  },

  /* ---------- 3. ¿A qué hora? ---------- */
  hour: {
    html: () => {
      const now = Date.now();
      const today = wz.mode === "today";
      return `<h1 class="wz-q" data-focus>¿A qué hora?</h1>
        <div class="opts">
          ${MOMENTS.map((mo) => {
            const passed = today && R.atTime(R.startOfDay(now), mo.h, mo.m) <= now;
            return opt({
              value: mo.id, icon: mo.picto, label: mo.label,
              sub: passed ? "Hoy ya ha pasado" : "A " + R.spokenTime(R.atTime(now, mo.h, mo.m)),
              big: mo.h + ":" + String(mo.m).padStart(2, "0"),
              sel: wz.h === mo.h && wz.m === mo.m, disabled: passed,
            });
          }).join("")}
          ${opt({ value: "otra", icon: "alarm-clock", label: "Otra hora", sub: "Elegir la hora exacta" })}
        </div>`;
    },
    bind: (body) => body.querySelectorAll("[data-v]").forEach((b) => b.addEventListener("click", () => {
      haptic();
      if (b.dataset.v === "otra") return next("clock");
      const mo = MOMENTS.find((x) => x.id === b.dataset.v);
      wz.h = mo.h; wz.m = mo.m; wz.dirty = true;
      toSummary();
    })),
  },

  clock: {
    html: () => {
      if (wz.h == null) {
        // Punto de partida razonable: dentro de una hora (hoy) o las 10:00.
        if (wz.mode === "today") {
          const t = new Date(Date.now() + 60 * R.MIN);
          wz.h = t.getHours(); wz.m = Math.ceil(t.getMinutes() / 15) * 15;
          if (wz.m === 60) { wz.m = 0; wz.h = (wz.h + 1) % 24; }
        } else { wz.h = 10; wz.m = 0; }
      }
      return `<h1 class="wz-q" data-focus>Elige la hora</h1>
        <div class="clockpick">
          <div class="cp-display" id="cpDisp" aria-live="polite"></div>
          <div class="cp-words" id="cpWords"></div>
          <div class="cp-rows">
            <div class="cp-row"><button type="button" class="cp-btn" data-d="h-" aria-label="Una hora menos">−</button><span class="lbl">Horas</span><button type="button" class="cp-btn" data-d="h+" aria-label="Una hora más">+</button></div>
            <div class="cp-row"><button type="button" class="cp-btn" data-d="m-" aria-label="Cinco minutos menos">−</button><span class="lbl">Minutos</span><button type="button" class="cp-btn" data-d="m+" aria-label="Cinco minutos más">+</button></div>
          </div>
        </div>`;
    },
    bind: (body) => {
      const paint = () => {
        const ts = R.atTime(Date.now(), wz.h, wz.m);
        body.querySelector("#cpDisp").textContent = wz.h + ":" + String(wz.m).padStart(2, "0");
        body.querySelector("#cpWords").textContent = R.spokenTime(ts);
        const passed = wz.mode === "today" && ts <= Date.now();
        setDock(`<button type="button" class="save-btn" id="cpOk" ${passed ? "disabled" : ""}>
            ${passed ? "<span>Esa hora ya ha pasado hoy</span>" : `${picto("check-mark-button")}<span>Esta hora</span>`}</button>`,
          (d) => d.querySelector("#cpOk").addEventListener("click", () => { haptic(); wz.dirty = true; toSummary(); }));
      };
      body.querySelectorAll("[data-d]").forEach((b) => b.addEventListener("click", () => {
        haptic(8);
        const d = b.dataset.d;
        if (d === "h+") wz.h = (wz.h + 1) % 24;
        if (d === "h-") wz.h = (wz.h + 23) % 24;
        if (d === "m+") { wz.m += 5; if (wz.m >= 60) { wz.m = 0; wz.h = (wz.h + 1) % 24; } }
        if (d === "m-") { wz.m -= 5; if (wz.m < 0) { wz.m = 55; wz.h = (wz.h + 23) % 24; } }
        paint();
      }));
      paint();
    },
  },

  /* ---------- 4. Resumen ---------- */
  summary: {
    html: () => {
      const now = Date.now();
      const k = curKind();
      const sch = computeSchedule(now);
      const title = (wz.title || (k && k.title) || "Recordatorio").trim();
      const photoUrl = wz.photo.url || (wz.photo.id && !wz.photo.removed && app.photoUrls.get(wz.photo.id)) || null;
      const schedTxt = sch ? R.scheduleText({ ...sch }, now) : "Falta elegir cuándo";
      const past = sch && sch.repeat === "none" && sch.at <= now;
      const hasAudio = (wz.audio.blob || wz.audio.id) && !wz.audio.removed;
      const hasPhoto = !!photoUrl;
      return `<h1 class="wz-q" data-focus>${wz.editId ? "Cambiar el aviso" : "¿Está todo bien?"}</h1>
        <div class="preview" style="--tint:${k.tint};--kink:${k.ink}">
          ${hasPhoto ? `<img class="pv-img photo" src="${photoUrl}" alt="Foto del aviso">` : `<img class="pv-img" src="${PICTO(k.picto)}" alt="">`}
          <div class="pv-title">${esc(title)}</div>
          <div class="pv-when">${esc(schedTxt)}</div>
          ${sch ? `<div class="pv-rel">${past ? "⚠️ Esa hora ya ha pasado" : (sch.repeat === "none" ? "Te avisaré " : "La primera vez, ") + esc(R.relText(sch.at, now))}</div>` : ""}
        </div>
        <div class="sum-rows">
          <button type="button" class="sum-row" data-go="what">${picto(k.picto)}<span class="s-main"><span class="s-k">Qué</span><span class="s-v">${esc(title)}</span></span><span class="s-go">Cambiar</span></button>
          <button type="button" class="sum-row" data-go="when">${picto("calendar")}<span class="s-main"><span class="s-k">Cuándo</span><span class="s-v">${esc(whenLabel())}</span></span><span class="s-go">Cambiar</span></button>
          ${wz.mode === "in" ? "" : `<button type="button" class="sum-row" data-go="hour">${picto("alarm-clock")}<span class="s-main"><span class="s-k">Hora</span><span class="s-v">${wz.h == null ? "Sin elegir" : esc(R.cap("a " + R.spokenTime(R.atTime(now, wz.h, wz.m))))}</span></span><span class="s-go">Cambiar</span></button>`}
        </div>
        <p class="extras-h">Si quieres, añade:</p>
        <div class="extras">
          <button type="button" class="extra ${hasPhoto ? "has" : ""}" id="exPhoto">${picto("camera")}<span>${hasPhoto ? "Foto ✓" : "Una foto"}</span></button>
          <button type="button" class="extra ${hasAudio ? "has" : ""}" id="exVoice">${picto("studio-microphone")}<span>${hasAudio ? "Tu voz ✓" : "Tu voz"}</span></button>
          <button type="button" class="extra" id="exText">${picto("pencil")}<span>Cambiar el texto</span></button>
        </div>
        ${wz.mode === "date" ? check("monthly", "repeat-button", "Repetir cada mes ese día", wz.monthly) : ""}
        ${wz.mode !== "in" ? check("preAlert", "hourglass-not-done", "Avisarme también 30 minutos antes", wz.preAlert) : ""}
        ${app.settings.syncCode ? check("important", "warning", "Avisar a mi familia si no lo confirmo", wz.important) : ""}`;
    },
    bind: (body) => {
      body.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => {
        haptic(); wz.fromSummary = true; next(b.dataset.go);
      }));
      body.querySelectorAll("[data-check]").forEach((b) => b.addEventListener("click", () => {
        haptic();
        const key = b.dataset.check;
        wz[key] = !wz[key]; wz.dirty = true;
        b.setAttribute("aria-checked", String(!!wz[key]));
        if (key === "monthly") render();
      }));
      body.querySelector("#exPhoto").addEventListener("click", photoFlow);
      body.querySelector("#exVoice").addEventListener("click", voiceFlow);
      body.querySelector("#exText").addEventListener("click", textFlow);
      setDock(`<button type="button" class="save-btn" id="wzSave">${picto("check-mark-button")}<span>${wz.editId ? "Guardar los cambios" : "Guardar el aviso"}</span></button>`,
        (d) => d.querySelector("#wzSave").addEventListener("click", save));
    },
  },

  /* ---------- 5. ¡Apuntado! ---------- */
  saved: {
    html: () => {
      const s = wz.saved;
      const now = Date.now();
      const r = { at: s.at, repeat: s.repeat, dom: s.dom };
      const msg = R.isRepeating(r) ? "Te avisaré " + R.scheduleText(r, now).replace(/^./, (c) => c.toLowerCase()) + "."
        : "Te avisaré " + R.whenText(s.at, now).replace(/^./, (c) => c.toLowerCase()) + ".";
      return `<div class="saved">
          <div class="bravo-check" aria-hidden="true"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="54" /><path d="M34 62 L53 80 L88 42" /></svg></div>
          <h1 data-focus>¡Apuntado!</h1>
          <p>${esc(msg)}</p>
          <button type="button" class="btn btn-primary" id="svHome">${picto("house", "btn-picto")}<span>Volver al inicio</span></button>
          ${s.repeat !== "none" || wz.mode === "today" || wz.mode === "tomorrow" ? `<button type="button" class="btn" id="svAgain">${picto("alarm-clock", "btn-picto")}<span>Lo mismo, a otra hora</span></button>` : ""}
        </div>`;
    },
    bind: (body) => {
      body.querySelector("#svHome").addEventListener("click", () => { haptic(); home(); });
      const again = body.querySelector("#svAgain");
      if (again) again.addEventListener("click", () => {
        haptic();
        // Mismo qué y mismo día, nueva hora (p. ej. pastillas por la mañana Y por la noche).
        const keep = { kind: wz.kind, title: wz.title, customTitle: wz.customTitle, mode: wz.mode, day: wz.day,
          weekday: wz.weekday, monthly: wz.monthly, photo: wz.photo.id ? { id: wz.photo.id } : {},
          audio: wz.audio.id ? { id: wz.audio.id, duration: wz.audio.duration } : {}, preAlert: wz.preAlert, important: wz.important };
        openWizard(app, { preset: { ...keep, step: "hour", fromSummary: true, dirty: true, h: null, m: null } });
      });
    },
  },
};

function check(key, icon, label, on) {
  return `<button type="button" class="check-row" role="checkbox" aria-checked="${!!on}" data-check="${key}">${picto(icon)}<span>${esc(label)}</span><b class="box" aria-hidden="true"></b></button>`;
}

/* =========================================================
   EXTRAS: foto, voz, texto
   ========================================================= */
async function photoFlow() {
  haptic();
  const has = (wz.photo.url || wz.photo.id) && !wz.photo.removed;
  // Una foto ayuda mucho: la caja de pastillas, la cara de quien llamar…
  const v = await ask({
    icon: "camera", title: has ? "La foto del aviso" : "Añadir una foto",
    text: has ? "" : "Por ejemplo, la caja de las pastillas o la cara de quien tienes que llamar.",
    buttons: [
      { label: "Hacer una foto ahora", value: "camera", kind: "primary", icon: "camera" },
      { label: "Elegir una de mis fotos", value: "gallery", icon: "framed-picture" },
      ...(has ? [{ label: "Quitar la foto", value: "remove", kind: "danger" }] : []),
      { label: "Cancelar", value: null, kind: "ghost" },
    ],
  });
  if (v === "remove") { wz.photo = { removed: true }; wz.dirty = true; render(); return; }
  if (v !== "camera" && v !== "gallery") return;
  const input = $("#photoInput");
  if (v === "camera") input.setAttribute("capture", "environment");
  else input.removeAttribute("capture");
  input.value = "";
  input.onchange = async () => {
    const f = input.files && input.files[0];
    if (!f) return;
    try {
      const blob = await shrinkImage(f);
      if (wz.photo.url) URL.revokeObjectURL(wz.photo.url);
      wz.photo = { blob, url: URL.createObjectURL(blob) };
      wz.dirty = true;
      render();
      toast("Foto añadida");
    } catch { toast("No he podido usar esa foto"); }
  };
  input.click();
}

/** Reduce la foto (máx. 900 px, JPEG) para que ocupe poco. */
async function shrinkImage(file, max = 900) {
  let src;
  try { src = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch {
    src = await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img); img.onerror = rej;
      img.src = URL.createObjectURL(file);
    });
  }
  const w = src.width, h = src.height;
  const s = Math.min(1, max / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  c.getContext("2d").drawImage(src, 0, 0, c.width, c.height);
  return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("blob"))), "image/jpeg", 0.82));
}

function voiceFlow() {
  haptic();
  const has = (wz.audio.blob || wz.audio.id) && !wz.audio.removed;
  let rec = null; let timer = null;
  sheet(`
    <div class="dlg-icon">${picto("studio-microphone")}</div>
    <h2 class="dlg-title" id="dlgTitle">Un mensaje con tu voz</h2>
    <p class="dlg-text" id="recHint">Pulsa el botón rojo y habla. Por ejemplo: «Mamá, tómate la pastilla azul».</p>
    <div class="rec">
      <button type="button" class="rec-btn" id="recBtn">${picto("studio-microphone")}<span id="recLbl">Grabar</span></button>
      <div class="rec-time" id="recTime" hidden>0:00</div>
    </div>
    <div class="dlg-actions" id="recAfter" ${has ? "" : "hidden"}>
      <button type="button" class="btn" id="recPlay">${picto("speaker-high-volume", "btn-picto")}<span>Escuchar</span></button>
      <button type="button" class="btn btn-ok" id="recUse"><span>Usar esta grabación</span></button>
      ${has ? `<button type="button" class="btn btn-danger" id="recDel"><span>Quitar el mensaje</span></button>` : ""}
    </div>
    <div class="dlg-actions"><button type="button" class="btn btn-ghost" id="recCancel">Cancelar</button></div>`,
  (card, done) => {
    const btn = card.querySelector("#recBtn"), lbl = card.querySelector("#recLbl"), time = card.querySelector("#recTime");
    const stop = async () => {
      clearInterval(timer);
      btn.classList.remove("on"); lbl.textContent = "Grabar otra vez";
      try { rec = await Recorder.stop(); } catch { rec = null; }
      if (!rec || rec.duration < 1) { toast("Ha sido muy corto. Prueba otra vez."); rec = null; return; }
      card.querySelector("#recHint").textContent = "¡Grabado! Escúchalo y, si te gusta, úsalo.";
      card.querySelector("#recAfter").hidden = false;
    };
    btn.addEventListener("click", async () => {
      haptic();
      if (Recorder.isRecording()) return stop();
      try { await Recorder.start(); }
      catch { toast("No puedo usar el micrófono. Revisa los permisos."); return; }
      stopPlayback();
      btn.classList.add("on"); lbl.textContent = "Parar";
      time.hidden = false; time.textContent = "0:00";
      card.querySelector("#recHint").textContent = "Grabando… habla ahora. Pulsa otra vez para parar.";
      timer = setInterval(() => {
        time.textContent = fmtDuration(Recorder.elapsed());
        if (Recorder.elapsed() >= 60) stop();
      }, 250);
    });
    card.querySelector("#recPlay").addEventListener("click", async () => {
      haptic();
      if (rec) playBlob(rec.blob);
      else if (wz.audio.blob) playBlob(wz.audio.blob);
      else if (wz.audio.id) { const b = await app.Blobs.get(wz.audio.id); if (b) playBlob(b); }
    });
    card.querySelector("#recUse").addEventListener("click", () => {
      haptic();
      if (rec) { wz.audio = { blob: rec.blob, duration: rec.duration }; wz.dirty = true; }
      stopPlayback(); done(true); render();
    });
    const del = card.querySelector("#recDel");
    if (del) del.addEventListener("click", () => { wz.audio = { removed: true }; wz.dirty = true; stopPlayback(); done(true); render(); });
    card.querySelector("#recCancel").addEventListener("click", () => {
      clearInterval(timer); if (Recorder.isRecording()) Recorder.cancel(); stopPlayback(); done(false);
    });
  });
}

function textFlow() {
  haptic();
  const k = wz.kind ? kindById(wz.kind) : null;
  const cur = wz.title || (k && k.title) || "";
  sheet(`
    <div class="dlg-icon">${picto("pencil")}</div>
    <h2 class="dlg-title" id="dlgTitle">¿Qué tiene que poner el aviso?</h2>
    <textarea class="textarea" id="txt" maxlength="90" aria-label="Texto del aviso">${esc(cur)}</textarea>
    <div class="dlg-actions">
      ${Dictation.supported() ? `<button type="button" class="btn" id="txtDict">${picto("studio-microphone", "btn-picto")}<span>Decirlo en voz alta</span></button>` : ""}
      <button type="button" class="btn btn-ok" id="txtOk"><span>Aceptar</span></button>
      <button type="button" class="btn btn-ghost" id="txtCancel">Cancelar</button>
    </div>`,
  (card, done) => {
    const ta = card.querySelector("#txt");
    setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 120);
    const dict = card.querySelector("#txtDict");
    if (dict) dict.addEventListener("click", () => dictateInto(ta, dict));
    card.querySelector("#txtOk").addEventListener("click", () => {
      const v = (ta.value || "").trim();
      if (!v) { toast("Escribe algo, por favor."); return; }
      wz.title = v; wz.customTitle = true; wz.dirty = true;
      done(true); render();
    });
    card.querySelector("#txtCancel").addEventListener("click", () => done(false));
  });
}

function dictateInto(ta, btn) {
  haptic();
  const label = btn.querySelector("span");
  const old = label ? label.textContent : "";
  Dictation.listen({
    onStart: () => { btn.classList.add("btn-primary"); if (label) label.textContent = "Te escucho… habla ahora"; },
    onEnd: () => { btn.classList.remove("btn-primary"); if (label) label.textContent = old; },
    onError: () => { btn.classList.remove("btn-primary"); if (label) label.textContent = old; toast("No te he entendido. Prueba otra vez."); },
    onResult: (text) => { ta.value = text; },
  });
}

/* =========================================================
   GUARDAR
   ========================================================= */
async function save() {
  haptic();
  const now = Date.now();
  if (!wz.kind && !wz.title && !wz.editId) { toast("Elige qué quieres recordar."); next("what"); return; }
  if (!wz.mode) { toast("Elige cuándo quieres el aviso."); wz.fromSummary = true; next("when"); return; }
  if (wz.mode !== "in" && wz.h == null) { toast("Elige la hora."); wz.fromSummary = true; next("hour"); return; }
  const sch = computeSchedule(now);
  if (!sch) { toast("Falta algún dato. Revisa cuándo y a qué hora."); return; }
  if (sch.repeat === "none" && sch.at <= now) {
    await ask({ icon: "alarm-clock", title: "Esa hora ya ha pasado", text: "Elige otra hora, por favor.",
      buttons: [{ label: "Elegir otra hora", value: true, kind: "primary" }] });
    wz.fromSummary = true; next("hour"); return;
  }

  let note = wz.editId ? await app.Notes.get(wz.editId) : null;
  if (!note) note = { id: app.uid(), createdAt: now, done: false };
  const k = wz.kind ? kindById(wz.kind) : null;
  if (k) { note.kind = k.id; note.emoji = k.emoji; note.section = k.section; }
  if (!note.section) note.section = "otros";
  note.title = (wz.title || (k && k.title) || note.title || "Recordatorio").trim();
  note.deleted = false;

  if (wz.photo.removed) { note.photoId = null; }
  if (wz.photo.blob) {
    const id = app.uid();
    await app.Blobs.put(id, wz.photo.blob);
    note.photoId = id; note.cloudPhoto = false;
    app.photoUrls.set(id, wz.photo.url);
  } else if (wz.photo.id && !wz.photo.removed) note.photoId = wz.photo.id;

  if (wz.audio.removed) { note.audioId = null; note.audioDuration = 0; }
  if (wz.audio.blob) {
    const id = app.uid();
    await app.Blobs.put(id, wz.audio.blob);
    note.audioId = id; note.audioDuration = wz.audio.duration || 0; note.cloudAudio = false;
  } else if (wz.audio.id && !wz.audio.removed) { note.audioId = wz.audio.id; note.audioDuration = wz.audio.duration || 0; }

  const prev = note.reminder || {};
  const same = prev.at === sch.at && (prev.repeat || "none") === sch.repeat;
  let tz = "";
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch {}
  note.reminder = {
    at: sch.at,
    repeat: sch.repeat,
    dom: sch.dom || null,
    since: same && prev.since != null ? prev.since : sch.at,
    tz,
    preAlert: wz.mode !== "in" && !!wz.preAlert,
    important: !!wz.important && !!app.settings.syncCode,
    done: false,
    log: Array.isArray(prev.log) ? prev.log : [],
    lastFired: same ? prev.lastFired || 0 : 0,
    lastPre: same ? prev.lastPre || 0 : 0,
    snoozeUntil: null,
    lastSnooze: 0,
  };
  note.done = false;
  await app.saveNote(note);

  wz.saved = { at: sch.at, repeat: sch.repeat, dom: sch.dom || null, id: note.id };
  wz.editId = note.id;
  wz.photo = note.photoId ? { id: note.photoId } : {};
  wz.audio = note.audioId ? { id: note.audioId, duration: note.audioDuration } : {};
  wz.dirty = false;
  wz.stack = [];
  wz.step = "saved";
  render();
  app.renderHome();

  const r = note.reminder;
  app.speak("Apuntado. Te avisaré " + (R.isRepeating(r) ? R.scheduleText(r) : R.whenText(r.at)).toLowerCase());

  // La primera vez: pedir permiso para avisar, explicándolo antes.
  if (!app.isNative && "Notification" in window && Notification.permission === "default") {
    const ok = await ask({
      icon: "bell", title: "Una cosa más",
      text: "Ahora el móvil te preguntará si RecuérdaME puede avisarte. Pulsa «Permitir».",
      buttons: [{ label: "Entendido", value: true, kind: "primary" }],
    });
    if (ok) await app.requestNotify();
  }
}

/* Botones de la barra superior del asistente */
$("#wzBack").addEventListener("click", () => { haptic(); if (currentScreen() === "wizard") stepBack(); });
$("#wzClose").addEventListener("click", () => { haptic(); exit(); });
