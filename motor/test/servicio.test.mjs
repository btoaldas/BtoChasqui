import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as d from '../src/datos.mjs';
import { iniciarServicio, TIEMPOS_DEFECTO } from '../src/servicio.mjs';

// Pruebas sin red: socket falso, carpeta de datos temporal y datos inventados
// (ningún número, LID, grupo ni id de aquí es real). Nunca conApi: true.
const SERVICIO = new URL('../src/servicio.mjs', import.meta.url).href;
const ES_WINDOWS = process.platform === 'win32';
const TS = 1795900000;
const FECHA = new Date(TS * 1000).toISOString().replace(/[:.]/g, '');
const CONTACTO = '593990000001@s.whatsapp.net';
const tmpEn = prefijo => fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
const tmp = () => tmpEn('btochasqui-servicio-');
const dormir = ms => new Promise(resolver => setTimeout(resolver, ms));
const leerJson = ruta => JSON.parse(fs.readFileSync(ruta, 'utf8'));
const lineas = ruta => (fs.existsSync(ruta) ? fs.readFileSync(ruta, 'utf8') : '')
  .split('\n').filter(Boolean).map(l => JSON.parse(l));

async function esperar(cond, ms = 4000, porque = 'la condición') {
  const fin = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > fin) throw new Error(`tiempo de espera agotado esperando ${porque}`);
    await dormir(5);
  }
}

const mensaje = (id, message, campos = {}) => ({
  key: { remoteJid: CONTACTO, fromMe: false, id }, messageTimestamp: TS, pushName: 'Ana', message, ...campos,
});

function falsoSocket({ cuenta = '593990000009:7@s.whatsapp.net', respuesta } = {}) {
  const s = {
    ev: new EventEmitter(),
    user: { id: cuenta },
    enviados: [],
    consultas: [],
    gruposConsultados: [],
    cerrado: false,
    async sendMessage(jid, content) {
      s.enviados.push({ jid, content, en: Date.now() });
      return { key: { id: `3EB0ENVIO${String(s.enviados.length).padStart(4, '0')}`, remoteJid: jid, fromMe: true } };
    },
    async onWhatsApp(numero) {
      s.consultas.push(numero);
      return respuesta ? respuesta(numero) : [{ jid: `${numero}@s.whatsapp.net`, exists: true }];
    },
    async groupMetadata(jid) {
      s.gruposConsultados.push(jid);
      return { subject: 'Grupo inventado' };
    },
    end() { s.cerrado = true; },
  };
  return s;
}

// Cada socket nuevo que pide el servicio queda en `sockets`, en orden.
function fabrica(opciones = {}) {
  const sockets = [];
  return {
    sockets,
    crearSocket: async () => { const s = falsoSocket(opciones); sockets.push(s); return s; },
  };
}

// Tiempos acortados para que la prueba sea corta; la espera de reconexión real se prueba aparte.
const RAPIDO = { latidoMs: 40, bandejaMs: 30, vinculadoMs: 150, esperaBaseMs: 30, esperaMaximaMs: 120 };
const iniciar = (home, extra = {}) => iniciarServicio({ home, conApi: false, tiempos: RAPIDO, ...extra });
const abrir = sock => {
  sock.ev.emit('connection.update', { connection: 'connecting', receivedPendingNotifications: false, qr: undefined });
  sock.ev.emit('connection.update', { connection: 'open' });
};
const cerrar = (sock, codigo) => sock.ev.emit('connection.update', {
  connection: 'close', lastDisconnect: { error: { output: { statusCode: codigo } } },
});
// Trabajo aprobado: nace en pendientes/ (configuración de fábrica) y una persona lo pasa a salida/.
const aprobado = (home, datos) => {
  const { id } = d.crearTrabajo(datos, { home });
  return d.moverTrabajo(id, 'pendientes', 'salida', home) && id;
};
const resultado = (home, id) => leerJson(path.join(d.rutas(home).bandeja.enviados, `${id}.resultado.json`));
const eventos = (home, evento) => lineas(d.rutas(home).registro).filter(x => x.evento === evento);

// ffmpeg y ffprobe de mentira para la prueba de voz. El ffmpeg falso deja su marca en la
// ruta de salida (su último argumento); si falla, termina mal sin producir nada.
function herramientasFalsas({ ffmpeg = 'convierte', ffprobe = true } = {}) {
  const bin = path.join(tmpEn('btochasqui-bin-'), 'bin');
  fs.mkdirSync(bin);
  const guiones = {};
  if (ffmpeg) {
    guiones.ffmpeg = ffmpeg === 'convierte'
      ? '#!/bin/sh\nfor ultimo; do :; done\nprintf "OGG-CONVERTIDO" > "$ultimo"\n'
      : '#!/bin/sh\necho "códec inventado no disponible" >&2\nexit 1\n';
  }
  if (ffprobe) guiones.ffprobe = '#!/bin/sh\nprintf "12.4\\n"\n';
  for (const [nombre, texto] of Object.entries(guiones)) {
    fs.writeFileSync(path.join(bin, nombre), texto);
    fs.chmodSync(path.join(bin, nombre), 0o755);
  }
  return bin;
}
// Corre `fn` con un PATH que solo contiene `bin`: las herramientas del sistema no estorban.
async function conPath(bin, fn) {
  const previo = process.env.PATH;
  process.env.PATH = bin;
  try { return await fn(); } finally { process.env.PATH = previo; }
}
const temporalesDeVoz = () => fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('btochasqui-voz-'));

// El modo hastaVincular no devuelve `detener`. Para que un fallo de la prueba no deje el
// proceso colgado por el latido, se hace vencer un QR en el socket vigente: el servicio
// se detiene solo y la promesa termina.
async function detenerVinculando(f, promesa) {
  const fin = Date.now() + 3000;
  for (;;) {
    if (f.sockets.at(-1)?.ev.listenerCount('connection.update') === 1) {
      f.sockets.at(-1).ev.emit('connection.update', { qr: '2@cierre-de-prueba' });
      cerrar(f.sockets.at(-1), 408);
    }
    const termino = await Promise.race([promesa.then(() => true, () => true), dormir(50).then(() => false)]);
    if (termino) return;
    if (Date.now() > fin) throw new Error('el servicio en modo hastaVincular no se detuvo');
  }
}

const GUION_SEGUNDO_SERVICIO = `
  const { iniciarServicio } = await import(process.env.BTOCHASQUI_PRUEBA_SERVICIO);
  try {
    await iniciarServicio({ home: process.env.BTOCHASQUI_HOME, conApi: false,
      crearSocket: async () => { throw new Error('no_debia_abrir_socket'); } });
    console.log('ARRANCO');
  } catch (e) { console.log('FALLO:' + e.message); }
`;

test('los tiempos por defecto son los del contrato: latido 30 s, bandeja 2 s, espera 5 s → 60 s', () => {
  assert.deepEqual(TIEMPOS_DEFECTO, {
    latidoMs: 30000, bandejaMs: 2000, vinculadoMs: 10000, esperaBaseMs: 5000, esperaMaximaMs: 60000,
  });
});

test('QR: queda en qr.txt y el estado pasa a esperando_qr', async () => {
  const home = tmp(); const r = d.rutas(home); const f = fabrica(); const qrs = [];
  const s = await iniciar(home, { ...f, alQr: qr => qrs.push(qr) });
  try {
    assert.equal(f.sockets.length, 1);
    assert.equal(d.leerEstado(home).estado, 'conectando');
    f.sockets[0].ev.emit('connection.update', { qr: '2@abc,inventado' });
    assert.equal(fs.readFileSync(r.qr, 'utf8'), '2@abc,inventado', 'el QR se publica tal cual: un resto cambiaría el código');
    assert.equal(d.leerEstado(home).estado, 'esperando_qr');
    // el QR rota mientras nadie lo escanea: se publica el nuevo
    f.sockets[0].ev.emit('connection.update', { qr: '2@abc,segundo' });
    await esperar(() => qrs.length === 2, 4000, 'las dos llamadas a alQr');
    assert.equal(fs.readFileSync(r.qr, 'utf8'), '2@abc,segundo');
    assert.deepEqual(qrs, ['2@abc,inventado', '2@abc,segundo']);
  } finally { await s.detener(); }
});

test('si alQr falla, el servicio sigue y la falla queda en el registro', async () => {
  const home = tmp(); const f = fabrica();
  const s = await iniciar(home, { ...f, alQr: () => { throw new Error('no pude pintar el QR'); } });
  try {
    f.sockets[0].ev.emit('connection.update', { qr: '2@abc' });
    abrir(f.sockets[0]);
    assert.equal(d.leerEstado(home).estado, 'conectado');
    await esperar(() => eventos(home, 'error_al_qr').length === 1, 4000, 'el registro de la falla de alQr');
    assert.equal(eventos(home, 'error_al_qr')[0].error, 'no pude pintar el QR');
  } finally { await s.detener(); }
});

test('open: estado conectado, cuenta sin dispositivo ni dominio, qr.txt borrado', async () => {
  const home = tmp(); const r = d.rutas(home); const f = fabrica();
  const s = await iniciar(home, f);
  try {
    f.sockets[0].ev.emit('connection.update', { qr: '2@abc' });
    abrir(f.sockets[0]);
    const e = d.leerEstado(home);
    assert.equal(e.estado, 'conectado');
    assert.equal(e.cuenta, '593990000009');
    assert.ok(Number.isFinite(Date.parse(e.conectadoDesde)));
    assert.equal(e.pid, process.pid);
    assert.equal(e.sano, true);
    assert.equal(fs.existsSync(r.qr), false);
    assert.equal(d.servicioVivo(home), true);
  } finally { await s.detener(); }
});

test('mensajes: cada uno deja una línea en mensajes.jsonl y no se duplica, ni tras reiniciar', async () => {
  const home = tmp(); const r = d.rutas(home); let f = fabrica();
  let s = await iniciar(home, f);
  const primero = mensaje('3EB0BEEF0001', { conversation: 'hola' });
  try {
    f.sockets[0].ev.emit('messages.upsert', { messages: [primero], type: 'notify' });
    await esperar(() => lineas(r.mensajes).length === 1, 4000, 'la primera línea');
    // una reentrega del mismo id no añade línea; el id nuevo sí
    const segundo = mensaje('3EB0BEEF0002', { conversation: 'otra' }, { key: { remoteJid: CONTACTO, fromMe: true, id: '3EB0BEEF0002' } });
    f.sockets[0].ev.emit('messages.upsert', { messages: [primero, segundo], type: 'append' });
    await esperar(() => lineas(r.mensajes).length === 2, 4000, 'la segunda línea');
  } finally { await s.detener(); }
  // reinicio del servicio: carga los últimos ids y tampoco duplica
  f = fabrica(); s = await iniciar(home, f);
  try {
    f.sockets[0].ev.emit('messages.upsert', { messages: [primero], type: 'notify' });
    await dormir(100);
    const guardados = lineas(r.mensajes);
    assert.deepEqual(guardados.map(x => x._id), ['3EB0BEEF0001', '3EB0BEEF0002']);
    assert.deepEqual([guardados[1].fromMe, guardados[1].text], [true, 'otra']);
    assert.deepEqual(d.leerMensajes({ limite: 5 }, home).map(x => x._id), ['3EB0BEEF0001', '3EB0BEEF0002'],
      'lo que escribe el servicio lo lee datos.mjs');
  } finally { await s.detener(); }
});

test('mensajes: ignora estados, las entregas de historial y los avisos sin contenido', async () => {
  const home = tmp(); const r = d.rutas(home); const f = fabrica();
  const s = await iniciar(home, f);
  try {
    const sock = f.sockets[0];
    sock.ev.emit('messages.upsert', { messages: [
      mensaje('3EB0BEEF0010', { conversation: 'un estado' }, { key: { remoteJid: 'status@broadcast', fromMe: false, id: '3EB0BEEF0010' } }),
    ], type: 'notify' });
    sock.ev.emit('messages.upsert', { messages: [mensaje('3EB0BEEF0011', { conversation: 'del historial' })], type: 'history' });
    sock.ev.emit('messages.upsert', { messages: [{ key: { remoteJid: CONTACTO, fromMe: false, id: '3EB0BEEF0012' }, messageTimestamp: TS }], type: 'notify' });
    sock.ev.emit('messages.upsert', { messages: [mensaje('3EB0BEEF0013', { conversation: 'el que sí vale' })], type: 'notify' });
    await esperar(() => lineas(r.mensajes).length === 1, 4000, 'el mensaje que sí vale');
    await dormir(80);
    assert.deepEqual(lineas(r.mensajes).map(x => x._id), ['3EB0BEEF0013']);
  } finally { await s.detener(); }
});

test('media: se baja a media/ con el nombre de RF-05; el texto y los mensajes sin adjunto no se bajan', async () => {
  const home = tmp(); const r = d.rutas(home); const f = fabrica(); const bajados = [];
  const s = await iniciar(home, { ...f, descargarMedia: async (msg, sock) => {
    bajados.push([msg.key.id, sock === f.sockets[0]]);
    return Buffer.from(msg.key.id.endsWith('01') ? 'JPG-INVENTADO' : 'PDF-INVENTADO');
  } });
  try {
    f.sockets[0].ev.emit('messages.upsert', { messages: [
      mensaje('3EB0BEEF0001', { imageMessage: { url: 'https://mmg.example/a', mimetype: 'image/jpeg', caption: 'mira' } }),
      mensaje('3EB0BEEF0002', { messageContextInfo: {}, documentWithCaptionMessage: { message: { messageContextInfo: {}, documentMessage: {
        url: 'https://mmg.example/b', mimetype: 'application/octet-stream', fileName: 'informe.pdf', caption: 'el informe',
      } } } }),
      mensaje('3EB0BEEF0003', { conversation: 'sin adjunto' }),
    ], type: 'notify' });
    await esperar(() => lineas(r.mensajes).length === 3, 4000, 'los tres mensajes');
    const [foto, doc, texto] = lineas(r.mensajes);
    assert.equal(foto.media, path.join(r.media, `${FECHA}_593990000001_3EB0BEEF0001.jpeg`));
    assert.equal(fs.readFileSync(foto.media, 'utf8'), 'JPG-INVENTADO');
    assert.equal('mediaNombre' in foto, false, 'sin fileName en el mensaje no hay nombre original');
    assert.equal(doc.type, 'documentMessage');
    assert.equal(doc.media, path.join(r.media, `${FECHA}_593990000001_3EB0BEEF0002.pdf`));
    assert.equal(fs.readFileSync(doc.media, 'utf8'), 'PDF-INVENTADO');
    assert.deepEqual([doc.mediaNombre, doc.text], ['informe.pdf', 'el informe']);
    assert.equal('media' in texto, false);
    assert.deepEqual(bajados, [['3EB0BEEF0001', true], ['3EB0BEEF0002', true]], 'se baja por el socket abierto');
  } finally { await s.detener(); }
});

test('media: si la baja falla queda mediaError; con descargarMedia en false no se baja', async () => {
  const home = tmp(); const r = d.rutas(home); let bajados = 0;
  const descargar = async () => { bajados++; throw new Error('URL del adjunto vencida'); };
  let f = fabrica();
  let s = await iniciar(home, { ...f, descargarMedia: descargar });
  try {
    f.sockets[0].ev.emit('messages.upsert', { messages: [
      mensaje('3EB0BEEF0001', { audioMessage: { url: 'https://mmg.example/a', mimetype: 'audio/ogg; codecs=opus', seconds: 5 } }),
    ], type: 'notify' });
    await esperar(() => lineas(r.mensajes).length === 1, 4000, 'el mensaje con la baja fallida');
    const [rec] = lineas(r.mensajes);
    assert.deepEqual([rec.type, rec.mediaError, 'media' in rec], ['audioMessage', 'URL del adjunto vencida', false]);
    assert.equal(bajados, 1);
  } finally { await s.detener(); }
  d.guardarConfig({ descargarMedia: false }, home);
  f = fabrica();
  s = await iniciar(home, { ...f, descargarMedia: async () => { bajados++; return Buffer.from('x'); } });
  try {
    f.sockets[0].ev.emit('messages.upsert', { messages: [
      mensaje('3EB0BEEF0002', { imageMessage: { url: 'https://mmg.example/b', mimetype: 'image/jpeg' } }),
    ], type: 'notify' });
    await esperar(() => lineas(r.mensajes).length === 2, 4000, 'el mensaje sin baja');
    const [, rec] = lineas(r.mensajes);
    assert.deepEqual([rec.type, 'media' in rec, 'mediaError' in rec], ['imageMessage', false, false]);
    assert.equal(bajados, 1, 'apagada, ni lo intenta');
  } finally { await s.detener(); }
});

test('grupos: el nombre se pide una vez por grupo, queda en grupos.json y va en chatNombre', async () => {
  const home = tmp(); const r = d.rutas(home); const grupo = '120363000000000000@g.us';
  const enGrupo = (id, participante, texto) =>
    mensaje(id, { conversation: texto }, { key: { remoteJid: grupo, participant: participante, fromMe: false, id } });
  let f = fabrica(); let s = await iniciar(home, f);
  try {
    const sock = f.sockets[0];
    // dos entregas seguidas del mismo grupo: no se pregunta dos veces
    sock.ev.emit('messages.upsert', { messages: [enGrupo('3EB0BEEF0001', '593990000001@s.whatsapp.net', 'primero')], type: 'notify' });
    sock.ev.emit('messages.upsert', { messages: [enGrupo('3EB0BEEF0002', '593990000002@s.whatsapp.net', 'segundo')], type: 'notify' });
    sock.ev.emit('messages.upsert', { messages: [mensaje('3EB0BEEF0003', { conversation: 'privado' })], type: 'notify' });
    await esperar(() => lineas(r.mensajes).length === 3, 4000, 'los tres mensajes');
    const porId = Object.fromEntries(lineas(r.mensajes).map(x => [x._id, x]));
    assert.equal(porId['3EB0BEEF0001'].chat, grupo);
    assert.deepEqual([porId['3EB0BEEF0001'].from, porId['3EB0BEEF0001'].chatNombre], ['593990000001', 'Grupo inventado']);
    assert.deepEqual([porId['3EB0BEEF0002'].from, porId['3EB0BEEF0002'].chatNombre], ['593990000002', 'Grupo inventado']);
    assert.equal('chatNombre' in porId['3EB0BEEF0003'], false, 'un chat individual no lleva nombre de grupo');
    assert.equal(sock.gruposConsultados.length, 1);
    assert.deepEqual(leerJson(r.grupos), { [grupo]: 'Grupo inventado' });
  } finally { await s.detener(); }
  // tras reiniciar sirve la caché: no vuelve a preguntar
  f = fabrica(); s = await iniciar(home, f);
  try {
    f.sockets[0].ev.emit('messages.upsert', { messages: [enGrupo('3EB0BEEF0004', '593990000001@s.whatsapp.net', 'tercero')], type: 'notify' });
    await esperar(() => lineas(r.mensajes).length === 4, 4000, 'el cuarto mensaje');
    assert.equal(lineas(r.mensajes)[3].chatNombre, 'Grupo inventado');
    assert.equal(f.sockets[0].gruposConsultados.length, 0);
  } finally { await s.detener(); }
});

test('remitente LID: numero sale del mapa de la sesión; sin mapa no se inventa', async () => {
  const home = tmp(); const r = d.rutas(home);
  fs.mkdirSync(r.sesion);
  fs.writeFileSync(path.join(r.sesion, 'lid-mapping-12345678901234_reverse.json'), JSON.stringify('593990000005'));
  const f = fabrica();
  const s = await iniciar(home, f);
  try {
    f.sockets[0].ev.emit('messages.upsert', { messages: [
      mensaje('3EB0BEEF0001', { conversation: 'con mapa' }, { key: { remoteJid: '12345678901234@lid', fromMe: false, id: '3EB0BEEF0001' } }),
      mensaje('3EB0BEEF0002', { conversation: 'sin mapa' }, { key: { remoteJid: '12345678901235@lid', fromMe: false, id: '3EB0BEEF0002' } }),
    ], type: 'notify' });
    await esperar(() => lineas(r.mensajes).length === 2, 4000, 'los dos mensajes');
    const [conMapa, sinMapa] = lineas(r.mensajes);
    assert.deepEqual([conMapa.chat, conMapa.from, conMapa.numero], ['12345678901234@lid', '12345678901234', '593990000005']);
    assert.deepEqual([sinMapa.chat, sinMapa.from], ['12345678901235@lid', '12345678901235']);
    assert.equal('numero' in sinMapa, false);
  } finally { await s.detener(); }
});

test('bandeja: un trabajo en salida/ sale por el socket abierto y queda en enviados/ con su resultado', async () => {
  const home = tmp(); const r = d.rutas(home); const f = fabrica();
  const s = await iniciar(home, f);
  try {
    const id = aprobado(home, { to: '+593 99 000 0001', text: 'hola desde la prueba' });
    assert.equal(f.sockets[0].enviados.length, 0, 'sin conexión abierta no se envía');
    abrir(f.sockets[0]);
    await esperar(() => fs.existsSync(path.join(r.bandeja.enviados, `${id}.resultado.json`)), 4000, 'el resultado del envío');
    assert.deepEqual(f.sockets[0].enviados.map(e => [e.jid, e.content]),
      [['593990000001@s.whatsapp.net', { text: 'hola desde la prueba' }]]);
    assert.deepEqual(f.sockets[0].consultas, ['593990000001'], 'el jid se confirma con onWhatsApp');
    assert.equal(fs.existsSync(path.join(r.bandeja.salida, `${id}.json`)), false);
    assert.ok(fs.existsSync(path.join(r.bandeja.enviados, `${id}.json`)));
    const res = resultado(home, id);
    assert.deepEqual([res.success, res.to, res.message_id, res.estado], [true, '593990000001@s.whatsapp.net', '3EB0ENVIO0001', 2]);
    assert.ok(Number.isFinite(Date.parse(res.ts)));
    assert.deepEqual([eventos(home, 'envio').length, eventos(home, 'envio')[0].id], [1, id]);
  } finally { await s.detener(); }
});

test('bandeja: un trabajo en pendientes/ NO se envía, aunque la bandeja esté activa', async () => {
  const home = tmp(); const r = d.rutas(home); const f = fabrica();
  const s = await iniciar(home, f);
  try {
    const { id: pendiente } = d.crearTrabajo({ to: '593990000001', text: 'sin aprobar' }, { home });
    aprobado(home, { to: '593990000002', text: 'aprobado' });
    abrir(f.sockets[0]);
    await esperar(() => f.sockets[0].enviados.length === 1, 4000, 'el envío del aprobado');
    await dormir(250); // pasan varios ciclos de bandeja (30 ms cada uno)
    assert.deepEqual(f.sockets[0].enviados.map(e => [e.jid, e.content.text]), [['593990000002@s.whatsapp.net', 'aprobado']]);
    assert.ok(fs.existsSync(path.join(r.bandeja.pendientes, `${pendiente}.json`)), 'el pendiente sigue donde está');
    assert.equal(fs.existsSync(path.join(r.bandeja.enviados, `${pendiente}.json`)), false);
    assert.equal(fs.existsSync(path.join(r.bandeja.enviados, `${pendiente}.resultado.json`)), false);
    assert.equal(eventos(home, 'envio').length, 1);
  } finally { await s.detener(); }
});

test('bandeja adjuntos: imagen, video y documento con MIME por extensión, fileName y pie', async () => {
  const home = tmp(); d.guardarConfig({ pausaEnvioMs: 500 }, home);
  const carpeta = tmpEn('btochasqui-adjuntos-');
  for (const [nombre, contenido] of [['foto.png', 'PNG-INVENTADO'], ['clip.mov', 'MOV-INVENTADO'],
    ['informe.pdf', 'PDF-INVENTADO'], ['notas.dat', 'DAT-INVENTADO']]) {
    fs.writeFileSync(path.join(carpeta, nombre), contenido);
  }
  const f = fabrica();
  const s = await iniciar(home, f);
  try {
    const ids = [
      aprobado(home, { to: '593990000001', media: path.join(carpeta, 'foto.png'), text: 'mira esto' }),
      aprobado(home, { to: '593990000001', media: path.join(carpeta, 'clip.mov') }),
      aprobado(home, { to: '593990000001', media: path.join(carpeta, 'informe.pdf'), text: 'te lo paso' }),
      aprobado(home, { to: '593990000001', media: path.join(carpeta, 'notas.dat') }),
    ];
    abrir(f.sockets[0]);
    await esperar(() => ids.every(id => fs.existsSync(path.join(d.rutas(home).bandeja.enviados, `${id}.resultado.json`))),
      8000, 'los cuatro envíos');
    const clave = c => `${c.mimetype} | ${c.caption ?? ''}`;
    const enviados = f.sockets[0].enviados.map(e => e.content);
    const esperadas = ['image/png | mira esto', 'video/quicktime | ', 'application/pdf | te lo paso', 'application/octet-stream | '];
    assert.deepEqual(enviados.map(clave).sort(), esperadas.sort(), 'sale uno por trabajo, ni más ni menos');
    const porClave = Object.fromEntries(enviados.map(c => [clave(c), c]));
    assert.deepEqual(porClave['image/png | mira esto'], { image: Buffer.from('PNG-INVENTADO'), mimetype: 'image/png', caption: 'mira esto' });
    assert.deepEqual(porClave['video/quicktime | '], { video: Buffer.from('MOV-INVENTADO'), mimetype: 'video/quicktime', caption: undefined });
    assert.deepEqual(porClave['application/pdf | te lo paso'],
      { document: Buffer.from('PDF-INVENTADO'), mimetype: 'application/pdf', fileName: 'informe.pdf', caption: 'te lo paso' });
    assert.deepEqual(porClave['application/octet-stream | '],
      { document: Buffer.from('DAT-INVENTADO'), mimetype: 'application/octet-stream', fileName: 'notas.dat', caption: undefined });
    assert.ok(f.sockets[0].enviados.every(e => e.jid === '593990000001@s.whatsapp.net'));
    assert.deepEqual(ids.map(id => resultado(home, id).success), [true, true, true, true]);
  } finally { await s.detener(); }
});

test('bandeja voz: un .ogg sale tal cual como nota de voz; otro formato se convierte con ffmpeg y ffprobe mide la duración',
  { skip: ES_WINDOWS }, async () => {
    const home = tmp(); d.guardarConfig({ pausaEnvioMs: 500 }, home);
    const audio = tmpEn('btochasqui-audio-');
    fs.writeFileSync(path.join(audio, 'nota.ogg'), 'OGG-INVENTADO');
    fs.writeFileSync(path.join(audio, 'cancion.mp3'), 'MP3-INVENTADO');
    const f = fabrica();
    const s = await iniciar(home, f);
    try {
      const ids = [
        aprobado(home, { to: '593990000001', audio: path.join(audio, 'nota.ogg'), seconds: 12 }),
        aprobado(home, { to: '593990000001', audio: path.join(audio, 'cancion.mp3') }),
      ];
      const antes = temporalesDeVoz().length;
      await conPath(herramientasFalsas(), async () => {
        abrir(f.sockets[0]);
        await esperar(() => ids.every(id => fs.existsSync(path.join(d.rutas(home).bandeja.enviados, `${id}.resultado.json`))),
          8000, 'los dos envíos de voz');
      });
      const porAudio = Object.fromEntries(f.sockets[0].enviados.map(e => [e.content.audio.toString(), e.content]));
      assert.deepEqual(Object.keys(porAudio).sort(), ['OGG-CONVERTIDO', 'OGG-INVENTADO']);
      assert.deepEqual(porAudio['OGG-INVENTADO'],
        { audio: Buffer.from('OGG-INVENTADO'), ptt: true, mimetype: 'audio/ogg; codecs=opus', seconds: 12 });
      assert.deepEqual(porAudio['OGG-CONVERTIDO'],
        { audio: Buffer.from('OGG-CONVERTIDO'), ptt: true, mimetype: 'audio/ogg; codecs=opus', seconds: 12 });
      assert.deepEqual(ids.map(id => resultado(home, id).success), [true, true]);
      assert.equal(temporalesDeVoz().length, antes, 'el temporal de la conversión no queda atrás');
    } finally { await s.detener(); }
  });

test('bandeja voz sin ffmpeg: el trabajo falla con falta_ffmpeg y no sale nada', { skip: ES_WINDOWS }, async () => {
  const home = tmp(); const audio = tmpEn('btochasqui-audio-');
  fs.writeFileSync(path.join(audio, 'nota.mp3'), 'MP3-INVENTADO');
  const f = fabrica();
  const s = await iniciar(home, f);
  try {
    const id = aprobado(home, { to: '593990000001', audio: path.join(audio, 'nota.mp3') });
    await conPath(herramientasFalsas({ ffmpeg: null }), async () => {
      abrir(f.sockets[0]);
      await esperar(() => fs.existsSync(path.join(d.rutas(home).bandeja.enviados, `${id}.resultado.json`)), 4000, 'el resultado del fallo');
    });
    assert.equal(f.sockets[0].enviados.length, 0);
    assert.deepEqual([resultado(home, id).success, resultado(home, id).error], [false, 'falta_ffmpeg']);
    assert.ok(fs.existsSync(path.join(d.rutas(home).bandeja.enviados, `${id}.json`)), 'no se queda atascado en salida/');
  } finally { await s.detener(); }
});

test('bandeja voz: si ffmpeg no puede convertir, el trabajo falla con audio_no_convertido y no deja temporales',
  { skip: ES_WINDOWS }, async () => {
    const home = tmp(); const audio = tmpEn('btochasqui-audio-');
    fs.writeFileSync(path.join(audio, 'nota.mp3'), 'MP3-INVENTADO');
    const f = fabrica();
    const s = await iniciar(home, f);
    try {
      const id = aprobado(home, { to: '593990000001', audio: path.join(audio, 'nota.mp3') });
      const antes = temporalesDeVoz().length;
      await conPath(herramientasFalsas({ ffmpeg: 'falla' }), async () => {
        abrir(f.sockets[0]);
        await esperar(() => fs.existsSync(path.join(d.rutas(home).bandeja.enviados, `${id}.resultado.json`)), 4000, 'el resultado del fallo');
      });
      assert.equal(f.sockets[0].enviados.length, 0);
      const { error } = resultado(home, id);
      assert.match(error, /^audio_no_convertido: ffmpeg terminó con código 1/);
      assert.match(error, /códec inventado no disponible/, 'lleva lo que dijo ffmpeg');
      assert.equal(temporalesDeVoz().length, antes);
    } finally { await s.detener(); }
  });

test('bandeja: si el número no está en WhatsApp el trabajo falla con numero_no_esta_en_whatsapp', async () => {
  const respuestas = [
    async () => [{ jid: '593990000001@s.whatsapp.net', exists: false }], // lo dice expresamente
    async () => [], // o no dice nada de ese número
  ];
  for (const respuesta of respuestas) {
    const home = tmp(); const f = fabrica({ respuesta });
    const s = await iniciar(home, f);
    try {
      const id = aprobado(home, { to: '593990000001', text: '¿hay alguien?' });
      abrir(f.sockets[0]);
      await esperar(() => fs.existsSync(path.join(d.rutas(home).bandeja.enviados, `${id}.resultado.json`)), 4000, 'el resultado del fallo');
      assert.equal(f.sockets[0].enviados.length, 0, 'no se intenta enviar');
      assert.deepEqual([resultado(home, id).success, resultado(home, id).error], [false, 'numero_no_esta_en_whatsapp']);
    } finally { await s.detener(); }
  }
});

test('bandeja: una avería de onWhatsApp no impide el envío, y el jid canónico manda sobre el de número', async () => {
  const sinRed = tmp(); let f = fabrica({ respuesta: async () => { throw new Error('sin red'); } });
  let s = await iniciar(sinRed, f);
  try {
    const id = aprobado(sinRed, { to: '593990000001', text: 'a ciegas' });
    abrir(f.sockets[0]);
    await esperar(() => f.sockets[0].enviados.length === 1, 4000, 'el envío sin consulta');
    assert.deepEqual([f.sockets[0].enviados[0].jid, resultado(sinRed, id).success], ['593990000001@s.whatsapp.net', true]);
  } finally { await s.detener(); }
  const canonico = tmp(); const destino = '12345678901234@lid';
  f = fabrica({ respuesta: async () => [{ jid: destino, exists: true }] });
  s = await iniciar(canonico, f);
  try {
    const id = aprobado(canonico, { to: '593990000001', text: 'al jid canónico' });
    abrir(f.sockets[0]);
    await esperar(() => fs.existsSync(path.join(d.rutas(canonico).bandeja.enviados, `${id}.resultado.json`)), 4000, 'el resultado');
    assert.deepEqual([f.sockets[0].enviados[0].jid, resultado(canonico, id).to], [destino, destino]);
  } finally { await s.detener(); }
});

test('bandeja: un destino de más de 13 dígitos es un LID y se usa tal cual', async () => {
  const home = tmp(); const f = fabrica();
  const s = await iniciar(home, f);
  try {
    const id = aprobado(home, { to: '12345678901234', text: 'a un LID' });
    abrir(f.sockets[0]);
    await esperar(() => fs.existsSync(path.join(d.rutas(home).bandeja.enviados, `${id}.resultado.json`)), 4000, 'el resultado');
    assert.deepEqual([f.sockets[0].enviados[0].jid, f.sockets[0].consultas], ['12345678901234@lid', []]);
  } finally { await s.detener(); }
});

test('estados de entrega: cada cambio va al registro y el del envío propio adelanta el estado de su resultado',
  async () => {
    const home = tmp(); const r = d.rutas(home); const enviado = path.join(r.bandeja.enviados);
    const recibo = (sock, id, status) => sock.ev.emit('messages.update', [
      { key: { remoteJid: CONTACTO, id, fromMe: true }, update: { status } },
    ]);
    let f = fabrica(); let s = await iniciar(home, f);
    let id;
    try {
      id = aprobado(home, { to: '593990000001', text: 'hola' });
      abrir(f.sockets[0]);
      await esperar(() => fs.existsSync(path.join(enviado, `${id}.resultado.json`)), 4000, 'el resultado del envío');
      assert.equal(resultado(home, id).estado, 2, 'al enviar queda en servidor');
      recibo(f.sockets[0], '3EB0ENVIO0001', 2);
      recibo(f.sockets[0], '3EB0ENVIO0001', 3);
      await esperar(() => eventos(home, 'estado_mensaje').length === 2, 4000, 'los dos recibos');
      assert.equal(resultado(home, id).estado, 3, 'entregado');
    } finally { await s.detener(); }
    // tras reiniciar sigue reconociendo sus envíos por el resultado guardado
    f = fabrica(); s = await iniciar(home, f);
    try {
      recibo(f.sockets[0], '3EB0ENVIO0001', 2); // un recibo tardío y fuera de orden
      assert.equal(resultado(home, id).estado, 3, 'el estado no retrocede');
      recibo(f.sockets[0], '3EB0ENVIO0001', 4);
      recibo(f.sockets[0], '3EB0AJENO0001', 4); // no es de un envío de este servicio
      await esperar(() => eventos(home, 'estado_mensaje').length === 5, 4000, 'los cinco recibos');
      assert.equal(resultado(home, id).estado, 4, 'leído');
      assert.deepEqual(eventos(home, 'estado_mensaje').map(x => [x.id, x.chat, x.status]), [
        ['3EB0ENVIO0001', CONTACTO, 2], ['3EB0ENVIO0001', CONTACTO, 3],
        ['3EB0ENVIO0001', CONTACTO, 2], ['3EB0ENVIO0001', CONTACTO, 4], ['3EB0AJENO0001', CONTACTO, 4],
      ]);
    } finally { await s.detener(); }
  });

test('bandeja: revisa salida/ en cada ciclo aunque ya esté conectado', async () => {
  const home = tmp(); const f = fabrica();
  const s = await iniciar(home, f);
  try {
    abrir(f.sockets[0]);
    const id = aprobado(home, { to: '593990000001', text: 'llegó tarde' });
    await esperar(() => fs.existsSync(path.join(d.rutas(home).bandeja.enviados, `${id}.resultado.json`)), 4000, 'el envío del ciclo siguiente');
    assert.equal(f.sockets[0].enviados[0].content.text, 'llegó tarde');
  } finally { await s.detener(); }
});

test('bandeja: envía uno a uno y guarda la pausa de configuración entre envíos', async () => {
  const home = tmp(); d.guardarConfig({ pausaEnvioMs: 500 }, home);
  const f = fabrica();
  const s = await iniciar(home, f);
  try {
    const ids = [aprobado(home, { to: '593990000001', text: 'primero' }), aprobado(home, { to: '593990000001', text: 'segundo' })];
    abrir(f.sockets[0]);
    await esperar(() => ids.every(id => fs.existsSync(path.join(d.rutas(home).bandeja.enviados, `${id}.resultado.json`))), 8000, 'los dos envíos');
    assert.equal(f.sockets[0].enviados.length, 2);
    const [primero, segundo] = f.sockets[0].enviados;
    assert.ok(segundo.en - primero.en >= 490, `guardó ${segundo.en - primero.en} ms entre envíos`);
  } finally { await s.detener(); }
});

test('agenda: contacts.upsert, contacts.update y messaging-history.set se vuelcan a agenda-wa.jsonl', async () => {
  const home = tmp(); const r = d.rutas(home); const f = fabrica();
  const s = await iniciar(home, f);
  try {
    const sock = f.sockets[0];
    const ana = { id: CONTACTO, lid: '12345678901236@lid', phoneNumber: '593990000001', name: 'Ana', notify: 'Ana' };
    sock.ev.emit('contacts.upsert', [ana, { id: '593990000002@s.whatsapp.net' }]);
    sock.ev.emit('contacts.update', [{ id: '593990000002@s.whatsapp.net', notify: 'Luis' }]);
    sock.ev.emit('messaging-history.set', { contacts: [ana, { id: '593990000003@s.whatsapp.net', verifiedName: { verifiedName: 'Taller inventado' } }], chats: [], messages: [] });
    const volcados = lineas(r.agenda);
    assert.equal(volcados.length, 4, 'el contacto sin ningún nombre no se vuelca');
    assert.ok(volcados.every(x => Number.isFinite(Date.parse(x.ts))));
    const { ts, ...sinTs } = volcados[0];
    assert.deepEqual(sinTs, ana);
    assert.deepEqual([volcados[1].id, volcados[1].notify], ['593990000002@s.whatsapp.net', 'Luis']);
    assert.deepEqual(volcados[3].verifiedName, { verifiedName: 'Taller inventado' });
  } finally { await s.detener(); }
});

test('latido: refresca estado.json y el candado en cada golpe, sin cambiar el estado', async () => {
  const home = tmp(); const r = d.rutas(home); const f = fabrica();
  const s = await iniciar(home, f);
  try {
    f.sockets[0].ev.emit('connection.update', { qr: '2@abc' });
    const e0 = leerJson(r.estado); const l0 = leerJson(r.lock);
    await dormir(150); // cuatro latidos de 40 ms
    const e1 = leerJson(r.estado); const l1 = leerJson(r.lock);
    assert.ok(Date.parse(e1.ts) > Date.parse(e0.ts), 'el latido sella estado.json');
    assert.ok(Date.parse(l1.ts) > Date.parse(l0.ts), 'el latido refresca el candado');
    assert.deepEqual([e1.estado, e1.pid, l1.pid, d.leerEstado(home).sano], ['esperando_qr', process.pid, process.pid, false]);
  } finally { await s.detener(); }
});

test('515: reconecta de inmediato, sin espera', async () => {
  const home = tmp(); const f = fabrica();
  // espera de reconexión real (5 s): si 515 esperara, la segunda conexión no llegaría a tiempo
  const s = await iniciar(home, { ...f, tiempos: { ...RAPIDO, esperaBaseMs: 5000, esperaMaximaMs: 60000 } });
  try {
    cerrar(f.sockets[0], 515);
    await esperar(() => f.sockets.length === 2, 1500, 'la reconexión inmediata');
    assert.equal(d.leerEstado(home).estado, 'conectando');
    assert.equal(eventos(home, 'reconexion').length, 0, '515 no pasa por la espera exponencial');
    // lo que emita el socket viejo ya no manda
    f.sockets[0].ev.emit('connection.update', { qr: '2@del-viejo' });
    assert.equal(fs.existsSync(d.rutas(home).qr), false);
  } finally { await s.detener(); }
});

test('otros cierres: espera exponencial con tope (acortada aquí) y vuelve al inicio al conectar', async () => {
  const home = tmp(); const f = fabrica();
  const s = await iniciar(home, f);
  try {
    const medidos = [];
    for (const esperada of [30, 60, 120, 120]) {
      const n = f.sockets.length;
      const t0 = Date.now();
      cerrar(f.sockets[n - 1], 500);
      await esperar(() => f.sockets.length === n + 1, 4000, `la reconexión ${n + 1}`);
      medidos.push({ esperada, real: Date.now() - t0 });
    }
    for (const { esperada, real } of medidos) assert.ok(real >= esperada - 2, `debía esperar ${esperada} ms y reconnectó a los ${real}`);
    assert.deepEqual(eventos(home, 'reconexion').map(x => [x.codigo, x.esperaMs]), [[500, 30], [500, 60], [500, 120], [500, 120]]);
    assert.equal(d.leerEstado(home).estado, 'conectando');
    // al quedar abierta la conexión, la espera vuelve a empezar por la base
    abrir(f.sockets.at(-1));
    const n = f.sockets.length;
    cerrar(f.sockets[n - 1], 428);
    await esperar(() => f.sockets.length === n + 1, 4000, 'la reconexión tras conectar');
    assert.equal(eventos(home, 'reconexion').at(-1).esperaMs, 30);
    assert.equal(eventos(home, 'reconexion').at(-1).codigo, 428);
  } finally { await s.detener(); }
});

test('440: anota conexion_reemplazada y reconecta con espera', async () => {
  const home = tmp(); const f = fabrica();
  const s = await iniciar(home, f);
  try {
    cerrar(f.sockets[0], 440);
    assert.equal(d.leerEstado(home).estado, 'conexion_reemplazada');
    assert.equal(f.sockets.length, 1, 'primero espera');
    await esperar(() => f.sockets.length === 2, 4000, 'la reconexión');
    assert.equal(eventos(home, 'conexion_reemplazada').length, 1);
    assert.equal(eventos(home, 'reconexion').at(-1).esperaMs, 30);
  } finally { await s.detener(); }
});

test('401: aparta sesion/ a sesion.cerrada-<fecha>, queda en sesion_cerrada y no reconecta hasta la orden de vincular',
  async () => {
    const home = tmp(); const r = d.rutas(home); const f = fabrica();
    fs.mkdirSync(r.sesion);
    fs.writeFileSync(path.join(r.sesion, 'creds.json'), '{"inventado":true}');
    const s = await iniciar(home, f);
    try {
      assert.throws(() => s.vincularDeNuevo(), /ya_vinculado/, 'con sesión viva no hay nada que volver a vincular');
      cerrar(f.sockets[0], 401);
      await esperar(() => d.leerEstado(home).estado === 'sesion_cerrada', 4000, 'el cierre de sesión');
      const apartadas = fs.readdirSync(home).filter(n => n.startsWith('sesion.cerrada-'));
      assert.equal(apartadas.length, 1);
      assert.match(apartadas[0], /^sesion\.cerrada-\d{8}-\d{6}$/);
      assert.equal(fs.readFileSync(path.join(home, apartadas[0], 'creds.json'), 'utf8'), '{"inventado":true}', 'se apartó, no se borró');
      assert.equal(fs.existsSync(r.sesion), false);
      assert.equal(d.leerEstado(home).cuenta, null);
      await dormir(400); // sobran varias esperas máximas de reconexión
      assert.equal(f.sockets.length, 1, 'no reintenta vincular en bucle');
      // la orden explícita abre una conexión nueva, que trae QR propio
      await s.vincularDeNuevo();
      assert.equal(f.sockets.length, 2);
      assert.equal(d.leerEstado(home).estado, 'conectando');
      f.sockets[1].ev.emit('connection.update', { qr: '2@nuevo' });
      assert.equal(fs.readFileSync(r.qr, 'utf8'), '2@nuevo');
      assert.throws(() => s.vincularDeNuevo(), /ya_vinculado/, 'ya hay una vinculación en curso');
    } finally { await s.detener(); }
  });

test('408 esperando el QR: el estado pasa a qr_vencido; se espera la orden, y en hastaVincular termina con error', async () => {
  const home = tmp(); const r = d.rutas(home); let f = fabrica();
  let s = await iniciar(home, f);
  try {
    f.sockets[0].ev.emit('connection.update', { qr: '2@abc' });
    cerrar(f.sockets[0], 408);
    assert.equal(d.leerEstado(home).estado, 'qr_vencido');
    assert.equal(fs.existsSync(r.qr), false, 'el QR vencido no se sigue publicando');
    await dormir(400); // sobran varias esperas máximas de reconexión
    assert.equal(f.sockets.length, 1, 'no reintenta vincular por su cuenta');
    await s.vincularDeNuevo();
    assert.equal(f.sockets.length, 2, 'la orden explícita abre una conexión nueva');
    assert.equal(d.leerEstado(home).estado, 'conectando');
  } finally { await s.detener(); }
  f = fabrica();
  const promesa = iniciar(home, { ...f, hastaVincular: true });
  try {
    await esperar(() => f.sockets[0].ev.listenerCount('connection.update') === 1, 4000, 'el socket que escucha');
    f.sockets[0].ev.emit('connection.update', { qr: '2@abc' });
    cerrar(f.sockets[0], 408);
    await assert.rejects(promesa, /qr_vencido/);
    assert.deepEqual([d.leerEstado(home).estado, d.leerEstado(home).ultimoError], ['detenido', 'qr_vencido']);
    assert.equal(fs.existsSync(r.lock), false, 'suelta el candado');
    await dormir(150);
    assert.equal(f.sockets.length, 1, 'el socket que caducó ya estaba cerrado por el servidor; no abre otro');
  } finally {
    await detenerVinculando(f, promesa);
  }
});

test('hastaVincular: al quedar conectado espera un margen, se detiene limpio y devuelve {cuenta}', async () => {
  const home = tmp(); const r = d.rutas(home); const f = fabrica(); const qrs = [];
  const promesa = iniciar(home, { ...f, hastaVincular: true, alQr: qr => qrs.push(qr) });
  await esperar(() => f.sockets[0].ev.listenerCount('connection.update') === 1, 4000, 'el socket que escucha');
  try {
    f.sockets[0].ev.emit('connection.update', { qr: '2@abc' });
    await esperar(() => qrs.length === 1, 4000, 'la llamada a alQr');
    assert.equal(fs.existsSync(r.qr), true);
    // al escanear, WhatsApp pide reiniciar (515): se encadena en el mismo proceso
    cerrar(f.sockets[0], 515);
    await esperar(() => f.sockets.length === 2, 1500, 'la reconexión tras el escaneo');
    const t0 = Date.now();
    abrir(f.sockets[1]);
    assert.deepEqual(await promesa, { cuenta: '593990000009' });
    assert.ok(Date.now() - t0 >= 140, 'espera el margen antes de detenerse');
    assert.deepEqual([d.leerEstado(home).estado, f.sockets[1].cerrado, fs.existsSync(r.qr), fs.existsSync(r.lock)],
      ['detenido', true, false, false]);
    assert.equal(d.servicioVivo(home), false);
  } finally {
    await detenerVinculando(f, promesa);
  }
});

test('tras detener, lo que emita el socket viejo no reabre conexión y la carpeta queda libre', async () => {
  const home = tmp(); const r = d.rutas(home); const f = fabrica();
  const s = await iniciar(home, f);
  await s.detener();
  cerrar(f.sockets[0], 515);
  await dormir(150);
  assert.equal(f.sockets.length, 1);
  assert.deepEqual([f.sockets[0].cerrado, d.leerEstado(home).estado, fs.existsSync(r.lock), d.servicioVivo(home)],
    [true, 'detenido', false, false]);
  await s.detener(); // detener dos veces no hace nada raro
});

test('candado: dos servicios sobre la misma carpeta no caben; tras detener, vuelve a arrancar', async () => {
  const home = tmp(); const f = fabrica();
  const s = await iniciar(home, f);
  try {
    await assert.rejects(iniciar(home, fabrica()), /servicio_ya_activo/, 'en el mismo proceso');
    // en otro proceso: el pid del candado sigue vivo
    const hijo = spawnSync(process.execPath, ['--input-type=module', '-e', GUION_SEGUNDO_SERVICIO], {
      env: { ...process.env, BTOCHASQUI_HOME: home, BTOCHASQUI_PRUEBA_SERVICIO: SERVICIO }, encoding: 'utf8', timeout: 20000,
    });
    assert.match(hijo.stdout, /FALLO:servicio_ya_activo/, `salió con señal ${hijo.signal}; stderr: ${hijo.stderr}`);
    assert.doesNotMatch(hijo.stdout, /ARRANCO/);
    assert.equal(f.sockets.length, 1);
  } finally { await s.detener(); }
  const s2 = await iniciar(home, fabrica());
  try {
    assert.equal(d.leerEstado(home).estado, 'conectando');
  } finally { await s2.detener(); }
});

test('si el arranque falla después de tomar la carpeta, la libera y el error sale', async () => {
  const home = tmp(); const r = d.rutas(home);
  d.prepararHome(home);
  fs.mkdirSync(r.estado); // estado.json ocupa su sitio una carpeta: no se puede escribir
  await assert.rejects(iniciar(home, fabrica()));
  assert.deepEqual([d.servicioVivo(home), fs.existsSync(r.lock)], [false, false], 'suelta el candado');
  fs.renameSync(r.estado, `${r.estado}.estorbo`);
  // con la carpeta saneada arranca: no quedó marcada como ocupada en este proceso
  const s = await iniciar(home, fabrica());
  try {
    assert.equal(d.leerEstado(home).estado, 'conectando');
  } finally { await s.detener(); }
});

test('SIGTERM: cierra el socket, libera el candado, deja estado detenido y sale 0', { skip: ES_WINDOWS }, async () => {
  const home = tmp();
  // Hijo con su propio socket falso: la señal hay que recibirla en un proceso de verdad.
  const guion = `
    import { EventEmitter } from 'node:events';
    import { writeSync } from 'node:fs';
    const { iniciarServicio } = await import(process.env.BTOCHASQUI_PRUEBA_SERVICIO);
    await iniciarServicio({ home: process.env.BTOCHASQUI_HOME, conApi: false, crearSocket: async () => ({
      ev: new EventEmitter(), user: {}, end() { writeSync(1, 'SOCKET_CERRADO\\n'); },
    }) });
    writeSync(1, 'LISTO\\n');
  `;
  const hijo = spawn(process.execPath, ['--input-type=module', '-e', guion],
    { env: { ...process.env, BTOCHASQUI_HOME: home, BTOCHASQUI_PRUEBA_SERVICIO: SERVICIO } });
  let salida = '';
  hijo.stdout.on('data', buf => { salida += buf; });
  hijo.stderr.on('data', buf => { salida += buf; });
  const termino = new Promise(resolver => hijo.on('exit', (codigo, senal) => resolver(codigo ?? senal)));
  try {
    await esperar(() => salida.includes('LISTO') || hijo.exitCode !== null, 20000, 'que el hijo arranque');
    assert.match(salida, /LISTO/, `el hijo no arrancó: ${salida}`);
    assert.equal(d.leerEstado(home).estado, 'conectando');
    hijo.kill('SIGTERM');
    assert.equal(await termino, 0);
    assert.match(salida, /SOCKET_CERRADO/);
    assert.deepEqual([d.leerEstado(home).estado, fs.existsSync(d.rutas(home).lock), d.servicioVivo(home)],
      ['detenido', false, false]);
  } finally {
    if (hijo.exitCode === null && hijo.signalCode === null) hijo.kill('SIGKILL');
  }
});

test('descarga real de media: recibe (mensaje, socket) y llega a Baileys con el mensaje', async () => {
  const { descargarDeBaileys } = await import('../src/servicio.mjs');
  const msg = { key: { id: 'X1', remoteJid: '593990000001@s.whatsapp.net' }, message: { conversation: 'hola' } };
  // Con el orden invertido Baileys recibe el socket y dice «No message present».
  await assert.rejects(descargarDeBaileys(msg, { updateMediaMessage: async m => m }), /is not a media message/);
});

test('consola protegida: los objetos de libsignal (claves) no llegan al registro', async () => {
  const { protegerConsola } = await import('../src/servicio.mjs');
  const escritos = [];
  const original = process.stdout.write.bind(process.stdout);
  process.stdout.write = (c, ...r) => { escritos.push(String(c)); return true; };
  try {
    protegerConsola();
    console.info('Closing session:', { currentRatchet: { ephemeralKeyPair: { privKey: Buffer.from([0x58, 0xb0]) } } });
  } finally { process.stdout.write = original; }
  const salida = escritos.join('');
  assert.match(salida, /Closing session:/);
  assert.equal(/privKey|ephemeralKeyPair|58 b0/.test(salida), false, salida);
});

test('005: bandeja envía a grupo @g.us tal cual, sin consultar onWhatsApp', async () => {
  const home = tmp(); const r = d.prepararHome(home);
  const grupo = '120363000000000555@g.us';
  fs.writeFileSync(r.grupos, JSON.stringify({ [grupo]: 'Equipo' }));
  d.guardarConfig({ grupos: { permitirEnvio: true } }, home);
  const f = fabrica();
  const s = await iniciar(home, f);
  try {
    const id = aprobado(home, { to: grupo, text: 'hola equipo' });
    abrir(f.sockets[0]);
    await esperar(() => fs.existsSync(path.join(r.bandeja.enviados, `${id}.resultado.json`)), 4000, 'el envío al grupo');
    assert.deepEqual(f.sockets[0].enviados.map(e => [e.jid, e.content]), [[grupo, { text: 'hola equipo' }]]);
    assert.deepEqual(f.sockets[0].consultas, [], 'no llama onWhatsApp para grupos');
    const res = resultado(home, id);
    assert.equal(res.success, true);
    assert.equal(res.to, grupo);
  } finally { await s.detener(); }
});

test('005: pausar cierra el socket sin logout ni reconexión; reanudar vuelve a conectar', async () => {
  const home = tmp(); const r = d.prepararHome(home);
  fs.mkdirSync(r.sesion, { recursive: true });
  fs.writeFileSync(path.join(r.sesion, 'creds.json'), '{"v":1}');
  const sockets = [];
  const crearSocket = async () => {
    const s = falsoSocket();
    s.logouts = 0;
    s.logout = async () => { s.logouts++; };
    sockets.push(s);
    return s;
  };
  const s = await iniciar(home, { crearSocket });
  try {
    abrir(sockets[0]);
    assert.equal(d.leerEstado(home).estado, 'conectado');
    await s.pausar();
    assert.equal(sockets[0].cerrado, true, 'cierra el socket');
    assert.equal(sockets[0].logouts, 0, 'no llama logout');
    assert.equal(d.leerEstado(home).estado, 'pausado');
    assert.equal(fs.existsSync(r.sesion), true, 'conserva la sesión');
    // Un evento close tardío del socket viejo no debe reconectar.
    cerrar(sockets[0], 500);
    await dormir(200);
    assert.equal(sockets.length, 1, 'no reconecta mientras está pausado');

    await s.reanudar();
    assert.equal(sockets.length, 2, 'reanudar abre un socket nuevo');
    assert.equal(d.leerEstado(home).estado, 'conectando');
    abrir(sockets[1]);
    assert.equal(d.leerEstado(home).estado, 'conectado');
  } finally { await s.detener(); }
});

test('005: desvincular llama logout y aparta la sesión', async () => {
  for (const fallaLogout of [false]) {
    const home = tmp(); const r = d.prepararHome(home);
    fs.mkdirSync(r.sesion, { recursive: true });
    fs.writeFileSync(path.join(r.sesion, 'creds.json'), '{"secreto":"inventado"}');
    const sockets = [];
    const crearSocket = async () => {
      const s = falsoSocket();
      s.logouts = 0;
      s.logout = async () => {
        s.logouts++;
        if (fallaLogout) throw new Error('sin red en logout');
      };
      sockets.push(s);
      return s;
    };
    const s = await iniciar(home, { crearSocket });
    try {
      abrir(sockets[0]);
      await s.desvincular();
      assert.equal(sockets[0].logouts, 1, 'llama logout');
      assert.equal(d.leerEstado(home).estado, 'sesion_cerrada');
      assert.equal(d.leerEstado(home).cuenta, null);
      assert.equal(fs.existsSync(r.sesion), false, 'sesion/ fue apartada');
      const apartadas = fs.readdirSync(home).filter(n => n.startsWith('sesion.cerrada-'));
      assert.equal(apartadas.length, 1);
      assert.equal(fs.readFileSync(path.join(home, apartadas[0], 'creds.json'), 'utf8'), '{"secreto":"inventado"}');
      await dormir(200);
      assert.equal(sockets.length, 1, 'no reconecta tras desvincular');
      // vincularDeNuevo sigue funcionando tras desvincular.
      await s.vincularDeNuevo();
      assert.equal(sockets.length, 2);
    } finally { await s.detener(); }
  }
});

test('005: desvincular sin conexión o con logout fallido no aparta la sesión (el teléfono seguiría vinculado)', async () => {
  for (const caso of ['pausado', 'logout_falla']) {
    const home = tmp(); const r = d.prepararHome(home);
    fs.mkdirSync(r.sesion, { recursive: true });
    fs.writeFileSync(path.join(r.sesion, 'creds.json'), '{"v":1}');
    const sockets = [];
    const crearSocket = async () => {
      const s = falsoSocket();
      s.logouts = 0;
      s.logout = async () => { s.logouts++; if (caso === 'logout_falla') throw new Error('sin red'); };
      sockets.push(s);
      return s;
    };
    const s = await iniciar(home, { crearSocket });
    try {
      abrir(sockets[0]);
      if (caso === 'pausado') await s.pausar();
      await assert.rejects(s.desvincular(), caso === 'pausado' ? /desvincular_requiere_conexion/ : /desvincular_fallido/);
      assert.equal(fs.existsSync(r.sesion), true, `${caso}: conserva sesion/`);
      assert.equal(fs.readdirSync(home).filter(n => n.startsWith('sesion.cerrada-')).length, 0);
      assert.equal(d.leerEstado(home).estado, caso === 'pausado' ? 'pausado' : 'conectado');
    } finally { await s.detener(); }
  }
});

test('versión de WA Web: usa la vigente, la guarda al conectar y, si la consulta falla, usa la última que funcionó', async () => {
  const home = tmp(); const r = d.prepararHome(home);
  fs.mkdirSync(r.sesion, { recursive: true });
  fs.writeFileSync(path.join(r.sesion, 'creds.json'), '{"v":1}');
  const pedidas = []; const sockets = [];
  const crearSocket = async (_dir, opciones = {}) => { pedidas.push(opciones.version); const k = falsoSocket(); sockets.push(k); return k; };
  const registro = () => fs.readFileSync(path.join(home, 'registro.jsonl'), 'utf8');
  const guardada = path.join(home, 'wa-version.json');

  // 1) La consulta responde: se usa la vigente y, al conectar, queda guardada.
  let s = await iniciar(home, { crearSocket, obtenerVersionWa: async () => [2, 3000, 111] });
  try {
    assert.deepEqual(pedidas.at(-1), [2, 3000, 111]);
    assert.match(registro(), /"evento":"version_wa","version":"2\.3000\.111","origen":"vigente"/);
    assert.equal(fs.existsSync(guardada), false, 'no se guarda antes de conectar');
    abrir(sockets.at(-1));
    assert.deepEqual(JSON.parse(fs.readFileSync(guardada, 'utf8')).version, [2, 3000, 111]);
  } finally { await s.detener(); }

  // 2) La consulta falla: se usa la última que funcionó.
  s = await iniciar(home, { crearSocket, obtenerVersionWa: async () => { throw new Error('sin red'); } });
  try {
    assert.deepEqual(pedidas.at(-1), [2, 3000, 111]);
    assert.match(registro(), /"origen":"guardada"/);
  } finally { await s.detener(); }

  // 3) Falla y no hay ninguna guardada: la de fábrica (sin version).
  fs.rmSync(guardada);
  s = await iniciar(home, { crearSocket, obtenerVersionWa: async () => { throw new Error('sin red'); } });
  try {
    assert.equal(pedidas.at(-1), undefined);
    assert.match(registro(), /"origen":"fabrica"/);
  } finally { await s.detener(); }
});
