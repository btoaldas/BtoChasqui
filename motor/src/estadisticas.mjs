// Estadisticas acotadas a los ultimos N dias, sin cargar mensajes.jsonl en memoria.
import fs from 'node:fs';
import path from 'node:path';
import { rutas } from './datos.mjs';
import { leerLibreta, normalizarNumero } from './contactos.mjs';

function* lineasArchivo(archivo, tamano = 64 * 1024) {
  let fd;
  try { fd = fs.openSync(archivo, 'r'); }
  catch (error) { if (error.code === 'ENOENT') return; else throw error; }
  try {
    const bloque = Buffer.alloc(tamano);
    let resto = Buffer.alloc(0);
    for (;;) {
      const leidos = fs.readSync(fd, bloque, 0, bloque.length, null);
      if (!leidos) break;
      const datos = Buffer.concat([resto, bloque.subarray(0, leidos)]);
      let inicio = 0;
      for (let i = 0; i < datos.length; i++) {
        if (datos[i] !== 0x0a) continue;
        const linea = datos.subarray(inicio, i).toString('utf8').replace(/\r$/, '');
        if (linea.trim()) yield linea;
        inicio = i + 1;
      }
      resto = datos.subarray(inicio);
    }
    const ultima = resto.toString('utf8').replace(/\r$/, '');
    if (ultima.trim()) yield ultima;
  } finally {
    fs.closeSync(fd);
  }
}

function diasUtc(cantidad) {
  const hoy = new Date();
  hoy.setUTCHours(0, 0, 0, 0);
  const salida = [];
  for (let diferencia = cantidad - 1; diferencia >= 0; diferencia--) {
    const fecha = new Date(hoy);
    fecha.setUTCDate(fecha.getUTCDate() - diferencia);
    salida.push(fecha.toISOString().slice(0, 10));
  }
  return salida;
}

function leerGrupos(archivo) {
  try {
    const grupos = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    return grupos && typeof grupos === 'object' ? grupos : {};
  } catch {
    return {};
  }
}

function nombreGrupo(valor) {
  if (typeof valor === 'string') return valor;
  return valor?.nombre || valor?.subject || valor?.name || null;
}

function numeroDeChat(chat, numeroMensaje, home) {
  const crudo = numeroMensaje || String(chat || '').split('@')[0].split(':')[0];
  const digitos = String(crudo || '').replace(/\D/g, '');
  if (!digitos) return null;
  return normalizarNumero(digitos, '', home) || digitos;
}

function mediaConfinada(archivo, directorioMedia) {
  if (typeof archivo !== 'string' || !archivo) return null;
  try {
    const real = fs.realpathSync.native(archivo);
    const raiz = fs.realpathSync.native(directorioMedia);
    const relativo = path.relative(raiz, real);
    if (!relativo || relativo.startsWith('..') || path.isAbsolute(relativo)) return null;
    const estado = fs.statSync(real);
    return estado.isFile() ? { real, bytes: estado.size } : null;
  } catch {
    return null;
  }
}

export function calcular(home, { dias = 30 } = {}) {
  const cantidad = Number(dias);
  if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 3660) {
    const error = new Error('dias_invalido');
    error.code = 'dias_invalido';
    throw error;
  }

  const r = rutas(home);
  const clavesDias = diasUtc(cantidad);
  const porDiaMapa = new Map(clavesDias.map(dia => [dia, { dia, recibidos: 0, enviados: 0 }]));
  const porTipo = {};
  const chats = new Map();
  const nombresEnMensajes = new Map();
  const numerosChat = new Map();
  const medias = new Map();
  let total = 0;

  for (const linea of lineasArchivo(r.mensajes)) {
    let mensaje;
    try { mensaje = JSON.parse(linea); } catch { continue; }
    if (mensaje.type === 'protocolMessage') continue;
    const instante = Date.parse(mensaje.ts);
    if (!Number.isFinite(instante)) continue;
    const dia = new Date(instante).toISOString().slice(0, 10);
    const contadorDia = porDiaMapa.get(dia);
    if (!contadorDia) continue;

    if (mensaje.fromMe === true) contadorDia.enviados++;
    else contadorDia.recibidos++;
    total++;
    const tipo = String(mensaje.type || 'desconocido');
    porTipo[tipo] = (porTipo[tipo] || 0) + 1;

    const chat = String(mensaje.chat || '');
    if (chat) {
      chats.set(chat, (chats.get(chat) || 0) + 1);
      if (mensaje.chatNombre) nombresEnMensajes.set(chat, String(mensaje.chatNombre));
      const numero = numeroDeChat(chat, mensaje.numero, home);
      if (numero) numerosChat.set(chat, numero);
    }

    if (mensaje.media) {
      const media = mediaConfinada(mensaje.media, r.media);
      if (media) medias.set(media.real, media.bytes);
    }
  }

  const grupos = leerGrupos(r.grupos);
  const contactos = new Map(leerLibreta(home).map(contacto => [contacto.numero, contacto.nombre]));
  const topChats = [...chats.entries()]
    .map(([chat, totalChat]) => ({
      chat,
      nombre: nombresEnMensajes.get(chat)
        || nombreGrupo(grupos[chat])
        || contactos.get(numerosChat.get(chat))
        || null,
      total: totalChat,
    }))
    .sort((a, b) => b.total - a.total || a.chat.localeCompare(b.chat))
    .slice(0, 10);

  return {
    porDia: [...porDiaMapa.values()],
    topChats,
    porTipo,
    total,
    mediaBytes: [...medias.values()].reduce((suma, bytes) => suma + bytes, 0),
  };
}
