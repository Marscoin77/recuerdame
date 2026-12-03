# RecuérdaME 2 — por qué es así

![Las pantallas de RecuérdaME 2](recuerdame-2-capturas.jpg)

RecuérdaME es para personas mayores que **oyen poco**, a las que **la tecnología les
cuesta** y a las que, en general, todo les cuesta un poco más. De ahí salen todas las
decisiones de este rediseño. La versión 1 funcionaba, pero pedía demasiado: muchas
opciones a la vez, apartados y subcategorías, y un aviso que se basaba sobre todo en
el sonido.

La idea de la versión 2 cabe en una frase: **un aviso que se ve, se nota y se oye, y
que se apunta contestando tres preguntas con dibujos.**

---

## 1. Para quien oye poco

Con la edad se pierden primero los sonidos agudos (presbiacusia). Un pitido de móvil
normal, agudo y corto, es justo lo que peor se oye. Por eso:

| Qué | Cómo |
|---|---|
| **Sonido grave** | Un «din-don» de **523 Hz y 392 Hz** (Do y Sol), con onda cuadrada suavizada y un compresor que sube el volumen percibido sin distorsionar. Es la frecuencia de 520 Hz que exige la norma NFPA 72 para las alarmas de dormitorio, porque se oye mejor con pérdida auditiva. Suena cada 3 segundos durante 2 minutos y luego cada 20 segundos hasta los 15 minutos; el aviso sigue en pantalla hasta que alguien lo confirma. |
| **«Más fuerte (si oyes poco)»** | Una opción en la bienvenida y en Ajustes que sube todavía más el volumen. |
| **Nunca solo sonido** | Siempre va con **vibración fuerte**, **pantalla amarilla que parpadea despacio** (un ciclo cada 1,6 s, muy por debajo del límite de 3 destellos por segundo de WCAG) y **texto enorme**: «¡ES LA HORA!», el dibujo, qué hay que hacer y a qué hora. |
| **Que se vea al pasar** | Mientras el aviso está en pantalla, el móvil no se apaga (*Wake Lock*). |
| **Voz** | Opcional: el móvil lee el aviso en voz alta o reproduce el mensaje grabado por un familiar. |
| **App Android** | Canal de notificaciones propio con importancia máxima, vibración, luz y el mismo din-don grave (`res/raw/aviso.wav`), en lugar del tono agudo de serie. |
| **Movimiento reducido** | Si el móvil pide menos animaciones, el parpadeo es más lento (3 s). |

## 2. Para quien le cuesta la tecnología

- **Una sola pregunta por pantalla.** Apuntar un aviso es contestar
  **¿Qué?** → **¿Cuándo?** → **¿A qué hora?** y confirmar en **¿Está todo bien?**
  Cada respuesta es un botón grande con **dibujo y palabra**. No hace falta escribir.
- **Las horas, como se dicen.** «Por la mañana» (9:00), «A mediodía» (14:00),
  «Por la tarde» (18:00), «Por la noche» (21:00). Para otra hora, botones de **+** y **−**:
  nada de ruedas ni teclados.
- **Los textos, como se hablan.** «Hoy a la 1 y media del mediodía», «Todos los días a
  las 9 de la mañana», «La primera vez, dentro de 23 horas».
- **El inicio es «Tu día».** Un cielo que sigue la hora (el sol se mueve; por la noche,
  luna y estrellas), el día de la semana y la hora en grande, y una línea del día con
  «Ahora», lo hecho con ✓ y lo siguiente destacado. Abajo, siempre en el mismo sitio:
  **«Añadir un aviso»** y el botón para **llamar a la familia**.
- **Bienvenida guiada, paso a paso.** Elegir la letra que se lee mejor, **probar un aviso
  de verdad** («¿Lo has notado bien?»; si no, se sube el volumen), decir el nombre
  (también por voz) y, antes de que salga el permiso del sistema, una explicación con
  dibujo de qué botón hay que tocar.
- **Difícil equivocarse.** «Atrás» visible en cada paso y el botón Atrás de Android
  funciona; al salir con cambios sin guardar, se pregunta; al marcar algo hecho o
  borrarlo, aparece **«Deshacer»** durante 6 segundos.
- **Ajustes protegidos.** La rueda de Ajustes es pequeña y se abre **manteniéndola
  pulsada**, para que nadie desconfigure nada por un toque sin querer.
- **Letra y colores.** Letra **Atkinson Hyperlegible Next** (diseñada por el Braille
  Institute para baja visión), en tres tamaños; modo de **alto contraste** negro, blanco
  y amarillo. Con letra enorme, la pantalla se reorganiza para que nada se corte.
- **Extras, solo si se quieren.** Una **foto** (la caja de las pastillas, la cara de
  quien hay que llamar), **la voz** de un familiar o cambiar el texto.

## 3. La familia

- Con un **código** (Ajustes → Copia en la nube), un familiar puede **apuntar avisos
  a distancia** y ver lo que hay.
- Los móviles de la familia **no suenan** con los avisos de la persona mayor.
- Si un aviso está marcado como **«Avisar a mi familia si no lo confirmo»** y nadie lo
  confirma en **20 minutos**, la familia recibe un aviso.

---

## 4. Fallos de la versión 1 que se han corregido

1. **Avisos de Android que se retrasaban.** Las notificaciones «que se repiten» de
   Capacitor usan alarmas inexactas de Android y se desfasan. Ahora cada aviso se
   programa por separado, a su hora exacta (`allowWhileIdle`), con 5 semanas de
   antelación (máximo 300).
2. **La app Android no llegaba al servidor.** Dentro del APK, las direcciones `/api/…`
   apuntaban al propio móvil. Ahora `public/js/config.js` usa la dirección del servidor.
3. **La app Android no podía grabar la voz**: faltaba el permiso `RECORD_AUDIO`.
4. **Los avisos repetidos con la app cerrada** dependían de abrir la app para que se
   adelantara la hora. Ahora el servidor calcula él mismo cuándo toca cada aviso, en la
   zona horaria de la persona y con los cambios de hora de verano e invierno
   (`worker/occ.js`).
5. **«Recuérdamelo en 10 minutos»** ya llega también con la app cerrada, y posponer ya no
   cambia la hora de la serie.
6. **Las fotos** se guardan en la nube igual que los audios.
7. **Sin conexión**: el service worker guarda el esqueleto de la app de forma estricta y
   los dibujos y letras de forma tolerante, y abre la app aunque no haya internet.

## 5. Cómo se ha comprobado

- **`npm test`**: 28 pruebas automáticas.
  - Motor de recordatorios (12): series diarias, semanales y mensuales (el día 31 en
    meses cortos), posponer, hecho y deshacer, y las horas dichas en español.
  - Servidor (12): el Cron avisa a su hora aunque la app no se abra en días, no repite,
    respeta lo hecho y lo borrado, el aviso previo, el cambio de hora, el «otra vez» y el
    aviso a la familia.
  - App Android (4): programa exactamente las notificaciones que tocan y no duplica.
- **Navegador real (Playwright)**: bienvenida, apuntar avisos de todos los tipos (hoy,
  mañana, todos los días, cada semana, dentro de un rato y otro día), «Lo mismo, a otra
  hora», el aviso a su hora, «Ya está hecho», posponer, deshacer, modo familia, letra
  enorme, alto contraste y uso sin conexión.
- **Accesibilidad (axe-core)**: 0 fallos en todas las pantallas.

Lo único que no se puede comprobar sin un móvil de verdad es la entrega final de las
notificaciones (push en la web y alarmas en el APK).
