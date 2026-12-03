/* ============================================================
   sound.js — Avisos pensados para quien oye poco
   ------------------------------------------------------------
   · Con la edad se pierden primero los sonidos agudos
     (presbiacusia). Por eso el aviso NO es un pitido agudo: es
     un "din-don" GRAVE (≈ 520 Hz y 390 Hz) con onda cuadrada
     suavizada, la misma familia de tono que exigen las alarmas
     para personas con pérdida auditiva (520 Hz, norma NFPA 72).
   · Nunca dependemos solo del sonido: va siempre con vibración
     fuerte, pantalla que parpadea despacio y texto enorme.
   · Mientras el aviso está en pantalla, el móvil no se apaga
     (Wake Lock), para que se vea al pasar por delante.
   ============================================================ */

let ctx = null;
let master = null;

function audio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!ctx) {
    try {
      ctx = new AC();
      // Compresor: sube el volumen percibido sin distorsionar.
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -18; comp.knee.value = 12; comp.ratio.value = 6;
      comp.attack.value = 0.003; comp.release.value = 0.25;
      master = ctx.createGain();
      master.gain.value = 1;
      master.connect(comp); comp.connect(ctx.destination);
    } catch { ctx = null; return null; }
  }
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  return ctx;
}

/** Llamar en un toque del usuario: desbloquea el audio en iPhone/Android. */
export function unlockAudio() {
  const c = audio();
  if (!c) return;
  try {
    const b = c.createBuffer(1, 1, 22050);
    const s = c.createBufferSource();
    s.buffer = b; s.connect(c.destination); s.start(0);
  } catch {}
}

/** Una nota grave y "gorda": cuadrada filtrada + su octava baja. */
function note(c, freq, start, dur, gain) {
  const env = c.createGain();
  env.gain.setValueAtTime(0.0001, start);
  env.gain.exponentialRampToValueAtTime(gain, start + 0.015);
  env.gain.setValueAtTime(gain, start + dur * 0.35);
  env.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  const lp = c.createBiquadFilter();
  lp.type = "lowpass"; lp.frequency.value = 2200; lp.Q.value = 0.8;
  const sq = c.createOscillator(); sq.type = "square"; sq.frequency.value = freq;
  const sub = c.createOscillator(); sub.type = "sine"; sub.frequency.value = freq / 2;
  const subG = c.createGain(); subG.gain.value = 0.6;
  sq.connect(lp); lp.connect(env);
  sub.connect(subG); subG.connect(env);
  env.connect(master);
  sq.start(start); sub.start(start);
  sq.stop(start + dur + 0.05); sub.stop(start + dur + 0.05);
}

/** "Din-don" grave del aviso. loud: 0.5 (normal) … 1 (muy fuerte). */
export function chime(loud = 1) {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.02;
  const g = 0.32 * loud;
  note(c, 523.25, t, 0.55, g);         // Do5 ≈ 520 Hz
  note(c, 392.0, t + 0.6, 0.85, g);     // Sol4
}

/** Sonido corto y alegre al marcar "hecho". */
export function cheer(loud = 1) {
  const c = audio();
  if (!c) return;
  const t = c.currentTime + 0.02;
  const g = 0.18 * loud;
  note(c, 392.0, t, 0.16, g);
  note(c, 523.25, t + 0.14, 0.16, g);
  note(c, 659.25, t + 0.28, 0.4, g);
}

/* ---------- Vibración ---------- */
export function vibrate(pattern) {
  try { if (navigator.vibrate) navigator.vibrate(pattern); } catch {}
}
export const VIB_ALERT = [700, 250, 700, 250, 700];

/* ---------- Pantalla encendida ---------- */
let lock = null;
export async function keepScreenOn(on) {
  try {
    if (on) {
      if (!lock && navigator.wakeLock) {
        lock = await navigator.wakeLock.request("screen");
        lock.addEventListener && lock.addEventListener("release", () => { lock = null; });
      }
    } else if (lock) {
      await lock.release();
      lock = null;
    }
  } catch { lock = null; }
}

/* ---------- Bucle de alarma ----------
   Suena y vibra cada 3 s durante 2 minutos; después, cada 20 s
   hasta 15 minutos. Luego se queda en silencio (pero el aviso
   sigue en pantalla hasta que alguien lo confirme). */
let loop = null;
export function startAlarm({ sound = true, vibration = true, loud = 1 } = {}) {
  stopAlarm();
  const t0 = Date.now();
  let last = 0;
  const tick = () => {
    const el = Date.now() - t0;
    const every = el < 2 * 60 * 1000 ? 3000 : 20000;
    if (el > 15 * 60 * 1000) { stopAlarm(); return; }
    if (Date.now() - last < every - 50) return;
    last = Date.now();
    if (sound) chime(loud);
    if (vibration) vibrate(VIB_ALERT);
  };
  tick();
  loop = setInterval(tick, 500);
}
export function stopAlarm() {
  if (loop) { clearInterval(loop); loop = null; }
  vibrate(0);
}
