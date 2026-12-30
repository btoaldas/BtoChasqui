import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  TIPOS_MEDIA, desenvolver, tipoDe, extraerTexto, nombreMedia, guardarMedia, resolverLid, construirRegistro,
} from '../src/mensajes.mjs';

// Datos inventados: ningún número, LID, grupo ni id de esta prueba es real.
const TS = 1795900000;
const ISO = new Date(TS * 1000).toISOString();
const FECHA = ISO.replace(/[:.]/g, '');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-mensajes-'));
const mensaje = (campos = {}) => ({
  key: { remoteJid: '593990000001@s.whatsapp.net', fromMe: false, id: '3EB0BEEF0001' },
  messageTimestamp: TS,
  pushName: 'Ana',
  ...campos,
});

test('documento envuelto en documentWithCaptionMessage con claves de servicio: queda como documentMessage', () => {
  const documentMessage = {
    url: 'https://mmg.example/adjunto', mimetype: 'application/pdf', fileName: 'informe.pdf', caption: 'Te lo paso',
  };
  const envuelto = {
    messageContextInfo: { messageSecret: 'inventado' },
    senderKeyDistributionMessage: { axolotlSenderKeyDistributionMessage: { groupJid: '120363000000000000@g.us' } },
    documentWithCaptionMessage: {
      message: { messageContextInfo: { deviceSentMessageSecret: 'inventado' }, senderKeyDistributionMessage: {}, documentMessage },
    },
  };
  assert.equal(tipoDe(envuelto), 'documentWithCaptionMessage', 'sin desenvolver, el tipo sería el del envoltorio');
  const inner = desenvolver(envuelto);
  assert.equal(tipoDe(inner), 'documentMessage');
  assert.deepEqual(inner.documentMessage, documentMessage);
  assert.equal(extraerTexto(inner), 'Te lo paso');
});

test('desenvolver atraviesa envoltorios encadenados y no rompe con lo que no conoce', () => {
  const imagen = { imageMessage: { url: 'https://mmg.example/foto', mimetype: 'image/jpeg', caption: 'mira' } };
  const cadena = { ephemeralMessage: { message: { viewOnceMessageV2: { message: { ...imagen, messageContextInfo: {} } } } } };
  assert.equal(tipoDe(desenvolver(cadena)), 'imageMessage');
  assert.equal(extraerTexto(desenvolver(cadena)), 'mira');
  assert.deepEqual(desenvolver({ conversation: 'hola' }), { conversation: 'hola' });
  assert.deepEqual(desenvolver(undefined), {});
  assert.deepEqual(desenvolver(null), {});
});

test('tipoDe ignora las claves de servicio al decidir el tipo', () => {
  assert.equal(tipoDe({ senderKeyDistributionMessage: {}, conversation: 'hola' }), 'conversation');
  assert.equal(tipoDe({ messageContextInfo: {}, extendedTextMessage: { text: 'x' } }), 'extendedTextMessage');
  assert.equal(tipoDe({ reactionMessage: { text: '👍' }, messageContextInfo: {} }), 'reactionMessage');
  assert.equal(tipoDe({ messageContextInfo: {} }), 'messageContextInfo', 'si solo quedan claves de servicio, la primera');
  assert.equal(tipoDe({}), '?');
  assert.equal(tipoDe(undefined), '?');
  assert.deepEqual(TIPOS_MEDIA, {
    imageMessage: 'jpg', videoMessage: 'mp4', ptvMessage: 'mp4', audioMessage: 'ogg', documentMessage: 'bin', stickerMessage: 'webp',
  });
});

test('007 CA-08: álbum, video circular, contactos y ubicaciones conservan su contenido', () => {
  const fotos = ['primera', 'segunda'].map(caption => ({ associatedChildMessage: {
    message: { imageMessage: { caption, mimetype: 'image/jpeg' } },
  } }));
  assert.deepEqual(fotos.map(m => extraerTexto(desenvolver(m))), ['primera', 'segunda']);
  assert.ok(fotos.every(m => tipoDe(desenvolver(m)) === 'imageMessage'));
  assert.equal(TIPOS_MEDIA.ptvMessage, 'mp4');
  assert.equal(extraerTexto({ ptvMessage: { caption: 'circular' } }), 'circular');
  const contacto = { displayName: 'Persona de prueba', vcard: 'BEGIN:VCARD\nFN:Persona de prueba\nTEL;waid=593990000001:+593 99 000 0001\nEND:VCARD' };
  for (const m of [{ contactMessage: contacto }, { contactsArrayMessage: { contacts: [contacto] } }]) {
    assert.match(extraerTexto(m), /Persona de prueba/);
    assert.match(extraerTexto(m), /593990000001/);
  }
  for (const tipo of ['locationMessage', 'liveLocationMessage']) {
    const texto = extraerTexto({ [tipo]: { name: 'Lugar de prueba', degreesLatitude: 0, degreesLongitude: -77.5 } });
    assert.match(texto, /Lugar de prueba/);
    assert.match(texto, /0, -77.5/);
  }
});

test('extraerTexto saca el texto de cada tipo y devuelve cadena vacía si no hay', () => {
  assert.equal(extraerTexto({ conversation: 'hola' }), 'hola');
  assert.equal(extraerTexto({ extendedTextMessage: { text: 'mira https://ejemplo.test' } }), 'mira https://ejemplo.test');
  assert.equal(extraerTexto({ imageMessage: { caption: 'una foto' } }), 'una foto');
  assert.equal(extraerTexto({ videoMessage: { caption: 'un video' } }), 'un video');
  assert.equal(extraerTexto({ documentMessage: { caption: 'un documento' } }), 'un documento');
  assert.equal(extraerTexto({ reactionMessage: { text: '❤️' } }), '❤️');
  assert.equal(extraerTexto({ imageMessage: { url: 'https://mmg.example/foto' } }), '');
  assert.equal(extraerTexto(null), '');
});

test('nombreMedia: <fecha>_<remitente>_<idmensaje>.<ext>, con la extensión del archivo real', () => {
  const rec = { ts: ISO, from: '593990000001', _id: '3EB0BEEF0001' };
  const nombre = (r, inner, tipo) => nombreMedia(r, inner, tipo);
  // sin fileName: la extensión es el subtipo MIME, solo si es corto
  assert.equal(nombre(rec, { imageMessage: { mimetype: 'image/jpeg' } }, 'imageMessage'),
    `${FECHA}_593990000001_3EB0BEEF0001.jpeg`);
  assert.equal(nombre(rec, { imageMessage: { mimetype: 'application/octet-stream' } }, 'imageMessage'),
    `${FECHA}_593990000001_3EB0BEEF0001.jpg`, 'subtipo larguísimo: la extensión del tipo');
  // extensión del fileName aunque el MIME sea genérico; sin mayúsculas ni puntos
  assert.equal(nombre(rec, { documentMessage: { mimetype: 'application/octet-stream', fileName: 'Informe Final.PDF' } }, 'documentMessage'),
    `${FECHA}_593990000001_3EB0BEEF0001.pdf`);
  assert.equal(nombre(rec, { documentMessage: { mimetype: 'application/pdf' } }, 'documentMessage'),
    `${FECHA}_593990000001_3EB0BEEF0001.pdf`);
  assert.equal(nombre(rec, { documentMessage: { mimetype: 'audio/ogg; codecs=opus' } }, 'documentMessage'),
    `${FECHA}_593990000001_3EB0BEEF0001.ogg`);
  assert.equal(nombre(rec, {
    documentMessage: { mimetype: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
  }, 'documentMessage'), `${FECHA}_593990000001_3EB0BEEF0001.bin`, 'subtipo de Office: la extensión del tipo');
  assert.equal(nombre({ ...rec, _id: 'abc' }, { documentMessage: {} }, 'documentMessage'),
    `${FECHA}_593990000001_abc.bin`);
  // sin id no lleva el sufijo; el remitente no puede colar separadores de ruta
  assert.equal(nombre({ ts: ISO, from: '593990000001' }, { stickerMessage: {} }, 'stickerMessage'),
    `${FECHA}_593990000001.webp`);
  assert.equal(nombre({ ts: ISO, from: '../../etc', _id: '' }, { stickerMessage: {} }, 'stickerMessage'),
    `${FECHA}_etc.webp`);
});

test('tres adjuntos del mismo segundo del mismo remitente quedan como tres archivos', () => {
  const dir = tmp();
  const inner = { imageMessage: { mimetype: 'image/jpeg' } };
  const rutas = ['3EB0BEEF0001', '3EB0BEEF0002', '3EB0BEEF0003'].map((_id, i) =>
    guardarMedia(dir, nombreMedia({ ts: ISO, from: '593990000001', _id }, inner, 'imageMessage'), Buffer.from(`foto ${i}`)));
  assert.equal(new Set(rutas).size, 3);
  assert.deepEqual(fs.readdirSync(dir).sort(), rutas.map(p => path.basename(p)).sort());
  assert.deepEqual(rutas.map(p => fs.readFileSync(p, 'utf8')), ['foto 0', 'foto 1', 'foto 2']);
});

test('guardarMedia nunca pisa: wx, _2, _3… y devuelve la ruta con la que quedó', () => {
  const dir = tmp();
  const guardadas = ['uno', 'dos', 'tres'].map(contenido => guardarMedia(dir, 'foto.jpg', Buffer.from(contenido)));
  assert.deepEqual(guardadas.map(p => path.basename(p)), ['foto.jpg', 'foto_2.jpg', 'foto_3.jpg']);
  assert.ok(guardadas.every(p => path.isAbsolute(p) && path.dirname(p) === path.resolve(dir)));
  assert.deepEqual(guardadas.map(p => fs.readFileSync(p, 'utf8')), ['uno', 'dos', 'tres']);
  // un archivo que ya estaba de antes tampoco se toca
  fs.writeFileSync(path.join(dir, 'previo.bin'), 'original');
  const otra = guardarMedia(dir, 'previo.bin', Buffer.from('nuevo'));
  assert.equal(path.basename(otra), 'previo_2.bin');
  assert.equal(fs.readFileSync(path.join(dir, 'previo.bin'), 'utf8'), 'original');
  assert.equal(fs.readFileSync(otra, 'utf8'), 'nuevo');
  // una carpeta en el camino tampoco se sobrescribe: avisa en vez de pisar
  fs.mkdirSync(path.join(dir, 'carpeta.jpg'));
  assert.equal(path.basename(guardarMedia(dir, 'carpeta.jpg', Buffer.from('x'))), 'carpeta_2.jpg');
});

test('resolverLid: con mapa da el número; sin mapa, o con mapa inservible, null', () => {
  const sesion = tmp();
  // Formato que escribe Baileys 7 con useMultiFileAuthState: el número, como cadena JSON.
  fs.writeFileSync(path.join(sesion, 'lid-mapping-12345678901234_reverse.json'), JSON.stringify('593990000002'));
  assert.equal(resolverLid('12345678901234', sesion), '593990000002');
  assert.equal(resolverLid('12345678901234@lid', sesion), '593990000002');
  assert.equal(resolverLid('99999999999999', sesion), null, 'sin mapa no se inventa un número');
  assert.equal(resolverLid('12345678901234', path.join(sesion, 'no-existe')), null);
  assert.equal(resolverLid('12345678901234'), null, 'sin carpeta de sesión no hay mapa');
  assert.equal(resolverLid('', sesion), null);
  fs.writeFileSync(path.join(sesion, 'lid-mapping-11111111111111_reverse.json'), JSON.stringify('no-es-numero'));
  assert.equal(resolverLid('11111111111111', sesion), null, 'un mapa sin número válido no sirve');
  fs.writeFileSync(path.join(sesion, 'lid-mapping-22222222222222_reverse.json'), '{roto');
  assert.equal(resolverLid('22222222222222', sesion), null, 'un mapa roto no revienta la lectura');
  assert.equal(resolverLid('../../token-agente', sesion), null, 'el lid no puede salir de la carpeta');
});

test('construirRegistro: el registro de §2.2, sin media, para un chat individual', () => {
  const rec = construirRegistro(mensaje({ message: { conversation: 'hola' } }));
  assert.deepEqual(rec, {
    _id: '3EB0BEEF0001', ts: ISO, chat: '593990000001@s.whatsapp.net', from: '593990000001', numero: '593990000001',
    pushName: 'Ana', fromMe: false, type: 'conversation', text: 'hola',
  });
  const propio = construirRegistro(mensaje({
    key: { remoteJid: '593990000001@s.whatsapp.net', fromMe: true, id: '3EB0BEEF0002' },
    message: { extendedTextMessage: { text: 'ya llegué' } },
    pushName: undefined,
  }));
  assert.deepEqual([propio.fromMe, propio.type, propio.text, propio.pushName], [true, 'extendedTextMessage', 'ya llegué', '']);
  // sin id en la clave, uno de respaldo; el remitente pierde dispositivo y dominio
  const sinId = construirRegistro(mensaje({ key: { remoteJid: '593990000003:14@s.whatsapp.net' }, message: { conversation: 'x' } }));
  assert.equal(sinId._id, `${TS}_593990000003:14@s.whatsapp.net_false`);
  assert.deepEqual([sinId.chat, sinId.from, sinId.numero], ['593990000003:14@s.whatsapp.net', '593990000003', '593990000003']);
});

test('construirRegistro en grupo y con LID: chat es el grupo, from el participante, y numero solo si se resuelve', () => {
  const sesion = tmp();
  fs.writeFileSync(path.join(sesion, 'lid-mapping-12345678901234_reverse.json'), JSON.stringify('593990000002'));
  const grupo = '120363000000000000@g.us';
  const enGrupo = construirRegistro(mensaje({
    key: { remoteJid: grupo, participant: '12345678901234@lid', fromMe: false, id: '3EB0BEEF0003' },
    message: { conversation: 'en el grupo' },
  }), { dirSesion: sesion });
  assert.deepEqual(grupo, enGrupo.chat);
  assert.deepEqual([enGrupo.from, enGrupo.numero], ['12345678901234', '593990000002']);
  assert.equal('chatNombre' in enGrupo, false, 'el nombre del grupo lo pone el servicio');
  const sinMapa = construirRegistro(mensaje({
    key: { remoteJid: '12345678901235@lid', fromMe: false, id: '3EB0BEEF0004' },
    message: { conversation: 'privado por LID' },
  }), { dirSesion: sesion });
  assert.equal(sinMapa.from, '12345678901235');
  assert.equal('numero' in sinMapa, false, 'sin mapa no se inventa');
  assert.equal('numero' in construirRegistro(mensaje({
    key: { remoteJid: '12345678901235@lid', fromMe: false, id: '3EB0BEEF0005' }, message: { conversation: 'x' },
  })), false, 'tampoco sin carpeta de sesión');
  // un mensaje del grupo sin participante no convierte el id del grupo en un número
  const anonimo = construirRegistro(mensaje({
    key: { remoteJid: grupo, fromMe: false, id: '3EB0BEEF0006' }, message: { conversation: 'x' },
  }), { dirSesion: sesion });
  assert.deepEqual([anonimo.chat, anonimo.from], [grupo, '120363000000000000']);
  assert.equal('numero' in anonimo, false);
});
