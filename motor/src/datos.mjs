// Carpeta de datos de BtoChasqui: único módulo que conoce sus rutas y formatos.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

export const VERSION = '0.9.0';
const ES_WINDOWS = process.platform === 'win32';

const MOTORES_VALIDOS = Object.freeze(['whisper', 'apple', 'comando']);
const MODELOS_VALIDOS = Object.freeze(['large-v3-turbo', 'large-v3-turbo-q5_0', 'small', 'base']);

export const CONFIG_DEFECTO = Object.freeze({
  puerto: 7979,
  aprobacion: 'manual',
  pais: '',
  pausaEnvioMs: 1600,
  descargarMedia: true,
  maxAdjuntoMB: 100,
  maxPendientes: 50,
  transcripcion: Object.freeze({
    activa: false,
    comando: '',
    orden: Object.freeze(['whisper', 'apple']),
    idioma: 'es',
    modelo: 'large-v3-turbo-q5_0',
  }),
  chat: { envioDirecto: true },
  grupos: Object.freeze({ permitirEnvio: false }),
  // Versión de WA Web: 'auto' (la vigente que dice WhatsApp) o una fija "a.b.c".
  whatsapp: Object.freeze({ versionWa: 'auto', actualizarBaileys: 'preguntar' }),
  actualizaciones: Object.freeze({ avisar: false }),
  asistente: Object.freeze({
    activo: false, nombre: 'asistente', ia: 'claude-code', modelo: '', quien: 'contactos',
    lista: Object.freeze([]), grupos: false,
    vista: 'app', siFalta: 'terminal', abrir: 'sin_teclear', avisar: true, recursos: false,
    acuse: Object.freeze({ activo: false, texto: '' }), conversacionesHora: 12, turnosHora: 30,
  }),
});

const CARPETAS_BANDEJA = ['pendientes', 'salida', 'enviados', 'rechazados'];
const RE_ID = /^\d{8}-\d{6}-[0-9a-f]{6}$/;
export const RE_VERSION_WA = /^\d+\.\d+\.\d+$/;
export const RE_JID_GRUPO = /^\d{5,25}(-\d{5,15})?@g\.us$/;

export function homeDefecto() {
  return process.env.BTOCHASQUI_HOME || path.join(os.homedir(), '.btochasqui');
}

export function rutas(home = homeDefecto()) {
  const h = path.resolve(home);
  const bandeja = Object.fromEntries(CARPETAS_BANDEJA.map(c => [c, path.join(h, 'bandeja', c)]));
  return {
    home: h,
    config: path.join(h, 'config.json'),
    sesion: path.join(h, 'sesion'),
    estado: path.join(h, 'estado.json'),
    baileysActiva: path.join(h, 'baileys-activa.json'), // qué Baileys cargó el servicio (ficha 006)
    lock: path.join(h, 'servicio.lock'),
    qr: path.join(h, 'qr.txt'),
    mensajes: path.join(h, 'mensajes.jsonl'),
    media: path.join(h, 'media'),
    modelos: path.join(h, 'modelos'),
    asistente: path.join(h, 'asistente'),
    agenda: path.join(h, 'agenda-wa.jsonl'),
    grupos: path.join(h, 'grupos.json'),
    contactos: path.join(h, 'contactos.tsv'),
    respaldos: path.join(h, 'contactos-respaldos'),
    bandeja,
    adjuntos: path.join(h, 'bandeja', 'adjuntos'),
    registro: path.join(h, 'registro.jsonl'),
    credenciales: {
      dir: path.join(h, 'credenciales'),
      agente: path.join(h, 'credenciales', 'token-agente'),
      panel: path.join(h, 'credenciales', 'token-panel'),
    },
  };
}

export function escribirJsonAtomico(ruta, obj, modo = 0o600) {
  const tmp = `${ruta}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', { mode: modo });
  fs.renameSync(tmp, ruta);
}

function leerJson(ruta, porDefecto) {
  try { return JSON.parse(fs.readFileSync(ruta, 'utf8')); } catch { return porDefecto; }
}

// Crea carpetas, permisos, tokens y config por defecto. Idempotente: nunca pisa lo existente.
export function prepararHome(home = homeDefecto()) {
  const r = rutas(home);
  for (const d of [r.home, r.media, r.modelos, r.asistente, r.respaldos, r.credenciales.dir, r.adjuntos, ...Object.values(r.bandeja)]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  }
  if (!ES_WINDOWS) {
    fs.chmodSync(r.home, 0o700);
    fs.chmodSync(r.credenciales.dir, 0o700);
    fs.chmodSync(r.asistente, 0o700);
  }
  for (const t of [r.credenciales.agente, r.credenciales.panel]) {
    try { fs.writeFileSync(t, crypto.randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 }); }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  if (!fs.existsSync(r.config)) escribirJsonAtomico(r.config, CONFIG_DEFECTO);
  return r;
}

export function leerToken(tipo, home = homeDefecto()) {
  const r = rutas(home);
  const ruta = tipo === 'panel' ? r.credenciales.panel : r.credenciales.agente;
  return fs.readFileSync(ruta, 'utf8').trim();
}

// Prueba de identidad del servicio: solo quien tiene el token de panel puede
// calcularla, y el cliente la verifica ANTES de enviar un token a ese puerto.
export function pruebaIdentidad(reto, home = homeDefecto()) {
  if (!/^[0-9a-f]{32,128}$/.test(String(reto))) throw new Error('reto_invalido');
  return crypto.createHmac('sha256', leerToken('panel', home)).update(`btochasqui-identidad:${reto}`).digest('hex');
}

export function leerConfig(home = homeDefecto()) {
  const leida = leerJson(rutas(home).config, {});
  const t = leida.transcripcion || {};
  // Compatibilidad con configs viejas sin `orden`: si ya tenían `comando`, se añade al final.
  const orden = Array.isArray(t.orden)
    ? [...t.orden]
    : (typeof t.comando === 'string' && t.comando.trim()
      ? [...CONFIG_DEFECTO.transcripcion.orden, 'comando']
      : [...CONFIG_DEFECTO.transcripcion.orden]);
  return {
    ...CONFIG_DEFECTO, ...leida,
    transcripcion: { ...CONFIG_DEFECTO.transcripcion, ...t, orden },
    chat: { ...CONFIG_DEFECTO.chat, ...(leida.chat || {}) },
    grupos: { ...CONFIG_DEFECTO.grupos, ...(leida.grupos || {}) },
    whatsapp: { ...CONFIG_DEFECTO.whatsapp, ...(leida.whatsapp || {}) },
    actualizaciones: { ...CONFIG_DEFECTO.actualizaciones, ...(leida.actualizaciones || {}) },
    asistente: {
      ...CONFIG_DEFECTO.asistente, ...(leida.asistente || {}),
      lista: [...(Array.isArray(leida.asistente?.lista) ? leida.asistente.lista : CONFIG_DEFECTO.asistente.lista)],
      acuse: { ...CONFIG_DEFECTO.asistente.acuse, ...(leida.asistente?.acuse || {}) },
    },
  };
}

function validarConfig(c) {
  const entero = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
  if (!entero(c.puerto, 1024, 65535)) throw new Error('config_invalida: puerto');
  if (!['manual', 'automatica'].includes(c.aprobacion)) throw new Error('config_invalida: aprobacion');
  if (typeof c.pais !== 'string' || !/^[A-Z]{0,2}$|^\d{0,3}$/.test(c.pais)) throw new Error('config_invalida: pais');
  if (!entero(c.pausaEnvioMs, 500, 60000)) throw new Error('config_invalida: pausaEnvioMs');
  if (typeof c.descargarMedia !== 'boolean') throw new Error('config_invalida: descargarMedia');
  if (!entero(c.maxAdjuntoMB, 1, 2048)) throw new Error('config_invalida: maxAdjuntoMB');
  if (!entero(c.maxPendientes, 1, 1000)) throw new Error('config_invalida: maxPendientes');
  const t = c.transcripcion;
  if (typeof t?.activa !== 'boolean' || typeof t?.comando !== 'string') throw new Error('config_invalida: transcripcion');
  if (!Array.isArray(t.orden) || t.orden.length === 0 || new Set(t.orden).size !== t.orden.length
      || t.orden.some(m => !MOTORES_VALIDOS.includes(m))) {
    throw new Error('config_invalida: transcripcion.orden');
  }
  if (typeof t.idioma !== 'string' || (t.idioma !== 'auto' && !/^[a-z]{2,3}$/.test(t.idioma))) {
    throw new Error('config_invalida: transcripcion.idioma');
  }
  if (typeof t.modelo !== 'string' || !MODELOS_VALIDOS.includes(t.modelo)) {
    throw new Error('config_invalida: transcripcion.modelo');
  }
  if (typeof c.chat?.envioDirecto !== 'boolean') throw new Error('config_invalida: chat');
  if (typeof c.grupos?.permitirEnvio !== 'boolean') throw new Error('config_invalida: grupos');
  const w = c.whatsapp;
  if (w?.versionWa !== 'auto' && !(typeof w?.versionWa === 'string' && RE_VERSION_WA.test(w.versionWa))) {
    throw new Error('config_invalida: whatsapp.versionWa');
  }
  if (!['preguntar', 'nunca'].includes(w?.actualizarBaileys)) throw new Error('config_invalida: whatsapp.actualizarBaileys');
  if (typeof c.actualizaciones?.avisar !== 'boolean') throw new Error('config_invalida: actualizaciones');
  const a = c.asistente;
  const invalido = campo => { throw new Error(`config_invalida: asistente.${campo}`); };
  if (typeof a?.activo !== 'boolean') invalido('activo');
  if (typeof a.nombre !== 'string' || !/^[\p{L}\p{N}]{3,20}$/u.test(a.nombre.normalize('NFC'))) invalido('nombre');
  if (!['claude-code', 'codex', 'deepseek'].includes(a.ia)) invalido('ia');
  if (typeof a.modelo !== 'string' || !/^(?!-)[A-Za-z0-9._:/-]{0,80}$/.test(a.modelo)) invalido('modelo');
  if (a.ia === 'deepseek' && a.modelo !== ''
    && !/^[A-Za-z0-9][A-Za-z0-9._:-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(a.modelo)) invalido('modelo');
  if (!['todos', 'contactos', 'lista'].includes(a.quien)) invalido('quien');
  if (!Array.isArray(a.lista) || a.lista.length > 200 || a.lista.some(n => typeof n !== 'string' || !/^[1-9]\d{5,14}$/.test(n))) invalido('lista');
  if (typeof a.grupos !== 'boolean') invalido('grupos');
  if (!['app', 'terminal', 'panel'].includes(a.vista)) invalido('vista');
  if (!['terminal', 'panel'].includes(a.siFalta)) invalido('siFalta');
  if (!['siempre', 'sin_teclear', 'nunca'].includes(a.abrir)) invalido('abrir');
  if (typeof a.avisar !== 'boolean') invalido('avisar');
  if (typeof a.recursos !== 'boolean') invalido('recursos');
  if (typeof a.acuse?.activo !== 'boolean' || typeof a.acuse?.texto !== 'string' || a.acuse.texto.length > 500
      || (a.acuse.activo && !a.acuse.texto.trim())) invalido('acuse');
  for (const campo of ['conversacionesHora', 'turnosHora']) if (!entero(a[campo], 1, 200)) invalido(campo);
}

export function guardarConfig(cambios, home = homeDefecto()) {
  const actual = leerConfig(home);
  const claves = Object.keys(CONFIG_DEFECTO);
  const desconocidas = Object.keys(cambios || {}).filter(k => !claves.includes(k));
  if (desconocidas.length) throw new Error(`config_invalida: clave ${desconocidas.join(', ')}`);
  const nueva = { ...actual, ...cambios };
  if (cambios?.transcripcion !== undefined) {
    if (!cambios.transcripcion || typeof cambios.transcripcion !== 'object' || Array.isArray(cambios.transcripcion)) {
      throw new Error('config_invalida: transcripcion');
    }
    const desconocidasT = Object.keys(cambios.transcripcion).filter(k => !Object.hasOwn(CONFIG_DEFECTO.transcripcion, k));
    if (desconocidasT.length) throw new Error(`config_invalida: transcripcion.${desconocidasT.join(', ')}`);
    nueva.transcripcion = { ...actual.transcripcion, ...cambios.transcripcion };
  }
  if (cambios?.chat !== undefined) {
    if (!cambios.chat || typeof cambios.chat !== 'object' || Array.isArray(cambios.chat)) {
      throw new Error('config_invalida: chat');
    }
    const desconocidasChat = Object.keys(cambios.chat).filter(k => !Object.hasOwn(CONFIG_DEFECTO.chat, k));
    if (desconocidasChat.length) throw new Error(`config_invalida: chat.${desconocidasChat.join(', ')}`);
    nueva.chat = { ...actual.chat, ...cambios.chat };
  }
  if (cambios?.grupos !== undefined) {
    if (!cambios.grupos || typeof cambios.grupos !== 'object' || Array.isArray(cambios.grupos)) {
      throw new Error('config_invalida: grupos');
    }
    const desconocidasGrupos = Object.keys(cambios.grupos).filter(k => !Object.hasOwn(CONFIG_DEFECTO.grupos, k));
    if (desconocidasGrupos.length) throw new Error(`config_invalida: grupos.${desconocidasGrupos.join(', ')}`);
    nueva.grupos = { ...actual.grupos, ...cambios.grupos };
  }
  if (cambios?.whatsapp !== undefined) {
    if (!cambios.whatsapp || typeof cambios.whatsapp !== 'object' || Array.isArray(cambios.whatsapp)) {
      throw new Error('config_invalida: whatsapp');
    }
    const desconocidasWa = Object.keys(cambios.whatsapp).filter(k => !Object.hasOwn(CONFIG_DEFECTO.whatsapp, k));
    if (desconocidasWa.length) throw new Error(`config_invalida: whatsapp.${desconocidasWa.join(', ')}`);
    nueva.whatsapp = { ...actual.whatsapp, ...cambios.whatsapp };
  }
  if (cambios?.actualizaciones !== undefined) {
    if (!cambios.actualizaciones || typeof cambios.actualizaciones !== 'object' || Array.isArray(cambios.actualizaciones)) {
      throw new Error('config_invalida: actualizaciones');
    }
    const desconocidasNov = Object.keys(cambios.actualizaciones).filter(k => !Object.hasOwn(CONFIG_DEFECTO.actualizaciones, k));
    if (desconocidasNov.length) throw new Error(`config_invalida: actualizaciones.${desconocidasNov.join(', ')}`);
    nueva.actualizaciones = { ...actual.actualizaciones, ...cambios.actualizaciones };
  }
  if (cambios?.asistente !== undefined) {
    const a = cambios.asistente;
    const objeto = v => v && typeof v === 'object' && !Array.isArray(v);
    if (!objeto(a) || Object.keys(a).some(k => !Object.hasOwn(CONFIG_DEFECTO.asistente, k))) {
      throw new Error('config_invalida: asistente');
    }
    nueva.asistente = { ...actual.asistente, ...a };
    if (a.acuse !== undefined) {
      if (!objeto(a.acuse) || Object.keys(a.acuse).some(k => !Object.hasOwn(CONFIG_DEFECTO.asistente.acuse, k))) {
        throw new Error('config_invalida: asistente.acuse');
      }
      nueva.asistente.acuse = { ...actual.asistente.acuse, ...a.acuse };
    }
  }
  validarConfig(nueva);
  escribirJsonAtomico(rutas(home).config, nueva);
  return nueva;
}

export function leerEstado(home = homeDefecto()) {
  const e = leerJson(rutas(home).estado, null) || { estado: 'detenido', ts: null };
  const edad = e.ts ? Date.now() - Date.parse(e.ts) : Infinity;
  return { ...e, sano: e.estado === 'conectado' && edad < 90000 };
}

// La usa el servicio: fusiona, sella ts (latido) y pid.
export function escribirEstado(cambios, home = homeDefecto()) {
  const r = rutas(home);
  const previo = leerJson(r.estado, {});
  const nuevo = { ...previo, ...cambios, ts: new Date().toISOString(), pid: process.pid, version: VERSION };
  escribirJsonAtomico(r.estado, nuevo);
  return nuevo;
}

// ---- candado: un solo servicio por carpeta de datos -------------------------
function pidVivo(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (e) { return e.code === 'EPERM'; }
}

export function servicioVivo(home = homeDefecto()) {
  const l = leerJson(rutas(home).lock, null);
  if (!l) return false;
  return l.pid === process.pid || pidVivo(l.pid);
}

export function tomarCandado(home = homeDefecto()) {
  const r = rutas(home);
  const l = leerJson(r.lock, null);
  if (l && l.pid !== process.pid && pidVivo(l.pid)) {
    throw new Error(`servicio_ya_activo: pid ${l.pid} sobre ${r.home}`);
  }
  escribirJsonAtomico(r.lock, { pid: process.pid, ts: new Date().toISOString() });
}

export function refrescarCandado(home = homeDefecto()) {
  escribirJsonAtomico(rutas(home).lock, { pid: process.pid, ts: new Date().toISOString() });
}

export function liberarCandado(home = homeDefecto()) {
  const r = rutas(home);
  const l = leerJson(r.lock, null);
  if (l && l.pid === process.pid) fs.rmSync(r.lock, { force: true });
}

// ---- bandeja ---------------------------------------------------------------
export function nuevoId(fecha = new Date()) {
  const iso = fecha.toISOString();
  return `${iso.slice(0, 10).replace(/-/g, '')}-${iso.slice(11, 19).replace(/:/g, '')}-${crypto.randomBytes(3).toString('hex')}`;
}

function dentroDe(ruta, raiz) {
  const rel = path.relative(raiz, ruta);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function identidad(p) {
  const s = fs.statSync(p, { bigint: true });
  return s.ino === 0n ? null : `${s.dev}:${s.ino}`; // inodo 0 = el disco no da identidad fiable
}

// Dos comprobaciones y basta que una prohíba (cierre por defecto):
// 1) texto de rutas canónicas (realpath.native devuelve la grafía real del disco);
// 2) identidad de cada carpeta antecesora (dispositivo + inodo), para otras grafías
//    de la misma carpeta en discos que no distinguen mayúsculas.
// Dentro de la carpeta de datos solo se admite media/ (lo recibido). La copia
// privada de bandeja/adjuntos/ solo vale al revalidar su propio trabajo.
function prohibidoEnHome(real, r, { idTrabajo } = {}) {
  const canon = p => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
  const homeC = canon(r.home);
  const permitidas = [r.media];
  if (idTrabajo && RE_ID.test(idTrabajo)) {
    const propia = path.basename(real);
    if (path.dirname(real) === canon(r.adjuntos) && (propia === idTrabajo || propia.startsWith(`${idTrabajo}.`))) {
      permitidas.push(r.adjuntos);
    }
  }
  const enPermitidaTexto = permitidas.map(canon).some(p => dentroDe(real, p) && real !== p);
  if (dentroDe(real, homeC) && !enPermitidaTexto) return true;

  let idHome;
  try { idHome = identidad(r.home); } catch { return false; }
  if (!idHome) return false;
  const idsPermitidas = new Set(permitidas.map(p => { try { return identidad(p); } catch { return null; } }).filter(Boolean));
  let enPermitida = false;
  for (let dir = path.dirname(real); ; dir = path.dirname(dir)) {
    const id = identidad(dir);
    if (id && idsPermitidas.has(id)) enPermitida = true;
    if (id && id === idHome) return !enPermitida;
    if (path.dirname(dir) === dir) return false;
  }
}

// Copia privada del adjunto: se abre sin seguir enlaces y se comprueba que el
// descriptor abierto es el mismo archivo validado. Lo que se aprueba y se envía
// es esta copia, no un archivo que alguien pueda cambiar después.
function copiarAdjunto(real, destino, maxBytes) {
  const fd = fs.openSync(real, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    const abierto = fs.fstatSync(fd, { bigint: true });
    const ruta = fs.statSync(real, { bigint: true });
    if (!abierto.isFile() || abierto.dev !== ruta.dev || abierto.ino !== ruta.ino) {
      throw new Error('trabajo_invalido: el archivo cambió durante la validación');
    }
    if (abierto.size > BigInt(maxBytes)) throw new Error('adjunto_demasiado_grande');
    const salida = fs.openSync(destino, 'wx', 0o600);
    try {
      const buf = Buffer.alloc(1 << 20);
      for (let pos = 0, n; (n = fs.readSync(fd, buf, 0, buf.length, pos)) > 0; pos += n) fs.writeSync(salida, buf, 0, n);
    } finally { fs.closeSync(salida); }
  } finally { fs.closeSync(fd); }
}

// Un adjunto nunca puede salir de la carpeta de datos (tokens, sesión, libreta):
// dentro de ella solo se admite media/, y la ruta se resuelve con enlaces simbólicos.
function archivoExistente(ruta, campo, home, opciones) {
  if (typeof ruta !== 'string' || !path.isAbsolute(ruta)) throw new Error(`trabajo_invalido: ${campo} debe ser ruta absoluta`);
  let real, st;
  try { real = fs.realpathSync.native(ruta); st = fs.statSync(real); }
  catch { throw new Error(`trabajo_invalido: ${campo} no existe`); }
  if (!st.isFile()) throw new Error(`trabajo_invalido: ${campo} no es un archivo`);
  if (prohibidoEnHome(real, rutas(home), opciones)) {
    throw new Error(`trabajo_invalido: ${campo} dentro de la carpeta de datos solo puede venir de media/`);
  }
  return real;
}

export function nombreGrupoConocido(jid, home = homeDefecto()) {
  const texto = String(jid ?? '').trim();
  if (!RE_JID_GRUPO.test(texto)) return null;
  const grupos = leerJson(rutas(home).grupos, {});
  if (!grupos || typeof grupos !== 'object' || !Object.hasOwn(grupos, texto)) return null;
  const valor = grupos[texto];
  const nombre = typeof valor === 'string'
    ? valor.trim()
    : String(valor?.nombre || valor?.subject || valor?.name || '').trim();
  return nombre || null;
}

export function validarDestino(rawTo, home = homeDefecto()) {
  const texto = String(rawTo ?? '').trim();
  if (texto.endsWith('@g.us')) {
    if (!RE_JID_GRUPO.test(texto)) throw new Error('trabajo_invalido: to');
    if (!leerConfig(home).grupos.permitirEnvio) throw new Error('envio_a_grupos_desactivado');
    const nombre = nombreGrupoConocido(texto, home);
    if (!nombre) throw new Error('grupo_desconocido');
    return { to: texto, nombreGrupo: nombre };
  }
  const to = texto.replace(/[^0-9]/g, '');
  if (to.length < 6 || to.length > 20) throw new Error('trabajo_invalido: to');
  return { to, nombreGrupo: null };
}

// opciones.idTrabajo: solo al revalidar un trabajo guardado (servicio), para aceptar su copia.
export function validarTrabajo(datos, home = homeDefecto(), opciones = {}) {
  const { to, nombreGrupo } = validarDestino(datos?.to, home);
  const t = { to };
  // En un grupo manda su nombre real: un nombre puesto por quien propone no puede
  // hacer pasar el grupo por una persona al aprobar.
  if (nombreGrupo) t.nombre = nombreGrupo.slice(0, 200);
  else if (datos.nombre != null && datos.nombre !== '') t.nombre = String(datos.nombre).slice(0, 200);
  else if (datos.nombre != null) t.nombre = '';
  if (datos.text != null && datos.text !== '') {
    t.text = String(datos.text);
    if (t.text.length > 65536) throw new Error('trabajo_invalido: text demasiado largo');
  }
  if (datos.media != null && datos.audio != null) throw new Error('trabajo_invalido: media y audio a la vez');
  if (datos.media != null) t.media = archivoExistente(datos.media, 'media', home, opciones);
  if (datos.audio != null) {
    t.audio = archivoExistente(datos.audio, 'audio', home, opciones);
    t.ptt = datos.ptt !== false;
    if (datos.seconds != null) {
      const s = Number(datos.seconds);
      if (!Number.isInteger(s) || s <= 0) throw new Error('trabajo_invalido: seconds');
      t.seconds = s;
    }
  }
  if (!t.text && !t.media && !t.audio) throw new Error('trabajo_invalido: sin contenido');
  return t;
}

function contarJson(dir) {
  try { return fs.readdirSync(dir).filter(f => f.endsWith('.json')).length; }
  catch { return 0; }
}

function comprobarCupo(r, config) {
  if (contarJson(r.bandeja.pendientes) + contarJson(r.bandeja.salida) >= config.maxPendientes) {
    throw new Error('demasiados_pendientes');
  }
}

function destinoDe(config, trabajo, humano, forzarPendiente = false) {
  if (forzarPendiente) return 'pendientes';
  if (humano) return config.chat.envioDirecto ? 'salida' : 'pendientes';
  // La aprobación automática cubre solo texto a chats individuales: un adjunto,
  // una nota de voz o un grupo siempre esperan a una persona.
  const esGrupo = RE_JID_GRUPO.test(String(trabajo.to ?? ''));
  const automatica = config.aprobacion === 'automatica' && !trabajo.media && !trabajo.audio && !esGrupo;
  return automatica ? 'salida' : 'pendientes';
}

function escribirTrabajo(r, destino, trabajo) {
  // El .tmp no termina en .json: el servicio nunca lee un trabajo a medio escribir.
  const final = path.join(r.bandeja[destino], `${trabajo.id}.json`);
  const tmp = `${final}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(trabajo, null, 2) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, final);
  return { id: trabajo.id, estado: destino === 'salida' ? 'en_cola' : 'pendiente', trabajo };
}

function sanearNombreArchivo(nombre, defecto) {
  const base = path.basename(String(nombre ?? '').replace(/\\/g, '/'))
    .replace(/[\x00-\x1f\x7f]/g, '')
    .trim()
    .slice(0, 200);
  if (!base || base === '.' || base === '..') return defecto;
  return base;
}

function sanearExtension(nombre, defecto = '.bin') {
  const raw = path.extname(nombre).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10);
  return /^\.[a-z0-9]{1,9}$/.test(raw) ? raw : defecto;
}

export function crearTrabajo(datos, { origen = 'api', home = homeDefecto(), humano = false, forzarPendiente = false } = {}) {
  const r = prepararHome(home);
  const trabajo = { id: nuevoId(), creado: new Date().toISOString(), origen, ...validarTrabajo(datos, home) };
  const config = leerConfig(home);
  // Cupo antes de copiar nada: un agente no puede llenar el disco con pendientes.
  comprobarCupo(r, config);
  for (const campo of ['media', 'audio']) {
    if (!trabajo[campo]) continue;
    const ext = path.extname(trabajo[campo]).toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10);
    const copia = path.join(r.adjuntos, `${trabajo.id}${ext}`);
    copiarAdjunto(trabajo[campo], copia, config.maxAdjuntoMB * 1024 * 1024);
    trabajo.archivoOriginal = trabajo[campo];
    trabajo.fileName = path.basename(trabajo[campo]);
    trabajo[campo] = copia;
  }
  return escribirTrabajo(r, destinoDe(config, trabajo, humano, forzarPendiente), trabajo);
}

// Crea un trabajo sin leer nada del disco del usuario: los bytes subidos se escriben
// una sola vez en bandeja/adjuntos/<id><ext> tras validar destino, tamaño y cupo.
export function crearTrabajoDesdeBytes(datos, { origen = 'panel-chat', home = homeDefecto(), humano = false } = {}) {
  const r = prepararHome(home);
  const config = leerConfig(home);
  const { to, nombreGrupo } = validarDestino(datos?.to, home);
  const trabajo = { id: nuevoId(), creado: new Date().toISOString(), origen, to };
  if (datos.nombre != null && datos.nombre !== '') trabajo.nombre = String(datos.nombre).slice(0, 200);
  else if (nombreGrupo) trabajo.nombre = nombreGrupo.slice(0, 200);
  if (datos.text != null && datos.text !== '') {
    trabajo.text = String(datos.text);
    if (trabajo.text.length > 65536) throw new Error('trabajo_invalido: text demasiado largo');
  }
  const tieneBytes = datos.bytes != null;
  if (tieneBytes) {
    if (!(datos.bytes instanceof Uint8Array)) throw new Error('trabajo_invalido: bytes');
    if (datos.bytes.byteLength === 0) throw new Error('trabajo_invalido: archivo vacio');
    if (datos.tipo !== 'archivo' && datos.tipo !== 'voz') throw new Error('trabajo_invalido: tipo');
    if (datos.tipo === 'voz') {
      trabajo.ptt = datos.ptt !== false;
      if (datos.seconds != null && datos.seconds !== '') {
        const s = Number(datos.seconds);
        if (!Number.isInteger(s) || s <= 0) throw new Error('trabajo_invalido: seconds');
        trabajo.seconds = s;
      }
    }
    if (datos.bytes.byteLength > config.maxAdjuntoMB * 1024 * 1024) throw new Error('adjunto_demasiado_grande');
  } else if (!trabajo.text) {
    throw new Error('trabajo_invalido: sin contenido');
  }
  comprobarCupo(r, config);
  if (tieneBytes) {
    const defecto = datos.tipo === 'voz' ? 'voz.bin' : 'archivo.bin';
    const fileName = sanearNombreArchivo(datos.fileName, defecto);
    const ext = sanearExtension(fileName);
    const copia = path.join(r.adjuntos, `${trabajo.id}${ext}`);
    fs.writeFileSync(copia, datos.bytes, { flag: 'wx', mode: 0o600 });
    trabajo.fileName = fileName;
    if (datos.tipo === 'voz') trabajo.audio = copia;
    else trabajo.media = copia;
  }
  return escribirTrabajo(r, destinoDe(config, trabajo, humano), trabajo);
}

export function moverTrabajo(id, de, a, home = homeDefecto()) {
  if (!RE_ID.test(String(id))) throw new Error('id_invalido');
  if (!CARPETAS_BANDEJA.includes(de) || !CARPETAS_BANDEJA.includes(a)) throw new Error('carpeta_invalida');
  const r = rutas(home);
  const origen = path.join(r.bandeja[de], `${id}.json`);
  const destino = path.join(r.bandeja[a], `${id}.json`);
  if (!fs.existsSync(origen)) throw new Error('no_existe');
  fs.renameSync(origen, destino);
  return destino;
}

export function listarBandeja(home = homeDefecto(), { limite = 50 } = {}) {
  const r = rutas(home);
  const out = {};
  for (const c of CARPETAS_BANDEJA) {
    let archivos = [];
    try { archivos = fs.readdirSync(r.bandeja[c]).filter(f => RE_ID.test(f.replace(/\.json$/, '')) && f.endsWith('.json')); }
    catch {}
    archivos.sort().reverse();
    if (c === 'enviados' || c === 'rechazados') archivos = archivos.slice(0, limite);
    out[c] = archivos.map(f => {
      const t = leerJson(path.join(r.bandeja[c], f), null);
      if (t && c === 'enviados') t.resultado = leerJson(path.join(r.bandeja[c], f.replace(/\.json$/, '.resultado.json')), null);
      return t;
    }).filter(Boolean);
  }
  return out;
}

// ---- mensajes --------------------------------------------------------------
export function normalizarTexto(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// Recorre mensajes.jsonl desde el final en bloques: no carga archivos de decenas de MB.
export function* lineasDesdeElFinal(ruta, bloque = 65536) {
  let fd;
  try { fd = fs.openSync(ruta, 'r'); } catch { return; }
  try {
    let pos = fs.fstatSync(fd).size;
    let resto = Buffer.alloc(0);
    while (pos > 0) {
      const n = Math.min(bloque, pos);
      pos -= n;
      const buf = Buffer.alloc(n);
      fs.readSync(fd, buf, 0, n, pos);
      const junto = Buffer.concat([buf, resto]);
      let fin = junto.length;
      for (let i = junto.length - 1; i >= 0; i--) {
        if (junto[i] === 0x0a) {
          const linea = junto.subarray(i + 1, fin).toString('utf8');
          if (linea.trim()) yield linea;
          fin = i;
        }
      }
      resto = junto.subarray(0, fin);
    }
    const primera = resto.toString('utf8');
    if (primera.trim()) yield primera;
  } finally { fs.closeSync(fd); }
}

export function leerMensajes({ chat, de, q, limite = 50, desde } = {}, home = homeDefecto()) {
  const max = Math.max(1, Math.min(Number(limite) || 50, 500));
  const deN = de ? normalizarTexto(de) : null;
  const qN = q ? normalizarTexto(q) : null;
  const desdeMs = desde ? Date.parse(desde) : null;
  const out = [];
  for (const linea of lineasDesdeElFinal(rutas(home).mensajes)) {
    let m;
    try { m = JSON.parse(linea); } catch { continue; }
    if (desdeMs && Date.parse(m.ts) < desdeMs) break;
    if (m.type === 'protocolMessage') continue;
    if (chat && m.chat !== chat) continue;
    if (deN && ![m.from, m.numero, m.pushName].some(v => normalizarTexto(v).includes(deN))) continue;
    if (qN && !normalizarTexto(m.text).includes(qN)) continue;
    out.push(m);
    if (out.length >= max) break;
  }
  return out.reverse();
}

export function anotarRegistro(evento, home = homeDefecto()) {
  fs.appendFileSync(rutas(home).registro, JSON.stringify({ ts: new Date().toISOString(), ...evento }) + '\n', { mode: 0o600 });
}
