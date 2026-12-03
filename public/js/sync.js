/* ============================================================
   sync.js — Copia en la nube y modo familia (Cloudflare)
   Sube los avisos (JSON) y sus audios y fotos (Workers KV),
   asociados a un código. El servidor junta las listas por id
   (gana el cambio más reciente), así que ningún móvil borra lo
   que ha apuntado otro.
   ============================================================ */

import { Notes, Audio, Settings } from "./db.js";
import { API } from "./config.js";

const norm = (c) => (c || "").toUpperCase().trim();

/** Sube un archivo (audio o foto). Devuelve true si quedó en la nube. */
async function upload(code, id, fallbackType) {
  const blob = await Audio.get(id).catch(() => null);
  if (!blob) return false;
  const r = await fetch(`${API}/api/audio/${code}/${id}`, {
    method: "PUT",
    headers: { "content-type": blob.type || fallbackType },
    body: blob,
  });
  return r.ok;
}

/** Baja un archivo si no lo tenemos ya. */
async function download(code, id) {
  if (!id || (await Audio.get(id).catch(() => null))) return;
  try {
    const r = await fetch(`${API}/api/audio/${code}/${id}`);
    if (r.ok) await Audio.put(id, await r.blob());
  } catch {}
}

export const Sync = {
  available() { return navigator.onLine; },

  /** Crea un código nuevo en el servidor. */
  async pair() {
    const r = await fetch(API + "/api/pair", { method: "POST" });
    if (!r.ok) throw new Error("pair");
    const { code } = await r.json();
    await Settings.set("syncCode", code);
    return code;
  },

  /** Sube todos los avisos (y los audios y fotos que falten). */
  async push(code) {
    code = norm(code);
    const notes = await Notes.all();
    for (const n of notes) {
      if (n.deleted) continue;
      let dirty = false;
      if (n.audioId && !n.cloudAudio && (await upload(code, n.audioId, "audio/webm").catch(() => false))) { n.cloudAudio = true; dirty = true; }
      if (n.photoId && !n.cloudPhoto && (await upload(code, n.photoId, "image/jpeg").catch(() => false))) { n.cloudPhoto = true; dirty = true; }
      if (dirty) await Notes.put(n);
    }
    const r = await fetch(`${API}/api/sync/${code}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ notes }),
    });
    if (!r.ok) throw new Error("push");
    return (await r.json()).updated;
  },

  /**
   * Trae lo de la nube y lo junta con lo de este móvil (gana lo más
   * reciente). Devuelve { total, added, changed }.
   */
  async pull(code) {
    code = norm(code);
    const r = await fetch(`${API}/api/sync/${code}`);
    if (r.status === 404) throw new Error("no_existe");
    if (!r.ok) throw new Error("pull");
    const { notes: remote } = await r.json();
    const local = new Map((await Notes.all()).map((n) => [n.id, n]));
    let added = 0, changed = 0;

    for (const rn of remote || []) {
      if (!rn || !rn.id) continue;
      const ln = local.get(rn.id);
      if (ln && (rn.updatedAt || 0) <= (ln.updatedAt || 0)) continue;
      if (!rn.deleted) {
        await download(code, rn.audioId);
        await download(code, rn.photoId);
      }
      if (rn.audioId) rn.cloudAudio = true;
      if (rn.photoId) rn.cloudPhoto = true;
      // No volver a enseñar un aviso que en este móvil ya se vio.
      const lr = ln && ln.reminder, rr = rn.reminder;
      if (lr && rr && lr.at === rr.at) {
        for (const k of ["lastFired", "lastPre", "lastSnooze"]) rr[k] = Math.max(rr[k] || 0, lr[k] || 0);
      }
      await Notes.put(rn);
      changed++;
      if (!ln && !rn.deleted) added++;
    }
    await Settings.set("syncCode", code);
    return { total: (remote || []).filter((n) => n && !n.deleted).length, added, changed };
  },
};
