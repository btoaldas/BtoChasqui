#!/usr/bin/env node
// Manifiesto de versiones de Baileys probadas (ficha 006). Uso del mantenedor:
//   node scripts/compatibilidad.mjs agregar <versión-baileys> [--motor 0.5] [--notas "…"]
//   node scripts/compatibilidad.mjs firmar < clave-privada   (PEM o DER pkcs8 en base64)
//   node scripts/compatibilidad.mjs verificar
// `agregar` solo resuelve el árbol con npm (sin scripts ni pares); probar esa versión
// con el motor es trabajo previo del mantenedor. La firma se pide aparte, a propósito.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFIESTO = path.join(RAIZ, 'compatibilidad.json');
const FIRMA = `${MANIFIESTO}.sig`;
const REGISTRO = 'https://registry.npmjs.org/';

const [orden, ...args] = process.argv.slice(2);
const opcion = nombre => {
  const i = args.indexOf(`--${nombre}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const leerManifiesto = () => (fs.existsSync(MANIFIESTO)
  ? JSON.parse(fs.readFileSync(MANIFIESTO, 'utf8'))
  : { esquema: 1, secuencia: 0, entradas: [] });

function agregar(version) {
  if (!version) throw new Error('falta la versión de Baileys');
  const motorPkg = JSON.parse(fs.readFileSync(path.join(RAIZ, 'motor', 'package.json'), 'utf8'));
  const motor = opcion('motor') || motorPkg.version.split('.').slice(0, 2).join('.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-compat-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
      name: 'compat', private: true,
      dependencies: { '@whiskeysockets/baileys': version },
      overrides: motorPkg.overrides || {},
    }));
    const r = spawnSync('npm', ['install', '--package-lock-only', '--ignore-scripts', '--legacy-peer-deps',
      '--no-audit', '--no-fund'], { cwd: dir, stdio: 'inherit' });
    if (r.status !== 0) throw new Error('npm no resolvió el árbol');
    const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'));
    const paquetes = [];
    for (const [ruta, p] of Object.entries(lock.packages)) {
      if (!ruta) continue;
      if (p.os || p.cpu) throw new Error(`${ruta} depende de la plataforma: no se admite`);
      if (!p.resolved?.startsWith(REGISTRO) || !p.integrity?.startsWith('sha512-')) {
        throw new Error(`${ruta} sin origen npm o sin huella sha512`);
      }
      paquetes.push({ ruta, url: p.resolved, integrity: p.integrity });
    }
    const m = leerManifiesto();
    m.entradas = m.entradas.filter(e => !(e.motor === motor && e.baileys === version));
    m.entradas.push({
      motor, baileys: version, publicada: new Date().toISOString().slice(0, 10),
      notas: opcion('notas') || '', paquetes,
    });
    // Cada publicación sube la secuencia: el motor rechaza una menor que la ya vista (replay).
    m.secuencia = (Number.isSafeInteger(m.secuencia) ? m.secuencia : 0) + 1;
    fs.writeFileSync(MANIFIESTO, `${JSON.stringify(m, null, 2)}\n`);
    fs.rmSync(FIRMA, { force: true }); // la firma anterior ya no corresponde
    console.log(`Agregada Baileys ${version} para el motor ${motor}: ${paquetes.length} paquetes. Falta firmar.`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function firmar() {
  // PEM, o DER pkcs8 en base64 de una línea (así se guarda en el llavero).
  const texto = fs.readFileSync(0, 'utf8').trim();
  const clave = texto.includes('BEGIN')
    ? crypto.createPrivateKey(texto)
    : crypto.createPrivateKey({ key: Buffer.from(texto, 'base64'), format: 'der', type: 'pkcs8' });
  const firma = crypto.sign(null, fs.readFileSync(MANIFIESTO), clave);
  fs.writeFileSync(FIRMA, `${firma.toString('base64')}\n`);
  console.log('Firmado.');
  verificar();
}

async function verificar() {
  const { CLAVE_PUBLICA_COMPAT } = await import(path.join(RAIZ, 'motor', 'src', 'baileys.mjs'));
  const firma = Buffer.from(fs.readFileSync(FIRMA, 'utf8').trim(), 'base64');
  const ok = crypto.verify(null, fs.readFileSync(MANIFIESTO), crypto.createPublicKey(CLAVE_PUBLICA_COMPAT), firma);
  if (!ok) { console.error('La firma NO corresponde a la clave pública del motor.'); process.exit(1); }
  console.log('Firma válida para la clave pública del motor.');
}

const ordenes = { agregar: () => agregar(args[0]), firmar, verificar };
if (!ordenes[orden]) {
  console.error('uso: compatibilidad.mjs agregar <versión> [--motor X.Y] [--notas "…"] | firmar < clave.pem | verificar');
  process.exit(2);
}
await ordenes[orden]();
