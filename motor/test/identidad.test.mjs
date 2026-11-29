import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import * as d from '../src/datos.mjs';
import { iniciarApi } from '../src/api.mjs';

const ejecutar = promisify(execFile);
const bin = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'btochasqui.mjs');

function puertoLibre() {
  return new Promise((ok, mal) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
    s.on('error', mal);
  });
}

async function homeConPuerto() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-id-'));
  d.prepararHome(home);
  const puerto = await puertoLibre();
  d.guardarConfig({ puerto }, home);
  return { home, puerto };
}

const pedir = (puerto, ruta, token) => fetch(`http://127.0.0.1:${puerto}${ruta}`,
  token ? { headers: { Authorization: `Bearer ${token}` } } : {});

test('identidad: sin token, prueba HMAC correcta y reto validado', async () => {
  const { home, puerto } = await homeConPuerto();
  const api = await iniciarApi({ home });
  try {
    const reto = crypto.randomBytes(16).toString('hex');
    const r = await pedir(puerto, `/api/identidad?reto=${reto}`);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).prueba, d.pruebaIdentidad(reto, home));
    assert.equal((await pedir(puerto, '/api/identidad?reto=xyz')).status, 400);
    assert.equal((await pedir(puerto, '/api/estado')).status, 401, 'el resto sigue exigiendo token');
  } finally { await api.cerrar(); }
});

test('adjunto del trabajo: la copia exacta, solo con token de panel', async () => {
  const { home, puerto } = await homeConPuerto();
  const original = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-adj-')), 'foto.png');
  fs.writeFileSync(original, 'contenido aprobado');
  const { id } = d.crearTrabajo({ to: '593991234567', media: original }, { home });
  fs.writeFileSync(original, 'cambiado');
  const { id: soloTexto } = d.crearTrabajo({ to: '593991234567', text: 'hola' }, { home });
  const api = await iniciarApi({ home });
  try {
    const panel = d.leerToken('panel', home), agente = d.leerToken('agente', home);
    const r = await pedir(puerto, `/api/bandeja/${id}/adjunto`, panel);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), 'contenido aprobado');
    assert.match(r.headers.get('content-type'), /image\/png/);
    assert.equal((await pedir(puerto, `/api/bandeja/${id}/adjunto`, agente)).status, 403);
    assert.equal((await pedir(puerto, `/api/bandeja/${soloTexto}/adjunto`, panel)).status, 404);
    assert.equal((await pedir(puerto, '/api/bandeja/..%2F..%2Fx/adjunto', panel)).status, 400);
  } finally { await api.cerrar(); }
});

test('panel --url: no entrega el token a otro programa en el puerto', async () => {
  const { home, puerto } = await homeConPuerto();
  // Servicio «vivo» según el candado (pid de este proceso de prueba).
  fs.writeFileSync(d.rutas(home).lock, JSON.stringify({ pid: process.pid, ts: new Date().toISOString() }));
  const token = d.leerToken('panel', home);
  const intruso = http.createServer((req, res) => { res.end(JSON.stringify({ prueba: '00'.repeat(32) })); });
  await new Promise(ok => intruso.listen(puerto, '127.0.0.1', ok));
  try {
    await assert.rejects(
      ejecutar(process.execPath, [bin, 'panel', '--url'], { env: { ...process.env, BTOCHASQUI_HOME: home }, timeout: 15000 }),
      e => /servicio_no_verificado/.test(e.stderr + e.stdout) && !(e.stdout + e.stderr).includes(token),
    );
  } finally { await new Promise(ok => intruso.close(ok)); }

  const api = await iniciarApi({ home });
  try {
    const { stdout } = await ejecutar(process.execPath, [bin, 'panel', '--url'],
      { env: { ...process.env, BTOCHASQUI_HOME: home }, timeout: 15000 });
    assert.ok(!stdout.includes(token), 'el token maestro no sale por la salida estándar');
    const m = new RegExp(`^http://127\\.0\\.0\\.1:${puerto}/#codigo=([0-9a-f]{48})$`).exec(stdout.trim());
    assert.ok(m, `URL con código de un solo uso: ${stdout.trim()}`);
    const canje = c => fetch(`http://127.0.0.1:${puerto}/api/sesion`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigo: c }) });
    const primero = await canje(m[1]);
    assert.equal(primero.status, 200);
    const { sesion } = await primero.json();
    assert.notEqual(sesion, token);
    assert.equal((await canje(m[1])).status, 401, 'el código sirve una sola vez');
    assert.equal((await pedir(puerto, '/api/config', sesion)).status, 200, 'la sesión tiene rol de panel');
    assert.equal((await canje('f'.repeat(48))).status, 401);
    // Rotar el token del panel invalida las sesiones nacidas del anterior.
    fs.writeFileSync(d.rutas(home).credenciales.panel, crypto.randomBytes(32).toString('hex'));
    assert.equal((await pedir(puerto, '/api/config', sesion)).status, 401, 'sesión inválida tras rotar el token');
  } finally { await api.cerrar(); }
});

test('transcribir por API: solo media/, nunca una ruta cualquiera', async () => {
  const { home, puerto } = await homeConPuerto();
  d.guardarConfig({ transcripcion: { activa: true, comando: `"${process.execPath}" -e "process.stdout.write('leido')" {archivo}` } }, home);
  const fuera = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-tr-')), 'secreto.txt');
  fs.writeFileSync(fuera, 'x');
  const api = await iniciarApi({ home });
  try {
    const r = await fetch(`http://127.0.0.1:${puerto}/api/transcribir`, { method: 'POST',
      headers: { Authorization: `Bearer ${d.leerToken('agente', home)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ media: fuera }) });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error, 'archivo_invalido');
    const inexistente = await fetch(`http://127.0.0.1:${puerto}/api/transcribir`, { method: 'POST',
      headers: { Authorization: `Bearer ${d.leerToken('agente', home)}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ media: '/no/existe/nada.ogg' }) });
    assert.equal(inexistente.status, 400, 'fuera de media/ no revela si existe');
  } finally { await api.cerrar(); }
});
