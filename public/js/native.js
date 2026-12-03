/* ============================================================
   native.js — Avisos del propio móvil (app Android con Capacitor)
   ------------------------------------------------------------
   Dentro del APK, cada aviso se programa como una notificación
   del sistema a su hora EXACTA: suena aunque la app esté cerrada
   y sin internet. En la web normal este módulo no hace nada.

   · Programamos cada vez por separado (las próximas semanas), y
     no una notificación "que se repite": en Android, las que se
     repiten no son exactas y se desfasan (fallo de la versión 1).
   · Canal propio "avisos": importancia máxima, vibración fuerte,
     luz y un din-don GRAVE (res/raw/aviso.wav), que se oye mejor
     con pérdida auditiva que los tonos agudos de serie.
   ============================================================ */

import * as R from "./reminders.js";
import { kindOf } from "./kinds.js";
import { IS_NATIVE } from "./config.js";

const Cap = typeof window !== "undefined" ? window.Capacitor : null;
let LN = null;
if (IS_NATIVE && typeof Cap.registerPlugin === "function") {
  try { LN = Cap.registerPlugin("LocalNotifications"); } catch { LN = null; }
}

const CHANNEL = "avisos";
const OLD_CHANNEL = "recuerdame";
const HORIZON = 35 * R.DAY;   // programar hasta 5 semanas vista
const NEAR = 7 * R.DAY;       // avisos previos e insistencias: la próxima semana
const FOLLOW = [5 * R.MIN, 15 * R.MIN]; // «Sigue pendiente» si no lo confirma
const MAX_TOTAL = 300;        // Android limita las alarmas por app (≈500)

/** id numérico estable (32 bits, positivo) a partir de un texto. */
function nid(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (Math.abs(h) % 2000000000) + 1;
}

let lastSignature = "";

export const Native = {
  isApp: IS_NATIVE,

  /** Prepara el canal y escucha los toques en las notificaciones. */
  async init({ onOpen, onFired, askPermission = false } = {}) {
    if (!LN) return;
    try {
      await LN.createChannel({
        id: CHANNEL, name: "Avisos",
        description: "Los avisos de RecuérdaME a su hora",
        importance: 5, visibility: 1,
        vibration: true, lights: true, lightColor: "#FFB300",
        sound: "aviso.wav",
      });
    } catch {}
    try { await LN.deleteChannel({ id: OLD_CHANNEL }); } catch {}
    try {
      await LN.addListener("localNotificationActionPerformed", (a) => {
        const id = a && a.notification && a.notification.extra && a.notification.extra.noteId;
        if (id && onOpen) onOpen(id);
      });
    } catch {}
    try {
      // Si la app está abierta cuando llega la hora: aviso grande en pantalla.
      await LN.addListener("localNotificationReceived", () => { onFired && onFired(); });
    } catch {}
    if (askPermission) await this.requestPermission();
  },

  /** Pide permiso para mostrar avisos. Devuelve true si está concedido. */
  async requestPermission() {
    if (!LN) return false;
    try {
      let st = await LN.checkPermissions();
      if (st.display !== "granted" && st.display !== "denied") st = await LN.requestPermissions();
      return st.display === "granted";
    } catch { return false; }
  },

  /** Estado de los permisos: { notify: bool, exact: bool } */
  async status() {
    if (!LN) return { notify: true, exact: true };
    let notify = true, exact = true;
    try { notify = (await LN.checkPermissions()).display === "granted"; } catch {}
    try { exact = (await LN.checkExactNotificationSetting()).exact_alarm !== "denied"; } catch {}
    return { notify, exact };
  },

  /** Abre el ajuste de Android "Alarmas y recordatorios". */
  async openExactSetting() {
    try { await LN.changeExactNotificationSetting(); } catch {}
  },

  /** Quita de la barra de notificaciones los avisos de una nota (al marcarla hecha). */
  async clearDelivered(noteId) {
    if (!LN) return;
    try {
      const d = await LN.getDeliveredNotifications();
      const list = ((d && d.notifications) || []).filter((n) => {
        const ex = n.extra || n.data || {};
        return ex.noteId === noteId;
      });
      if (list.length) await LN.removeDeliveredNotifications({ notifications: list });
    } catch {}
  },

  /**
   * Deja programadas exactamente las notificaciones que tocan.
   * insist: si no se confirma, repetir a los 5 y a los 15 minutos.
   */
  async sync(notes, { noteTitle, insist = true } = {}) {
    if (!LN) return;
    const now = Date.now();
    const titleOf = noteTitle || ((n) => n.title || "Recordatorio");
    let want = [];
    // Si no caben todos, ganan los avisos en sí (5 semanas) y todo lo de los
    // próximos dos días; los previos e insistencias más lejanos, después.
    const add = (n, at, kind, title, body, extra = false) => {
      if (at <= now + 5000) return;
      want.push({
        prio: extra && at - now > 2 * R.DAY ? 1 : 0,
        id: nid(`${n.id}:${at}:${kind}`),
        title, body,
        channelId: CHANNEL,
        smallIcon: "ic_stat_icon",
        iconColor: "#2F45D8",
        sound: "aviso.wav",
        autoCancel: true,
        extra: { noteId: n.id, occ: at, kind },
        schedule: { at: new Date(at), allowWhileIdle: true },
      });
    };
    const PENDING = "Todavía no lo has marcado como hecho. Toca para verlo.";

    for (const n of notes) {
      if (!R.isActive(n)) continue;
      const r = n.reminder;
      const t = titleOf(n);
      const emoji = kindOf(n).emoji || "🔔";
      const snoozedAt = r.snoozeUntil && !R.isLogged(r, r.at) ? r.at : null;
      // Desde hace 20 minutos: si la última vez sigue sin confirmar, sus
      // «Sigue pendiente» todavía hacen falta.
      const occs = R.occurrencesBetween(r, now - 20 * R.MIN, now + HORIZON).filter((o) => !R.isLogged(r, o)).slice(0, 60);
      for (const o of occs) {
        add(n, o, "main", `${emoji} ${t}`, "Es la hora. Toca para verlo.");
        if (o - now > NEAR) continue;
        if (r.preAlert) add(n, o - 30 * R.MIN, "pre", `⏰ Dentro de 30 minutos: ${t}`, "Prepárate con tiempo.", true);
        const snoozed = snoozedAt != null && Math.abs(snoozedAt - o) < R.MIN;
        if (insist && !snoozed) {
          for (const f of FOLLOW) add(n, o + f, "f" + f / R.MIN, `🔔 Sigue pendiente: ${t}`, PENDING, true);
        }
      }
      // «Recuérdamelo en 10 minutos» (y, si tampoco contesta, insistir después)
      if (snoozedAt != null) {
        add(n, r.snoozeUntil, "snz", `🔔 Otra vez: ${t}`, "Te lo vuelvo a recordar. Toca para verlo.");
        if (insist) for (const f of FOLLOW) add(n, r.snoozeUntil + f, "s" + f / R.MIN, `🔔 Sigue pendiente: ${t}`, PENDING, true);
      }
    }
    want.sort((a, b) => a.prio - b.prio || a.schedule.at - b.schedule.at);
    want.splice(MAX_TOTAL);
    want = want.map(({ prio, ...w }) => w).sort((a, b) => a.schedule.at - b.schedule.at);

    // Nada que hacer si no ha cambiado desde la última vez.
    const sig = want.map((w) => w.id + "@" + +w.schedule.at + w.title).join("|");
    if (sig === lastSignature) return;

    try {
      const pend = ((await LN.getPending()) || {}).notifications || [];
      const wantIds = new Set(want.map((w) => w.id));
      const stale = pend.filter((p) => !wantIds.has(p.id));
      if (stale.length) await LN.cancel({ notifications: stale.map((p) => ({ id: p.id })) });
      const have = new Map(pend.map((p) => [p.id, p]));
      const todo = want.filter((w) => {
        const p = have.get(w.id);
        if (!p) return true;
        const at = p.schedule && p.schedule.at ? new Date(p.schedule.at).getTime() : NaN;
        return p.title !== w.title || Math.abs(at - w.schedule.at.getTime()) > 1000;
      });
      for (let i = 0; i < todo.length; i += 50) await LN.schedule({ notifications: todo.slice(i, i + 50) });
      lastSignature = sig;
    } catch (e) {
      try { console.warn("Native.sync", e); } catch {}
    }
  },
};
