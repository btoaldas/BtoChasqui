#!/usr/bin/env node
// Arma dist/BtoChasqui-<versión>/ con los seis caminos de instalación: por sistema,
// instalador visual + instalador por comandos + paquete del motor + LÉAME, más el
// LÉAME general, el prompt para agentes y SHA256SUMS.txt.
// Requiere haber corrido antes `node scripts/empaquetar.mjs` (paquetes del motor) y
// las compilaciones de Tauri. Uso: node scripts/armar-dist.mjs [--linux <carpeta bundle>]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(fs.readFileSync(path.join(raiz, 'motor', 'package.json'), 'utf8')).version;
const dist = path.join(raiz, 'dist', `BtoChasqui-${version}`);
const objetivo = path.join(raiz, 'app', 'src-tauri', 'target');
const iLinux = process.argv.indexOf('--linux');
const bundleLinux = iLinux > 0 ? path.resolve(process.argv[iLinux + 1]) : path.join(objetivo, 'release', 'bundle');

const faltan = [];
function copiar(origen, carpeta, nombre = path.basename(origen)) {
  if (!fs.existsSync(origen)) { faltan.push(path.relative(raiz, origen)); return; }
  fs.mkdirSync(path.join(dist, carpeta), { recursive: true });
  fs.copyFileSync(origen, path.join(dist, carpeta, nombre));
}
// Solo artefactos de esta versión: las carpetas de compilación conservan los anteriores.
function unoDe(carpeta, filtro) {
  try {
    return fs.readdirSync(carpeta).filter(f => f.includes(`_${version}_`) && filtro(f)).map(f => path.join(carpeta, f))[0];
  } catch { return undefined; }
}

const docs = path.join(raiz, 'docs', 'instalar');
copiar(path.join(docs, 'LEAME.md'), '.');
copiar(path.join(docs, 'INSTALAR-CON-IA.md'), '.');

copiar(path.join(docs, 'LEAME-macOS.md'), 'macos');
copiar(path.join(raiz, 'instalar.sh'), 'macos');
for (const t of ['aarch64-apple-darwin', 'x86_64-apple-darwin']) {
  const dmg = unoDe(path.join(objetivo, t, 'release', 'bundle', 'dmg'), f => f.endsWith('.dmg'));
  dmg ? copiar(dmg, 'macos') : faltan.push(`dmg ${t}`);
}

copiar(path.join(docs, 'LEAME-Windows.md'), 'windows');
copiar(path.join(raiz, 'instalar.ps1'), 'windows');
const exe = unoDe(path.join(objetivo, 'x86_64-pc-windows-msvc', 'release', 'bundle', 'nsis'), f => f.endsWith('-setup.exe'));
exe ? copiar(exe, 'windows') : faltan.push('exe windows');

copiar(path.join(docs, 'LEAME-Linux.md'), 'linux');
copiar(path.join(raiz, 'instalar.sh'), 'linux');
const deb = unoDe(path.join(bundleLinux, 'deb'), f => f.endsWith('.deb'));
const appimage = unoDe(path.join(bundleLinux, 'appimage'), f => f.endsWith('.AppImage'));
deb ? copiar(deb, 'linux') : faltan.push('deb linux');
appimage ? copiar(appimage, 'linux') : faltan.push('AppImage linux');

// Sumas de todo lo que quedó, salvo el propio archivo de sumas.
const lineas = [];
for (const carpeta of ['.', 'macos', 'windows', 'linux']) {
  const dir = path.join(dist, carpeta);
  if (!fs.existsSync(dir)) continue;
  for (const f of fs.readdirSync(dir).sort()) {
    const ruta = path.join(dir, f);
    if (!fs.statSync(ruta).isFile() || f === 'SHA256SUMS.txt') continue;
    const suma = crypto.createHash('sha256').update(fs.readFileSync(ruta)).digest('hex');
    lineas.push(`${suma}  ${carpeta === '.' ? f : `${carpeta}/${f}`}`);
  }
}
fs.writeFileSync(path.join(dist, 'SHA256SUMS.txt'), lineas.join('\n') + '\n');
console.log(`dist: ${path.relative(raiz, dist)} · ${lineas.length} archivos con suma`);
if (faltan.length) { console.log(`faltan: ${faltan.join(', ')}`); process.exitCode = 1; }
