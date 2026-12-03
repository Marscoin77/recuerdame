// Pruebas del Cron del servidor: avisos push aunque la app esté cerrada.
// Se ejecutan con:  npm test
process.env.TZ = "UTC"; // el servidor no debe depender de la zona del sistema

import { test } from "node:test";
import assert from "node:assert/strict";
import { runReminders } from "../worker/index.js";
import { occurrencesBetween, zonedTs, localParts } from "../worker/occ.js";

const MIN = 60 * 1000;
const TZ = "Europe/Madrid";
const madrid = (y, mo, d, h, mi = 0) => zonedTs(y, mo, d, h, mi, TZ);

/* KV de mentira, en memoria */
function fakeKV(init = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
  return {
    m,
    async get(k, opt) { const v = m.get(k); if (v == null) return null; return opt && opt.type === "json" ? JSON.parse(v) : v; },
    async put(k, v) { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); },
    async delete(k) { m.delete(k); },
  };
}

function setup(notes, { carers = false, owner = true, insist } = {}) {
  const subs = [];
  if (owner) subs.push({ endpoint: "https://push.example/owner", keys: {}, role: "owner", ...(insist === false ? { insist: false } : {}) });
  if (carers) subs.push({ endpoint: "https://push.example/carer", keys: {}, role: "caregiver" });
  const kv = fakeKV({ pushidx: ["ABCD-EFGH"], "subs:ABCD-EFGH": subs, "space:ABCD-EFGH": { notes } });
  const sent = [];
  const send = async (sub, payload) => { sent.push({ to: sub.role, ...payload }); return { ok: true, status: 201 }; };
  return { env: { AUDIO_KV: kv, VAPID_PRIVATE_JWK: "x" }, sent, send, kv };
}

const daily = (extra = {}) => {
  const at = madrid(2026, 11, 20, 9);
  return { id: "n1", title: "Tomar las pastillas", reminder: { at, since: at, repeat: "daily", tz: TZ, log: [], ...extra } };
};

test("zona horaria: las 9:00 de Madrid son las 8:00 UTC en invierno y las 7:00 en verano", () => {
  assert.equal(new Date(madrid(2026, 12, 3, 9)).toISOString(), "2026-12-03T08:00:00.000Z");
  assert.equal(new Date(madrid(2027, 7, 1, 9)).toISOString(), "2027-07-01T07:00:00.000Z");
  const p = localParts(Date.parse("2026-12-03T08:00:00Z"), TZ);
  assert.deepEqual([p.y, p.mo, p.d, p.h, p.mi, p.wd], [2026, 12, 3, 9, 0, 4]);
});

test("serie diaria antigua: avisa hoy aunque la app no se haya abierto en días", async () => {
  const { env, sent, send } = setup([daily()]);
  const now = madrid(2026, 12, 3, 9) + 30 * 1000;
  await runReminders(env, { now, send });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, "main");
  assert.equal(sent[0].title, "🔔 Tomar las pastillas");
  // Un minuto después no se repite
  await runReminders(env, { now: now + MIN, send });
  assert.equal(sent.length, 1);
});

test("si ya está marcado como hecho, no avisa", async () => {
  const occ = madrid(2026, 12, 3, 9);
  const { env, sent, send } = setup([daily({ log: [{ occ, done: occ - 5 * MIN }] })]);
  await runReminders(env, { now: occ + 30 * 1000, send });
  assert.equal(sent.length, 0);
});

test("aviso previo 30 minutos antes", async () => {
  const { env, sent, send } = setup([daily({ preAlert: true })]);
  await runReminders(env, { now: madrid(2026, 12, 3, 8, 31), send });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].kind, "pre");
});

test("hora de verano (28 de marzo de 2027): sigue avisando a las 9:00 de Madrid", async () => {
  const { env, sent, send } = setup([daily()]);
  const occ = madrid(2027, 3, 28, 9);
  assert.equal(new Date(occ).toISOString(), "2027-03-28T07:00:00.000Z");
  await runReminders(env, { now: occ + 10 * 1000, send });
  assert.equal(sent.length, 1);
});

test("semanal: solo el día de la semana que toca", async () => {
  const at = madrid(2026, 11, 26, 10); // jueves
  const n = { id: "w", title: "Mercado", reminder: { at, since: at, repeat: "weekly", tz: TZ } };
  const a = setup([n]);
  await runReminders(a.env, { now: madrid(2026, 12, 3, 10) + 5000, send: a.send }); // jueves
  assert.equal(a.sent.length, 1);
  const b = setup([n]);
  await runReminders(b.env, { now: madrid(2026, 12, 2, 10) + 5000, send: b.send }); // miércoles
  assert.equal(b.sent.length, 0);
});

test("mensual el día 31: en noviembre avisa el 30", () => {
  const at = madrid(2026, 10, 31, 12);
  const r = { at, since: at, repeat: "monthly", dom: 31, tz: TZ };
  const occ = occurrencesBetween(r, madrid(2026, 11, 29, 0), madrid(2026, 12, 1, 23), TZ);
  assert.deepEqual(occ.map((t) => new Date(t).toISOString()), ["2026-11-30T11:00:00.000Z"]);
});

test("una sola vez: avisa a su hora y no si ya está hecho o borrado", async () => {
  const at = madrid(2026, 12, 3, 17, 30);
  const one = { id: "o", title: "Médico", reminder: { at, repeat: "none", tz: TZ } };
  const a = setup([one]);
  await runReminders(a.env, { now: at + 20 * 1000, send: a.send });
  assert.equal(a.sent.length, 1);
  const b = setup([{ ...one, reminder: { ...one.reminder, done: true } }, { ...one, id: "d", deleted: true }]);
  await runReminders(b.env, { now: at + 20 * 1000, send: b.send });
  assert.equal(b.sent.length, 0);
});

test("importante sin confirmar: a los 20 minutos avisa a la familia", async () => {
  const { env, sent, send } = setup([daily({ important: true })], { carers: true, insist: false });
  const occ = madrid(2026, 12, 3, 9);
  await runReminders(env, { now: occ + 10 * 1000, send });
  assert.deepEqual(sent.map((s) => s.to + ":" + s.kind), ["owner:main"]);
  await runReminders(env, { now: occ + 21 * MIN, send });
  assert.deepEqual(sent.map((s) => s.to + ":" + s.kind), ["owner:main", "caregiver:unconfirmed"]);
});

/** Ejecuta el Cron cada minuto entre dos horas (como hace Cloudflare). */
async function everyMinute(env, send, from, to, onMinute) {
  for (let t = from; t <= to; t += MIN) {
    if (onMinute) await onMinute(t);
    await runReminders(env, { now: t + 2000, send });
  }
}
const at = (s, occ) => Math.round((s.when - occ) / MIN);

test("si no lo confirma, insiste a los 5 y a los 15 minutos (solo a su móvil)", async () => {
  const { env, sent, send } = setup([daily()], { carers: true });
  const occ = madrid(2026, 12, 3, 9);
  const log = [];
  let now = occ;
  const spy = (sub, p) => { log.push({ to: sub.role, title: p.title, when: now }); return send(sub, p); };
  await everyMinute(env, spy, occ, occ + 40 * MIN, (t) => { now = t; });
  assert.deepEqual(log.map((s) => s.to + "@" + at(s, occ) + " " + s.title), [
    "owner@0 🔔 Tomar las pastillas",
    "owner@5 🔔 Sigue pendiente: Tomar las pastillas",
    "owner@15 🔔 Sigue pendiente: Tomar las pastillas",
  ]);
  assert.equal(sent.length, 3);
});

test("si lo marca hecho a los 3 minutos, ya no insiste", async () => {
  const { env, sent, send, kv } = setup([daily()]);
  const occ = madrid(2026, 12, 3, 9);
  await everyMinute(env, send, occ, occ + 30 * MIN, async (t) => {
    if (t === occ + 3 * MIN) {
      const sp = JSON.parse(kv.m.get("space:ABCD-EFGH"));
      sp.notes[0].reminder.log = [{ occ, done: t }];
      kv.m.set("space:ABCD-EFGH", JSON.stringify(sp));
    }
  });
  assert.deepEqual(sent.map((s) => s.title), ["🔔 Tomar las pastillas"]);
});

test("pospuesto: «Otra vez» a los 10 minutos y, si tampoco contesta, insiste después", async () => {
  const occ = madrid(2026, 12, 3, 9);
  const { env, send, kv } = setup([daily({ at: occ })]);
  const log = [];
  let now = occ;
  const spy = (sub, p) => { log.push({ title: p.title, when: now }); return send(sub, p); };
  await everyMinute(env, spy, occ, occ + 45 * MIN, async (t) => {
    now = t;
    if (t === occ + 2 * MIN) { // a las 9:02 pulsa «Recuérdamelo en 10 minutos»
      const sp = JSON.parse(kv.m.get("space:ABCD-EFGH"));
      sp.notes[0].reminder.snoozeUntil = occ + 12 * MIN;
      kv.m.set("space:ABCD-EFGH", JSON.stringify(sp));
    }
  });
  assert.deepEqual(log.map((s) => at(s, occ) + " " + s.title), [
    "0 🔔 Tomar las pastillas",
    "12 🔔 Otra vez: Tomar las pastillas",
    "17 🔔 Sigue pendiente: Tomar las pastillas",
    "27 🔔 Sigue pendiente: Tomar las pastillas",
  ]);
});

test("con «Repetir el aviso si no contesto» apagado, avisa una sola vez", async () => {
  const { env, sent, send } = setup([daily()], { insist: false });
  const occ = madrid(2026, 12, 3, 9);
  await everyMinute(env, send, occ, occ + 30 * MIN);
  assert.deepEqual(sent.map((s) => s.title), ["🔔 Tomar las pastillas"]);
});

test("los códigos que ya no tienen ningún móvil dejan de revisarse", async () => {
  const { env, send, kv } = setup([daily()]);
  kv.m.set("pushidx", JSON.stringify(["ABCD-EFGH", "ZZZZ-0000"]));
  kv.m.set("subs:ZZZZ-0000", "[]");
  await runReminders(env, { now: madrid(2026, 12, 3, 12), send });
  assert.deepEqual(JSON.parse(kv.m.get("pushidx")), ["ABCD-EFGH"]);
});

test("«Recuérdamelo en 10 minutos» también llega con la app cerrada", async () => {
  const occ = madrid(2026, 12, 3, 9);
  const { env, sent, send } = setup([daily({ at: occ, snoozeUntil: occ + 10 * MIN })]);
  await runReminders(env, { now: occ + 5 * 1000, send });
  await runReminders(env, { now: occ + 10 * MIN + 5 * 1000, send });
  assert.deepEqual(sent.map((s) => s.title), ["🔔 Tomar las pastillas", "🔔 Otra vez: Tomar las pastillas"]);
});

test("las suscripciones caducadas (410) se borran", async () => {
  const { env, send: _s, kv } = setup([daily()]);
  const send = async () => ({ ok: false, status: 410 });
  await runReminders(env, { now: madrid(2026, 12, 3, 9) + 1000, send });
  assert.deepEqual(JSON.parse(kv.m.get("subs:ABCD-EFGH")), []);
});

test("sin clave VAPID no hace nada", async () => {
  const { env, sent, send } = setup([daily()]);
  delete env.VAPID_PRIVATE_JWK;
  await runReminders(env, { now: madrid(2026, 12, 3, 9) + 1000, send });
  assert.equal(sent.length, 0);
});
