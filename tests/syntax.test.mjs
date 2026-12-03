// Móviles antiguos: iOS 12.2 y Chrome 73 solo entienden JavaScript hasta ES2019.
// Si se cuela algo más moderno (por ejemplo `?.` o `??`), la app no arranca en
// ellos. Estas pruebas lo impiden.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import * as acorn from "acorn";

const pub = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const CLASSIC = new Set(["sw.js", "js/capacitor.js"]); // scripts normales, no módulos
const files = ["sw.js", ...readdirSync(join(pub, "js")).filter((f) => f.endsWith(".js")).map((f) => "js/" + f)];

test("la app solo usa JavaScript que entienden iOS 12.2 y Chrome 73 (ES2019)", () => {
  assert.ok(files.length > 10, "no se han encontrado los archivos de la app");
  for (const f of files) {
    const src = readFileSync(join(pub, f), "utf8");
    assert.doesNotThrow(
      () => acorn.parse(src, { ecmaVersion: 2019, sourceType: CLASSIC.has(f) ? "script" : "module" }),
      `${f} usa sintaxis demasiado moderna`,
    );
  }
});

test("el mensaje «No he podido arrancar» funciona hasta en navegadores muy antiguos (ES5)", () => {
  const html = readFileSync(join(pub, "index.html"), "utf8");
  const inline = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    .map((m) => m[1]).filter((s) => s.trim());
  assert.ok(inline.length >= 2, "faltan los scripts de emergencia de index.html");
  for (const src of inline) {
    assert.doesNotThrow(() => acorn.parse(src, { ecmaVersion: 5, sourceType: "script" }));
  }
});
