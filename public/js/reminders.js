/* ============================================================
   reminders.js — Motor de recordatorios (funciones puras)
   ------------------------------------------------------------
   Un recordatorio (note.reminder) guarda:
     at          la vez pendiente (fecha y hora). En los que se repiten
                 marca también la hora del día, el día de la semana…
     repeat      "none" | "daily" | "weekly" | "monthly"
     dom         (mensual) día del mes elegido, p. ej. 31
     since       primera vez de la serie (antes no hay avisos)
     tz          zona horaria del móvil (el servidor la usa para el push)
     log         [{ occ, done }]  veces marcadas como hechas (últimas 40)
     snoozeUntil "recuérdamelo en 10 minutos": hora del nuevo aviso
     preAlert    avisar también 30 minutos antes
     important   avisar a la familia si no se confirma
     done        (una sola vez) ya está hecho
     lastFired / lastPre / lastSnooze   marcas internas (no repetir avisos)

   Todo se calcula en la hora local del móvil, así que los cambios de
   hora (verano/invierno) no mueven los avisos.
   ============================================================ */

export const MIN = 60 * 1000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
/** Un aviso que se repite y lleva más de esto pasado ya no salta (se da por perdido). */
export const STALE = 6 * HOUR;
/** Un aviso de una sola vez sí salta aunque llegue tarde, hasta este margen. */
export const ONEOFF_STALE = DAY;
const LOG_MAX = 40;
const TOL = 60 * 1000; // tolerancia al comparar horas (avisos antiguos con segundos)

export const isRepeating = (r) => !!r && !!r.repeat && r.repeat !== "none";

/* ---------- Fechas locales ---------- */
export function startOfDay(ts) { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); }
export function addDays(ts, n) { const d = new Date(ts); d.setDate(d.getDate() + n); return d.getTime(); }
export function atTime(dayTs, h, m) { const d = new Date(dayTs); d.setHours(h, m, 0, 0); return d.getTime(); }
export function sameDay(a, b) {
  const x = new Date(a), y = new Date(b);
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate();
}
function daysInMonth(y, m) { return new Date(y, m + 1, 0).getDate(); }

/* ---------- Ocurrencias ---------- */

/** ¿Se marcó como hecha esta vez concreta? */
export function isLogged(r, occ) {
  return !!(r && Array.isArray(r.log) && r.log.some((e) => e && Math.abs(e.occ - occ) < TOL));
}

/** Hora exacta en la que toca este recordatorio el día dado, o null. */
export function occurrenceOn(r, dayTs) {
  if (!r || !r.at) return null;
  if (!isRepeating(r)) return sameDay(r.at, dayTs) ? r.at : null;
  const a = new Date(r.at), d = new Date(dayTs);
  if (r.repeat === "weekly" && d.getDay() !== a.getDay()) return null;
  if (r.repeat === "monthly") {
    const want = Math.min(r.dom || a.getDate(), daysInMonth(d.getFullYear(), d.getMonth()));
    if (d.getDate() !== want) return null;
  }
  const occ = atTime(dayTs, a.getHours(), a.getMinutes());
  // Una serie no tiene avisos antes de empezar (salvo los ya marcados).
  const since = r.since != null ? r.since : r.at;
  if (occ < since - TOL && !isLogged(r, occ)) return null;
  return occ;
}

/** Última vez que tocaba (≤ now), o null. */
export function lastOccurrence(r, now = Date.now()) {
  if (!r || !r.at) return null;
  if (!isRepeating(r)) return r.at <= now ? r.at : null;
  const today = startOfDay(now);
  for (let i = 0; i <= 62; i++) {
    const occ = occurrenceOn(r, addDays(today, -i));
    if (occ != null && occ <= now) return occ;
  }
  return null;
}

/** Siguiente vez (> after), o null. */
export function nextOccurrence(r, after = Date.now()) {
  if (!r || !r.at) return null;
  if (!isRepeating(r)) return r.at > after ? r.at : null;
  const day0 = startOfDay(after);
  for (let i = 0; i <= 62; i++) {
    const occ = occurrenceOn(r, addDays(day0, i));
    if (occ != null && occ > after) return occ;
  }
  return null;
}

/**
 * La vez "en curso" de una serie: la última si es reciente y no está
 * hecha; si no, la siguiente que aún no se haya marcado como hecha.
 */
export function pendingOccurrence(r, now = Date.now()) {
  if (!r || !r.at) return null;
  if (!isRepeating(r)) return r.at;
  const last = lastOccurrence(r, now);
  if (last != null && now - last <= STALE && !isLogged(r, last)) return last;
  let t = now;
  for (let i = 0; i < 400; i++) {
    const n = nextOccurrence(r, t);
    if (n == null || !isLogged(r, n)) return n;
    t = n;
  }
  return null;
}

/** Todas las veces que toca entre `from` (excluido) y `to` (incluido). */
export function occurrencesBetween(r, from, to) {
  const out = [];
  if (!r || !r.at) return out;
  if (!isRepeating(r)) { if (r.at > from && r.at <= to) out.push(r.at); return out; }
  for (let day = startOfDay(from); day <= to; day = addDays(day, 1)) {
    const occ = occurrenceOn(r, day);
    if (occ != null && occ > from && occ <= to) out.push(occ);
  }
  return out;
}

/** ¿Está activo (se puede avisar)? */
export function isActive(note) {
  return !!(note && !note.deleted && note.reminder && note.reminder.at &&
    !(!isRepeating(note.reminder) && (note.reminder.done || note.done)));
}

/**
 * Estado de una vez concreta:
 *   "done"      hecho
 *   "snoozed"   pospuesto ("te lo recuerdo a las…")
 *   "upcoming"  todavía no ha llegado
 *   "late"      ya pasó y no se marcó
 */
export function occStatus(note, occ, now = Date.now()) {
  const r = note.reminder || {};
  if (isLogged(r, occ)) return "done";
  if (!isRepeating(r) && (r.done || note.done)) return "done";
  if (r.snoozeUntil && r.snoozeUntil > now && Math.abs(occ - r.at) < TOL) return "snoozed";
  return occ > now ? "upcoming" : "late";
}

/** Lista de { note, occ, status } de un día, ordenada por hora. */
export function itemsOfDay(notes, dayTs, now = Date.now()) {
  const out = [];
  for (const n of notes) {
    if (!n || n.deleted || !n.reminder || !n.reminder.at) continue;
    const occ = occurrenceOn(n.reminder, dayTs);
    if (occ == null) continue;
    out.push({ note: n, occ, status: occStatus(n, occ, now) });
  }
  return out.sort((a, b) => a.occ - b.occ || String(a.note.title).localeCompare(String(b.note.title)));
}

/* ---------- Cambios de estado (modifican la nota) ---------- */

/** Marca como hecha la vez `occ`. Devuelve la nota. */
export function markDone(note, occ, now = Date.now()) {
  const r = note.reminder;
  if (!r) { note.done = true; return note; }
  const log = (r.log || []).filter((e) => e && Math.abs(e.occ - occ) >= TOL);
  log.push({ occ, done: now });
  r.log = log.slice(-LOG_MAX);
  r.snoozeUntil = null;
  if (isRepeating(r)) {
    const p = pendingOccurrence(r, now);
    if (p != null) r.at = p;
  } else {
    r.done = true;
    note.done = true;
  }
  return note;
}

/** Deshace "hecho" de la vez `occ`. */
export function undoDone(note, occ, now = Date.now()) {
  const r = note.reminder;
  if (!r) { note.done = false; return note; }
  r.log = (r.log || []).filter((e) => e && Math.abs(e.occ - occ) >= TOL);
  if (isRepeating(r)) {
    const p = pendingOccurrence(r, now);
    if (p != null) r.at = p;
  } else {
    r.done = false;
    note.done = false;
    r.lastFired = r.at; // no volver a lanzar el aviso que ya se vio
  }
  return note;
}

/** "Recuérdamelo en X minutos". */
export function snooze(note, minutes = 10, now = Date.now()) {
  const r = note.reminder;
  if (!r) return note;
  r.snoozeUntil = now + minutes * MIN;
  r.lastSnooze = 0;
  r.lastFired = r.at;
  return note;
}

/**
 * Pone al día una serie: si la vez pendiente ya es demasiado antigua,
 * salta a la siguiente. Devuelve true si cambió algo.
 */
export function normalize(note, now = Date.now()) {
  const r = note && note.reminder;
  if (!r || !r.at || note.deleted || !isRepeating(r)) return false;
  let changed = false;
  const p = pendingOccurrence(r, now);
  if (p != null && Math.abs(p - r.at) >= TOL) { r.at = p; changed = true; }
  if (r.snoozeUntil && now - r.snoozeUntil > STALE) { r.snoozeUntil = null; changed = true; }
  return changed;
}

/* ============================================================
   TEXTOS EN ESPAÑOL, CLAROS Y CERCANOS
   ============================================================ */

export const DIAS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
export const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio",
  "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
export const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** "9:05" */
export function hm(ts) {
  const d = new Date(ts);
  return d.getHours() + ":" + String(d.getMinutes()).padStart(2, "0");
}

export function dayPartOfHour(h) {
  if (h < 6) return "de la madrugada";
  if (h < 12) return "de la mañana";
  if (h < 14) return "del mediodía";
  if (h < 20) return "de la tarde";
  return "de la noche"; // mismo corte que el saludo: a las 8 ya es de noche
}

/** "las 9 de la mañana", "la 1 del mediodía", "las 10 y media de la noche"… */
export function spokenTime(ts) {
  const d = new Date(ts);
  const h = d.getHours(), m = d.getMinutes();
  if (h === 0 && m === 0) return "las 12 de la noche";
  let hh = h % 12 || 12, mins = "", part = dayPartOfHour(h);
  if (m === 15) mins = " y cuarto";
  else if (m === 30) mins = " y media";
  else if (m === 45) {
    const nh = (h + 1) % 24;
    hh = nh % 12 || 12; mins = " menos cuarto"; part = dayPartOfHour(nh);
  } else if (m !== 0) mins = ":" + String(m).padStart(2, "0");
  return (hh === 1 ? "la " : "las ") + hh + mins + " " + part;
}

/** "hoy", "mañana", "pasado mañana", "el viernes", "el 15 de enero" */
export function dayName(ts, now = Date.now()) {
  const diff = Math.round((startOfDay(ts) - startOfDay(now)) / DAY);
  if (diff === 0) return "hoy";
  if (diff === 1) return "mañana";
  if (diff === 2) return "pasado mañana";
  if (diff === -1) return "ayer";
  if (diff > 2 && diff < 7) return "el " + DIAS[new Date(ts).getDay()];
  const d = new Date(ts);
  return "el " + d.getDate() + " de " + MESES[d.getMonth()];
}

/** "Hoy a las 2 de la tarde" */
export function whenText(ts, now = Date.now()) {
  return cap(dayName(ts, now)) + " a " + spokenTime(ts);
}

/** "Todos los días", "Cada viernes", "Cada mes, el día 15", "Solo una vez" */
export function repeatLabel(r) {
  if (!isRepeating(r)) return "Solo una vez";
  if (r.repeat === "daily") return "Todos los días";
  if (r.repeat === "weekly") return "Cada " + DIAS[new Date(r.at).getDay()];
  return "Cada mes, el día " + (r.dom || new Date(r.at).getDate());
}

/** Frase completa del horario: "Todos los días a las 9 de la mañana" */
export function scheduleText(r, now = Date.now()) {
  if (!r || !r.at) return "Sin hora de aviso";
  if (!isRepeating(r)) return whenText(r.at, now);
  return repeatLabel(r) + " a " + spokenTime(r.at);
}

/**
 * "dentro de 5 minutos", "dentro de 2 horas y media", "hace 1 hora";
 * y si es otro día, en días de calendario: "mañana", "pasado mañana",
 * "dentro de 4 días", "ayer" (nadie entiende bien "dentro de 32 horas").
 */
export function relText(ts, now = Date.now()) {
  const diff = ts - now;
  const mins = Math.round(Math.abs(diff) / MIN);
  if (mins < 1) return "ahora mismo";
  const days = Math.round((startOfDay(ts) - startOfDay(now)) / DAY);
  if (days !== 0 && mins >= 6 * 60) {
    if (days === 1) return "mañana";
    if (days === 2) return "pasado mañana";
    if (days === -1) return "ayer";
    if (days === -2) return "anteayer";
    return days > 0 ? "dentro de " + days + " días" : "hace " + -days + " días";
  }
  let s;
  if (mins < 60) s = mins + (mins === 1 ? " minuto" : " minutos");
  else if (mins >= 36 * 60) { const dd = Math.round(mins / (24 * 60)); s = dd + (dd === 1 ? " día" : " días"); }
  else {
    const h = Math.floor(mins / 60), m = mins % 60;
    if (h >= 3 || m < 5) { const hr = Math.round(mins / 60); s = hr + (hr === 1 ? " hora" : " horas"); }
    else {
      const m5 = Math.round(m / 5) * 5;
      s = h + (h === 1 ? " hora" : " horas") + (m5 === 30 ? " y media" : m5 === 60 ? "" : " y " + m5 + " minutos");
    }
  }
  return (diff >= 0 ? "dentro de " : "hace ") + s;
}

export function greeting(now = Date.now()) {
  const h = new Date(now).getHours();
  if (h >= 6 && h < 14) return "Buenos días";
  if (h >= 14 && h < 20) return "Buenas tardes";
  return "Buenas noches"; // a partir de las 8, ya es de noche (y el cielo también)
}

/** "por la mañana", "al mediodía", "por la tarde", "por la noche", "de madrugada" */
export function momentOfDay(now = Date.now()) {
  const h = new Date(now).getHours();
  if (h < 6) return "de madrugada";
  if (h < 12) return "por la mañana";
  if (h < 14) return "al mediodía";
  if (h < 20) return "por la tarde";
  return "por la noche";
}

/** Fase del cielo para el fondo de la pantalla de inicio. */
export function skyPhase(now = Date.now()) {
  const h = new Date(now).getHours();
  if (h < 6) return "noche";
  if (h < 9) return "amanecer";
  if (h < 17) return "dia";
  if (h < 20) return "tarde";
  return "noche";
}

export function weekdayName(ts) { return cap(DIAS[new Date(ts).getDay()]); }
export function dateText(ts, withYear = true) {
  const d = new Date(ts);
  return d.getDate() + " de " + MESES[d.getMonth()] + (withYear ? " de " + d.getFullYear() : "");
}
