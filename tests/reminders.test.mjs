// Pruebas del motor de recordatorios:  npm test
// Se ejecutan con la hora de Madrid para comprobar también el cambio de hora.
process.env.TZ = "Europe/Madrid";

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MIN, HOUR, DAY, atTime, addDays, startOfDay, occurrenceOn, lastOccurrence, nextOccurrence,
  pendingOccurrence, occurrencesBetween, occStatus, itemsOfDay, markDone, undoDone, snooze,
  normalize, spokenTime, relText, whenText, scheduleText, repeatLabel, dayName,
} from "../public/js/reminders.js";

const D = (s) => new Date(s).getTime(); // fecha local
const note = (reminder, extra = {}) => ({ id: "n1", title: "Pastillas", reminder, ...extra });

test("serie diaria creada por la tarde empieza mañana", () => {
  const now = D("2026-12-03T15:00");
  const at = atTime(addDays(startOfDay(now), 1), 9, 0);
  const r = { at, repeat: "daily", since: at };
  assert.equal(occurrenceOn(r, startOfDay(now)), null, "hoy no hay aviso (aún no empezó)");
  assert.equal(occurrenceOn(r, addDays(startOfDay(now), 1)), D("2026-12-04T09:00"));
  assert.equal(nextOccurrence(r, now), D("2026-12-04T09:00"));
  assert.equal(lastOccurrence(r, now), null);
});

test("marcar hecho avanza a la siguiente vez y queda registrado", () => {
  const at = D("2026-12-03T09:00");
  const n = note({ at, repeat: "daily", since: at });
  markDone(n, at, D("2026-12-03T09:05"));
  assert.equal(n.reminder.at, D("2026-12-04T09:00"));
  assert.equal(occStatus(n, at, D("2026-12-03T10:00")), "done");
  assert.equal(n.done, undefined, "una serie nunca queda 'hecha' del todo");
});

test("hecho por adelantado (8:50 para las 9:00) no vuelve a avisar hoy", () => {
  const at = D("2026-12-03T09:00");
  const n = note({ at, repeat: "daily", since: D("2026-12-01T09:00") });
  markDone(n, at, D("2026-12-03T08:50"));
  assert.equal(n.reminder.at, D("2026-12-04T09:00"));
  const items = itemsOfDay([n], D("2026-12-03T12:00"), D("2026-12-03T12:00"));
  assert.equal(items.length, 1);
  assert.equal(items[0].status, "done");
});

test("un aviso diario olvidado: dentro de 6 h sigue pendiente, después salta al día siguiente", () => {
  const at = D("2026-12-03T09:00");
  const r = { at, repeat: "daily", since: D("2026-12-01T09:00") };
  assert.equal(pendingOccurrence(r, D("2026-12-03T13:00")), at);
  assert.equal(pendingOccurrence(r, D("2026-12-03T16:00")), D("2026-12-04T09:00"));
  const n = note({ ...r });
  assert.equal(normalize(n, D("2026-12-03T16:00")), true);
  assert.equal(n.reminder.at, D("2026-12-04T09:00"));
  // y en la lista de hoy aparece como "sin hacer"
  const items = itemsOfDay([n], D("2026-12-03T00:00"), D("2026-12-03T16:00"));
  assert.equal(items[0].status, "late");
});

test("cambio de hora (marzo): el aviso de las 9:00 sigue a las 9:00", () => {
  const at = D("2027-03-27T09:00");
  const r = { at, repeat: "daily", since: at };
  const occ = nextOccurrence(r, D("2027-03-27T10:00"));
  assert.equal(new Date(occ).getHours(), 9);
  assert.equal(occ, D("2027-03-28T09:00"));
  const next = nextOccurrence(r, occ);
  assert.equal(new Date(next).getHours(), 9);
  assert.equal(next - occ, 24 * HOUR);
  assert.equal(occ - at, 23 * HOUR, "ese día tiene 23 horas");
});

test("semanal: solo el mismo día de la semana", () => {
  const at = D("2026-12-07T10:30"); // lunes
  const r = { at, repeat: "weekly", since: at };
  assert.equal(occurrenceOn(r, D("2026-12-08T00:00")), null);
  assert.equal(occurrenceOn(r, D("2026-12-14T00:00")), D("2026-12-14T10:30"));
  assert.equal(repeatLabel(r), "Cada lunes");
});

test("mensual el día 31 cae el último día en meses cortos", () => {
  const at = D("2027-01-31T18:00");
  const r = { at, repeat: "monthly", dom: 31, since: at };
  assert.equal(nextOccurrence(r, D("2027-02-01T00:00")), D("2027-02-28T18:00"));
  assert.equal(nextOccurrence(r, D("2027-03-01T00:00")), D("2027-03-31T18:00"));
  assert.equal(nextOccurrence(r, D("2027-04-01T00:00")), D("2027-04-30T18:00"));
});

test("posponer 10 minutos y luego hecho", () => {
  const at = D("2026-12-03T09:00");
  const n = note({ at, repeat: "daily", since: at });
  snooze(n, 10, D("2026-12-03T09:01"));
  assert.equal(n.reminder.snoozeUntil, D("2026-12-03T09:11"));
  assert.equal(occStatus(n, at, D("2026-12-03T09:05")), "snoozed");
  markDone(n, at, D("2026-12-03T09:12"));
  assert.equal(n.reminder.snoozeUntil, null);
  assert.equal(n.reminder.at, D("2026-12-04T09:00"));
});

test("una sola vez: pendiente → tarde → hecho → deshacer", () => {
  const at = D("2026-12-03T17:00");
  const n = note({ at, repeat: "none" });
  assert.equal(occStatus(n, at, D("2026-12-03T16:00")), "upcoming");
  assert.equal(occStatus(n, at, D("2026-12-03T18:00")), "late");
  markDone(n, at, D("2026-12-03T18:00"));
  assert.equal(n.done, true);
  assert.equal(occStatus(n, at, D("2026-12-03T18:01")), "done");
  undoDone(n, at, D("2026-12-03T18:02"));
  assert.equal(n.done, false);
  assert.equal(occStatus(n, at, D("2026-12-03T18:03")), "late");
});

test("notas antiguas (sin 'since') no inventan avisos pasados", () => {
  const r = { at: D("2026-12-04T09:00"), repeat: "daily" };
  assert.equal(occurrenceOn(r, D("2026-12-03T00:00")), null);
  assert.equal(occurrenceOn(r, D("2026-12-04T00:00")), D("2026-12-04T09:00"));
});

test("próximos 30 días de una serie diaria", () => {
  const at = D("2026-12-03T09:00");
  const r = { at, repeat: "daily", since: at };
  const list = occurrencesBetween(r, D("2026-12-03T08:00"), D("2027-01-01T23:59"));
  assert.equal(list.length, 30);
});

test("textos en español", () => {
  assert.equal(spokenTime(D("2026-12-03T09:00")), "las 9 de la mañana");
  assert.equal(spokenTime(D("2026-12-03T13:00")), "la 1 del mediodía");
  assert.equal(spokenTime(D("2026-12-03T21:30")), "las 9 y media de la noche");
  assert.equal(spokenTime(D("2026-12-03T09:45")), "las 10 menos cuarto de la mañana");
  assert.equal(spokenTime(D("2026-12-03T00:00")), "las 12 de la noche");
  assert.equal(spokenTime(D("2026-12-03T18:20")), "las 6:20 de la tarde");
  assert.equal(spokenTime(D("2026-12-03T20:30")), "las 8 y media de la noche"); // igual que «Buenas noches»
  const now = D("2026-12-03T10:00");
  assert.equal(relText(now + 5 * MIN, now), "dentro de 5 minutos");
  assert.equal(relText(now + 90 * MIN, now), "dentro de 1 hora y media");
  assert.equal(relText(now + 4 * HOUR, now), "dentro de 4 horas");
  assert.equal(relText(now - 2 * HOUR, now), "hace 2 horas");
  // Otro día: en días, no en horas
  assert.equal(relText(now + 32 * HOUR, now), "mañana");
  assert.equal(relText(now + 2 * DAY, now), "pasado mañana");
  assert.equal(relText(now + 4 * DAY, now), "dentro de 4 días");
  assert.equal(relText(now - 20 * HOUR, now), "ayer");
  assert.equal(relText(now - 3 * DAY, now), "hace 3 días");
  // Pasada la medianoche pero cerca: mejor en horas
  const late = D("2026-12-03T23:30");
  assert.equal(relText(late + 45 * MIN, late), "dentro de 45 minutos");
  assert.equal(whenText(D("2026-12-04T09:00"), now), "Mañana a las 9 de la mañana");
  assert.equal(dayName(D("2026-12-05T09:00"), now), "pasado mañana");
  assert.equal(dayName(D("2026-12-07T09:00"), now), "el lunes");
  assert.equal(scheduleText({ at: D("2026-12-04T21:00"), repeat: "daily" }, now), "Todos los días a las 9 de la noche");
});
