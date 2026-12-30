// Mensajes de WhatsApp: funciones puras sobre lo que entrega Baileys.
import fs from 'node:fs';
import path from 'node:path';

// WhatsApp envuelve el contenido en estas claves; se desenvuelven antes de decidir el tipo.
const ENVOLTORIOS = ['ephemeralMessage', 'viewOnceMessage', 'viewOnceMessageV2',
  'viewOnceMessageV2Extension', 'documentWithCaptionMessage', 'associatedChildMessage'];
// Claves de servicio que viajan junto al contenido: ninguna es el tipo del mensaje.
const CLAVES_DE_SERVICIO = new Set(['messageContextInfo', 'senderKeyDistributionMessage']);

// Tipos con adjunto y su extensión cuando el mensaje no trae fileName ni un subtipo corto.
export const TIPOS_MEDIA = Object.freeze({
  imageMessage: 'jpg', videoMessage: 'mp4', ptvMessage: 'mp4', audioMessage: 'ogg',
  documentMessage: 'bin', stickerMessage: 'webp',
});

export function desenvolver(m) {
  for (let i = 0; i < 5 && m; i++) {
    const envoltorio = ENVOLTORIOS.find(k => m[k]?.message);
    if (!envoltorio) break;
    m = m[envoltorio].message;
  }
  return m || {};
}

export function tipoDe(m) {
  const todas = Object.keys(m || {});
  const claves = todas.filter(k => !CLAVES_DE_SERVICIO.has(k));
  return claves.find(k => k === 'conversation' || k.endsWith('Message')) || claves[0] || todas[0] || '?';
}

export function extraerTexto(m) {
  if (!m) return '';
  m = desenvolver(m);
  const contactos = m.contactsArrayMessage?.contacts || (m.contactMessage ? [m.contactMessage] : []);
  if (contactos.length) return contactos.map(c => {
    const vcard = String(c.vcard || '').replace(/\r?\n[ \t]/g, '');
    const nombre = c.displayName || /^FN:(.*)$/m.exec(vcard)?.[1]?.trim() || '';
    const numeros = [...vcard.matchAll(/^TEL[^\r\n]*:([^\r\n]*)/gmi)].map(l => {
      const waid = /waid=(\d+)/i.exec(l[0])?.[1];
      return waid || l[1].replace(/\D/g, '');
    }).filter(Boolean);
    return [nombre, ...new Set(numeros)].filter(Boolean).join(': ');
  }).filter(Boolean).join('\n');
  const ubicacion = m.locationMessage || m.liveLocationMessage;
  if (ubicacion) return [ubicacion.name || ubicacion.caption, ubicacion.address,
    [ubicacion.degreesLatitude, ubicacion.degreesLongitude].filter(v => v != null).join(', ')]
    .filter(Boolean).join(': ');
  return m.conversation
    || m.extendedTextMessage?.text
    || m.imageMessage?.caption
    || m.videoMessage?.caption
    || m.ptvMessage?.caption
    || m.documentMessage?.caption
    || m.reactionMessage?.text
    || '';
}

// <fecha>_<remitente>_<idmensaje>.<ext>: el id va en el nombre porque varios adjuntos del
// mismo segundo y del mismo remitente compartían fecha_remitente.ext y cada uno pisaba al anterior.
export function nombreMedia({ ts, from, _id }, inner, tipo) {
  const adjunto = inner[tipo] || {};
  let ext = path.extname(adjunto.fileName || '').slice(1).replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  if (!ext) {
    // El subtipo MIME solo si es corto (el de Office da nombres larguísimos).
    const sub = ((adjunto.mimetype || '').split('/')[1] || '').split(';')[0].replace(/[^a-z0-9]/gi, '');
    ext = (sub && sub.length <= 5) ? sub : TIPOS_MEDIA[tipo];
  }
  // El remitente viene de la red: fuera del nombre no puede llevar separadores de ruta.
  const fecha = String(ts ?? '').replace(/[:.]/g, '');
  const remitente = String(from ?? '').replace(/[^0-9A-Za-z]/g, '');
  const id = String(_id ?? '').replace(/[^A-Za-z0-9]/g, '').slice(0, 64);
  return `${fecha}_${remitente}${id ? `_${id}` : ''}.${ext}`;
}

// Creación exclusiva: nunca sobrescribe. Si el nombre existe, prueba _2, _3…
// Devuelve la ruta con la que quedó guardado.
export function guardarMedia(dir, nombre, buf) {
  const ext = path.extname(nombre);
  const base = nombre.slice(0, nombre.length - ext.length);
  for (let n = 1; n <= 1000; n++) {
    const p = path.join(dir, n === 1 ? nombre : `${base}_${n}${ext}`);
    try { fs.writeFileSync(p, buf, { flag: 'wx', mode: 0o600 }); return p; }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  throw new Error(`sin nombre libre para ${nombre}`);
}

// LID → número con el mapa inverso que escribe Baileys en la carpeta de sesión
// (lid-mapping-<lid>_reverse.json, con el número como cadena JSON).
// Sin mapa válido devuelve null: no se inventa un número.
export function resolverLid(lid, dirSesion) {
  const usuario = String(lid ?? '').replace(/\D/g, '');
  if (!usuario || !dirSesion) return null;
  let valor;
  try { valor = JSON.parse(fs.readFileSync(path.join(dirSesion, `lid-mapping-${usuario}_reverse.json`), 'utf8')); }
  catch { return null; }
  const crudo = typeof valor === 'string' ? valor : valor?.pnl ?? valor?.pn ?? valor?.phoneNumber;
  const numero = String(crudo ?? '').replace(/\D/g, '');
  return /^\d{6,15}$/.test(numero) ? numero : null;
}

// '593991234567:7@s.whatsapp.net' → ['593991234567', 's.whatsapp.net']
function partirJid(jid) {
  const [usuario = '', dominio = ''] = String(jid).split('@');
  return [usuario.replace(/:\d+$/, ''), dominio];
}

// Registro de mensajes.jsonl (§2.2), sin media: la agrega el servicio al descargarla.
export function construirRegistro(msg, { dirSesion } = {}) {
  const key = msg.key || {};
  const chat = key.remoteJid || '';
  const [from, dominio] = partirJid(key.participant || chat);
  const inner = desenvolver(msg.message);
  const rec = {
    _id: key.id || `${msg.messageTimestamp}_${chat}_${!!key.fromMe}`,
    ts: new Date(Number(msg.messageTimestamp) * 1000).toISOString(),
    chat,
    from,
  };
  let numero = null;
  if (dominio.endsWith('lid')) numero = resolverLid(from, dirSesion);
  else if (dominio.endsWith('s.whatsapp.net')) numero = from;
  if (numero) rec.numero = numero;
  return Object.assign(rec, {
    pushName: msg.pushName || '',
    fromMe: !!key.fromMe,
    type: tipoDe(inner),
    text: extraerTexto(inner),
  });
}
