/* ============================================================
   app.js — RecuérdaME 2: arranque, "Tu día", avisos y listas
   ============================================================ */

import { Notes, Audio as Blobs, Settings, uid } from "./db.js";
import { playBlob, stopPlayback } from "./audio.js";
import { Voice } from "./speech.js";
import * as R from "./reminders.js";
import { kindOf, PICTO } from "./kinds.js";
import { Sync } from "./sync.js";
import { Push } from "./push.js";
import { Native } from "./native.js";
import { Install, iosStepsHTML } from "./install.js";
import { cheer, startAlarm, stopAlarm, keepScreenOn, unlockAudio, vibrate, chime } from "./sound.js";
import {
  $, $$, esc, picto, go, back, home, onScreen, initRouter, currentScreen,
  ask, sheet, toast, haptic, setHaptics, longPress, lockOverlay,
} from "./ui.js";
import { openWizard } from "./wizard.js";
import { bindSettings, openSettings, fixPermissions } from "./settings-ui.js";
import { startWelcome } from "./welcome.js";

// Si se llega aquí, el navegador entiende la app (ver el aviso de index.html).
window.__rmReady = true;

/* ---------- Estado compartido ---------- */
export const app = {
  settings: null,
  photoUrls: new Map(),   // photoId → URL de objeto para <img>
  isNative: Native.isApp,
};

/* =========================================================
   ARRANQUE
   ========================================================= */
async function init() {
  try {
    app.settings = await Settings.load();
  } catch {
    // Sin almacenamiento (modo incógnito, navegador raro…): mensaje claro.
    document.body.innerHTML = `<div class="welcome"><img class="w-pic" src="${PICTO("warning")}" alt="">
      <h1>No puedo guardar tus avisos aquí</h1>
      <p>Abre RecuérdaME en Chrome (Android) o Safari (iPhone), sin modo incógnito.</p></div>`;
    return;
  }
  applyTheme();
  setHaptics(app.settings.haptics !== false);
  Push.prefs.insist = app.settings.insist !== false;
  // Que el navegador no borre nunca los avisos para hacer sitio.
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist().catch(() => {}); } catch {}
  initRouter();
  bindHome();
  bindAlert();
  bindSettings(app);
  bindScreens();
  registerSW();

  if (Native.isApp) {
    await Native.init({
      onOpen: (id) => openNoteById(id),
      onFired: () => checkDue(),
      // Quien ya usaba la versión anterior no verá la bienvenida: pedir aquí.
      askPermission: !!app.settings.tutorialDone,
    }).catch(() => {});
  }

  await renderHome().catch((e) => console.error(e));
  startLoops();

  if (app.settings.push && app.settings.syncCode && !Native.isApp) {
    Push.refresh(app.settings.syncCode, app.settings.role || "owner").catch(() => {});
  } else if (app.settings.tutorialDone) {
    // Ya dio permiso para avisar, pero nadie activó los avisos con la app cerrada.
    app.enableBackground().catch(() => {});
  }
  window.addEventListener("online", () => { app.enableBackground().catch(() => {}); });

  // Desbloquear el audio en el primer toque (para que el aviso pueda sonar).
  const unlock = () => { unlockAudio(); window.removeEventListener("pointerdown", unlock, true); };
  window.addEventListener("pointerdown", unlock, true);

  const params = new URLSearchParams(location.search);
  const noteParam = params.get("note");
  const goParam = params.get("go");
  if (!app.settings.tutorialDone) {
    startWelcome(app);
  } else if (noteParam) {
    openNoteById(noteParam);
  } else if (goParam === "nuevo") {
    newReminder();
  } else if (goParam === "todos" || goParam === "reminders") {
    openAll();
  }
  if (noteParam || goParam) {
    try { history.replaceState(history.state, "", location.pathname); } catch {}
  }
}

/* =========================================================
   TEMA
   ========================================================= */
export function applyTheme() {
  const html = document.documentElement;
  html.setAttribute("data-contrast", app.settings.contrast || "normal");
  html.setAttribute("data-font", app.settings.font || "1");
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", app.settings.contrast === "high" ? "#000000" : "#F7F2EA");
}
app.applyTheme = applyTheme;

app.setSetting = async (key, value) => {
  app.settings[key] = value;
  await Settings.set(key, value);
  if (key === "haptics") setHaptics(value !== false);
};

/* =========================================================
   UTILIDADES DE NOTAS
   ========================================================= */
export function noteTitle(n) {
  return (n && (n.title || kindOf(n).title)) || "Recordatorio";
}
app.noteTitle = noteTitle;

async function activeNotes() {
  return (await Notes.all()).filter((n) => !n.deleted);
}

async function photoUrl(id) {
  if (!id) return null;
  if (app.photoUrls.has(id)) return app.photoUrls.get(id);
  const blob = await Blobs.get(id).catch(() => null);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  app.photoUrls.set(id, url);
  return url;
}
app.photoUrl = photoUrl;
async function preloadPhotos(notes) {
  await Promise.all(notes.filter((n) => n.photoId).map((n) => photoUrl(n.photoId)));
}

/** Dibujo (o foto) de una nota, dentro de una caja con su color. */
export function visual(n, cls = "tl-picto") {
  const k = kindOf(n);
  const url = n.photoId && app.photoUrls.get(n.photoId);
  if (url) return `<span class="${cls} photo" style="--tint:${k.tint}"><img src="${url}" alt=""></span>`;
  return `<span class="${cls}" style="--tint:${k.tint}">${picto(k.picto)}</span>`;
}
app.visual = visual;

/** Guarda una nota (marca de tiempo + reprogramar + copia en la nube). */
app.saveNote = async (note) => {
  note.updatedAt = Date.now();
  await Notes.put(note);
  scheduleAll();
  autoSync();
};

app.speak = (text) => {
  if (app.settings.voiceConfirm !== false) Voice.speak(text);
};

/* =========================================================
   INICIO: el cielo y "Tu día de hoy"
   ========================================================= */
function bindHome() {
  $("#addBtn").addEventListener("click", () => { haptic(); newReminder(); });
  $("#addBtn2").addEventListener("click", () => { haptic(); newReminder(); });
  $("#allBtn").addEventListener("click", () => { haptic(); openAll(); });
  $("#callBtn").addEventListener("click", callFamily);
  $("#warnCard").addEventListener("click", fixBackground);

  longPress($("#gearBtn"), {
    ms: 1500,
    onLong: () => openSettings(app),
    onShort: () => toast("Para abrir los ajustes, deja el dedo pulsado sobre la rueda un momento."),
  });

  // Tocar una tarjeta de "Tu día" o de "Próximos días" abre su detalle.
  $("#homeScroll").addEventListener("click", (e) => {
    const card = e.target.closest("[data-id]");
    if (!card) return;
    haptic();
    openDetail(card.dataset.id, card.dataset.occ ? +card.dataset.occ : null);
  });
}

onScreen("home", { onShow: () => renderHome() });

/** Posición en el arco del cielo (6:00 → 24:00), en % de la caja. */
function arcPos(ts) {
  const d = new Date(ts);
  const hrs = d.getHours() + d.getMinutes() / 60;
  const t = Math.min(1, Math.max(0, (hrs - 6) / 18));
  // Curva cuadrática M3 34 Q50 -24 97 34 (viewBox 100×40)
  const x = 3 + 94 * t;
  const y = (1 - t) * (1 - t) * 34 + 2 * (1 - t) * t * -24 + t * t * 34;
  return { x, y: (y / 40) * 100 };
}

function renderSky(now, todayItems) {
  const sky = $("#sky");
  sky.dataset.phase = R.skyPhase(now);
  const name = (app.settings.name || "").trim();
  $("#greet").textContent = R.greeting(now) + (name ? ", " + name : "");
  $("#weekday").textContent = R.weekdayName(now);
  $("#dateLine").textContent = R.dateText(now);
  $("#clockHM").textContent = R.hm(now);
  $("#clockPart").textContent = R.momentOfDay(now);

  const h = new Date(now).getHours();
  const body = $("#skyBody");
  const want = PICTO(h >= 7 && h < 20 ? "sun" : "crescent-moon");
  if (!body.src.endsWith(want.slice(1))) body.src = want;
  const p = arcPos(now);
  body.style.left = p.x + "%";
  body.style.top = p.y + "%";

  $("#skyMarks").innerHTML = todayItems.map((it) => {
    const q = arcPos(it.occ);
    return `<span class="sky-mark ${it.status === "done" ? "done" : ""}" style="left:${q.x}%;top:${q.y}%">${picto(kindOf(it.note).picto)}</span>`;
  }).join("");
}

function doneTime(note, occ) {
  const e = ((note.reminder && note.reminder.log) || []).find((x) => Math.abs(x.occ - occ) < 60000);
  return e ? "Hecho a las " + R.hm(e.done) : "Hecho";
}

function itemHTML(it, isNext, now) {
  const { note, occ, status } = it;
  const k = kindOf(note);
  let sub = "";
  if (status === "done") sub = `<span class="tl-state">✓ ${esc(doneTime(note, occ))}</span>`;
  else if (status === "late") sub = `<span class="tl-state">Sin hacer</span> · ${esc(R.relText(occ, now))}`;
  else if (status === "snoozed") sub = `<span class="tl-state">⏰ Te lo recuerdo a las ${R.hm(note.reminder.snoozeUntil)}</span>`;
  else sub = esc(R.cap(R.relText(occ, now)));
  return `<li class="tl-item is-${status}${isNext ? " is-next" : ""}">
    ${isNext ? `<p class="tl-label">Lo siguiente</p>` : ""}
    <div class="tl-time">${R.hm(occ)}</div>
    <div class="tl-dot"></div>
    <button type="button" class="tl-card" data-id="${esc(note.id)}" data-occ="${occ}" style="--tint:${k.tint}">
      ${visual(note)}
      <span class="tl-main"><span class="tl-title">${esc(noteTitle(note))}</span><span class="tl-sub">${sub}</span></span>
    </button>
  </li>`;
}

function nowHTML(now) {
  return `<li class="tl-now" aria-label="Ahora, ${R.hm(now)}"><div class="now-time">${R.hm(now)}</div><div class="now-dot"></div><div class="now-line"><span>Ahora<b class="now-t"> · ${R.hm(now)}</b></span></div></li>`;
}

const minuteOfDay = (ts) => { const d = new Date(ts); return d.getHours() * 60 + d.getMinutes(); };

export async function renderHome() {
  const now = Date.now();
  const notes = await activeNotes();
  await preloadPhotos(notes);
  const today = R.itemsOfDay(notes, now, now);
  renderSky(now, today);

  // ---- Tu día de hoy ----
  const tl = $("#timeline");
  tl.classList.toggle("is-empty", !today.length);
  if (!today.length) {
    tl.innerHTML = `<li class="empty-day">${picto("sun-behind-small-cloud")}<span><b>Hoy no tienes nada apuntado.</b>¡Que tengas un buen día!</span></li>`;
  } else {
    let html = "", nowPlaced = false, nextMarked = false;
    for (const it of today) {
      if (!nowPlaced && it.occ > now) { html += nowHTML(now); nowPlaced = true; }
      const isNext = !nextMarked && it.occ > now && it.status === "upcoming";
      if (isNext) nextMarked = true;
      html += itemHTML(it, isNext, now);
    }
    if (!nowPlaced) html += nowHTML(now);
    tl.innerHTML = html;
  }

  // ---- Próximos días ----
  // Lo de todos los días va en una sola línea (si no, la lista se hace eterna).
  const daily = notes.filter((n) => R.isActive(n) && n.reminder.repeat === "daily")
    .sort((a, b) => minuteOfDay(a.reminder.at) - minuteOfDay(b.reminder.at));
  let soon = daily.length ? `<div class="soon-daily">${picto("repeat-button")}<span><b>Todos los días:</b>
    ${daily.map((n) => `${R.hm(n.reminder.at)} ${esc(noteTitle(n).toLowerCase())}`).join(" · ")}</span></div>` : "";
  for (let i = 1; i <= 6; i++) {
    const day = R.addDays(R.startOfDay(now), i);
    const items = R.itemsOfDay(notes, day, now).filter((it) => it.note.reminder.repeat !== "daily");
    if (!items.length) continue;
    const d = new Date(day);
    const label = i === 1 ? "Mañana, " + R.DIAS[d.getDay()] + " " + d.getDate()
      : i === 2 ? "Pasado mañana, " + R.DIAS[d.getDay()] + " " + d.getDate()
      : R.cap(R.DIAS[d.getDay()]) + " " + d.getDate() + " de " + R.MESES[d.getMonth()];
    soon += `<div class="soon-day"><p class="soon-title">${esc(label)}</p>
      ${items.map((it) => `<button type="button" class="soon-row" data-id="${esc(it.note.id)}" data-occ="${it.occ}">
        ${picto(kindOf(it.note).picto)}<span class="t">${R.hm(it.occ)}</span><span class="n">${esc(noteTitle(it.note))}</span></button>`).join("")}
    </div>`;
  }
  $("#soon").innerHTML = soon;
  $("#soonWrap").hidden = !soon;

  // ---- Llamar a la familia ----
  const call = $("#callBtn");
  call.hidden = !app.settings.emPhone;
  $("#callLabel").textContent = app.settings.emName ? app.settings.emName : "Llamar";
  call.setAttribute("aria-label", "Llamar a " + (app.settings.emName || "mi familia"));

  // ---- Modo familiar ----
  const banner = $("#careBanner");
  if (app.settings.role === "caregiver") {
    banner.hidden = false;
    banner.innerHTML = app.settings.syncCode
      ? `<b>Estás ayudando a tu familiar</b>Lo que añadas aquí le aparecerá en su móvil (código ${esc(app.settings.syncCode)}).`
      : `<b>Modo familiar</b>Abre los ajustes (mantén pulsada la rueda) y escribe el código de tu familiar.`;
  } else banner.hidden = true;

  paintWarn(app.settings.role !== "caregiver" && notes.some((n) => R.isActive(n)));
}
app.renderHome = renderHome;

/* =========================================================
   ¿PUEDO AVISAR CON LA APP CERRADA?
   Si algo lo impide, se dice en el inicio (no escondido en
   Ajustes) y se arregla desde ahí con un toque.
   ========================================================= */
const WARN = {
  ios: ["En el iPhone, ponme en la pantalla de inicio", "Si no, solo puedo avisarte con RecuérdaME abierta."],
  unsupported: ["Así no puedo avisarte con la app cerrada", "Este navegador no me deja."],
  denied: ["No tengo permiso para avisarte", "Ahora solo puedo avisarte con RecuérdaME abierta."],
  ask: ["Déjame avisarte con la app cerrada", "Hace falta tu permiso."],
  error: ["Todavía no puedo avisarte con la app cerrada", "No he podido activarlo."],
  "native-notify": ["No tengo permiso para avisarte", "Sin él, los avisos no sonarán."],
  "native-exact": ["Falta un permiso para avisarte a la hora exacta", "Sin él, los avisos pueden llegar tarde."],
};
let warnProblem = null, warnSeq = 0, warnHas = false;

/** Qué impide avisar con la app cerrada (null si nada). */
async function backgroundProblem() {
  if (app.settings.role === "caregiver") return null;
  if (Native.isApp) {
    const st = await Native.status();
    return !st.notify ? "native-notify" : !st.exact ? "native-exact" : null;
  }
  if (Install.iosNeedsInstall()) return "ios";
  if (!Push.supported()) return "unsupported";
  if (Notification.permission === "denied") return "denied";
  if (Notification.permission === "default") return "ask";
  if (app.settings.pushOff || !navigator.onLine || enabling) return null;
  if (app.settings.push && app.settings.syncCode && (await Push.isSubscribed())) return null;
  return "error";
}

async function paintWarn(hasReminders = warnHas) {
  warnHas = hasReminders;
  const seq = ++warnSeq;
  const p = hasReminders ? await backgroundProblem().catch(() => null) : null;
  if (seq !== warnSeq) return;
  warnProblem = p;
  $("#warnCard").hidden = !p;
  if (p) { $("#warnTitle").textContent = WARN[p][0]; $("#warnText").textContent = WARN[p][1]; }
}

async function fixBackground() {
  haptic();
  const p = warnProblem;
  const ok = [{ label: "Entendido", value: true, kind: "primary" }];
  if (p === "native-notify" || p === "native-exact") {
    await fixPermissions();
  } else if (p === "ask") {
    await app.requestNotify();
  } else if (p === "error") {
    toast("Lo intento otra vez…");
    const r = await app.enableBackground();
    toast(r === "ok" ? "¡Listo! Ya puedo avisarte con la app cerrada." : "No he podido. Comprueba que hay internet y prueba más tarde.");
  } else if (p === "ios") {
    await sheet(`
      <h2 class="dlg-title" id="dlgTitle">Ponme en tu pantalla de inicio</h2>
      <p class="dlg-text">Así podré avisarte aunque cierres la app.</p>
      ${iosStepsHTML()}
      <div class="dlg-actions"><button type="button" class="btn btn-primary" id="iosOk"><span>Entendido</span></button></div>`,
    (card, done) => card.querySelector("#iosOk").addEventListener("click", () => done(true)));
  } else if (p === "denied") {
    await ask({
      icon: "bell", title: "Hace falta darme permiso",
      text: "En los ajustes del móvil o del navegador, busca RecuérdaME y permite las notificaciones. Si no sabes cómo, enséñale este mensaje a un familiar.",
      buttons: ok,
    });
  } else if (p === "unsupported") {
    await ask({
      icon: "bell", title: "Ábreme con Chrome",
      text: "Este navegador no me deja avisarte con la app cerrada. Si me has abierto desde otra app (WhatsApp, Facebook…), toca los tres puntos ⋮ y elige «Abrir en Chrome».",
      buttons: ok,
    });
  }
  paintWarn();
}

function callFamily() {
  haptic();
  const tel = (app.settings.emPhone || "").replace(/[^\d+]/g, "");
  if (tel) location.href = "tel:" + tel;
}

/* =========================================================
   NUEVO / CAMBIAR
   ========================================================= */
function newReminder() { openWizard(app); }
app.newReminder = newReminder;
app.editReminder = async (id) => {
  const n = await Notes.get(id);
  if (n) openWizard(app, { note: n });
};

/* =========================================================
   DETALLE
   ========================================================= */
let detailCtx = null;
onScreen("detail", { onShow: () => detailCtx && refreshDetail() });

export async function openDetail(id, occ = null) {
  const n = await Notes.get(id);
  if (!n || n.deleted) return;
  detailCtx = { id, occ };
  await photoUrl(n.photoId);
  renderDetail(n);
  go("detail");
}
app.openDetail = openDetail;

async function refreshDetail() {
  const n = await Notes.get(detailCtx.id);
  if (!n || n.deleted) { if (currentScreen() === "detail") back(); return; }
  renderDetail(n);
}

function renderDetail(n) {
  const now = Date.now();
  const r = n.reminder;
  const k = kindOf(n);
  let occ = detailCtx.occ;
  if (occ == null && r && r.at) occ = R.isRepeating(r) ? (R.lastOccurrence(r, now) && R.sameDay(R.lastOccurrence(r, now), now) ? R.lastOccurrence(r, now) : r.at) : r.at;
  const status = r && occ ? R.occStatus(n, occ, now) : null;
  const canDone = status && status !== "done" && (occ <= now || R.sameDay(occ, now));
  const canUndo = status === "done" && occ && now - occ < 2 * R.DAY;

  let state = "";
  if (!r || !r.at) state = "Sin hora de aviso";
  else if (status === "done") state = doneTime(n, occ) + (R.sameDay(occ, now) ? " (hoy)" : "");
  else if (status === "late") state = "Sin hacer · tocaba " + R.relText(occ, now);
  else if (status === "snoozed") state = "Te lo recuerdo a las " + R.hm(r.snoozeUntil);
  else state = "Próxima vez: " + R.whenText(occ, now).replace(/^./, (c) => c.toLowerCase());
  if (R.isRepeating(r) && status === "done") {
    const nx = R.nextOccurrence(r, now);
    if (nx) state += " · La próxima: " + R.dayName(nx, now) + " a " + R.spokenTime(nx);
  }

  const url = n.photoId && app.photoUrls.get(n.photoId);
  $("#detailBody").innerHTML = `<div class="detail">
    <div class="preview" style="--tint:${k.tint};--kink:${k.ink}">
      ${url ? `<img class="pv-img photo" src="${url}" alt="Foto del aviso">` : `<img class="pv-img" src="${PICTO(k.picto)}" alt="">`}
      <h1 class="pv-title" data-focus>${esc(noteTitle(n))}</h1>
      <p class="pv-when">${esc(R.scheduleText(r, now))}</p>
    </div>
    <p class="detail-meta">${esc(state)}</p>
    <div class="detail-actions">
      ${canDone ? `<button type="button" class="btn btn-ok" id="dDone">${picto("check-mark-button", "btn-picto")}<span>Ya lo he hecho</span></button>` : ""}
      ${canUndo ? `<button type="button" class="btn" id="dUndo"><span>No, todavía no lo he hecho</span></button>` : ""}
      ${n.audioId ? `<button type="button" class="btn" id="dPlay">${picto("speaker-high-volume", "btn-picto")}<span>Escuchar mi mensaje</span></button>` : ""}
      <button type="button" class="btn" id="dEdit">${picto("pencil", "btn-picto")}<span>Cambiar este aviso</span></button>
      <button type="button" class="btn btn-danger" id="dDel">${picto("wastebasket", "btn-picto")}<span>Borrar este aviso</span></button>
    </div>
  </div>`;

  const on = (id, fn) => { const el = $(id); if (el) el.addEventListener("click", () => { haptic(); fn(); }); };
  on("#dDone", async () => { await markDone(n.id, occ); });
  on("#dUndo", async () => {
    const fresh = await Notes.get(n.id);
    R.undoDone(fresh, occ, Date.now());
    await app.saveNote(fresh);
    toast("Vale, queda como pendiente");
    refreshDetail();
  });
  on("#dPlay", async () => { const b = await Blobs.get(n.audioId); if (b) playBlob(b); else toast("No encuentro el mensaje de voz"); });
  on("#dEdit", () => app.editReminder(n.id));
  on("#dDel", () => deleteNote(n.id));
}

async function deleteNote(id) {
  const n = await Notes.get(id);
  if (!n) return;
  const ok = await ask({
    icon: "wastebasket",
    title: "¿Borrar «" + noteTitle(n) + "»?",
    text: "Ya no te avisaré de esto.",
    buttons: [
      { label: "Sí, borrarlo", value: true, kind: "danger" },
      { label: "No, dejarlo", value: false },
    ],
  });
  if (!ok) return;
  n.deleted = true;
  if (n.reminder) n.reminder.done = true;
  await app.saveNote(n);
  if (currentScreen() === "detail") back();
  renderHome();
  if (currentScreen() === "all") renderAll();
  toast("Aviso borrado", {
    action: "Deshacer",
    onAction: async () => {
      const f = await Notes.get(id);
      f.deleted = false;
      if (f.reminder && !(f.done)) f.reminder.done = false;
      await app.saveNote(f);
      renderHome();
      if (currentScreen() === "all") renderAll();
    },
  });
}

/* =========================================================
   "HECHO" + ¡Muy bien!
   ========================================================= */
async function markDone(id, occ) {
  const n = await Notes.get(id);
  if (!n) return;
  const now = Date.now();
  R.markDone(n, occ, now);
  await app.saveNote(n);
  if (Native.isApp) Native.clearDelivered(id);
  const next = R.isRepeating(n.reminder) ? n.reminder.at : null;
  await showBravo(next ? "La próxima vez: " + R.dayName(next, now) + " a " + R.spokenTime(next) + "." : "Apuntado como hecho.");
  renderHome();
  if (currentScreen() === "detail") refreshDetail();
  if (currentScreen() === "all") renderAll();
  toast("«" + noteTitle(n) + "» hecho", {
    action: "Deshacer",
    onAction: async () => {
      const f = await Notes.get(id);
      R.undoDone(f, occ, Date.now());
      await app.saveNote(f);
      renderHome();
      if (currentScreen() === "detail") refreshDetail();
    },
  });
}
app.markDone = markDone;

export function showBravo(text, title = "¡Muy bien!") {
  return new Promise((resolve) => {
    const b = $("#bravo");
    $("#bravoTitle").textContent = title;
    $("#bravoText").textContent = text || "";
    b.hidden = false;
    // reiniciar la animación del ✓
    const path = b.querySelector("path");
    path.style.animation = "none"; void path.getBoundingClientRect(); path.style.animation = "";
    if (app.settings.sound !== false) cheer(app.settings.loud ? 1 : 0.7);
    vibrate([60, 60, 120]);
    app.speak(title.replace(/[¡!]/g, ""));
    let done = false;
    const close = () => { if (done) return; done = true; b.hidden = true; b.removeEventListener("click", close); resolve(); };
    b.addEventListener("click", close);
    setTimeout(close, 2600);
  });
}
app.showBravo = showBravo;

/* =========================================================
   TODOS MIS AVISOS
   ========================================================= */
onScreen("all", { onShow: () => renderAll() });
async function openAll() { await renderAll(); go("all"); }

async function renderAll() {
  const now = Date.now();
  const notes = await activeNotes();
  await preloadPhotos(notes);
  const series = [], once = [], noTime = [], done = [];
  for (const n of notes) {
    const r = n.reminder;
    if (!r || !r.at) { (n.done ? done : noTime).push(n); continue; }
    if (R.isRepeating(r)) series.push(n);
    else if (r.done || n.done) done.push(n);
    else once.push(n);
  }
  series.sort((a, b) => minuteOfDay(a.reminder.at) - minuteOfDay(b.reminder.at));
  once.sort((a, b) => a.reminder.at - b.reminder.at);
  done.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const row = (n, sub, cls = "") => `<button type="button" class="row ${cls}" data-id="${esc(n.id)}">
    ${visual(n)}<span class="r-main"><span class="r-title">${esc(noteTitle(n))}</span><span class="r-sub">${esc(sub)}</span></span></button>`;

  let html = "";
  if (series.length) {
    html += `<p class="list-h">Se repiten</p>` + series.map((n) => row(n, R.scheduleText(n.reminder, now))).join("");
  }
  if (once.length) {
    html += `<p class="list-h">Una sola vez</p>` + once.map((n) => {
      const late = n.reminder.at <= now;
      return row(n, (late ? "Sin hacer · era " : "") + R.whenText(n.reminder.at, now));
    }).join("");
  }
  if (noTime.length) html += `<p class="list-h">Notas sin hora</p>` + noTime.map((n) => row(n, "Sin aviso")).join("");
  if (done.length) html += `<p class="list-h">Ya hechos</p>` + done.slice(0, 20).map((n) => row(n, "✓ Hecho", "is-done")).join("");
  if (!html) html = `<p class="empty">Todavía no tienes avisos.<br>Pulsa «Añadir un aviso».</p>`;
  $("#allBody").innerHTML = `<div class="list">${html}</div>`;
}
app.renderAll = renderAll;

function bindScreens() {
  $$("[data-back]").forEach((b) => b.addEventListener("click", () => { haptic(); back(); }));
  $("#allBody").addEventListener("click", (e) => {
    const r = e.target.closest("[data-id]");
    if (r) { haptic(); openDetail(r.dataset.id); }
  });
}

/* =========================================================
   AVISOS: comprobar, mostrar y resolver
   ========================================================= */
const alertQ = [];
let alertCur = null;
let checking = false;

function startLoops() {
  scheduleAll();
  checkDue();
  setInterval(checkDue, 15000);
  setInterval(autoPull, 45000);
  autoPull();
  let lastMin = new Date().getMinutes();
  setInterval(() => {
    const m = new Date().getMinutes();
    if (m !== lastMin) { lastMin = m; if (currentScreen() === "home" && !alertCur) renderHome(); }
  }, 5000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) { checkDue(); autoPull(); if (currentScreen() === "home") renderHome(); }
  });
  window.addEventListener("focus", () => checkDue());
}

async function checkDue() {
  if (checking || !app.settings) return;
  checking = true;
  let changedSomething = false;
  try {
    const now = Date.now();
    const caregiver = app.settings.role === "caregiver";
    const notes = await Notes.all();
    for (const n of notes) {
      if (!R.isActive(n)) continue;
      const r = n.reminder;
      let dirty = R.normalize(n, now);
      if (!caregiver) {
        if (r.preAlert && r.at - 30 * R.MIN <= now && now < r.at && r.lastPre !== r.at && !R.isLogged(r, r.at)) {
          r.lastPre = r.at; dirty = true;
          enqueueAlert({ id: n.id, occ: r.at, kind: "pre" });
        }
        if (r.at <= now && r.lastFired !== r.at && !R.isLogged(r, r.at)) {
          const limit = R.isRepeating(r) ? R.STALE : R.ONEOFF_STALE;
          r.lastFired = r.at; dirty = true;
          if (now - r.at <= limit) enqueueAlert({ id: n.id, occ: r.at, kind: "main" });
        }
        if (r.snoozeUntil && r.snoozeUntil <= now && r.lastSnooze !== r.snoozeUntil) {
          r.lastSnooze = r.snoozeUntil; dirty = true;
          if (now - r.snoozeUntil <= R.STALE) enqueueAlert({ id: n.id, occ: r.at, kind: "main" });
        }
      }
      // Marcas internas: no cuentan como "cambio" para la nube.
      if (dirty) { await Notes.put(n); changedSomething = true; }
    }
  } catch (e) { console.warn(e); }
  finally { checking = false; }
  if (changedSomething) scheduleAll();
}
app.checkDue = checkDue;

function enqueueAlert(a) {
  if (alertCur && alertCur.id === a.id && alertCur.kind === a.kind) return;
  if (alertQ.some((x) => x.id === a.id && x.kind === a.kind)) return;
  // Si llega el principal, sobra el previo de la misma nota.
  if (a.kind === "main") {
    const i = alertQ.findIndex((x) => x.id === a.id && x.kind === "pre");
    if (i >= 0) alertQ.splice(i, 1);
  }
  alertQ.push(a);
  if (!alertCur) nextAlert();
}

async function nextAlert() {
  if (alertCur) return;
  const a = alertQ.shift();
  if (!a) return;
  const n = a.demo || await Notes.get(a.id);
  if (!n || n.deleted || (a.kind === "main" && R.isLogged(n.reminder || {}, a.occ))) return nextAlert();
  alertCur = { ...a, note: n };
  await photoUrl(n.photoId);
  showAlert(alertCur);
}

let nudgeTimer = null;
function showAlert({ note, occ, kind }) {
  const now = Date.now();
  const k = kindOf(note);
  const pre = kind === "pre";
  const late = !pre && now - occ > 10 * R.MIN;
  const title = noteTitle(note);
  const el = $("#alert");

  el.classList.toggle("pre", pre);
  el.classList.toggle("flash", !pre && app.settings.flash !== false);
  $("#alKicker").textContent = pre ? "Dentro de 30 minutos" : late ? "Tenías un aviso" : "¡Es la hora!";
  $("#alClock").textContent = pre ? "A " + R.spokenTime(occ) : late ? "Era a " + R.spokenTime(occ) : "Son " + R.spokenTime(now);
  const url = note.photoId && app.photoUrls.get(note.photoId);
  const hero = $("#alHero");
  hero.classList.toggle("photo", !!url);
  hero.innerHTML = url ? `<img src="${url}" alt="Foto del aviso">` : picto(k.picto);
  $("#alTitle").textContent = title;
  $("#alSub").textContent = R.scheduleText(note.reminder, now);
  $("#alListen").hidden = !note.audioId;
  $("#alDoneText").textContent = pre ? "Entendido" : "Ya está hecho";
  $("#alLater").hidden = pre;

  el.hidden = false;
  lockOverlay(true);
  keepScreenOn(true);
  document.title = "🔔 " + title;
  setTimeout(() => $("#alDone").focus(), 80);

  const s = app.settings;
  const loud = s.loud ? 1 : 0.65;
  const soundOn = s.sound !== false;
  const vib = s.haptics !== false;
  if (pre) {
    if (soundOn) chime(loud);
    if (vib) vibrate([400, 200, 400]);
    app.speak("Dentro de media hora: " + title);
  } else {
    // 1) din-don + vibración; 2) mensaje de voz o lectura; 3) insistir.
    if (soundOn) chime(loud);
    if (vib) vibrate([700, 250, 700, 250, 700]);
    const thenLoop = () => { if (alertCur && alertCur.note.id === note.id) startAlarm({ sound: soundOn, vibration: vib, loud }); };
    setTimeout(async () => {
      if (!alertCur || alertCur.note.id !== note.id) return;
      const blob = note.audioId && s.autoPlay !== false ? await Blobs.get(note.audioId) : null;
      if (blob) playBlob(blob, { onEnd: () => setTimeout(thenLoop, 800) });
      else if (s.voiceConfirm !== false) Voice.speak("Es la hora de: " + title, { onEnd: () => setTimeout(thenLoop, 800) });
      else thenLoop();
    }, 1700);
  }
  notifySystem((pre ? "⏰ Dentro de 30 min: " : (k.emoji || "🔔") + " ") + title,
    pre ? "Prepárate con tiempo." : "Es la hora. Toca para verlo.", note.id, !pre);

  // Si nadie lo confirma, volver a mandar la notificación del sistema.
  clearInterval(nudgeTimer);
  let count = 0;
  if (!pre && s.insist !== false) nudgeTimer = setInterval(() => {
    if (!alertCur || ++count > 3) { clearInterval(nudgeTimer); return; }
    notifySystem("🔔 Sigue pendiente: " + title, "Toca para verlo.", note.id, true);
  }, 5 * 60 * 1000);
}

function bindAlert() {
  $("#alDone").addEventListener("click", () => resolveAlert(alertCur && alertCur.kind === "pre" ? "ok" : "done"));
  $("#alLater").addEventListener("click", () => resolveAlert("later"));
  $("#alListen").addEventListener("click", async () => {
    if (!alertCur) return;
    stopAlarm(); Voice.stop();
    const b = await Blobs.get(alertCur.note.audioId);
    if (b) playBlob(b);
  });
}

async function resolveAlert(action) {
  const a = alertCur;
  stopAlarm(); keepScreenOn(false); stopPlayback(); Voice.stop();
  clearInterval(nudgeTimer);
  $("#alert").hidden = true;
  lockOverlay(false);
  document.title = "RecuérdaME";
  alertCur = null;
  if (!a) return;
  haptic(30);
  if (a.demo) {
    if (action === "done") await showBravo("Así es como te avisaré.");
    else toast("En un aviso de verdad, te lo volvería a recordar en 10 minutos.");
    a.onResolve && a.onResolve(action);
  } else if (action === "done") {
    await markDone(a.note.id, a.occ);
  } else if (action === "later") {
    const n = await Notes.get(a.note.id);
    if (n) {
      R.snooze(n, 10, Date.now());
      await app.saveNote(n);
      toast("Vale. Te lo vuelvo a recordar a las " + R.hm(n.reminder.snoozeUntil) + ".");
      app.speak("Te lo recuerdo en diez minutos");
    }
    renderHome();
  }
  setTimeout(nextAlert, 500);
}

/** Probar el aviso (desde ajustes o la bienvenida): un aviso de mentira. */
app.testAlert = () => new Promise((resolve) => {
  const now = Date.now();
  enqueueAlert({
    id: "__demo__", occ: now, kind: "main", onResolve: resolve,
    demo: { id: "__demo__", kind: "pastillas", title: "Esto es una prueba", reminder: { at: now, repeat: "none" } },
  });
});

function notifySystem(title, body, noteId, sticky) {
  try {
    if (Native.isApp) return; // en el APK avisan las notificaciones del propio móvil
    if (!document.hidden) return;
    if (!("Notification" in window) || Notification.permission !== "granted" || !navigator.serviceWorker) return;
    navigator.serviceWorker.ready.then((reg) => reg.showNotification(title, {
      body, tag: "rem-" + noteId, renotify: true, requireInteraction: !!sticky,
      icon: "./icons/icon-192.png", badge: "./icons/icon-192.png",
      vibrate: [700, 250, 700, 250, 700], data: { noteId },
    })).catch(() => {});
  } catch {}
}

/** Al tocar una notificación: si toca ahora, aviso grande; si no, el detalle. */
export async function openNoteById(id) {
  let n = await Notes.get(id);
  if (!n && app.settings.syncCode && navigator.onLine) {
    try { await Sync.pull(app.settings.syncCode); n = await Notes.get(id); } catch {}
  }
  if (!n || n.deleted) return;
  const r = n.reminder;
  const now = Date.now();
  if (app.settings.role !== "caregiver" && r && r.at && r.at <= now && !R.isLogged(r, r.at) && R.isActive(n)) {
    enqueueAlert({ id: n.id, occ: r.at, kind: "main" });
  } else {
    openDetail(n.id);
  }
}
app.openNoteById = openNoteById;

/* =========================================================
   PROGRAMAR AVISOS DEL SISTEMA
   ========================================================= */
let schedTimer = null;
export function scheduleAll() {
  clearTimeout(schedTimer);
  schedTimer = setTimeout(async () => {
    if (!Native.isApp) return;
    try {
      const notes = app.settings.role === "caregiver" ? [] : await Notes.all();
      await Native.sync(notes, { noteTitle, insist: app.settings.insist !== false });
    } catch (e) { console.warn(e); }
  }, 400);
}
app.scheduleAll = scheduleAll;

/** Pide permiso para avisar (con explicación previa en la bienvenida). */
app.requestNotify = async () => {
  let ok = false;
  try {
    if (Native.isApp) return await Native.requestPermission();
    if ("Notification" in window && Notification.permission === "default") {
      ok = (await Notification.requestPermission()) === "granted";
    } else ok = "Notification" in window && Notification.permission === "granted";
  } catch { ok = false; }
  // Con permiso, que avise también con la app cerrada (sin pasar por Ajustes).
  if (ok) app.enableBackground().catch(() => {});
  return ok;
};

/**
 * Web: activa los avisos con la app cerrada (Web Push) en cuanto hay
 * permiso. Una persona mayor no va a buscarlo en Ajustes, y sin esto la
 * web solo avisa mientras está abierta. Necesita una copia en la nube
 * (el servidor es quien envía el aviso a su hora).
 * No se activa si la persona lo apagó a propósito, ni en el móvil de un
 * familiar, ni en la app Android (allí avisa el propio móvil).
 */
let enabling = null;
app.enableBackground = () => {
  if (enabling) return enabling;
  enabling = (async () => {
    const s = app.settings;
    if (Native.isApp || s.role === "caregiver" || s.pushOff || !navigator.onLine) return "skip";
    if (!Push.supported() || Notification.permission !== "granted") return "skip";
    if (s.push && s.syncCode && (await Push.isSubscribed())) return "ok";
    let code = null;
    try { code = await app.ensureSyncCode(); } catch {}
    if (!code) return "error";
    const res = await Push.enable(code, "owner");
    if (res === "ok") await app.setSetting("push", true);
    return res;
  })().finally(() => { enabling = null; paintWarn(); });
  return enabling;
};

/* =========================================================
   NUBE (copia y modo familia)
   ========================================================= */
let syncTimer = null;
export function autoSync() {
  if (!app.settings.syncCode || !navigator.onLine) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => Sync.push(app.settings.syncCode).catch(() => {}), 2500);
}
app.autoSync = autoSync;

let pulling = false;
async function autoPull() {
  if (pulling || !app.settings.syncCode || !navigator.onLine) return;
  pulling = true;
  try {
    const { changed } = await Sync.pull(app.settings.syncCode);
    if (changed) {
      scheduleAll();
      if (currentScreen() === "home") renderHome();
      if (currentScreen() === "all") renderAll();
      checkDue();
    }
  } catch {} finally { pulling = false; }
}
app.autoPull = autoPull;

app.ensureSyncCode = async () => {
  if (app.settings.syncCode) return app.settings.syncCode;
  if (!navigator.onLine) return null;
  const code = await Sync.pair();
  await Sync.push(code);
  await app.setSetting("syncCode", code);
  await app.setSetting("syncMine", true); // creado aquí (no es el de un familiar)
  return code;
};

/* =========================================================
   SERVICE WORKER
   ========================================================= */
function registerSW() {
  if (!("serviceWorker" in navigator) || Native.isApp) return;
  navigator.serviceWorker.register("./sw.js").catch(() => {});
  navigator.serviceWorker.addEventListener("message", (e) => {
    if (e.data && e.data.type === "open-note" && e.data.noteId) openNoteById(e.data.noteId);
  });
}

/* Utilidades exportadas para otros módulos */
app.uid = uid;
app.Install = Install;
app.Notes = Notes;
app.Blobs = Blobs;
app.home = home;
app.go = go;
app.back = back;

init();
