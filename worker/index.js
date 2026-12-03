/**
 * RecuérdaME — Cloudflare Worker
 *
 * Sirve la PWA (binding ASSETS) y expone la API en /api/* respaldada por
 * Workers KV (binding AUDIO_KV). Además, con un Cron Trigger (cada minuto)
 * envía avisos push aunque la app esté cerrada.
 *
 * Claves en KV:
 *   "space:<CODE>"      → JSON { notes, updated }  (recordatorios, sin audio)
 *   "<CODE>/<id>"       → audio grabado o foto de un recordatorio
 *   "subs:<CODE>"       → JSON [ { endpoint, keys, role, added } ]  (push)
 *   "fired:<CODE>"      → JSON { "<clave>": ts }  (evita avisos duplicados)
 *   "pushidx"           → JSON [ "<CODE>", ... ]  (espacios con push activo)
 *
 * Se usa KV (no D1) porque el límite diario de escrituras de D1 es de toda
 * la cuenta y puede agotarse por otros proyectos.
 */

import { sendPush } from "./push.js";
import { occurrencesBetween, isLogged, validTz } from "./occ.js";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...cors() },
  });

const cors = () => ({
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,PUT,POST,DELETE,OPTIONS",
  "access-control-allow-headers": "content-type",
});

// Código legible, evita caracteres ambiguos (0/O, 1/I).
function newCode() {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let s = "";
  for (let i = 0; i < 8; i++) s += abc[Math.floor(Math.random() * abc.length)];
  return s.slice(0, 4) + "-" + s.slice(4);
}
const cleanCode = (c) => (c || "").toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 9);
const spaceKey = (code) => "space:" + cleanCode(code);
const subsKey = (code) => "subs:" + cleanCode(code);
const firedKey = (code) => "fired:" + cleanCode(code);

const MIN = 60 * 1000;

/* Fusiona dos listas de notas por id, gana la de updatedAt más reciente. */
function mergeNotes(a, b) {
  const map = new Map();
  for (const n of a || []) if (n && n.id) map.set(n.id, n);
  for (const n of b || []) {
    if (!n || !n.id) continue;
    const ex = map.get(n.id);
    if (!ex || (n.updatedAt || 0) >= (ex.updatedAt || 0)) map.set(n.id, n);
  }
  return [...map.values()];
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;

    if (request.method === "OPTIONS") return new Response(null, { headers: cors() });

    // Digital Asset Links: vincula la app Android (APK/TWA) con esta web para
    // que se abra a pantalla completa, sin barra de navegador.
    if (pathname === "/.well-known/assetlinks.json") {
      return new Response(JSON.stringify([
        {
          relation: ["delegate_permission/common.handle_all_urls"],
          target: {
            namespace: "android_app",
            package_name: "dev.workers.adriagimenez238.recuerdame",
            sha256_cert_fingerprints: [
              "FF:7D:E3:64:A4:B3:08:AA:82:B3:21:7D:42:90:03:6D:AD:00:AE:7F:53:87:A8:02:47:51:93:03:F0:94:94:2C",
            ],
          },
        },
      ]), { headers: { "content-type": "application/json", "cache-control": "public, max-age=3600", ...cors() } });
    }

    if (!pathname.startsWith("/api/")) {
      return env.ASSETS ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
    }

    try {
      if (pathname === "/api/health") return json({ ok: true, ts: Date.now() });

      // Clave pública VAPID para que el cliente se suscriba a push.
      if (pathname === "/api/push/key") return json({ key: env.VAPID_PUBLIC || null });

      // Crear un espacio nuevo → devuelve un código libre
      if (pathname === "/api/pair" && request.method === "POST") {
        let code;
        for (let i = 0; i < 5; i++) {
          code = newCode();
          const exists = await env.AUDIO_KV.get(spaceKey(code));
          if (!exists) break;
        }
        const now = Date.now();
        await env.AUDIO_KV.put(spaceKey(code), JSON.stringify({ notes: [], created: now, updated: now }));
        return json({ code });
      }

      // Alta de suscripción push:  { code, subscription, role }
      if (pathname === "/api/push/subscribe" && request.method === "POST") {
        const body = await request.json().catch(() => null);
        if (!body || !body.code || !body.subscription || !body.subscription.endpoint)
          return json({ error: "formato" }, 400);
        const code = cleanCode(body.code);
        const role = body.role === "caregiver" ? "caregiver" : "owner";
        const list = (await env.AUDIO_KV.get(subsKey(code), { type: "json" })) || [];
        const filtered = list.filter((s) => s.endpoint !== body.subscription.endpoint);
        filtered.push({
          endpoint: body.subscription.endpoint, keys: body.subscription.keys, role,
          insist: body.insist !== false, // repetir el aviso si no se confirma
          added: Date.now(),
        });
        await env.AUDIO_KV.put(subsKey(code), JSON.stringify(filtered));
        // Índice de espacios con push
        const idx = (await env.AUDIO_KV.get("pushidx", { type: "json" })) || [];
        if (!idx.includes(code)) { idx.push(code); await env.AUDIO_KV.put("pushidx", JSON.stringify(idx)); }
        return json({ ok: true, subs: filtered.length });
      }

      // Aviso de PRUEBA a este dispositivo:  { code, endpoint? }
      // Comprueba la entrega real del push (el único eslabón no verificable
      // sin un móvil delante). Si no se pasa endpoint, avisa a todos los del código.
      if (pathname === "/api/push/test" && request.method === "POST") {
        if (!env.VAPID_PRIVATE_JWK) return json({ error: "push_no_configurado" }, 503);
        const body = await request.json().catch(() => null);
        if (!body || !body.code) return json({ error: "formato" }, 400);
        const code = cleanCode(body.code);
        const list = (await env.AUDIO_KV.get(subsKey(code), { type: "json" })) || [];
        const targets = body.endpoint ? list.filter((s) => s.endpoint === body.endpoint) : list;
        if (!targets.length) return json({ error: "sin_suscripcion" }, 404);
        const payload = {
          kind: "test",
          title: "✅ Prueba de aviso",
          body: "¡Funciona! Así te avisaré a la hora de tus recordatorios.",
          urgency: "high",
        };
        let sent = 0;
        for (const s of targets) {
          const r = await sendPush(s, payload, env).catch(() => ({ ok: false, status: 0 }));
          if (r.ok) sent++;
        }
        return json({ ok: sent > 0, sent });
      }

      // Baja de suscripción push:  { code, endpoint }
      if (pathname === "/api/push/unsubscribe" && request.method === "POST") {
        const body = await request.json().catch(() => null);
        if (!body || !body.code || !body.endpoint) return json({ error: "formato" }, 400);
        const code = cleanCode(body.code);
        const list = (await env.AUDIO_KV.get(subsKey(code), { type: "json" })) || [];
        const rest = list.filter((s) => s.endpoint !== body.endpoint);
        await env.AUDIO_KV.put(subsKey(code), JSON.stringify(rest));
        if (!rest.length) await dropFromIndex(env, [code]); // el Cron ya no tiene que mirarlo
        return json({ ok: true });
      }

      // Sincronización del JSON de recordatorios (merge sin pérdida de datos)
      const syncMatch = pathname.match(/^\/api\/sync\/([A-Za-z0-9-]+)$/);
      if (syncMatch) {
        const code = cleanCode(syncMatch[1]);
        if (request.method === "GET") {
          const raw = await env.AUDIO_KV.get(spaceKey(code), { type: "json" });
          if (!raw) return json({ error: "no_existe" }, 404);
          return json({ code, updated: raw.updated || 0, notes: raw.notes || [] });
        }
        if (request.method === "PUT") {
          const body = await request.json().catch(() => null);
          if (!body || !Array.isArray(body.notes)) return json({ error: "formato" }, 400);
          const prev = (await env.AUDIO_KV.get(spaceKey(code), { type: "json" })) || { notes: [] };
          // Merge por id (gana el más reciente): evita que un dispositivo que
          // aún no se ha sincronizado borre notas de otro al subir su lista.
          const merged = mergeNotes(prev.notes, body.notes);
          const now = Date.now();
          await env.AUDIO_KV.put(spaceKey(code), JSON.stringify({ notes: merged, updated: now }));
          return json({ ok: true, updated: now, notes: merged });
        }
      }

      // Audios en KV:  /api/audio/:code/:id
      const audioMatch = pathname.match(/^\/api\/audio\/([A-Za-z0-9-]+)\/([A-Za-z0-9_.-]+)$/);
      if (audioMatch) {
        const key = cleanCode(audioMatch[1]) + "/" + audioMatch[2];
        if (request.method === "PUT") {
          const buf = await request.arrayBuffer();
          const ct = request.headers.get("content-type") || "audio/webm";
          await env.AUDIO_KV.put(key, buf, { metadata: { ct } });
          return json({ ok: true });
        }
        if (request.method === "GET") {
          const { value, metadata } = await env.AUDIO_KV.getWithMetadata(key, { type: "arrayBuffer" });
          if (!value) return new Response("no audio", { status: 404, headers: cors() });
          const headers = new Headers(cors());
          headers.set("content-type", (metadata && metadata.ct) || "audio/webm");
          headers.set("cache-control", "public, max-age=31536000");
          return new Response(value, { headers });
        }
        if (request.method === "DELETE") {
          await env.AUDIO_KV.delete(key);
          return json({ ok: true });
        }
      }

      return json({ error: "ruta_desconocida" }, 404);
    } catch (err) {
      return json({ error: "servidor", detail: String(err) }, 500);
    }
  },

  /* ============================================================
     CRON — cada minuto: enviar avisos push de recordatorios vencidos
     ============================================================ */
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runReminders(env));
  },
};

/** Quita códigos del índice de push (ya no tienen ningún móvil suscrito). */
async function dropFromIndex(env, codes) {
  const idx = (await env.AUDIO_KV.get("pushidx", { type: "json" })) || [];
  const rest = idx.filter((c) => !codes.includes(c));
  if (rest.length !== idx.length) await env.AUDIO_KV.put("pushidx", JSON.stringify(rest));
}

export async function runReminders(env, { now = Date.now(), send = sendPush } = {}) {
  if (!env.VAPID_PRIVATE_JWK) return; // push no configurado todavía
  const idx = (await env.AUDIO_KV.get("pushidx", { type: "json" })) || [];
  const GRACE = 20 * MIN;       // margen para "no confirmado" (familia)
  const STALE = 60 * MIN;       // no disparar avisos principales más viejos que esto
  const PRE = 30 * MIN;         // aviso previo: media hora antes
  const FOLLOW = [5 * MIN, 15 * MIN]; // insistir si no lo confirma
  const defaultTz = validTz(env.DEFAULT_TZ) ? env.DEFAULT_TZ : "Europe/Madrid";
  const empty = [];             // códigos sin ningún móvil suscrito

  for (const code of idx) {
    try {
      const subs = (await env.AUDIO_KV.get(subsKey(code), { type: "json" })) || [];
      if (!subs.length) { empty.push(code); continue; }
      const space = await env.AUDIO_KV.get(spaceKey(code), { type: "json" });
      if (!space || !Array.isArray(space.notes)) continue;

      const fired = (await env.AUDIO_KV.get(firedKey(code), { type: "json" })) || {};
      const owners = subs.filter((s) => s.role !== "caregiver");
      const carers = subs.filter((s) => s.role === "caregiver");
      const insisters = owners.filter((s) => s.insist !== false);
      const dead = new Set();   // endpoints caducados a limpiar
      let changed = false;

      const fire = async (targets, key, payload) => {
        if (!targets.length || fired[key]) return;
        for (const s of targets) {
          const r = await send(s, payload, env).catch(() => ({ ok: false, status: 0 }));
          if (r.status === 404 || r.status === 410) dead.add(s.endpoint);
        }
        fired[key] = now; changed = true;
      };

      for (const n of space.notes) {
        const r = n && n.reminder;
        if (!r || !r.at || n.deleted) continue;
        const repeating = !!r.repeat && r.repeat !== "none";
        if (!repeating && (r.done || n.done)) continue;
        const tz = validTz(r.tz) ? r.tz : defaultTz;
        const title = n.title || "Recordatorio";

        // Las veces que tocan ahora (o hace poco) y las de la próxima media hora.
        // Se calculan aquí: si la persona no abre la app, r.at se queda atrás.
        for (const occ of occurrencesBetween(r, now - STALE - GRACE, now + PRE, tz)) {
          if (isLogged(r, occ)) continue; // ya lo marcó como hecho

          if (occ > now) {
            if (r.preAlert && occ - PRE <= now) {
              await fire(owners, `${n.id}:${occ}:pre`, {
                kind: "pre", noteId: n.id,
                title: "⏰ Dentro de 30 minutos: " + title,
                body: "Prepárate con tiempo.", urgency: "normal",
              });
            }
            continue;
          }

          // Aviso principal (a la hora; como mucho con una hora de retraso)
          if (now - occ < STALE) {
            await fire(owners, `${n.id}:${occ}`, {
              kind: "main", noteId: n.id,
              title: "🔔 " + title,
              body: "Es la hora. Toca para verlo.",
            });
          }

          // Si no lo confirma, insistir: «Sigue pendiente» a los 5 y a los 15
          // minutos (contados desde «Recuérdamelo en 10 minutos», si lo pospuso).
          // Quien oye poco puede no haber oído el primero.
          const base = r.snoozeUntil && Math.abs(r.at - occ) < MIN ? r.snoozeUntil : occ;
          for (const step of FOLLOW) {
            const t = base + step;
            if (t <= now && now - t < 10 * MIN) {
              await fire(insisters, `${n.id}:${base}:f${step / MIN}`, {
                kind: "main", noteId: n.id,
                title: "🔔 Sigue pendiente: " + title,
                body: "Todavía no lo has marcado como hecho. Toca para verlo.",
              });
            }
          }

          // A la familia, si algo IMPORTANTE no se confirma en 20 minutos
          if (r.important && carers.length && occ + GRACE <= now && now - occ < STALE + GRACE) {
            await fire(carers, `${n.id}:${occ}:unc`, {
              kind: "unconfirmed", noteId: n.id,
              title: "⚠️ Sin confirmar: " + title,
              body: "Tu familiar todavía no ha marcado este aviso como hecho.",
            });
          }
        }

        // «Recuérdamelo en 10 minutos»
        const snz = r.snoozeUntil;
        if (snz && snz <= now && now - snz < STALE && !isLogged(r, r.at)) {
          await fire(owners, `${n.id}:${snz}:snz`, {
            kind: "main", noteId: n.id,
            title: "🔔 Otra vez: " + title,
            body: "Te lo vuelvo a recordar. Toca para verlo.",
          });
        }
      }

      // Limpiar suscripciones caducadas
      if (dead.size) {
        const alive = subs.filter((s) => !dead.has(s.endpoint));
        await env.AUDIO_KV.put(subsKey(code), JSON.stringify(alive));
        if (!alive.length) empty.push(code);
      }
      // Guardar marcas de disparo (podando las de más de 2 días)
      if (changed) {
        const cutoff = now - 2 * 24 * 60 * MIN;
        for (const k of Object.keys(fired)) if (fired[k] < cutoff) delete fired[k];
        await env.AUDIO_KV.put(firedKey(code), JSON.stringify(fired));
      }
    } catch { /* un espacio con error no debe parar el resto */ }
  }
  // Los espacios sin móviles suscritos ya no hace falta mirarlos cada minuto.
  if (empty.length) await dropFromIndex(env, empty).catch(() => {});
}
