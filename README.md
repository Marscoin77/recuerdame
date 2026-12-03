# RecuérdaME 2 🔔

**Avisos muy fáciles para personas mayores que oyen poco y a las que la tecnología les cuesta.**

Se apunta un aviso contestando tres preguntas con dibujos —**¿Qué?**, **¿Cuándo?**,
**¿A qué hora?**— y, cuando llega la hora, el aviso **se ve, se nota y se oye**: pantalla
amarilla que parpadea despacio, vibración fuerte, un din-don **grave** (el que mejor se oye
con pérdida auditiva) y texto enorme.

🔗 **En vivo:** https://recuerdame.adriagimenez238.workers.dev

![Las pantallas de RecuérdaME 2](docs/recuerdame-2-capturas.jpg)

El porqué de cada decisión de diseño está en **[docs/DISENO-2.md](docs/DISENO-2.md)**.

---

## Qué hace

- **Apuntar sin escribir**: una pregunta por pantalla, botones grandes con dibujo y palabra.
  Pastillas, médico, llamar, comer, beber agua, pasear, compra, basura, apagar el fuego u
  otra cosa. Las horas como se dicen («Por la mañana», «A mediodía», «Por la tarde»,
  «Por la noche») o con botones de **+** y **−**.
- **Cuándo**: hoy, mañana, todos los días, una vez por semana, dentro de un rato u otro día
  (y, si se quiere, repetir cada mes). Aviso previo opcional 30 minutos antes.
- **El aviso**: pantalla completa, sonido grave que se repite, vibración, parpadeo lento,
  la pantalla no se apaga y, si se quiere, voz alta o el mensaje grabado de un familiar.
  Botones **«Ya está hecho»** y **«Recuérdamelo en 10 minutos»**. Si nadie contesta, **vuelve
  a avisar a los 5 y a los 15 minutos** («Sigue pendiente»), también con la app cerrada
  (se puede apagar en Ajustes: «Repetir el aviso si no contesto»).
- **Avisos con la app cerrada desde el primer día**: al dar el permiso en la bienvenida se
  activan solos (en la web, para eso se guarda una copia de los avisos en el servidor; se
  puede apagar en Ajustes). Si algo impide avisar (sin permiso, iPhone sin instalar,
  Android sin alarmas exactas), el inicio lo dice con una tarjeta y un botón **«Arreglarlo»**.
- **«Tu día»**: un cielo que sigue la hora, la fecha en grande y la línea del día con lo
  hecho, lo pendiente y lo siguiente. Botón fijo para **llamar a la familia**.
- **Extras**: una foto (la caja de las pastillas, la cara de quien hay que llamar) o la voz
  de un familiar.
- **Bienvenida guiada**: elegir la letra, probar un aviso de verdad, decir el nombre y dar
  el permiso de avisos con una explicación previa. En **iPhone** explica con dibujos cómo
  ponerla en la pantalla de inicio (sin eso no puede avisar con la app cerrada) y en
  **Android** ofrece poner el icono.
- **Accesible**: letra Atkinson Hyperlegible Next en tres tamaños, alto contraste, botón
  Atrás de Android, «Deshacer» al marcar o borrar y Ajustes que se abren manteniendo
  pulsada la rueda (para no tocarlos sin querer). Con letra enorme y en móviles pequeños
  (desde 320 px de ancho), todo cabe sin cortarse ni partir palabras. Las fechas se dicen
  como se hablan: «mañana a las 9», «pasado mañana», «dentro de 4 días».
- **Familia**: con un código, un familiar apunta avisos a distancia. Si un aviso marcado
  como importante no se confirma en 20 minutos, la familia recibe un aviso. Los móviles de
  la familia no suenan con los avisos de la persona mayor.
- **Funciona sin conexión** y se instala en la pantalla de inicio (PWA), o como **app
  Android** (Capacitor) con avisos exactos aunque el móvil no tenga internet.
- **Móviles antiguos**: el código se limita a lo que entienden iOS 12.2 y Chrome 73 o
  posteriores (lo comprueba una prueba automática). Si el navegador es más antiguo, lo dice
  con un mensaje en vez de quedarse la pantalla en blanco.

## Tecnología

- **Web (PWA)**: HTML, CSS y JavaScript sin framework (módulos ES). IndexedDB para avisos,
  audios y fotos. Service worker para usarla sin conexión y recibir avisos push.
- **Servidor**: **Cloudflare Workers** (sirve la PWA y la API), **Workers KV** (copias,
  audios, fotos y suscripciones) y un **Cron** cada minuto que calcula qué avisos tocan, en
  la zona horaria de cada persona, y los envía por **Web Push** (cifrado `aes128gcm` y firma
  VAPID hechos con Web Crypto, sin librerías). También repite los que nadie confirma y deja
  de mirar los códigos que ya no tienen ningún móvil suscrito.
- **App Android**: **Capacitor 6** + `@capacitor/local-notifications`. Cada aviso se programa
  en el propio móvil a su hora exacta, en un canal con importancia máxima y sonido grave
  propio (`res/raw/aviso.wav`).

## Estructura

```
public/                 La app (lo que se sirve al navegador y va dentro del APK)
  index.html  sw.js  manifest.webmanifest
  css/styles.css
  js/app.js             Inicio («Tu día»), lista, aviso en pantalla
  js/wizard.js          Apuntar un aviso: ¿Qué? → ¿Cuándo? → ¿A qué hora? → ¿Está todo bien?
  js/welcome.js         Bienvenida guiada
  js/settings-ui.js     Ajustes, copia en la nube y modo familia
  js/reminders.js       Motor de recordatorios (repeticiones, posponer, horas en español)
  js/kinds.js           Tipos de aviso con su dibujo
  js/sound.js           Din-don grave, vibración y pantalla encendida
  js/native.js          Avisos de la app Android
  js/install.js         Ponerla en la pantalla de inicio (pasos del iPhone, icono en Android)
  js/sync.js  push.js  config.js  db.js  audio.js  speech.js  ui.js
  fonts/                Atkinson Hyperlegible Next (licencia OFL)
  img/p/                Dibujos Fluent Emoji de Microsoft (licencia MIT)
worker/
  index.js              API /api/* y Cron de avisos
  occ.js                Cuándo toca cada aviso (zonas horarias, cambio de hora)
  push.js               Web Push (aes128gcm + VAPID)
tests/                  Pruebas automáticas (npm test)
scripts/make-icons.mjs  Genera los iconos y la pantalla de carga (npm run icons)
android/                Proyecto Android de Capacitor
docs/                   Diseño, capturas e informes
wrangler.toml           Configuración de Cloudflare
```

## Desarrollo

```bash
npm install
npm run serve          # la web en http://localhost:8080 (sin servidor de avisos)
npm run dev            # wrangler dev: web + API + KV en local
npm test               # 36 pruebas: motor de avisos, Cron del servidor, app Android y móviles antiguos
npm run icons          # vuelve a dibujar los iconos (web y Android) y la pantalla de carga
```

## Publicar la web (Cloudflare)

```bash
npm run deploy         # wrangler deploy → publica el Worker y la PWA
```

Ya existen en la cuenta de Cloudflare el Worker `recuerdame`, el KV `AUDIO_KV` y el Cron
(`* * * * *`). La clave pública VAPID va en `wrangler.toml`; la privada es un secreto y
nunca va en el repositorio:

```bash
wrangler secret put VAPID_PRIVATE_JWK   # el JWK privado (EC P-256)
```

Opcional: `DEFAULT_TZ` (por defecto `Europe/Madrid`) es la zona horaria que usa el servidor
para los avisos antiguos que no guardan la suya.

## App Android

Los archivos de la web se copian dentro del APK; tras cambiar algo en `public/` (o los
iconos) hay que sincronizar y volver a compilar:

```bash
npx cap sync android
cd android && ./gradlew assembleRelease
# → android/app/build/outputs/apk/release/app-release.apk
```

La firma usa `android/app/recuerdame.keystore`, que **no** está en el repositorio. Con la
misma clave, el APK nuevo se instala encima del anterior sin perder los avisos.

## Limitaciones conocidas

- En **iPhone**, los avisos con la app cerrada necesitan la web **instalada en la pantalla
  de inicio** (iOS 16.4 o posterior) y los avisos activados en Ajustes.
- El dictado y la voz dependen del navegador (mejor en Chrome y Edge).
- En navegadores antiguos (iOS anterior al 14.1, Chrome anterior al 84) algunos elementos
  se ven más juntos, porque no entienden el espacio automático entre ellos (`gap`). No se ha
  probado en un móvil antiguo de verdad.
- La copia en la nube no está cifrada de extremo a extremo: el código es la llave de acceso.
- La entrega final de las notificaciones (push y alarmas del APK) solo se puede comprobar
  en un móvil de verdad.

## Licencia

MIT. La letra Atkinson Hyperlegible Next tiene licencia SIL OFL 1.1 (`public/fonts/OFL.txt`)
y los dibujos Fluent Emoji, licencia MIT (`public/img/p/LICENSE.txt`).
