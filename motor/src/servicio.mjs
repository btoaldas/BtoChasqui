// Servicio de BtoChasqui: el único proceso que mantiene la conexión de WhatsApp de una
// carpeta de datos. Lee mensajes y media, despacha la bandeja de salida y publica su
// estado por latido.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import pino from 'pino';
import { makeWASocket, useMultiFileAuthState, downloadMediaMessage, DisconnectReason, fetchLatestWaWebVersion } from '@whiskeysockets/baileys';
import {
  prepararHome, rutas, tomarCandado, refrescarCandado, liberarCandado, escribirEstado,
  escribirJsonAtomico, leerConfig, validarTrabajo, moverTrabajo, listarBandeja, anotarRegistro,
} from './datos.mjs';
import { TIPOS_MEDIA, desenvolver, nombreMedia, guardarMedia, construirRegistro } from './mensajes.mjs';

// Tiempos del contrato (RF-01, RF-02 y RF-09); la prueba los acorta con `tiempos`.
export const TIEMPOS_DEFECTO = Object.freeze({
  latidoMs: 30000, bandejaMs: 2000, vinculadoMs: 10000, esperaBaseMs: 5000, esperaMaximaMs: 60000,
});

const MIME_POR_EXT = {
  '.pdf': 'application/pdf',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xls': 'application/vnd.ms-excel',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.doc': 'application/msword',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.csv': 'text/csv', '.txt': 'text/plain', '.zip': 'application/zip',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime',
  '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg',
};
const ES_OGG = new Set(['.ogg', '.opus']);
const RE_TRABAJO = /^\d{8}-\d{6}-[0-9a-f]{6}\.json$/;
// El candado de datos.mjs no ve dos servicios dentro del mismo proceso: el pid es el suyo.
const activos = new Set();

// '593991234567:7@s.whatsapp.net' → '593991234567'
const cuentaDe = jid => String(jid || '').split('@')[0].split(':')[0] || null;

function leerJson(ruta, porDefecto) {
  try { return JSON.parse(fs.readFileSync(ruta, 'utf8')); } catch { return porDefecto; }
}

// Al reconectar o reiniciar, WhatsApp reentrega lo ya recibido: se cargan los últimos ids.
// Solo la cola del archivo: mensajes.jsonl puede pesar decenas de MB.
function cargarIdsVistos(ruta) {
  const vistos = new Set();
  let renglones = [];
  try {
    const fd = fs.openSync(ruta, 'r');
    try {
      const tam = fs.fstatSync(fd).size;
      const n = Math.min(tam, 8 * 1024 * 1024);
      const buf = Buffer.alloc(n);
      fs.readSync(fd, buf, 0, n, tam - n);
      renglones = buf.toString('utf8').split('\n');
      if (n < tam) renglones.shift(); // el primer renglón leído puede venir cortado
    } finally { fs.closeSync(fd); }
  } catch { return vistos; }
  for (const linea of renglones.filter(Boolean).slice(-5000)) {
    try { const id = JSON.parse(linea)?._id; if (id) vistos.add(id); } catch {}
  }
  return vistos;
}

// Corre una herramienta del sistema; rechaza con code ENOENT si no está instalada.
function ejecutar(comando, args) {
  return new Promise((resolver, rechazar) => {
    const p = spawn(comando, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let salida = '', errores = '';
    p.stdout.on('data', d => { salida += d; });
    p.stderr.on('data', d => { errores = (errores + d).slice(-300); });
    p.on('error', rechazar);
    p.on('close', code => resolver({ code, salida: salida.trim(), errores: errores.trim() }));
  });
}

// Duración opcional: sin ffprobe, o si no puede leerla, el audio sale sin `seconds`.
async function medirDuracion(archivo) {
  let r;
  try {
    r = await ejecutar('ffprobe', ['-v', 'error', '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1', archivo]);
  } catch { return undefined; }
  const segundos = Math.round(Number(r.salida));
  return r.code === 0 && segundos > 0 ? segundos : undefined;
}

// La nota de voz de WhatsApp es OGG/Opus.
async function convertirAudio(entrada, salida) {
  let r;
  try {
    r = await ejecutar('ffmpeg', ['-y', '-nostdin', '-loglevel', 'error', '-i', entrada, '-vn',
      '-map_metadata', '-1', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '64k', '-f', 'ogg', salida]);
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error('falta_ffmpeg');
    throw e;
  }
  if (r.code !== 0) {
    throw new Error(`audio_no_convertido: ffmpeg terminó con código ${r.code}${r.errores ? ` (${r.errores})` : ''}`);
  }
}

// WhatsApp rechaza con 405 una versión de WA Web vencida: la que trae Baileys envejece.
async function versionVigenteWa() {
  const r = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(10_000) });
  if (!r?.isLatest || !Array.isArray(r.version)) throw new Error('version_wa_no_obtenida');
  return r.version;
}

async function crearSocketBaileys(dirSesion, { version } = {}) {
  const { state, saveCreds } = await useMultiFileAuthState(dirSesion);
  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: state,
    logger: pino({ level: 'silent' }),
    browser: ['BtoChasqui', 'Desktop', '1.0'],
    syncFullHistory: false,
    markOnlineOnConnect: false, // no quitarle las notificaciones al teléfono
  });
  sock.ev.on('creds.update', saveCreds);
  return sock;
}

// Mismo contrato que la descarga inyectable: (mensaje, socket).
export function descargarDeBaileys(msg, sock) {
  return downloadMediaMessage(msg, 'buffer', {}, {
    logger: pino({ level: 'silent' }),
    reuploadRequest: sock.updateMediaMessage, // vuelve a pedir el adjunto si su URL venció
  });
}

// libsignal imprime sesiones enteras (claves privadas incluidas) con console.*, y la
// salida del servicio termina en un archivo de registro: solo se dejan pasar textos.
let consolaProtegida = false;
export function protegerConsola() {
  if (consolaProtegida) return;
  consolaProtegida = true;
  for (const metodo of ['log', 'info', 'warn', 'error', 'debug']) {
    const original = console[metodo].bind(console);
    console[metodo] = (...args) => {
      const textos = args.filter(a => typeof a === 'string' || typeof a === 'number' || a instanceof Error)
        .map(a => (a instanceof Error ? a.message : a));
      if (textos.length) original(...textos);
    };
  }
}

// Los registros del servicio son solo del usuario, los cree quien los cree.
export function protegerRegistros(home) {
  for (const nombre of ['servicio.out.log', 'servicio.err.log']) {
    try { fs.chmodSync(path.join(home, nombre), 0o600); } catch {}
  }
}

export async function iniciarServicio({
  home, hastaVincular = false, alQr, crearSocket = crearSocketBaileys,
  descargarMedia = descargarDeBaileys, conApi = true, tiempos = {},
  // Con un socket inyectado (pruebas) no se sale a la red salvo que se inyecte también esto.
  obtenerVersionWa = crearSocket === crearSocketBaileys ? versionVigenteWa : null,
} = {}) {
  const T = { ...TIEMPOS_DEFECTO, ...tiempos };
  const r = prepararHome(home);
  const h = r.home;
  if (activos.has(h)) throw new Error(`servicio_ya_activo: ya corre un servicio de este proceso sobre ${h}`);
  tomarCandado(h); // propaga servicio_ya_activo si otro proceso vivo tiene la carpeta
  activos.add(h);
  protegerConsola();
  protegerRegistros(h);

  let sock = null;
  let estado = '';
  let conectado = false;
  let versionEnUso; // versión de WA Web con la que se abrió el socket actual
  let detenido = false;
  let pausado = false;
  let intentos = 0; // cierres seguidos: la espera de reconexión crece con ellos
  let latido = null;
  let temporizadorReconexion = null;
  let temporizadorBandeja = null;
  let temporizadorFin = null;
  let bandejaOcupada = false;
  let finVinculado = null;
  const intentados = new Set();
  const vistos = cargarIdsVistos(r.mensajes);
  const grupos = leerJson(r.grupos, {});
  const gruposPreguntados = new Map(); // nombre que se está pidiendo ahora
  const mios = new Map(); // id de mensaje enviado → id de su trabajo

  const poner = cambios => {
    if (cambios.estado) estado = cambios.estado;
    return escribirEstado(cambios, h);
  };
  const dormir = ms => new Promise(resolver => setTimeout(resolver, ms));
  const falloInterno = e => anotarRegistro({ evento: 'error_interno', error: String(e?.message || e) }, h);
  // Un fallo dentro de un manejador de eventos no debe tumbar el proceso.
  const seguro = fn => (...args) => {
    try { Promise.resolve(fn(...args)).catch(falloInterno); }
    catch (e) { falloInterno(e); }
  };
  // Un temporal huérfano molesta menos que perder el resultado del envío.
  const borrarTemporal = dir => {
    try { if (dir) fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  };

  async function conectar() {
    if (detenido || pausado) return;
    clearTimeout(temporizadorReconexion);
    poner({ estado: 'conectando' });
    // Vigente si WhatsApp responde; si no, la última que funcionó; si no, la de fábrica.
    const rutaVersion = path.join(h, 'wa-version.json');
    let version, origen;
    try {
      if (!obtenerVersionWa) throw new Error('sin_consulta');
      version = await obtenerVersionWa(); origen = 'vigente';
    }
    catch {
      const guardada = leerJson(rutaVersion, null)?.version;
      if (Array.isArray(guardada) && guardada.length === 3) { version = guardada; origen = 'guardada'; }
      else origen = 'fabrica';
    }
    versionEnUso = version;
    anotarRegistro({ evento: 'version_wa', version: version ? version.join('.') : null, origen }, h);
    if (detenido || pausado) return;
    let s;
    try { s = await crearSocket(r.sesion, { version }); }
    catch (e) {
      anotarRegistro({ evento: 'error_abriendo_socket', error: String(e?.message || e) }, h);
      return reconectar('error_abriendo_socket');
    }
    if (detenido || pausado) { try { s.end(); } catch {} return; }
    sock = s;
    s.ev.on('connection.update', seguro(u => alActualizarConexion(s, u)));
    s.ev.on('messages.upsert', seguro(({ messages, type }) => alMensajes(s, messages, type)));
    s.ev.on('contacts.upsert', seguro(volcarContactos));
    s.ev.on('contacts.update', seguro(volcarContactos));
    s.ev.on('messaging-history.set', seguro(({ contacts }) => volcarContactos(contacts)));
    s.ev.on('messages.update', seguro(actualizarEstados));
  }
  const reabrir = () => conectar().catch(falloInterno);

  function reconectar(codigo, estadoReconexion = 'reconectando') {
    if (detenido || pausado) return;
    const espera = Math.min(T.esperaBaseMs * 2 ** intentos, T.esperaMaximaMs);
    intentos += 1;
    anotarRegistro({ evento: 'reconexion', codigo, esperaMs: espera }, h);
    poner({ estado: estadoReconexion, ultimoError: String(codigo) });
    temporizadorReconexion = setTimeout(reabrir, espera);
  }

  function alActualizarConexion(s, u) {
    if (detenido || s !== sock) return;
    if (u.qr) return alQrNuevo(u.qr);
    if (u.connection === 'connecting') {
      if (estado !== 'esperando_qr') poner({ estado: 'conectando' });
    } else if (u.connection === 'open') alAbrir(s);
    else if (u.connection === 'close') alCerrar(u.lastDisconnect?.error?.output?.statusCode);
  }

  function alQrNuevo(qr) {
    fs.writeFileSync(r.qr, qr, { mode: 0o600 });
    poner({ estado: 'esperando_qr' });
    // alQr es del llamador (la CLI lo pinta): un fallo suyo no debe tirar el servicio.
    Promise.resolve().then(() => alQr?.(qr))
      .catch(e => anotarRegistro({ evento: 'error_al_qr', error: String(e?.message || e) }, h));
  }

  function alAbrir(s) {
    conectado = true;
    intentos = 0;
    if (versionEnUso) {
      try { escribirJsonAtomico(path.join(h, 'wa-version.json'), { version: versionEnUso, ts: new Date().toISOString() }); }
      catch (e) { anotarRegistro({ evento: 'error_guardar_version_wa', error: String(e?.message || e) }, h); }
    }
    fs.rmSync(r.qr, { force: true });
    const cuenta = cuentaDe(s.user?.id);
    poner({ estado: 'conectado', cuenta, conectadoDesde: new Date().toISOString() });
    arrancarBandeja();
    if (hastaVincular && finVinculado) {
      clearTimeout(temporizadorFin);
      temporizadorFin = setTimeout(
        () => detener().then(() => finVinculado.resolver({ cuenta })), T.vinculadoMs);
    }
  }

  function alCerrar(codigo) {
    sock = null;
    conectado = false;
    clearTimeout(temporizadorFin);
    clearInterval(temporizadorBandeja);
    temporizadorBandeja = null;
    poner({ conectadoDesde: null });
    anotarRegistro({ evento: 'desconectado', codigo }, h);
    // 515 («reinicia para terminar»): se encadena en el mismo proceso, sin espera.
    if (codigo === DisconnectReason.restartRequired) return reabrir();
    if (codigo === DisconnectReason.loggedOut) return cerrarSesion();
    if (codigo === DisconnectReason.timedOut && estado === 'esperando_qr') return vencerQr();
    if (codigo === DisconnectReason.connectionReplaced) {
      anotarRegistro({ evento: 'conexion_reemplazada' }, h);
      return reconectar(codigo, 'conexion_reemplazada');
    }
    reconectar(codigo);
  }

  // La sesión se aparta y nunca se borra: volver a vincular es decisión del dueño.
  function cerrarSesion() {
    const f = new Date().toISOString();
    const sello = `${f.slice(0, 10).replace(/-/g, '')}-${f.slice(11, 19).replace(/:/g, '')}`;
    let destino = path.join(h, `sesion.cerrada-${sello}`);
    for (let n = 2; fs.existsSync(destino); n++) destino = path.join(h, `sesion.cerrada-${sello}-${n}`);
    if (fs.existsSync(r.sesion)) {
      try { fs.renameSync(r.sesion, destino); }
      catch (e) { anotarRegistro({ evento: 'error_apartar_sesion', error: String(e?.message || e) }, h); }
    }
    anotarRegistro({ evento: 'sesion_cerrada', apartada_en: destino }, h);
    poner({ estado: 'sesion_cerrada', cuenta: null, conectadoDesde: null, ultimoError: 'sesion_cerrada' });
    if (hastaVincular) terminarVinculado(new Error('sesion_cerrada'));
  }

  function vencerQr() {
    fs.rmSync(r.qr, { force: true }); // ya no es vigente: nadie debe escanearlo
    anotarRegistro({ evento: 'qr_vencido' }, h);
    poner({ estado: 'qr_vencido', ultimoError: 'qr_vencido' });
    if (hastaVincular) terminarVinculado(new Error('qr_vencido'));
  }

  function terminarVinculado(error) {
    return detener({ ultimoError: error.message })
      .then(() => finVinculado?.rechazar(error));
  }

  async function alMensajes(s, messages, type) {
    if (type !== 'notify' && type !== 'append') return;
    const { descargarMedia: bajar } = leerConfig(h);
    for (const msg of messages || []) {
      if (detenido || s !== sock) break;
      if (!msg.message || String(msg.key?.remoteJid || '').includes('status@broadcast')) continue;
      try {
        const rec = construirRegistro(msg, { dirSesion: r.sesion });
        if (vistos.has(rec._id)) continue;
        vistos.add(rec._id);
        rec.chatNombre = await nombreDeGrupo(s, rec.chat);
        if (bajar && TIPOS_MEDIA[rec.type]) await bajarMedia(s, msg, rec);
        fs.appendFileSync(r.mensajes, JSON.stringify(rec) + '\n', { mode: 0o600 });
      } catch (e) {
        anotarRegistro({ evento: 'error_mensaje', id: msg.key?.id, error: String(e?.message || e) }, h);
      }
    }
  }

  // El nombre del grupo se pregunta una sola vez, aunque lleguen mensajes suyos a la
  // vez, y queda en grupos.json.
  function nombreDeGrupo(s, chat) {
    if (!chat.endsWith('@g.us')) return Promise.resolve(undefined);
    if (grupos[chat]) return Promise.resolve(grupos[chat]);
    if (!gruposPreguntados.has(chat)) {
      const promesa = Promise.resolve().then(() => s.groupMetadata(chat))
        .then(meta => {
          const nombre = meta?.subject || '';
          if (nombre) {
            grupos[chat] = nombre;
            escribirJsonAtomico(r.grupos, grupos);
          }
          return nombre || undefined;
        }, () => undefined)
        .finally(() => gruposPreguntados.delete(chat));
      gruposPreguntados.set(chat, promesa);
    }
    return gruposPreguntados.get(chat);
  }

  async function bajarMedia(s, msg, rec) {
    const inner = desenvolver(msg.message);
    try {
      if (inner[rec.type]?.fileName) rec.mediaNombre = inner[rec.type].fileName;
      const buf = await descargarMedia(msg, s);
      rec.media = guardarMedia(r.media, nombreMedia(rec, inner, rec.type), buf);
    } catch (e) { rec.mediaError = String(e?.message || e); }
  }

  // La agenda que entrega WhatsApp no queda en la sesión: se vuelca para la libreta.
  function volcarContactos(contactos) {
    for (const c of contactos || []) {
      if (!c?.id || !(c.name || c.notify || c.verifiedName)) continue;
      try {
        fs.appendFileSync(r.agenda, JSON.stringify({ ts: new Date().toISOString(), id: c.id,
          lid: c.lid, phoneNumber: c.phoneNumber, name: c.name, notify: c.notify,
          verifiedName: c.verifiedName }) + '\n', { mode: 0o600 });
      } catch {}
    }
  }

  function actualizarEstados(updates) {
    for (const u of updates || []) {
      const status = u?.update?.status;
      if (status === undefined) continue;
      anotarRegistro({ evento: 'estado_mensaje', id: u.key?.id, chat: u.key?.remoteJid, status }, h);
      // 2 servidor, 3 entregado, 4 leído. Solo avanza: un recibo tardío no hace retroceder.
      const idTrabajo = u.key?.id && mios.get(u.key.id);
      if (idTrabajo && [2, 3, 4].includes(status)) guardarEstadoEnvio(idTrabajo, status);
    }
  }

  function guardarEstadoEnvio(idTrabajo, status) {
    const ruta = path.join(r.bandeja.enviados, `${idTrabajo}.resultado.json`);
    const res = leerJson(ruta, null);
    if (!res?.success || !(status > (res.estado ?? 0))) return;
    try { escribirJsonAtomico(ruta, { ...res, estado: status }); }
    catch (e) { anotarRegistro({ evento: 'error_estado_envio', id: idTrabajo, error: String(e?.message || e) }, h); }
  }

  function arrancarBandeja() {
    if (temporizadorBandeja) return;
    temporizadorBandeja = setInterval(() => { procesarBandeja().catch(falloInterno); }, T.bandejaMs);
    procesarBandeja().catch(falloInterno);
  }

  // Solo bandeja/salida/: lo de pendientes/ espera la aprobación de una persona.
  async function procesarBandeja() {
    const s = sock;
    if (detenido || !s || !conectado || bandejaOcupada) return;
    let archivos;
    try { archivos = fs.readdirSync(r.bandeja.salida).filter(f => RE_TRABAJO.test(f)).sort(); }
    catch { return; }
    if (!archivos.length) return;
    bandejaOcupada = true;
    try {
      const { pausaEnvioMs } = leerConfig(h);
      for (const [i, archivo] of archivos.entries()) {
        if (detenido || sock !== s) break;
        // Un trabajo cuyo traslado falló sigue en salida/: en este proceso no se reenvía.
        if (intentados.has(archivo)) continue;
        if (i > 0) await dormir(pausaEnvioMs); // anti-ráfaga
        if (detenido || sock !== s) break;
        intentados.add(archivo);
        await enviarTrabajo(s, archivo);
      }
    } finally { bandejaOcupada = false; }
  }

  async function enviarTrabajo(s, archivo) {
    const id = archivo.slice(0, -'.json'.length);
    let jid = null;
    let temporal = null;
    let resultado;
    try {
      const crudo = JSON.parse(fs.readFileSync(path.join(r.bandeja.salida, archivo), 'utf8'));
      // Se vuelve a validar al enviar: el archivo pudo cambiar desde que se creó el trabajo.
      const t = validarTrabajo(crudo, h, { idTrabajo: id });
      if (t.to.endsWith('@g.us')) {
        jid = t.to;
      } else {
        jid = t.to.length > 13 ? `${t.to}@lid` : `${t.to}@s.whatsapp.net`;
        if (jid.endsWith('@s.whatsapp.net')) jid = await jidCanonico(s, t.to, jid);
      }
      const listo = t.audio ? await contenidoAudio(t) : contenidoAdjunto(t, crudo);
      temporal = listo.temporal;
      const res = await s.sendMessage(jid, listo.content);
      resultado = { success: true, to: jid, message_id: res?.key?.id, ts: new Date().toISOString(), estado: 2 };
      if (resultado.message_id) mios.set(resultado.message_id, id);
    } catch (e) {
      resultado = {
        success: false, ...(jid ? { to: jid } : {}), error: String(e?.message || e), ts: new Date().toISOString(),
      };
    } finally {
      borrarTemporal(temporal);
    }
    // Se aparta el trabajo antes de escribir el resultado: si algo se corta aquí, no se reenvía.
    moverTrabajo(id, 'salida', 'enviados', h);
    escribirJsonAtomico(path.join(r.bandeja.enviados, `${id}.resultado.json`), resultado);
    anotarRegistro({ evento: 'envio', id, ...resultado }, h);
  }

  // jid canónico: quien migró a LID no recibe en el jid de número.
  async function jidCanonico(s, numero, jid) {
    let info;
    try {
      const arr = await s.onWhatsApp(numero);
      info = Array.isArray(arr) ? arr[0] : arr;
    } catch (e) {
      // Una avería de la consulta no impide el envío, salvo que ya se sepa que el número no existe.
      if (String(e?.message || e).includes('numero_no_esta')) throw e;
      return jid;
    }
    if (!info || info.exists === false) throw new Error('numero_no_esta_en_whatsapp');
    return info.jid || jid;
  }

  function contenidoAdjunto(t, crudo) {
    const texto = t.text || undefined;
    if (!t.media) return { content: { text: t.text } };
    // Nombre y tipo tal como los eligió quien creó el trabajo, no la ruta resuelta.
    const original = crudo.media;
    const mime = MIME_POR_EXT[path.extname(original).toLowerCase()] || 'application/octet-stream';
    const datos = fs.readFileSync(t.media);
    if (mime.startsWith('image/')) return { content: { image: datos, mimetype: mime, caption: texto } };
    if (mime.startsWith('video/')) return { content: { video: datos, mimetype: mime, caption: texto } };
    return { content: { document: datos, mimetype: mime, fileName: crudo.fileName || path.basename(original), caption: texto } };
  }

  async function contenidoAudio(t) {
    let temporal = null;
    let archivo = t.audio;
    if (!ES_OGG.has(path.extname(t.audio).toLowerCase())) {
      temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-voz-'));
      archivo = path.join(temporal, 'voz.ogg');
      try { await convertirAudio(t.audio, archivo); }
      catch (e) { borrarTemporal(temporal); throw e; }
    }
    return {
      temporal,
      content: {
        audio: fs.readFileSync(archivo), ptt: t.ptt !== false, mimetype: 'audio/ogg; codecs=opus',
        seconds: t.seconds || await medirDuracion(t.audio),
      },
    };
  }

  async function detener({ ultimoError } = {}) {
    if (detenido) return;
    detenido = true;
    clearInterval(latido);
    clearTimeout(temporizadorReconexion);
    clearInterval(temporizadorBandeja);
    clearTimeout(temporizadorFin);
    process.removeListener('SIGTERM', alSenal);
    process.removeListener('SIGINT', alSenal);
    const s = sock;
    sock = null;
    conectado = false;
    try { Promise.resolve(s?.end()).catch(() => {}); } catch {}
    liberarCandado(h);
    activos.delete(h);
    // La carpeta ya está libre: si el estado no se puede escribir, se anota y no estorba.
    try { poner({ estado: 'detenido', ...(ultimoError ? { ultimoError } : {}) }); }
    catch (e) { try { falloInterno(e); } catch {} }
  }

  // Sin sesión no hay credenciales: la conexión nueva trae un QR.
  function vincularDeNuevo() {
    if (estado !== 'sesion_cerrada' && estado !== 'qr_vencido') throw new Error('ya_vinculado');
    pausado = false;
    return reabrir();
  }

  async function pausar() {
    if (detenido) return;
    pausado = true;
    clearTimeout(temporizadorReconexion);
    clearInterval(temporizadorBandeja);
    temporizadorBandeja = null;
    clearTimeout(temporizadorFin);
    const s = sock;
    sock = null;
    conectado = false;
    fs.rmSync(r.qr, { force: true });
    try { await Promise.resolve(s?.end()); } catch {}
    anotarRegistro({ evento: 'pausado' }, h);
    poner({ estado: 'pausado', conectadoDesde: null });
  }

  async function reanudar() {
    if (detenido || !pausado) return;
    pausado = false;
    intentos = 0;
    anotarRegistro({ evento: 'reanudado' }, h);
    await reabrir();
  }

  // Solo se desvincula con WhatsApp avisado: sin conexión o si logout() falla, el
  // teléfono seguiría mostrando el equipo, así que no se aparta nada.
  async function desvincular() {
    if (detenido) return;
    if (!sock || !conectado || typeof sock.logout !== 'function') throw new Error('desvincular_requiere_conexion');
    try { await sock.logout(); }
    catch (e) {
      anotarRegistro({ evento: 'error_logout', error: String(e?.message || e) }, h);
      throw new Error('desvincular_fallido');
    }
    pausado = false;
    clearTimeout(temporizadorReconexion);
    clearInterval(temporizadorBandeja);
    temporizadorBandeja = null;
    clearTimeout(temporizadorFin);
    const s = sock;
    sock = null;
    conectado = false;
    fs.rmSync(r.qr, { force: true });
    try { s?.end?.(); } catch {}
    cerrarSesion();
  }

  function alSenal() { detener().finally(() => process.exit(0)); }

  // Cualquier fallo del arranque libera la carpeta antes de propagar el error.
  try {
    poner({ estado: 'iniciando', cuenta: null, conectadoDesde: null, ultimoError: undefined });
    latido = setInterval(() => { poner({}); refrescarCandado(h); }, T.latidoMs);
    // Los recibos de lo enviado antes de una parada siguen llegando: se reconocen por su resultado.
    for (const t of listarBandeja(h, { limite: 500 }).enviados) {
      if (t.resultado?.message_id) mios.set(t.resultado.message_id, t.id);
    }
    if (conApi) {
      try {
        const { iniciarApi } = await import('./api.mjs');
        await iniciarApi({ home: h, servicio: { vincularDeNuevo, pausar, reanudar, desvincular } });
      } catch (e) {
        const error = String(e?.message || e);
        anotarRegistro({ evento: 'sin_api', error }, h);
        poner({ ultimoError: `sin_api: ${error}` });
      }
    }
    process.on('SIGTERM', alSenal);
    process.on('SIGINT', alSenal);
    await reabrir();
    if (!hastaVincular) return { detener, vincularDeNuevo, pausar, reanudar, desvincular };
    return await new Promise((resolver, rechazar) => { finVinculado = { resolver, rechazar }; });
  } catch (e) {
    await detener();
    throw e;
  }
}
