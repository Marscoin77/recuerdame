/* RecuérdaME — Service Worker
   · Guarda la app en el móvil para que funcione SIN internet.
   · Muestra los avisos que manda el servidor (Web Push) aunque
     la app esté cerrada, y al tocarlos abre el aviso grande. */

const CACHE = "recuerdame-v9";

// Lo imprescindible: si falta algo de aquí, no se instala.
const SHELL = [
  "./", "./index.html", "./manifest.webmanifest",
  "./css/styles.css", "./js/app.js", "./js/ui.js",
  "./js/kinds.js", "./js/reminders.js", "./js/wizard.js",
  "./js/settings-ui.js", "./js/welcome.js", "./js/sound.js",
  "./js/db.js", "./js/audio.js", "./js/speech.js",
  "./js/sync.js", "./js/push.js", "./js/native.js",
  "./js/config.js", "./js/capacitor.js", "./js/install.js",
  "./icons/icon.svg", "./icons/icon-192.png",
];

// Letra y dibujos: se guardan uno a uno (si alguno falla, no pasa nada).
// Si añades un dibujo nuevo en img/p/, añádelo también aquí.
const EXTRA = [
  "./icons/icon-180.png",
  "./fonts/atkinson-hyperlegible-next-latin-400-normal.woff2", "./fonts/atkinson-hyperlegible-next-latin-700-normal.woff2",
  "./fonts/atkinson-hyperlegible-next-latin-800-normal.woff2", "./img/p/alarm-clock.svg",
  "./img/p/bell.svg", "./img/p/calendar.svg",
  "./img/p/camera.svg", "./img/p/check-mark-button.svg",
  "./img/p/cloud.svg", "./img/p/crescent-moon.svg",
  "./img/p/droplet.svg", "./img/p/ear-with-hearing-aid.svg",
  "./img/p/fire.svg", "./img/p/floppy-disk.svg",
  "./img/p/fork-and-knife-with-plate.svg", "./img/p/framed-picture.svg",
  "./img/p/gear.svg", "./img/p/glasses.svg",
  "./img/p/hospital.svg", "./img/p/hourglass-not-done.svg",
  "./img/p/house.svg", "./img/p/light-bulb.svg",
  "./img/p/memo.svg", "./img/p/party-popper.svg",
  "./img/p/pencil.svg", "./img/p/people-hugging.svg",
  "./img/p/performing-arts.svg", "./img/p/person-walking.svg",
  "./img/p/pill.svg", "./img/p/repeat-button.svg",
  "./img/p/shopping-cart.svg", "./img/p/smiling-face.svg",
  "./img/p/speaker-high-volume.svg", "./img/p/speaking-head.svg",
  "./img/p/spiral-calendar.svg", "./img/p/star.svg",
  "./img/p/stethoscope.svg", "./img/p/studio-microphone.svg",
  "./img/p/sun-behind-small-cloud.svg", "./img/p/sun.svg",
  "./img/p/sunrise.svg", "./img/p/sunset.svg",
  "./img/p/telephone-receiver.svg", "./img/p/thumbs-up.svg",
  "./img/p/vibration-mode.svg", "./img/p/warning.svg",
  "./img/p/wastebasket.svg", "./img/p/waving-hand.svg",
];

self.addEventListener("install", (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(SHELL);
    await Promise.all(EXTRA.map((u) => c.add(u).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  // La API siempre a la red (sincronización, audios y fotos en la nube).
  if (url.pathname.startsWith("/api/")) return;

  // Abrir la app (también "./?note=…" desde una notificación): la página
  // guardada, sin mirar los parámetros, y se actualiza en segundo plano.
  const isPage = req.mode === "navigate";
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = isPage
      ? (await cache.match("./index.html")) || (await cache.match(req, { ignoreSearch: true }))
      : await cache.match(req);
    const net = fetch(req).then((res) => {
      if (res && res.ok && res.type === "basic") cache.put(isPage ? "./index.html" : req, res.clone());
      return res;
    }).catch(() => cached || Response.error());
    return cached || net;
  })());
});

// Aviso del servidor (llega aunque la app esté cerrada).
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = {}; }
  const main = d.kind === "main" || d.kind === "unconfirmed";
  const title = d.title || "🔔 RecuérdaME";
  e.waitUntil(self.registration.showNotification(title, {
    body: d.body || "Tienes un aviso.",
    icon: "./icons/icon-192.png",
    badge: "./icons/icon-192.png",
    tag: (d.kind || "rem") + "-" + (d.noteId || ""),
    renotify: true,
    requireInteraction: main,
    vibrate: main ? [700, 250, 700, 250, 700] : [300, 150, 300],
    data: { noteId: d.noteId || null },
  }));
});

// Si el navegador renueva la suscripción, la app la vuelve a registrar al abrir.
self.addEventListener("pushsubscriptionchange", (e) => {
  e.waitUntil(Promise.resolve());
});

// Al tocar la notificación → abrir la app con el aviso.
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const noteId = e.notification.data && e.notification.data.noteId;
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ("focus" in client) {
          client.focus();
          if (noteId) client.postMessage({ type: "open-note", noteId });
          return;
        }
      }
      return self.clients.openWindow("./" + (noteId ? "?note=" + encodeURIComponent(noteId) : ""));
    })
  );
});
