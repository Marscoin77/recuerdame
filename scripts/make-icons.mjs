// Genera todos los iconos de RecuérdaME a partir de un único dibujo:
// una campana amarilla que suena, sobre el azul de la app.
//   · Web (PWA):   public/icons/icon.svg, icon-180/192/512.png, icon-maskable.png
//   · Android:     mipmap-*/ic_launcher*.png (icono normal, redondo y adaptable)
//   · Android:     drawable*/splash.png (pantalla de carga, mismos tamaños que había)
// Uso:  npm run icons
import sharp from "sharp";
import { writeFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const iconsDir = join(root, "public", "icons");
const res = join(root, "android", "app", "src", "main", "res");

const BLUE_TOP = "#4A62F5", BLUE = "#2F45D8", BLUE_BOTTOM = "#2338C4";
const CREAM = "#F7F2EA";

const DEFS = `<defs>
  <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${BLUE_TOP}"/><stop offset="1" stop-color="${BLUE_BOTTOM}"/></linearGradient>
  <linearGradient id="bell" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFDB6E"/><stop offset="1" stop-color="#FFB300"/></linearGradient>
</defs>`;

// El dibujo (en un lienzo de 512): ondas de sonido + campana. Cabe en un
// círculo de radio ~185 alrededor del centro (zona segura de Android/PWA).
const MARK = `
  <path d="M118 168q-36 60 0 120M394 168q36 60 0 120" fill="none" stroke="#FFFFFF" stroke-width="24" stroke-linecap="round"/>
  <circle cx="256" cy="106" r="24" fill="url(#bell)"/>
  <path d="M256 116c-62 0-96 48-96 112v62c0 20-12 36-32 50h256c-20-14-32-30-32-50v-62c0-64-34-112-96-112z" fill="url(#bell)"/>
  <rect x="112" y="330" width="288" height="40" rx="20" fill="url(#bell)"/>
  <circle cx="256" cy="402" r="32" fill="url(#bell)"/>
  <path d="M212 166c-16 15-24 37-24 62v44" fill="none" stroke="#FFFFFF" stroke-opacity=".55" stroke-width="16" stroke-linecap="round"/>`;

/** El dibujo escalado alrededor del centro (256, 268: centro visual). */
const mark = (scale = 1) =>
  `<g transform="translate(256 268) scale(${scale}) translate(-256 -268)">${MARK}</g>`;
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${DEFS}${body}</svg>`;

const ICON = svg(`<rect width="512" height="512" rx="112" fill="url(#bg)"/>${mark(1)}`);     // cuadrado redondeado
const SQUARE = svg(`<rect width="512" height="512" fill="url(#bg)"/>${mark(0.86)}`);          // a sangre (maskable)
const ROUND = svg(`<circle cx="256" cy="256" r="256" fill="url(#bg)"/>${mark(0.84)}`);        // redondo (Android antiguo)
const FOREGROUND = svg(mark(0.62));                                                           // capa del icono adaptable

const png = (src, size) => sharp(Buffer.from(src), { density: 72 * Math.max(1, size / 512) * 2 })
  .resize(size, size).png({ compressionLevel: 9 }).toBuffer();

async function out(file, buf) { writeFileSync(file, buf); console.log("✓", file.replace(root + "/", "")); }

// ---------- Web ----------
writeFileSync(join(iconsDir, "icon.svg"),
  ICON.replace("<svg ", '<svg role="img" aria-label="RecuérdaME" ') + "\n");
console.log("✓ public/icons/icon.svg");
await out(join(iconsDir, "icon-192.png"), await png(ICON, 192));
await out(join(iconsDir, "icon-512.png"), await png(ICON, 512));
await out(join(iconsDir, "icon-180.png"), await png(SQUARE, 180)); // iOS ya redondea las esquinas
await out(join(iconsDir, "icon-maskable.png"), await png(SQUARE, 512));

// ---------- Android: iconos ----------
const DENS = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
if (existsSync(res)) {
  for (const [d, k] of Object.entries(DENS)) {
    const dir = join(res, "mipmap-" + d);
    if (!existsSync(dir)) continue;
    await out(join(dir, "ic_launcher.png"), await png(ICON, Math.round(48 * k)));
    await out(join(dir, "ic_launcher_round.png"), await png(ROUND, Math.round(48 * k)));
    await out(join(dir, "ic_launcher_foreground.png"), await png(FOREGROUND, Math.round(108 * k)));
  }
  writeFileSync(join(res, "values", "ic_launcher_background.xml"),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BLUE}</color>\n</resources>\n`);
  console.log("✓ values/ic_launcher_background.xml");

  // ---------- Android: pantalla de carga (crema, con el icono en el centro) ----------
  for (const dir of readdirSync(res).filter((x) => x.startsWith("drawable"))) {
    const file = join(res, dir, "splash.png");
    if (!existsSync(file)) continue;
    const { width, height } = await sharp(file).metadata();
    const side = Math.round(Math.min(width, height) * 0.34);
    const icon = await png(ICON, side);
    const buf = await sharp({ create: { width, height, channels: 3, background: CREAM } })
      .composite([{ input: icon, gravity: "center" }]).png({ compressionLevel: 9 }).toBuffer();
    await out(file, buf);
  }
}
console.log("Listo.");
