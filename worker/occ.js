/**
 * occ.js — ¿Cuándo toca un recordatorio? (en el servidor)
 *
 * El móvil guarda en cada recordatorio la hora "en curso" (r.at). Si la
 * persona no abre la app en varios días, esa hora se queda atrás. Por eso
 * el servidor calcula él mismo las veces que toca, en la zona horaria del
 * recordatorio (r.tz, por ejemplo "Europe/Madrid"), respetando los cambios
 * de hora de verano/invierno.
 */

export const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const TOL = 60 * 1000; // margen para comparar horas (1 minuto)

const fmts = new Map();
function fmt(tz) {
  let f = fmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hourCycle: "h23", weekday: "short",
      year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric",
    });
    fmts.set(tz, f);
  }
  return f;
}

export function validTz(tz) {
  if (!tz || typeof tz !== "string") return false;
  try { fmt(tz); return true; } catch { return false; }
}

const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Fecha y hora "de reloj" en la zona horaria dada. */
export function localParts(ts, tz) {
  const p = {};
  for (const x of fmt(tz).formatToParts(new Date(ts))) p[x.type] = x.value;
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, wd: WD[p.weekday] };
}

/** Instante (ms UTC) en que el reloj de `tz` marca esa fecha y hora. */
export function zonedTs(y, mo, d, h, mi, tz) {
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let ts = want;
  for (let i = 0; i < 3; i++) {
    const p = localParts(ts, tz);
    const diff = want - Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi);
    if (diff === 0) break;
    ts += diff;
  }
  return ts;
}

const isRepeating = (r) => !!r && !!r.repeat && r.repeat !== "none";

export function isLogged(r, occ) {
  return !!(r && Array.isArray(r.log) && r.log.some((e) => e && Math.abs(e.occ - occ) < TOL));
}

/** Hora en que toca el día local (y, mo, d), o null si ese día no toca. */
function occurrenceOnDay(r, y, mo, d, tz) {
  const a = localParts(r.at, tz);
  if (r.repeat === "weekly" && new Date(Date.UTC(y, mo - 1, d)).getUTCDay() !== a.wd) return null;
  if (r.repeat === "monthly") {
    const dim = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    if (d !== Math.min(r.dom || a.d, dim)) return null;
  }
  const occ = zonedTs(y, mo, d, a.h, a.mi, tz);
  const since = r.since != null ? r.since : r.at;
  if (occ < since - TOL) return null; // la serie aún no había empezado
  return occ;
}

/** Todas las veces que toca entre `from` y `to` (incluidos). */
export function occurrencesBetween(r, from, to, tz) {
  if (!r || !r.at || to < from) return [];
  if (!isRepeating(r)) return r.at >= from && r.at <= to ? [r.at] : [];
  const out = [];
  const a = localParts(from, tz), b = localParts(to, tz);
  const last = Date.UTC(b.y, b.mo - 1, b.d);
  for (let day = Date.UTC(a.y, a.mo - 1, a.d); day <= last; day += DAY) {
    const dd = new Date(day);
    const occ = occurrenceOnDay(r, dd.getUTCFullYear(), dd.getUTCMonth() + 1, dd.getUTCDate(), tz);
    if (occ != null && occ >= from && occ <= to) out.push(occ);
  }
  return out;
}
