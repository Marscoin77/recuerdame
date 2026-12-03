// Pruebas de la programación de avisos en la app Android (Capacitor),
// con un LocalNotifications de mentira.
process.env.TZ = "Europe/Madrid";

import { test } from "node:test";
import assert from "node:assert/strict";

const calls = { schedule: [], cancel: [], channels: [] };
let pending = [];
const fakeLN = {
  async createChannel(c) { calls.channels.push(c); },
  async deleteChannel() {},
  async addListener() {},
  async checkPermissions() { return { display: "granted" }; },
  async getPending() { return { notifications: pending.map((n) => ({ ...n, schedule: { at: n.schedule.at.toISOString() } })) }; },
  async cancel({ notifications }) { calls.cancel.push(...notifications.map((n) => n.id)); pending = pending.filter((p) => !notifications.some((n) => n.id === p.id)); },
  async schedule({ notifications }) { calls.schedule.push(...notifications); for (const n of notifications) { pending = pending.filter((p) => p.id !== n.id); pending.push(n); } },
};
globalThis.window = { Capacitor: { isNativePlatform: () => true, registerPlugin: () => fakeLN } };

const { Native } = await import("../public/js/native.js");
const MIN = 60 * 1000;
const at9 = (y, m, d) => new Date(y, m - 1, d, 9, 0).getTime();

test("dentro del APK: canal propio con sonido grave", async () => {
  assert.equal(Native.isApp, true);
  await Native.init({});
  assert.equal(calls.channels[0].id, "avisos");
  assert.equal(calls.channels[0].importance, 5);
  assert.equal(calls.channels[0].sound, "aviso.wav");
});

test("una serie diaria se programa como avisos sueltos y exactos (no repetidos)", async () => {
  const realNow = Date.now;
  Date.now = () => new Date(2026, 11, 3, 8, 0).getTime();
  try {
    const at = at9(2026, 12, 3);
    const notes = [{ id: "p", title: "Tomar las pastillas", kind: "pastillas",
      reminder: { at, since: at, repeat: "daily", preAlert: true, log: [] } }];
    await Native.sync(notes);
    const mains = calls.schedule.filter((n) => n.extra.kind === "main");
    const pres = calls.schedule.filter((n) => n.extra.kind === "pre");
    assert.ok(mains.length >= 30, "al menos un mes de avisos");
    // Avisos previos (e insistencias) solo para la próxima semana
    assert.equal(pres.length, mains.filter((n) => n.schedule.at - Date.now() <= 7 * 24 * 60 * MIN).length);
    assert.ok(calls.schedule.every((n) => n.schedule.allowWhileIdle === true && !n.schedule.repeats && !n.schedule.every));
    assert.equal(new Date(mains[0].schedule.at).getHours(), 9);
    assert.equal(mains[0].title, "💊 Tomar las pastillas");
    assert.equal(new Date(pres[0].schedule.at).getMinutes(), 30);
    // Las 9:00 siguen siendo las 9:00 después del cambio de hora (28 de marzo de 2027 no entra; 5 semanas)
    assert.ok(mains.every((n) => new Date(n.schedule.at).getHours() === 9));
    assert.equal(new Set(calls.schedule.map((n) => n.id)).size, calls.schedule.length, "ids únicos");
  } finally { Date.now = realNow; }
});

test("al marcarlo hecho o borrarlo, se quitan los avisos que sobran", async () => {
  const realNow = Date.now;
  Date.now = () => new Date(2026, 11, 3, 8, 0).getTime();
  try {
    const at = at9(2026, 12, 3);
    const before = pending.length;
    calls.schedule.length = 0;
    // Hecho hoy (antes de la hora): el de hoy ya no hace falta
    await Native.sync([{ id: "p", title: "Tomar las pastillas", kind: "pastillas",
      reminder: { at: at9(2026, 12, 4), since: at, repeat: "daily", preAlert: true, log: [{ occ: at, done: Date.now() }] } }]);
    assert.equal(calls.cancel.length, 4, "se cancelan el aviso, el previo y las dos insistencias de hoy");
    assert.equal(pending.length, before - 4);
    assert.equal(calls.schedule.length, 0, "los demás ya estaban programados");
    // Borrado: no queda nada
    await Native.sync([{ id: "p", deleted: true, reminder: { at, repeat: "daily" } }]);
    assert.equal(pending.length, 0);
  } finally { Date.now = realNow; }
});

test("nunca más de 300 avisos programados", async () => {
  const realNow = Date.now;
  Date.now = () => new Date(2026, 11, 3, 8, 0).getTime();
  try {
    const notes = [];
    for (let i = 0; i < 12; i++) {
      const at = new Date(2026, 11, 3, 9, i).getTime();
      notes.push({ id: "n" + i, title: "Aviso " + i, reminder: { at, since: at, repeat: "daily", preAlert: true } });
    }
    await Native.sync(notes);
    assert.ok(pending.length <= 300);
    const first = Math.min(...pending.map((p) => +p.schedule.at));
    assert.equal(new Date(first).getHours(), 8); // los más cercanos van primero (avisos previos de las 8:30)
    // Lo de hoy y mañana está completo (aviso, previo e insistencias de los 12)…
    const twoDays = pending.filter((p) => p.schedule.at - Date.now() <= 2 * 24 * 60 * MIN);
    assert.equal(twoDays.length, 12 * 2 * 4);
    // …y los avisos en sí llegan más lejos que los avisos previos e insistencias.
    const lastMain = Math.max(...pending.filter((p) => p.extra.kind === "main").map((p) => +p.schedule.at));
    const lastExtra = Math.max(...pending.filter((p) => p.extra.kind !== "main").map((p) => +p.schedule.at));
    assert.ok(lastMain > lastExtra);
  } finally { Date.now = realNow; }
});

test("si no lo confirma, insiste a los 5 y a los 15 minutos (y se puede quitar)", async () => {
  const realNow = Date.now;
  pending = [];
  const at = at9(2026, 12, 3);
  const note = (extra = {}) => ({ id: "m", title: "Ir al médico", kind: "medico",
    reminder: { at, since: at, repeat: "none", log: [], ...extra } });
  try {
    // Antes de la hora: aviso + «Sigue pendiente» a las 9:05 y 9:15
    Date.now = () => new Date(2026, 11, 3, 8, 0).getTime();
    await Native.sync([note()]);
    const hm = (p) => new Date(p.schedule.at).toTimeString().slice(0, 5);
    assert.deepEqual(pending.map((p) => p.extra.kind + "@" + hm(p)), ["main@09:00", "f5@09:05", "f15@09:15"]);
    assert.equal(pending[1].title, "🔔 Sigue pendiente: Ir al médico");
    // Ya pasó la hora y no lo ha confirmado: las insistencias siguen
    Date.now = () => new Date(2026, 11, 3, 9, 2).getTime();
    await Native.sync([note({ lastFired: at })]);
    assert.deepEqual(pending.map((p) => p.extra.kind + "@" + hm(p)), ["f5@09:05", "f15@09:15"]);
    // Lo pospone 10 minutos: «Otra vez» a las 9:12 y, si no, 9:17 y 9:27
    await Native.sync([note({ lastFired: at, snoozeUntil: at + 12 * MIN })]);
    assert.deepEqual(pending.map((p) => p.extra.kind + "@" + hm(p)), ["snz@09:12", "s5@09:17", "s15@09:27"]);
    // Lo marca hecho: no queda nada pendiente
    await Native.sync([note({ lastFired: at, done: true, log: [{ occ: at, done: Date.now() }] })]);
    assert.equal(pending.length, 0);
    // Con «Repetir el aviso si no contesto» apagado: solo el aviso
    Date.now = () => new Date(2026, 11, 3, 8, 0).getTime();
    await Native.sync([note()], { insist: false });
    assert.deepEqual(pending.map((p) => p.extra.kind), ["main"]);
  } finally { Date.now = realNow; }
});
