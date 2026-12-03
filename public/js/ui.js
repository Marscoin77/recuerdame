/* ============================================================
   ui.js — Piezas de interfaz comunes: navegación entre
   pantallas (con el botón "atrás" del móvil), diálogos grandes,
   avisos cortos (toast), dibujos y pulsación larga.
   ============================================================ */

import { PICTO } from "./kinds.js";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

/** <img> de un dibujo. Decorativo: el texto de al lado ya lo explica. */
export function picto(name, cls = "") {
  return `<img class="${cls}" src="${PICTO(name)}" alt="" draggable="false">`;
}

/* ---------- Vibración corta al tocar ---------- */
let hapticsOn = true;
export function setHaptics(on) { hapticsOn = on !== false; }
export function haptic(pattern = 15) {
  if (!hapticsOn) return;
  try { navigator.vibrate && navigator.vibrate(pattern); } catch {}
}

/* =========================================================
   NAVEGACIÓN
   Cada pantalla es un <section class="screen" data-screen>.
   Usamos el historial del navegador para que el botón "atrás"
   del móvil vuelva atrás dentro de la app (y no la cierre).
   ========================================================= */
const handlers = {};
function callShow(name) {
  const h = handlers[name];
  if (h && h.onShow) h.onShow();
}
let current = "home";

export function onScreen(name, h) { handlers[name] = h; }
export function currentScreen() { return current; }

function show(name, dir = "fwd") {
  const prev = current;
  // Un mensaje de la pantalla anterior no debe tapar los botones de la nueva
  // (salvo si se acaba de mostrar justo al cambiar, como «Aviso borrado»).
  if (prev !== name && Date.now() - toastAt > 1200) hideToast();
  for (const s of $$(".screen")) {
    const on = s.dataset.screen === name;
    s.hidden = !on;
    if (on && prev !== name) {
      s.classList.remove("enter-fwd", "enter-back");
      void s.offsetWidth; // reinicia la animación
      s.classList.add(dir === "back" ? "enter-back" : "enter-fwd");
    }
  }
  current = name;
  placeToast();
  const sc = $(`.screen[data-screen="${name}"] .scroll`);
  if (sc && prev !== name) sc.scrollTop = 0;
  // Foco al título para lectores de pantalla (sin mostrar el anillo).
  const t = $(`.screen[data-screen="${name}"] [data-focus]`);
  if (t) { t.setAttribute("tabindex", "-1"); try { t.focus({ preventScroll: true }); } catch {} }
}

export function go(name, { replace = false } = {}) {
  if (name === current && !replace) { callShow(name); return; }
  show(name, "fwd");
  const st = { s: name };
  try { replace ? history.replaceState(st, "") : history.pushState(st, ""); } catch {}
  callShow(name);
}
export function back() { history.back(); }
/** Vuelve al inicio desde cualquier sitio. */
export function home() {
  show("home", "back");
  try { history.replaceState({ s: "home" }, ""); } catch {}
  callShow("home");
}

export function initRouter() {
  try { history.replaceState({ s: "home" }, ""); } catch {}
  window.addEventListener("popstate", (e) => {
    const stay = () => { try { history.pushState({ s: current }, ""); } catch {} };
    if (overlayLocked()) { stay(); return; }
    if (dialogIsOpen()) { closeDialog(null); stay(); return; }
    const h = handlers[current];
    if (h && h.onBack && h.onBack()) { stay(); return; }
    const target = (e.state && e.state.s) || "home";
    if (target === current) return;
    show(target, "back");
    callShow(target);
  });
}

/* Pantallas que no se pueden cerrar con "atrás" (el aviso, la bienvenida). */
let locked = 0;
export function lockOverlay(on) { locked = Math.max(0, locked + (on ? 1 : -1)); }
function overlayLocked() { return locked > 0; }

/* =========================================================
   DIÁLOGO GRANDE (preguntas sí/no, escribir un texto…)
   ========================================================= */
let dialogResolve = null;
export function dialogIsOpen() { return !$("#dialog").hidden; }

function openDialogHTML(html) {
  const d = $("#dialog");
  $("#dialogCard").innerHTML = html;
  d.hidden = false;
  requestAnimationFrame(() => d.classList.add("open"));
  return $("#dialogCard");
}
export function closeDialog(value) {
  const d = $("#dialog");
  if (d.hidden) return;
  d.classList.remove("open");
  d.hidden = true;
  $("#dialogCard").innerHTML = "";
  const r = dialogResolve; dialogResolve = null;
  r && r(value);
}

/** Pregunta con botones grandes, uno debajo de otro. Devuelve el valor del botón. */
export function ask({ icon = "", title, text = "", buttons = [{ label: "Vale", value: true, kind: "primary" }] }) {
  return new Promise((resolve) => {
    if (dialogResolve) closeDialog(null);
    dialogResolve = resolve;
    const card = openDialogHTML(`
      ${icon ? `<div class="dlg-icon">${picto(icon)}</div>` : ""}
      <h2 class="dlg-title" id="dlgTitle">${esc(title)}</h2>
      ${text ? `<p class="dlg-text">${esc(text)}</p>` : ""}
      <div class="dlg-actions">
        ${buttons.map((b, i) => `<button type="button" class="btn ${b.kind ? "btn-" + b.kind : ""}" data-i="${i}">
          ${b.icon ? picto(b.icon, "btn-picto") : ""}<span>${esc(b.label)}</span></button>`).join("")}
      </div>`);
    card.querySelectorAll("[data-i]").forEach((el) =>
      el.addEventListener("click", () => { haptic(); closeDialog(buttons[+el.dataset.i].value); }));
    setTimeout(() => { const f = card.querySelector("[data-i]"); f && f.focus(); }, 60);
  });
}

/** Diálogo con contenido a medida. setup(card, done) ; done(valor) lo cierra. */
export function sheet(html, setup) {
  return new Promise((resolve) => {
    if (dialogResolve) closeDialog(null);
    dialogResolve = resolve;
    const card = openDialogHTML(html);
    setup && setup(card, (v) => closeDialog(v));
  });
}

/* =========================================================
   TOAST (mensaje corto abajo, con "Deshacer" opcional)
   Se queda 6 segundos: con prisas no se lee.
   ========================================================= */
let toastTimer = null;
let toastAt = 0;
/** Encima de la barra de abajo si la hay; si no, pegado al borde. */
function placeToast() {
  const el = $("#toast");
  if (!el || el.hidden) return;
  const dock = $(`.screen[data-screen="${current}"] .dock:not([hidden])`);
  el.style.bottom = dock ? `${dock.offsetHeight + 12}px` : "calc(16px + env(safe-area-inset-bottom))";
}
function hideToast() {
  clearTimeout(toastTimer);
  const el = $("#toast");
  if (el) el.hidden = true;
}
export function toast(text, { action, onAction, ms = 6000 } = {}) {
  toastAt = Date.now();
  const el = $("#toast");
  $("#toastText").textContent = text;
  const btn = $("#toastAction");
  clearTimeout(toastTimer);
  if (action) {
    btn.hidden = false; btn.textContent = action;
    btn.onclick = () => { clearTimeout(toastTimer); el.hidden = true; haptic(); onAction && onAction(); };
  } else btn.hidden = true;
  el.hidden = false;
  placeToast();
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

/* =========================================================
   PULSACIÓN LARGA (para abrir los ajustes sin querer, no)
   Un toque normal solo muestra una pista. Con teclado o lector
   de pantalla (click sin puntero) se abre directamente.
   ========================================================= */
export function longPress(el, { ms = 1500, onLong, onShort }) {
  let timer = null, fired = false, downAt = 0;
  const start = (e) => {
    if (e.button != null && e.button > 0) return;
    fired = false; downAt = Date.now();
    el.classList.add("pressing");
    el.style.setProperty("--lp", ms + "ms");
    timer = setTimeout(() => {
      timer = null; fired = true;
      el.classList.remove("pressing");
      haptic(40);
      onLong();
    }, ms);
  };
  const cancel = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    el.classList.remove("pressing");
  };
  el.addEventListener("pointerdown", start);
  el.addEventListener("pointerup", () => {
    const wasShort = !!timer && Date.now() - downAt < ms;
    cancel();
    if (wasShort && onShort) onShort();
  });
  el.addEventListener("pointerleave", cancel);
  el.addEventListener("pointercancel", cancel);
  el.addEventListener("contextmenu", (e) => e.preventDefault());
  el.addEventListener("click", (e) => {
    if (e.detail === 0) { onLong(); } // teclado / lector de pantalla
    e.preventDefault();
  });
}
