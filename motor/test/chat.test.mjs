import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import * as d from '../src/datos.mjs';
import { iniciarApi } from '../src/api.mjs';
import { main } from '../src/cli.mjs';
import { agregar as agregarContacto } from '../src/contactos.mjs';

const ejecutar = promisify(execFile);
const motor = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(motor, 'bin', 'btochasqui.mjs');
const NUM = '593991234567';
const OTRO = '593987654321';

before(() => {
  process.env.BTOCHASQUI_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-chat-env-'));
});

function puertoLibre() {
  return new Promise((ok, falla) => {
    const s = net.createServer();
    s.once('error', falla);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

async function abrir(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-chat-'));
  d.prepararHome(home);
  let api;
  for (let intento = 0; !api; intento++) {
    d.guardarConfig({ puerto: await puertoLibre() }, home);
    try { api = await iniciarApi({ home }); }
    catch (e) { if (e.code !== 'EADDRINUSE' || intento >= 3) throw e; }
  }
  t.after(() => api.cerrar());
  const base = `http://127.0.0.1:${api.puerto}`;
  const bearer = tipo => ({ Authorization: `Bearer ${d.leerToken(tipo, home)}` });
  const pedir = async (metodo, camino, { tipo = 'panel', cuerpo, cabeceras = {} } = {}) => {
    const esBinario = cuerpo instanceof Uint8Array;
    const headers = {
      ...(tipo ? bearer(tipo) : {}),
      ...(cuerpo === undefined ? {} : esBinario
        ? { 'Content-Type': 'application/octet-stream' }
        : { 'Content-Type': 'application/json' }),
      ...cabeceras,
    };
    const r = await fetch(base + camino, {
      method: metodo,
      headers,
      body: cuerpo === undefined ? undefined : (esBinario || typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)),
    });
    const texto = await r.text();
    let datos = texto;
    try { datos = JSON.parse(texto); } catch {}
    return { estado: r.status, cabeceras: r.headers, datos, texto };
  };
  return { home, rutas: d.rutas(home), api, base, pedir, bearer };
}

function subirChunked(base, camino, cabeceras, trozos) {
  const { hostname, port } = new URL(base);
  return new Promise((ok, falla) => {
    const req = http.request({ hostname, port, method: 'POST', path: camino, headers: cabeceras }, res => {
      let texto = '';
      res.setEncoding('utf8');
      res.on('data', c => { texto += c; });
      res.on('end', () => {
        let datos = texto;
        try { datos = JSON.parse(texto); } catch {}
        ok({ estado: res.statusCode, datos, texto });
      });
    });
    req.on('error', e => {
      // Si el servidor cortó la conexión tras responder, se ignora el EPIPE tardío.
      if (!['EPIPE', 'ECONNRESET'].includes(e.code)) falla(e);
    });
    // El servidor responde al ver las cabeceras, sin leer el cuerpo: si se escribe antes
    // de leer esa respuesta, el corte de la conexión puede llevársela y la prueba se cuelga.
    req.flushHeaders();
    req.once('response', () => req.destroyed || req.end());
    setTimeout(() => {
      for (const trozo of trozos) {
        if (req.destroyed || req.writableEnded) break;
        req.write(trozo);
      }
      if (!req.destroyed && !req.writableEnded) req.end();
    }, 500);
  });
}

function crearTtySimulada() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  stdin.isTTY = true;
  stdout.isTTY = true;
  let salida = '';
  let errores = '';
  stdout.on('data', d => { salida += d.toString('utf8'); });
  stderr.on('data', d => { errores += d.toString('utf8'); });
  return {
    stdin,
    stdout,
    stderr,
    salida: () => salida,
    errores: () => errores,
  };
}

async function esperarCondicion(fn, topeMs = 3000) {
  const fin = Date.now() + topeMs;
  while (Date.now() < fin) {
    if (fn()) return;
    await new Promise(r => setTimeout(r, 20));
  }
  assert.ok(fn(), 'condición no alcanzada a tiempo');
}

// ---- CA-01 ------------------------------------------------------------------
test('CA-01: config chat.envioDirecto por defecto true, editable y validada', async t => {
  const { home, pedir } = await abrir(t);
  assert.deepEqual(d.leerConfig(home).chat, { envioDirecto: true });

  const leida = await pedir('GET', '/api/config');
  assert.equal(leida.estado, 200);
  assert.deepEqual(leida.datos.chat, { envioDirecto: true });

  const cambiada = await pedir('PUT', '/api/config', { cuerpo: { chat: { envioDirecto: false } } });
  assert.equal(cambiada.estado, 200);
  assert.deepEqual(cambiada.datos.chat, { envioDirecto: false });
  assert.equal(d.leerConfig(home).chat.envioDirecto, false);

  const mala = await pedir('PUT', '/api/config', { cuerpo: { chat: { envioDirecto: 'si' } } });
  assert.equal(mala.estado, 400);
  assert.match(mala.datos.error, /config_invalida: chat/);

  const extra = await pedir('PUT', '/api/config', { cuerpo: { chat: { otra: true } } });
  assert.equal(extra.estado, 400);

  const agente = await pedir('PUT', '/api/config', { tipo: 'agente', cuerpo: { chat: { envioDirecto: true } } });
  assert.equal(agente.estado, 403);
});

test('CA-01: POST /api/chat/enviar texto JSON va a salida directa, a pendientes si envioDirecto=false y rechaza agente', async t => {
  const { rutas, pedir } = await abrir(t);

  const agente = await pedir('POST', '/api/chat/enviar', { tipo: 'agente', cuerpo: { to: NUM, text: 'no' } });
  assert.equal(agente.estado, 403);
  assert.deepEqual(agente.datos, { error: 'requiere_token_panel' });

  const sinToken = await pedir('POST', '/api/chat/enviar', { tipo: null, cuerpo: { to: NUM, text: 'no' } });
  assert.equal(sinToken.estado, 401);

  const ok = await pedir('POST', '/api/chat/enviar', { cuerpo: { to: `+${NUM}`, text: 'hola humano' } });
  assert.equal(ok.estado, 200);
  assert.deepEqual(Object.keys(ok.datos).sort(), ['estado', 'id']);
  assert.equal(ok.datos.estado, 'en_cola');
  const enSalida = path.join(rutas.bandeja.salida, `${ok.datos.id}.json`);
  assert.ok(fs.existsSync(enSalida), 'debe quedar en bandeja/salida');
  const trabajo = JSON.parse(fs.readFileSync(enSalida, 'utf8'));
  assert.equal(trabajo.origen, 'panel-chat');
  assert.equal(trabajo.to, NUM);
  assert.equal(trabajo.text, 'hola humano');
  assert.equal(fs.readdirSync(rutas.bandeja.pendientes).length, 0);

  // El JSON del panel nunca lee rutas de disco.
  const disco = await pedir('POST', '/api/chat/enviar', { cuerpo: { to: NUM, media: '/etc/hosts', text: 'x' } });
  assert.equal(disco.estado, 400);

  // Con envioDirecto: false pasa a pendientes.
  await pedir('PUT', '/api/config', { cuerpo: { chat: { envioDirecto: false } } });
  const pend = await pedir('POST', '/api/chat/enviar', { cuerpo: { to: NUM, text: 'espera' } });
  assert.equal(pend.estado, 200);
  assert.equal(pend.datos.estado, 'pendiente');
  assert.ok(fs.existsSync(path.join(rutas.bandeja.pendientes, `${pend.datos.id}.json`)));
});

test('CA-01: POST /api/chat/enviar binario crea archivo exacto 0600 y nota de voz con ptt', async t => {
  const { home, rutas, pedir } = await abrir(t);
  const bytesFoto = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0x42, 0x74]);

  const rFoto = await pedir(
    'POST',
    `/api/chat/enviar?to=${NUM}&tipo=archivo&nombre=${encodeURIComponent('Foto Final.PNG')}&texto=${encodeURIComponent('mira esto')}`,
    { cuerpo: bytesFoto },
  );
  assert.equal(rFoto.estado, 200);
  assert.equal(rFoto.datos.estado, 'en_cola');
  const tFoto = JSON.parse(fs.readFileSync(path.join(rutas.bandeja.salida, `${rFoto.datos.id}.json`), 'utf8'));
  assert.equal(tFoto.origen, 'panel-chat');
  assert.equal(tFoto.text, 'mira esto');
  assert.equal(tFoto.fileName, 'Foto Final.PNG');
  assert.equal(tFoto.media, path.join(rutas.adjuntos, `${rFoto.datos.id}.png`));
  assert.deepEqual(fs.readFileSync(tFoto.media), bytesFoto, 'los bytes deben ser idénticos');
  if (process.platform !== 'win32') assert.equal(fs.statSync(tFoto.media).mode & 0o777, 0o600);
  // El servicio revalida el trabajo al despacharlo.
  assert.equal(d.validarTrabajo(tFoto, home, { idTrabajo: tFoto.id }).media, fs.realpathSync.native(tFoto.media));

  // Nota de voz: audio + ptt: true + segundos.
  const bytesVoz = Buffer.from('OggS-datos-inventados-de-voz');
  const rVoz = await pedir(
    'POST',
    `/api/chat/enviar?to=${NUM}&tipo=voz&nombre=nota.ogg&segundos=7`,
    { cuerpo: bytesVoz },
  );
  assert.equal(rVoz.estado, 200);
  assert.equal(rVoz.datos.estado, 'en_cola');
  const tVoz = JSON.parse(fs.readFileSync(path.join(rutas.bandeja.salida, `${rVoz.datos.id}.json`), 'utf8'));
  assert.equal(tVoz.audio, path.join(rutas.adjuntos, `${rVoz.datos.id}.ogg`));
  assert.equal(tVoz.ptt, true);
  assert.equal(tVoz.seconds, 7);
  assert.deepEqual(fs.readFileSync(tVoz.audio), bytesVoz);
  if (process.platform !== 'win32') assert.equal(fs.statSync(tVoz.audio).mode & 0o777, 0o600);

  // Con envioDirecto: false, el binario va a pendientes.
  await pedir('PUT', '/api/config', { cuerpo: { chat: { envioDirecto: false } } });
  const rPend = await pedir(
    'POST',
    `/api/chat/enviar?to=${NUM}&tipo=archivo&nombre=doc.pdf`,
    { cuerpo: Buffer.from('%PDF-1.4\n') },
  );
  assert.equal(rPend.estado, 200);
  assert.equal(rPend.datos.estado, 'pendiente');
  assert.ok(fs.existsSync(path.join(rutas.bandeja.pendientes, `${rPend.datos.id}.json`)));
});

test('CA-01: ruta binaria rechaza agente 403, exceso 413, to inválido 400 y cupo sin dejar archivos', async t => {
  const { home, rutas, base, pedir, bearer } = await abrir(t);
  d.guardarConfig({ maxAdjuntoMB: 1, maxPendientes: 2 }, home);

  const ag = await pedir('POST', `/api/chat/enviar?to=${NUM}&tipo=archivo&nombre=a.txt`, {
    tipo: 'agente',
    cuerpo: Buffer.from('hola'),
  });
  assert.equal(ag.estado, 403);
  assert.equal(fs.readdirSync(rutas.adjuntos).length, 0);

  // Exceso con Content-Length.
  const grande = Buffer.alloc(1024 * 1024 + 1, 0x61);
  const r413 = await pedir('POST', `/api/chat/enviar?to=${NUM}&tipo=archivo&nombre=grande.bin`, {
    cuerpo: grande,
  });
  assert.equal(r413.estado, 413);
  assert.deepEqual(r413.datos, { error: 'adjunto_demasiado_grande' });
  assert.equal(fs.readdirSync(rutas.adjuntos).length, 0, '413 no debe dejar archivo');

  // Sin Content-Length (Transfer-Encoding: chunked): se rechaza sin leer, 411.
  const trozo = Buffer.alloc(512 * 1024, 0x62);
  const rChunk = await subirChunked(
    base,
    `/api/chat/enviar?to=${NUM}&tipo=archivo&nombre=chunked.bin`,
    { ...bearer('panel'), 'Content-Type': 'application/octet-stream', 'Transfer-Encoding': 'chunked' },
    [trozo, trozo, Buffer.from('x')],
  );
  assert.equal(rChunk.estado, 411);
  assert.deepEqual(rChunk.datos, { error: 'falta_content_length' });
  assert.equal(fs.readdirSync(rutas.adjuntos).length, 0, '411 chunked no debe dejar archivo');

  // to inválido → 400 sin archivo.
  for (const malo of ['12', 'abc', '']) {
    const r = await pedir('POST', `/api/chat/enviar?to=${encodeURIComponent(malo)}&tipo=archivo&nombre=a.txt`, {
      cuerpo: Buffer.from('contenido'),
    });
    assert.equal(r.estado, 400, `to=${malo}`);
    assert.match(r.datos.error, /^trabajo_invalido: to/);
  }
  assert.equal(fs.readdirSync(rutas.adjuntos).length, 0);

  // Archivo vacío y tipo inválido → 400 sin archivo.
  const vacio = await pedir('POST', `/api/chat/enviar?to=${NUM}&tipo=archivo&nombre=vacio.txt`, {
    cuerpo: Buffer.alloc(0),
  });
  assert.equal(vacio.estado, 400);
  const tipoMalo = await pedir('POST', `/api/chat/enviar?to=${NUM}&tipo=raro&nombre=a.txt`, {
    cuerpo: Buffer.from('x'),
  });
  assert.equal(tipoMalo.estado, 400);
  assert.equal(fs.readdirSync(rutas.adjuntos).length, 0);

  // Nombre con traversal queda confinado a bandeja/adjuntos/<id><ext>.
  const trav = await pedir('POST', `/api/chat/enviar?to=${NUM}&tipo=archivo&nombre=${encodeURIComponent('../../etc/passwd')}`, {
    cuerpo: Buffer.from('seguro'),
  });
  assert.equal(trav.estado, 200);
  const tTrav = JSON.parse(fs.readFileSync(path.join(rutas.bandeja.salida, `${trav.datos.id}.json`), 'utf8'));
  assert.equal(path.dirname(tTrav.media), rutas.adjuntos);
  assert.equal(path.basename(tTrav.media), `${trav.datos.id}.bin`);

  // Cupo maxPendientes=2: ya hay 1 en salida, el 2.º entra y el 3.º se rechaza sin dejar archivo.
  const segundo = await pedir('POST', `/api/chat/enviar?to=${NUM}&tipo=archivo&nombre=b.txt`, {
    cuerpo: Buffer.from('dos'),
  });
  assert.equal(segundo.estado, 200);
  const antes = fs.readdirSync(rutas.adjuntos).length;
  const tercero = await pedir('POST', `/api/chat/enviar?to=${NUM}&tipo=archivo&nombre=c.txt`, {
    cuerpo: Buffer.from('tres'),
  });
  assert.equal(tercero.estado, 400);
  assert.match(tercero.datos.error, /demasiados_pendientes/);
  assert.equal(fs.readdirSync(rutas.adjuntos).length, antes, 'cupo excedido no debe dejar adjunto');
});

test('CA-01: cargas binarias sin terminar tienen cupo (429)', async t => {
  const { home, rutas, base, pedir, api } = await abrir(t);
  const token = d.leerToken('panel', home);
  const abiertas = [];
  const abrirCarga = () => new Promise(ok => {
    const req = http.request(`${base}/api/chat/enviar?to=${NUM}&tipo=archivo&nombre=lenta.bin`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', 'Content-Length': 1000 },
    });
    req.on('error', () => {});
    req.write(Buffer.alloc(10));
    abiertas.push(req);
    setTimeout(ok, 150);
  });
  t.after(() => { for (const req of abiertas) req.destroy(); });
  await abrirCarga();
  await abrirCarga();
  const tercera = await pedir('POST', `/api/chat/enviar?to=${NUM}&tipo=archivo&nombre=c.bin`, { cuerpo: Buffer.from('hola') });
  assert.equal(tercera.estado, 429);
  assert.deepEqual(tercera.datos, { error: 'demasiadas_cargas' });
  for (const req of abiertas) req.destroy();
  await new Promise(r => setTimeout(r, 150));
  const despues = await pedir('POST', `/api/chat/enviar?to=${NUM}&tipo=archivo&nombre=d.bin`, { cuerpo: Buffer.from('hola') });
  assert.equal(despues.estado, 200, 'las cargas cortadas liberan el cupo');
  assert.equal(fs.readdirSync(rutas.adjuntos).length, 1);
});

test('CA-01/RF-04: GET /api/chat/envios devuelve los trabajos de ese número con su estado, resultado y error', async t => {
  const { home, rutas, pedir } = await abrir(t);

  assert.equal((await pedir('GET', `/api/chat/envios?to=${NUM}`, { tipo: 'agente' })).estado, 403);
  assert.equal((await pedir('GET', '/api/chat/envios?to=abc')).estado, 400);

  const poner = (carpeta, id, datos, resultado) => {
    fs.writeFileSync(path.join(rutas.bandeja[carpeta], `${id}.json`), JSON.stringify({
      id, creado: `2026-11-28T10:00:0${id.slice(-1)}.000Z`, origen: 'panel-chat', ...datos,
    }));
    if (resultado) {
      fs.writeFileSync(path.join(rutas.bandeja[carpeta], `${id}.resultado.json`), JSON.stringify(resultado));
    }
  };
  poner('enviados', '20261128-100001-000001', { to: NUM, text: 'uno' }, {
    success: true, to: `${NUM}@s.whatsapp.net`, message_id: 'WA-1', ts: '2026-11-28T10:00:02.000Z', estado: 3,
  });
  poner('enviados', '20261128-100002-000002', { to: NUM, audio: path.join(rutas.adjuntos, '20261128-100002-000002.webm'), ptt: true, fileName: 'voz.webm' }, {
    success: false, to: `${NUM}@s.whatsapp.net`, error: 'audio_no_convertido', ts: '2026-11-28T10:00:03.000Z',
  });
  poner('rechazados', '20261128-100003-000003', { to: NUM, text: 'tres' });
  poner('salida', '20261128-100004-000004', { to: NUM, text: 'cuatro' });
  poner('pendientes', '20261128-100005-000005', { to: NUM, text: 'cinco' });
  poner('salida', '20261128-100006-000006', { to: OTRO, text: 'de otro' });

  const r = await pedir('GET', `/api/chat/envios?to=${NUM}`);
  assert.equal(r.estado, 200);
  assert.deepEqual(r.datos.map(x => [x.id, x.estado]), [
    ['20261128-100001-000001', 'enviado'],
    ['20261128-100002-000002', 'error'],
    ['20261128-100003-000003', 'rechazado'],
    ['20261128-100004-000004', 'en_cola'],
    ['20261128-100005-000005', 'pendiente'],
  ]);
  assert.equal(r.datos[0].estadoEntrega, 3);
  assert.equal(r.datos[0].messageId, 'WA-1');
  assert.equal(r.datos[1].tipo, 'voz');
  assert.equal(r.datos[1].error, 'audio_no_convertido');
  assert.equal(r.datos[1].resultado.error, 'audio_no_convertido');
  assert.equal(r.datos[1].audio, undefined, 'no expone rutas internas del disco');
});

// ---- CA-02 ------------------------------------------------------------------
test('CA-02: GET /api/chats marca enviable y numero para individual, @lid mapeado, @lid sin mapa y grupo', async t => {
  const { rutas, pedir } = await abrir(t);
  fs.mkdirSync(rutas.sesion, { recursive: true });
  fs.writeFileSync(path.join(rutas.sesion, 'lid-mapping-999888777666555_reverse.json'), JSON.stringify(OTRO));

  const ts = m => new Date(Date.UTC(2026, 10, 28, 12, 0, m)).toISOString();
  const linea = (_id, m, chat, mas = {}) => JSON.stringify({
    _id, ts: ts(m), chat, from: '0', fromMe: false, type: 'conversation', text: 'hola', ...mas,
  });
  fs.writeFileSync(rutas.mensajes, [
    linea('m1', 1, '120363000000001@g.us', { chatNombre: 'Equipo' }),
    linea('m2', 2, '111222333444555@lid', { pushName: 'Sin Mapa' }),
    linea('m3', 3, '999888777666555@lid', { pushName: 'Con Mapa' }),
    linea('m4', 4, `${NUM}@s.whatsapp.net`, { chatNombre: 'Ana', from: NUM }),
  ].join('\n') + '\n');

  const r = await pedir('GET', '/api/chats');
  assert.equal(r.estado, 200);
  const porChat = Object.fromEntries(r.datos.map(c => [c.chat, { numero: c.numero, enviable: c.enviable }]));
  assert.deepEqual(porChat, {
    [`${NUM}@s.whatsapp.net`]: { numero: NUM, enviable: true },
    '999888777666555@lid': { numero: OTRO, enviable: true },
    '111222333444555@lid': { numero: null, enviable: false },
    '120363000000001@g.us': { numero: null, enviable: false },
  });
});

// ---- CA-03 ------------------------------------------------------------------
test('CA-03: btochasqui chat sin TTY sale con código 2 y chat_requiere_terminal', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-cli-chat-notty-'));
  await assert.rejects(
    ejecutar(process.execPath, [bin, 'chat'], {
      cwd: motor,
      env: { ...process.env, BTOCHASQUI_HOME: home },
      timeout: 15000,
    }),
    error => error.code === 2 && /chat_requiere_terminal/.test(error.stderr),
  );
});

test('CA-03: btochasqui chat con TTY simulada envía texto, /archivo y /voz a salida y muestra entrantes saneados', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-cli-chat-tty-'));
  const r = d.prepararHome(home);
  const chatJid = `${NUM}@s.whatsapp.net`;
  fs.writeFileSync(r.mensajes, JSON.stringify({
    _id: 'h1',
    ts: '2026-11-28T11:00:00.000Z',
    chat: chatJid,
    from: NUM,
    pushName: 'Ana',
    fromMe: false,
    type: 'conversation',
    text: 'previo\u001b[31mrojo',
  }) + '\n');

  const dirTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-cli-adj-'));
  const doc = path.join(dirTmp, 'informe.txt');
  fs.writeFileSync(doc, 'contenido del informe');
  const audio = path.join(dirTmp, 'nota.ogg');
  fs.writeFileSync(audio, 'OggS-audio');

  const tty = crearTtySimulada();
  const promesa = main(['chat', NUM], {
    home,
    stdin: tty.stdin,
    stdout: tty.stdout,
    stderr: tty.stderr,
    sondeoMs: 30,
  });

  await esperarCondicion(() => tty.salida().includes('previo\\u001b[31mrojo'));
  assert.match(tty.salida(), /servicio no está activo/i, 'avisa si el servicio no está vivo');

  // 1. Texto directo a salida.
  tty.stdin.write('hola desde consola\n');
  await esperarCondicion(() => fs.readdirSync(r.bandeja.salida).filter(f => f.endsWith('.json')).length === 1);

  // 2. /archivo con pie y validación (un archivo prohibido dentro de home se rechaza sin tumbar el chat).
  tty.stdin.write(`/archivo ${r.credenciales.panel}\n`);
  await esperarCondicion(() => tty.errores().includes('media/'));
  tty.stdin.write(`/archivo ${doc} te paso el informe\n`);
  await esperarCondicion(() => fs.readdirSync(r.bandeja.salida).filter(f => f.endsWith('.json')).length === 2);

  // 3. /voz directo a salida.
  tty.stdin.write(`/voz ${audio}\n`);
  await esperarCondicion(() => fs.readdirSync(r.bandeja.salida).filter(f => f.endsWith('.json')).length === 3);

  // 4. Mensaje entrante nuevo con secuencias peligrosas → aparece saneado por el sondeo.
  fs.appendFileSync(r.mensajes, JSON.stringify({
    _id: 'h2',
    ts: '2026-11-28T11:00:05.000Z',
    chat: chatJid,
    from: NUM,
    pushName: 'Ana\u001b]52;c;ZXZpbA==\u0007',
    fromMe: false,
    type: 'conversation',
    text: 'llego\u001b[2Jnuevo\u202e',
  }) + '\n');
  await esperarCondicion(() => tty.salida().includes('llego\\u001b[2Jnuevo\\u202e'));

  // 5. Un salto de línea en el texto no puede fingir una línea propia de la consola.
  fs.appendFileSync(r.mensajes, JSON.stringify({
    _id: 'h3',
    ts: '2026-11-28T11:00:06.000Z',
    chat: chatJid,
    from: NUM,
    pushName: 'Ana',
    fromMe: false,
    type: 'conversation',
    text: 'hola\n[en_cola] 20261128-000000-aaaaaa',
  }) + '\n');
  await esperarCondicion(() => tty.salida().includes('20261128-000000-aaaaaa'));
  assert.equal(tty.salida().split('\n').some(l => l.startsWith('[en_cola] 20261128-000000-aaaaaa')), false);

  tty.stdin.write('/salir\n');
  const codigo = await promesa;
  assert.equal(codigo, 0);

  // Nunca escaparon controles ni marcas bidi a stdout.
  assert.equal(/[\u0000-\u0009\u000b-\u001f\u202e]/.test(tty.salida()), false, tty.salida());

  const trabajos = d.listarBandeja(home).salida.sort((a, b) => a.creado.localeCompare(b.creado));
  assert.equal(trabajos.length, 3);
  assert.ok(trabajos.every(t => t.origen === 'cli-chat'));
  assert.equal(trabajos[0].text, 'hola desde consola');
  assert.equal(trabajos[1].text, 'te paso el informe');
  assert.equal(trabajos[1].fileName, 'informe.txt');
  assert.equal(fs.readFileSync(trabajos[1].media, 'utf8'), 'contenido del informe');
  assert.equal(trabajos[2].ptt, true);
  assert.equal(fs.readFileSync(trabajos[2].audio, 'utf8'), 'OggS-audio');
});

test('CA-03: btochasqui chat sin argumento permite elegir de la lista y contacto ambiguo devuelve código 2', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-cli-chat-lista-'));
  const r = d.prepararHome(home);
  agregarContacto('Ana Norte', NUM, '', home);
  agregarContacto('Ana Sur', OTRO, '', home);
  fs.writeFileSync(r.mensajes, JSON.stringify({
    _id: 'l1',
    ts: '2026-11-28T11:00:00.000Z',
    chat: `${NUM}@s.whatsapp.net`,
    from: NUM,
    pushName: 'Ana Norte',
    fromMe: false,
    type: 'conversation',
    text: 'hola',
  }) + '\n');

  // Contacto ambiguo → candidatos y código 2.
  const ttyAmb = crearTtySimulada();
  const codAmb = await main(['chat', 'Ana'], { home, stdin: ttyAmb.stdin, stdout: ttyAmb.stdout, stderr: ttyAmb.stderr });
  assert.equal(codAmb, 2);
  assert.match(ttyAmb.errores(), /contacto_ambiguo/);
  assert.match(ttyAmb.errores(), /Ana Norte/);
  assert.match(ttyAmb.errores(), /Ana Sur/);

  // Sin argumento → lista numerada, elige 1, envía texto y sale.
  const tty = crearTtySimulada();
  tty.stdin.write('1\nsaludo elegido\n/salir\n');
  tty.stdin.end();
  const cod = await main(['chat'], { home, stdin: tty.stdin, stdout: tty.stdout, stderr: tty.stderr, sondeoMs: 50 });
  assert.equal(cod, 0);
  assert.match(tty.salida(), /1\.\s+Ana Norte/);
  const salida = d.listarBandeja(home).salida;
  assert.equal(salida.length, 1);
  assert.equal(salida[0].to, NUM);
  assert.equal(salida[0].text, 'saludo elegido');
  assert.equal(salida[0].origen, 'cli-chat');
});

test('CA-06: versión igual a package.json y ayuda incluye chat', async () => {
  const { stdout: ver } = await ejecutar(process.execPath, [bin, '--version'], { cwd: motor });
  const { version } = JSON.parse(fs.readFileSync(path.join(motor, 'package.json'), 'utf8'));
  assert.equal(ver.trim(), version);
  const { stdout: ayuda } = await ejecutar(process.execPath, [bin, '--help'], { cwd: motor });
  assert.match(ayuda, /\bchat\b/);
});

test('005: btochasqui chat a un grupo respeta config.grupos.permitirEnvio', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-cli-chat-grupo-'));
  const r = d.prepararHome(home);
  const grupo = '120363000000000777@g.us';
  fs.writeFileSync(r.grupos, JSON.stringify({ [grupo]: 'Equipo CLI' }));
  fs.writeFileSync(r.mensajes, JSON.stringify({
    _id: 'g1', ts: '2026-11-29T11:00:00.000Z', chat: grupo, from: NUM,
    pushName: 'Ana', fromMe: false, type: 'conversation', text: 'hola grupo', chatNombre: 'Equipo CLI',
  }) + '\n');

  // Apagado: solo lectura.
  const ttyOff = crearTtySimulada();
  ttyOff.stdin.end('intento\n/salir\n');
  const codOff = await main(['chat', grupo], { home, stdin: ttyOff.stdin, stdout: ttyOff.stdout, stderr: ttyOff.stderr, sondeoMs: 50 });
  assert.equal(codOff, 0);
  assert.match(ttyOff.salida(), /solo lectura/i);
  assert.equal(d.listarBandeja(home).salida.length, 0);

  // Encendido: envía directo al grupo (envioDirecto=true).
  d.guardarConfig({ grupos: { permitirEnvio: true } }, home);
  const ttyOn = crearTtySimulada();
  ttyOn.stdin.end('saludo al grupo\n/salir\n');
  const codOn = await main(['chat', grupo], { home, stdin: ttyOn.stdin, stdout: ttyOn.stdout, stderr: ttyOn.stderr, sondeoMs: 50 });
  assert.equal(codOn, 0);
  const salida = d.listarBandeja(home).salida;
  assert.equal(salida.length, 1);
  assert.equal(salida[0].to, grupo);
  assert.equal(salida[0].text, 'saludo al grupo');
});
