/* ============================================================
   settings-ui.js — Pantalla de Ajustes
   Se abre con una pulsación larga en la rueda (para que no se
   abra sin querer). Pensada para que la configure un familiar.
   ============================================================ */

import { Sync } from "./sync.js";
import { Push } from "./push.js";
import { Native } from "./native.js";
import { $, $$, esc, picto, go, onScreen, ask, sheet, toast, haptic } from "./ui.js";
import { startWelcome } from "./welcome.js";

let app = null;

const SWITCH_DEFAULTS = { sound: true, loud: false, haptics: true, flash: true, insist: true, voiceConfirm: true, autoPlay: true };

/* =========================================================
   ABRIR
   ========================================================= */
export function openSettings(appRef) {
  app = appRef;
  paint();
  go("settings");
}

onScreen("settings", { onShow: () => app && paint() });

function paint() {
  const s = app.settings;
  // Letra y colores
  $$("#fontChoice [data-font]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.font === (s.font || "1"))));
  $$("#contrastChoice [data-contrast]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.contrast === (s.contrast || "normal"))));
  // Interruptores
  $$(".switch-row[data-set]").forEach((b) => {
    const key = b.dataset.set;
    const on = s[key] == null ? SWITCH_DEFAULTS[key] : s[key] !== false;
    b.setAttribute("aria-checked", String(!!on));
  });
  // Textos
  if (document.activeElement !== $("#setName")) $("#setName").value = s.name || "";
  if (document.activeElement !== $("#setEmName")) $("#setEmName").value = s.emName || "";
  if (document.activeElement !== $("#setEmPhone")) $("#setEmPhone").value = s.emPhone || "";
  paintRole();
  paintSync();
  paintPush();
  $("#versionLine").textContent = "RecuérdaME 2.0" + (app.isNative ? " · app de Android" : "");
}

function paintRole() {
  const role = app.settings.role || "owner";
  $$("#roleChoice [data-role]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.role === role)));
  $("#roleHint").textContent = role === "caregiver"
    ? "En este móvil NO sonarán los avisos. Sirve para apuntar avisos a tu familiar y ver si los ha hecho."
    : "Este móvil suena y avisa a su hora.";
}

/* =========================================================
   ENLACES (una sola vez)
   ========================================================= */
export function bindSettings(appRef) {
  app = appRef;

  // Tamaño de la letra
  $$("#fontChoice [data-font]").forEach((b) => b.addEventListener("click", async () => {
    haptic();
    await app.setSetting("font", b.dataset.font);
    app.applyTheme();
    paint();
  }));

  // Colores
  $$("#contrastChoice [data-contrast]").forEach((b) => b.addEventListener("click", async () => {
    haptic();
    await app.setSetting("contrast", b.dataset.contrast);
    app.applyTheme();
    paint();
  }));

  // Interruptores sí/no
  $$(".switch-row[data-set]").forEach((b) => b.addEventListener("click", async () => {
    const key = b.dataset.set;
    const cur = app.settings[key] == null ? SWITCH_DEFAULTS[key] : app.settings[key] !== false;
    await app.setSetting(key, !cur);
    haptic();
    b.setAttribute("aria-checked", String(!cur));
    if (key === "sound" && cur && app.settings.haptics === false && app.settings.flash === false) {
      toast("Cuidado: sin sonido, sin vibración y sin parpadeo, el aviso será difícil de notar.");
    }
    if (key === "insist") {
      // Lo usan las notificaciones del móvil y el servidor (app cerrada).
      Push.prefs.insist = !cur;
      app.scheduleAll();
      if (app.settings.push && app.settings.syncCode && !app.isNative) {
        Push.refresh(app.settings.syncCode, app.settings.role || "owner").catch(() => {});
      }
      if (cur) toast("Vale: si no contestas, no te lo repetiré.");
    }
  }));

  $("#testAlertBtn").addEventListener("click", () => { haptic(); app.testAlert(); });

  // Nombre y familiar (se guardan al escribir)
  const saveText = (el, key, after) => {
    let t = null;
    const save = () => { clearTimeout(t); app.setSetting(key, el.value.trim()).then(() => after && after()); };
    el.addEventListener("input", () => { clearTimeout(t); t = setTimeout(save, 600); });
    el.addEventListener("change", save);
    el.addEventListener("blur", save);
    el.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); el.blur(); } });
  };
  saveText($("#setName"), "name", () => app.renderHome());
  saveText($("#setEmName"), "emName", () => app.renderHome());
  saveText($("#setEmPhone"), "emPhone", () => app.renderHome());

  // De quién es este móvil
  $$("#roleChoice [data-role]").forEach((b) => b.addEventListener("click", () => changeRole(b.dataset.role)));

  // Avisos con la app cerrada (Web Push)
  $("#pushSwitch").addEventListener("click", togglePush);
  $("#pushTest").addEventListener("click", testPush);
  $("#permFix").addEventListener("click", fixPermissions);

  // Copia en un archivo
  $("#exportBtn").addEventListener("click", exportData);
  $("#importBtn").addEventListener("click", () => { haptic(); $("#importFile").click(); });
  $("#importFile").addEventListener("change", onImportFile);

  $("#welcomeAgainBtn").addEventListener("click", () => { haptic(); startWelcome(app); });
}

/* =========================================================
   FAMILIA: quién usa este móvil
   ========================================================= */
async function changeRole(role) {
  haptic();
  const cur = app.settings.role || "owner";
  if (role === cur) return;
  if (role === "caregiver") {
    const ok = await ask({
      icon: "people-hugging", title: "¿Este móvil es de un familiar que ayuda?",
      text: "En este móvil no sonarán los avisos. Servirá para apuntar avisos a la otra persona desde aquí.",
      buttons: [
        { label: "Sí, soy un familiar", value: true, kind: "primary" },
        { label: "No, es el móvil de la persona mayor", value: false },
      ],
    });
    if (!ok) return;
  }
  await app.setSetting("role", role);
  paintRole();
  if (role === "caregiver" && (!app.settings.syncCode || app.settings.syncMine)) {
    // El código de este móvil (si lo hay) es suyo, no el de su familiar.
    const joined = await joinFlow("caregiver");
    if (!joined && app.settings.syncCode) {
      await app.setSetting("role", "owner");
      paintRole(); paint();
      return toast("Sin el código de tu familiar, este móvil sigue como estaba.");
    }
  } else if (app.settings.push && app.settings.syncCode && !app.isNative) Push.refresh(app.settings.syncCode, role).catch(() => {});
  app.scheduleAll();
  app.renderHome();
  paint();
  toast(role === "caregiver" ? "Modo familiar activado" : "Este móvil vuelve a avisar a su hora");
}

/* =========================================================
   COPIA EN LA NUBE (código)
   ========================================================= */
function paintSync() {
  const box = $("#syncBox");
  const code = app.settings.syncCode;
  const caregiver = app.settings.role === "caregiver";
  if (code) {
    box.innerHTML = `
      <p class="field-label">${caregiver ? "Código de tu familiar" : "Tu código"}</p>
      <div class="sync-code" aria-label="Código: ${esc(code.split("").join(" "))}">${esc(code)}</div>
      <p class="field-hint">${caregiver
        ? "Lo que apuntes aquí le llegará a su móvil."
        : "Con este código, un familiar puede ayudarte desde su móvil. Y si cambias de móvil, recuperas tus avisos."}</p>
      <button type="button" class="btn btn-soft btn-wide" id="syncNow">${picto("cloud", "btn-picto")}<span>Copiar ahora a la nube</span></button>
      <button type="button" class="btn btn-ghost btn-wide" id="syncOff"><span>Desconectar este móvil</span></button>`;
    $("#syncNow").addEventListener("click", syncNow);
    $("#syncOff").addEventListener("click", disconnect);
  } else if (caregiver) {
    box.innerHTML = `
      <p class="field-hint">Escribe el código que aparece en los ajustes del móvil de tu familiar.</p>
      <button type="button" class="btn btn-primary btn-wide" id="syncJoin">${picto("people-hugging", "btn-picto")}<span>Escribir el código</span></button>`;
    $("#syncJoin").addEventListener("click", () => joinFlow("caregiver"));
  } else {
    box.innerHTML = `
      <p class="field-hint">Guarda tus avisos en la nube para no perderlos, y deja que un familiar te ayude desde su móvil.</p>
      <button type="button" class="btn btn-primary btn-wide" id="syncCreate">${picto("cloud", "btn-picto")}<span>Crear mi código</span></button>
      <button type="button" class="btn btn-soft btn-wide" id="syncJoin"><span>Ya tengo un código</span></button>`;
    $("#syncCreate").addEventListener("click", createCode);
    $("#syncJoin").addEventListener("click", () => joinFlow("owner"));
  }
}

async function createCode() {
  haptic();
  if (!navigator.onLine) return toast("Necesito internet para crear el código.");
  toast("Creando tu código…");
  try {
    const code = await app.ensureSyncCode();
    if (!code) throw new Error("sin código");
    paint();
    await ask({
      icon: "cloud", title: "Tu código es " + code,
      text: "Apúntalo o haz una foto a la pantalla. Tu familiar lo necesitará para ayudarte.",
      buttons: [{ label: "Entendido", value: true, kind: "primary" }],
    });
  } catch { toast("No he podido crear el código. Inténtalo más tarde."); }
}

/** "7k2p9qx3" → "7K2P-9QX3" */
function normCode(v) {
  const c = String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return c.length === 8 ? c.slice(0, 4) + "-" + c.slice(4) : c;
}

function joinFlow(role) {
  return sheet(`
    <div class="dlg-icon">${picto(role === "caregiver" ? "people-hugging" : "cloud")}</div>
    <h2 class="dlg-title" id="dlgTitle">${role === "caregiver" ? "Escribe el código de tu familiar" : "Escribe tu código"}</h2>
    <p class="dlg-text">Son 8 letras y números, por ejemplo: 7K2P-9QX3.</p>
    <input class="input" id="codeIn" type="text" inputmode="text" autocapitalize="characters" autocomplete="off" spellcheck="false"
      maxlength="12" placeholder="XXXX-XXXX" aria-label="Código" style="text-align:center;letter-spacing:.12em;font-size:1.6rem">
    <div class="dlg-actions">
      <button type="button" class="btn btn-primary" id="codeOk"><span>Conectar</span></button>
      <button type="button" class="btn btn-ghost" id="codeCancel"><span>Cancelar</span></button>
    </div>`,
  (card, done) => {
    const inp = card.querySelector("#codeIn");
    setTimeout(() => inp.focus(), 120);
    const okBtn = card.querySelector("#codeOk");
    const submit = async () => {
      const code = normCode(inp.value);
      if (code.length !== 9) { toast("El código tiene 8 letras y números."); inp.focus(); return; }
      if (!navigator.onLine) { toast("Necesito internet para conectar."); return; }
      okBtn.disabled = true;
      try {
        const { total } = await Sync.pull(code);
        const old = app.settings.syncCode;
        if (old && old !== code && !app.isNative) await Push.disable(old).catch(() => {});
        await app.setSetting("syncCode", code);
        await app.setSetting("syncMine", false);
        if (app.settings.push && !app.isNative) await Push.enable(code, app.settings.role || "owner");
        done(true);
        paint();
        app.scheduleAll();
        app.renderHome();
        toast(total ? `Conectado. Hay ${total} ${total === 1 ? "aviso" : "avisos"}.` : "Conectado.");
      } catch (e) {
        okBtn.disabled = false;
        toast(String(e && e.message) === "no_existe" ? "No encuentro ese código. Revísalo." : "No he podido conectar. Inténtalo más tarde.");
      }
    };
    okBtn.addEventListener("click", () => { haptic(); submit(); });
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submit(); } });
    card.querySelector("#codeCancel").addEventListener("click", () => done(false));
  });
}

async function syncNow() {
  haptic();
  if (!navigator.onLine) return toast("Sin internet ahora mismo.");
  toast("Copiando…");
  try {
    await Sync.push(app.settings.syncCode);
    const { changed } = await Sync.pull(app.settings.syncCode);
    if (changed) { app.scheduleAll(); app.renderHome(); }
    toast("Copia hecha. Todo al día.");
  } catch { toast("No he podido copiar. Inténtalo más tarde."); }
}

async function disconnect() {
  haptic();
  const ok = await ask({
    icon: "cloud", title: "¿Desconectar este móvil de la nube?",
    text: "Los avisos se quedan en este móvil, pero dejarán de compartirse con la familia.",
    buttons: [
      { label: "Sí, desconectar", value: true, kind: "danger" },
      { label: "No, dejarlo como está", value: false },
    ],
  });
  if (!ok) return;
  const code = app.settings.syncCode;
  if (!app.isNative) await Push.disable(code).catch(() => {});
  await app.setSetting("push", false);
  await app.setSetting("pushOff", true); // lo ha quitado a propósito: no reactivarlo solo
  await app.setSetting("syncCode", null);
  await app.setSetting("syncMine", false);
  paint();
  app.renderHome();
  toast("Desconectado.");
}

/* =========================================================
   AVISOS CON LA APP CERRADA
   ========================================================= */
async function paintPush() {
  const sw = $("#pushSwitch"), hint = $("#pushHint"), test = $("#pushTest");
  const fix = $("#permFix");
  fix.hidden = true;
  if (app.isNative) {
    // En el APK, los avisos los da el propio móvil (notificaciones programadas).
    sw.hidden = true; test.hidden = true;
    const st = await Native.status();
    const ok = st.notify && st.exact;
    fix.hidden = ok;
    hint.textContent = ok
      ? "En esta app, los avisos suenan a su hora aunque la app esté cerrada y sin internet."
      : "⚠️ Falta un permiso: sin él, los avisos pueden no sonar o llegar tarde.";
    return;
  }
  sw.hidden = false;
  if (!Push.supported()) {
    sw.disabled = true; sw.setAttribute("aria-checked", "false"); test.hidden = true;
    hint.textContent = "Este navegador no puede avisar con la app cerrada. Mejor instala la app o usa Chrome.";
    return;
  }
  const on = !!app.settings.push && (await Push.isSubscribed());
  sw.disabled = false;
  sw.setAttribute("aria-checked", String(on));
  test.hidden = !on;
  hint.textContent = on
    ? "Te avisaré aunque la app esté cerrada (hace falta internet)."
    : "Si lo activas, te avisaré aunque la app esté cerrada. Se crea un código de copia en la nube.";
}

async function togglePush() {
  haptic();
  const sw = $("#pushSwitch");
  if (sw.getAttribute("aria-checked") === "true") {
    await Push.disable(app.settings.syncCode).catch(() => {});
    await app.setSetting("push", false);
    await app.setSetting("pushOff", true);
    paintPush();
    toast("Ya no avisaré con la app cerrada.");
    return;
  }
  if (!navigator.onLine) return toast("Necesito internet para activarlo.");
  sw.disabled = true;
  toast("Activando…");
  let code = null;
  try { code = await app.ensureSyncCode(); } catch {}
  if (!code) { sw.disabled = false; paintSync(); return toast("No he podido activarlo. Inténtalo más tarde."); }
  const res = await Push.enable(code, app.settings.role || "owner");
  sw.disabled = false;
  if (res === "ok") {
    await app.setSetting("push", true);
    await app.setSetting("pushOff", false);
    toast("Listo: te avisaré aunque la app esté cerrada.");
  } else if (res === "denied") {
    await ask({
      icon: "bell", title: "El móvil no deja avisar",
      text: "Hay que permitir las notificaciones de esta página en los ajustes del navegador.",
      buttons: [{ label: "Entendido", value: true, kind: "primary" }],
    });
  } else toast("No he podido activarlo. Inténtalo más tarde.");
  paintSync();
  paintPush();
}

/** En el APK: pedir el permiso de notificaciones y el de "alarmas y recordatorios". */
export async function fixPermissions() {
  haptic();
  let st = await Native.status();
  if (!st.notify && !(await Native.requestPermission())) {
    await ask({
      icon: "bell", title: "Hay que activarlo en el móvil",
      text: "Abre los Ajustes del móvil → Aplicaciones → RecuérdaME → Notificaciones, y actívalas.",
      buttons: [{ label: "Entendido", value: true, kind: "primary" }],
    });
  }
  st = await Native.status();
  if (!st.exact) {
    await ask({
      icon: "alarm-clock", title: "Avisos a la hora exacta",
      text: "Ahora se abrirá un ajuste del móvil. Activa «Permitir alarmas y recordatorios» y vuelve aquí.",
      buttons: [{ label: "Vale", value: true, kind: "primary" }],
    });
    await Native.openExactSetting();
  }
  app.scheduleAll();
  setTimeout(paintPush, 800);
}

async function testPush() {
  haptic();
  toast("Mandando un aviso de prueba…");
  const res = await Push.test(app.settings.syncCode);
  if (res === "ok") toast("Enviado. Debería llegar en unos segundos.");
  else if (res === "no_sub") { toast("Primero activa los avisos con la app cerrada."); paintPush(); }
  else toast("No he podido mandarlo.");
}

/* =========================================================
   COPIA EN UN ARCHIVO (sin internet)
   ========================================================= */
function blobToDataURL(blob) {
  return new Promise((resolve) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => resolve(null);
    r.readAsDataURL(blob);
  });
}

async function exportData() {
  haptic();
  if (app.isNative) {
    return ask({
      icon: "floppy-disk", title: "En la app, la copia va a la nube",
      text: "Crea tu código en «Familia y copia en la nube» y tus avisos quedarán guardados.",
      buttons: [{ label: "Entendido", value: true, kind: "primary" }],
    });
  }
  toast("Preparando la copia…");
  const notes = await app.Notes.all();
  const audios = {};
  for (const n of notes) {
    for (const id of [n.audioId, n.photoId]) {
      if (id && !audios[id]) {
        const blob = await app.Blobs.get(id).catch(() => null);
        if (blob) audios[id] = await blobToDataURL(blob);
      }
    }
  }
  const data = { app: "RecuérdaME", version: 2, exportadoEl: new Date().toISOString(), notas: notes, subs: [], audios };
  const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `recuerdame-copia-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  const live = notes.filter((n) => !n.deleted).length;
  toast(`Copia guardada en Descargas (${live} ${live === 1 ? "aviso" : "avisos"}).`);
}

async function onImportFile(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = "";
  if (!file) return;
  let data;
  try { data = JSON.parse(await file.text()); } catch { return toast("Ese archivo no es una copia de RecuérdaME."); }
  if (!data || !Array.isArray(data.notas)) return toast("Ese archivo no es una copia de RecuérdaME.");
  const count = data.notas.filter((n) => n && n.id && !n.deleted).length;
  const ok = await ask({
    icon: "floppy-disk", title: `¿Recuperar ${count} ${count === 1 ? "aviso" : "avisos"}?`,
    text: "Se juntan con los que ya tienes. No se borra nada.",
    buttons: [
      { label: "Sí, recuperar", value: true, kind: "primary" },
      { label: "No", value: false },
    ],
  });
  if (!ok) return;
  for (const [id, dataUrl] of Object.entries(data.audios || {})) {
    try { if (dataUrl && !(await app.Blobs.get(id))) await app.Blobs.put(id, await (await fetch(dataUrl)).blob()); } catch {}
  }
  const local = new Map((await app.Notes.all()).map((x) => [x.id, x]));
  let added = 0;
  for (const note of data.notas) {
    if (!note || !note.id) continue;
    const ex = local.get(note.id);
    if (!ex || (note.updatedAt || 0) >= (ex.updatedAt || 0)) {
      note.cloudAudio = false; note.cloudPhoto = false;
      await app.Notes.put(note);
      if (!ex && !note.deleted) added++;
    }
  }
  app.scheduleAll();
  app.autoSync();
  await app.renderHome();
  await ask({
    icon: "check-mark-button", title: "Copia recuperada",
    text: added ? `${added} ${added === 1 ? "aviso nuevo" : "avisos nuevos"}.` : "Ya tenías todo.",
    buttons: [{ label: "Vale", value: true, kind: "primary" }],
  });
}
