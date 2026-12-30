// Servicio de BtoChasqui: el único proceso que mantiene la conexión de WhatsApp de una
// carpeta de datos. Lee mensajes y media, despacha la bandeja de salida y publica su
// estado por latido.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import pino from 'pino';
import {
  prepararHome, rutas, tomarCandado, refrescarCandado, liberarCandado, escribirEstado,
  escribirJsonAtomico, leerConfig, RE_VERSION_WA, validarTrabajo, moverTrabajo, listarBandeja, anotarRegistro, VERSION,
} from './datos.mjs';
import { TIPOS_MEDIA, desenvolver, nombreMedia, guardarMedia, construirRegistro } from './mensajes.mjs';
import { crearAsistente } from './asistente.mjs';
import {
  cargarBaileys, leerManifiesto, instalarBaileys, activarPuntero, quitarPrueba, revertirPuntero, leerPuntero,
  URL_COMPAT, CLAVE_PUBLICA_COMPAT, PREFIJO_REGISTRO, RE_VERSION_BAILEYS, RE_OFERTA, ofertaDe,
} from './baileys.mjs';

// Tiempos del contrato (RF-01, RF-02 y RF-09) y el plazo de prueba de una Baileys nueva;
// la prueba los acorta con `tiempos`.
export const TIEMPOS_DEFECTO = Object.freeze({
  latidoMs: 30000, bandejaMs: 2000, vinculadoMs: 10000, esperaBaseMs: 5000, esperaMaximaMs: 60000,
  pruebaBaileysMs: 120000,
});
// Cierres seguidos sin abrir a partir de los que se ofrece actualizar Baileys.
const UMBRAL_CIERRES = 5;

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

// Del error de una actualización se publica solo el código: lo anterior a «:» de
// `huella_invalida: node_modules/x`, o el `code` cuando el mensaje no lo lleva delante
// («EACCES, Permission denied '/…'»). El detalle va al registro, que es privado.
const codigoEstable = e => {
  const codigo = /^[A-Za-z0-9_]+(?=:|$)/.exec(String(e?.message ?? e))?.[0] ?? e?.code;
  return typeof codigo === 'string' && /^[A-Za-z0-9_]+$/.test(codigo) ? codigo : 'error_interno';
};

// Copia de la sesión tal como estaba antes de que una Baileys en prueba la tocara (la nueva
// reescribe claves y credenciales en sesion/). Nunca se borra ni se restaura sola: es el
// respaldo del que tira el dueño si hace falta. Devuelve su ruta, o null si no hay sesión.
function respaldarSesion(sesion, home, version) {
  if (!fs.existsSync(sesion)) return null;
  const f = new Date().toISOString();
  const sello = `${f.slice(0, 10).replace(/-/g, '')}-${f.slice(11, 19).replace(/:/g, '')}`;
  let destino = path.join(home, `sesion.antes-baileys-${version}-${sello}`);
  for (let n = 2; fs.existsSync(destino); n++) destino = path.join(home, `sesion.antes-baileys-${version}-${sello}-${n}`);
  fs.cpSync(sesion, destino, { recursive: true }); // conserva el modo de los archivos…
  // …pero no el de las carpetas: la copia nace 0700 y las interiores toman el de la sesión.
  fs.chmodSync(destino, 0o700);
  const igualarCarpetas = (desde, hasta) => {
    for (const n of fs.readdirSync(desde)) {
      const a = path.join(desde, n), b = path.join(hasta, n);
      if (!fs.statSync(a).isDirectory()) continue;
      fs.chmodSync(b, fs.statSync(a).mode & 0o777);
      igualarCarpetas(a, b);
    }
  };
  igualarCarpetas(sesion, destino);
  return destino;
}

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

// De la Baileys cargada salen las piezas que usa el servicio. No se importa Baileys de
// forma estática: así el servicio puede cambiar de versión en caliente (ficha 006).
export function piezasDe(B) {
  return {
    versionVigenteWa: async () => {
      // WhatsApp rechaza con 405 una versión de WA Web vencida: la que trae Baileys envejece.
      const r = await B.fetchLatestWaWebVersion({ signal: AbortSignal.timeout(10_000) });
      if (!r?.isLatest || !Array.isArray(r.version)) throw new Error('version_wa_no_obtenida');
      return r.version;
    },
    crearSocket: async (dirSesion, { version } = {}) => {
      const { state, saveCreds } = await B.useMultiFileAuthState(dirSesion);
      const sock = B.makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger: pino({ level: 'silent' }),
        browser: ['BtoChasqui', 'Desktop', '1.0'],
        syncFullHistory: false,
        markOnlineOnConnect: false, // no quitarle las notificaciones al teléfono
      });
      sock.ev.on('creds.update', saveCreds);
      return sock;
    },
    // Mismo contrato que la descarga inyectable: (mensaje, socket).
    descargar: (msg, sock) => B.downloadMediaMessage(msg, 'buffer', {}, {
      logger: pino({ level: 'silent' }),
      reuploadRequest: sock.updateMediaMessage, // vuelve a pedir el adjunto si su URL venció
    }),
  };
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
  home, hastaVincular = false, alQr, crearSocket, descargarMedia, conApi = true, tiempos = {},
  // Con un socket inyectado (pruebas) no se sale a red salvo que se inyecte también esto.
  obtenerVersionWa,
  // Inyectables para las pruebas de la actualización de Baileys (006).
  fetch: traer, urlCompat = URL_COMPAT, clavePublica = CLAVE_PUBLICA_COMPAT, prefijoRegistro = PREFIJO_REGISTRO,
  motorDir, importarBaileys = cargarBaileys,
  // Y cómo se persiste la confirmación de una prueba (así se provoca un disco que falla).
  quitarPrueba: quitarDeDisco = quitarPrueba,
  crearMotorAsistente = crearAsistente,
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
  let cierres = 0;  // todo cierre seguido sin abrir: desde UMBRAL_CIERRES se ofrece actualizar Baileys
  let rechazos = 0; // cierres 405 seguidos: el primero reintenta en seguida y el segundo da la versión por rechazada
  let latido = null;
  let temporizadorReconexion = null;
  let temporizadorBandeja = null;
  let temporizadorFin = null;
  let bandejaOcupada = false;
  let asistente = null;
  let finVinculado = null;
  // Baileys en uso y su actualización asistida (006).
  let generacion = 0;        // intento de conexión vigente: lo que termine de un intento viejo se descarta
  let cargada = null;        // { modulo, version, origen, dir }
  let piezas = null;
  let socketPropio = !crearSocket;            // no se inyectó socket: se usa el de la Baileys cargada
  let consultaPropia = socketPropio && obtenerVersionWa == null;
  let descargaPropia = !descargarMedia;
  let prueba = null;         // { version, desde } mientras una Baileys nueva demuestra que conecta
  let temporizadorPrueba = null;
  let cambiando = false;     // hay un cambio de Baileys en curso (instalar o volver atrás): no cabe otro
  let progresoBaileys = null; // el último {fase, version, error} publicado
  const intentados = new Set();
  const vistos = cargarIdsVistos(r.mensajes);
  const grupos = leerJson(r.grupos, {});
  const gruposPreguntados = new Map(); // nombre que se está pidiendo ahora
  const mios = new Map(); // id de mensaje enviado → id de su trabajo

  const poner = cambios => {
    if (cambios.estado) estado = cambios.estado;
    // Se derivan del momento y se reescriben en cada latido, también si cambia la config.
    return escribirEstado({
      cierresSeguidos: cierres,
      ofrecerActualizacion: leerConfig(h).whatsapp.actualizarBaileys === 'preguntar'
        && (estado === 'version_rechazada' || cierres >= UMBRAL_CIERRES),
      ...cambios,
    }, h);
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

  // Cada intento lleva su generación: cambiar de módulo, pausar o detener la adelanta, y lo
  // que termine de un intento anterior (una consulta o un socket tardío) se descarta.
  async function conectar() {
    if (detenido || pausado) return;
    clearTimeout(temporizadorReconexion);
    const g = ++generacion;
    poner({ estado: 'conectando' });
    const rutaVersion = path.join(h, 'wa-version.json');
    let version, origen;
    const fija = leerConfig(h).whatsapp.versionWa;
    if (typeof fija === 'string' && RE_VERSION_WA.test(fija)) {
      version = fija.split('.').map(Number); origen = 'fija';
    } else {
      // Vigente si WhatsApp responde; si no, la última que funcionó; si no, la de fábrica.
      try {
        if (!obtenerVersionWa) throw new Error('sin_consulta');
        version = await obtenerVersionWa(); origen = 'vigente';
      } catch {
        const guardada = leerJson(rutaVersion, null)?.version;
        if (Array.isArray(guardada) && guardada.length === 3) { version = guardada; origen = 'guardada'; }
        else origen = 'fabrica';
      }
    }
    if (g !== generacion) return;
    versionEnUso = version;
    anotarRegistro({ evento: 'version_wa', version: version ? version.join('.') : null, origen }, h);
    poner({ versionWa: version ? version.join('.') : null, origenVersionWa: origen });
    if (prueba && !temporizadorPrueba) arrancarPrueba();
    let s;
    try { s = await crearSocket(r.sesion, { version }); }
    catch (e) {
      if (g !== generacion) return;
      anotarRegistro({ evento: 'error_abriendo_socket', error: String(e?.message || e) }, h);
      return reconectar('error_abriendo_socket');
    }
    if (g !== generacion) { try { s.end(); } catch {} return; } // sin logout: no era su turno
    sock = s;
    s.ev.on('connection.update', seguro(u => alActualizarConexion(s, u)));
    s.ev.on('messages.upsert', seguro(({ messages, type }) => alMensajes(s, messages, type)));
    s.ev.on('contacts.upsert', seguro(volcarContactos));
    s.ev.on('contacts.update', seguro(volcarContactos));
    s.ev.on('messaging-history.set', seguro(({ contacts }) => volcarContactos(contacts)));
    s.ev.on('messages.update', seguro(actualizarEstados));
  }
  const reabrir = () => conectar().catch(falloInterno);

  // `forzarEspera` fija la espera (la versión rechazada espera siempre el máximo).
  function reconectar(codigo, estadoReconexion = 'reconectando', forzarEspera = null) {
    if (detenido || pausado) return;
    const espera = forzarEspera ?? Math.min(T.esperaBaseMs * 2 ** intentos, T.esperaMaximaMs);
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
    cierres = 0;
    rechazos = 0;
    if (prueba) confirmarPrueba();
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
    cierres += 1;
    clearTimeout(temporizadorFin);
    clearInterval(temporizadorBandeja);
    temporizadorBandeja = null;
    poner({ conectadoDesde: null });
    anotarRegistro({ evento: 'desconectado', codigo }, h);
    const DR = cargada.modulo.DisconnectReason;
    // 515 («reinicia para terminar»): se encadena en el mismo proceso, sin espera.
    if (codigo === DR.restartRequired) return reabrir();
    // Durante la prueba un 401 no es definitivo: puede ser cosa de la Baileys nueva. Se
    // vuelve a la anterior, que reconecta y, si el cierre es de verdad, lo recibe ella.
    if (codigo === DR.loggedOut) {
      if (prueba) {
        anotarRegistro({ evento: 'baileys_prueba_logout', version: prueba.version }, h);
        return volverAtras().catch(falloInterno);
      }
      return cerrarSesion();
    }
    if (codigo === DR.timedOut && estado === 'esperando_qr') return vencerQr();
    if (codigo === DR.connectionReplaced) {
      anotarRegistro({ evento: 'conexion_reemplazada' }, h);
      return reconectar(codigo, 'conexion_reemplazada');
    }
    if (codigo === 405) return alRechazarVersion();
    reconectar(codigo);
  }

  // WhatsApp rechazó con 405 la versión de WA Web. La primera vez se reabre sin esperar
  // (con la versión recién consultada); si vuelve a ocurrir, se da por rechazada y se
  // reintenta con la espera máxima. Abrir conexión pone el contador a cero.
  function alRechazarVersion() {
    if (rechazos === 0) {
      rechazos = 1;
      anotarRegistro({ evento: 'version_wa_rechazada', reintento: 'inmediato' }, h);
      return reabrir();
    }
    rechazos += 1;
    anotarRegistro({ evento: 'version_wa_rechazada', reintento: 'espera_maxima' }, h);
    reconectar(405, 'version_rechazada', T.esperaMaximaMs);
  }

  // ---- actualización asistida de Baileys (RF-03) --------------------------------
  // La conexión tiene que estar activa para probar una Baileys: pausada o sin sesión no se
  // abre socket y no habría forma de confirmarla.
  const conexionParada = () => pausado || estado === 'sesion_cerrada' || estado === 'qr_vencido';
  const manifiesto = () => ({ url: urlCompat, clave: clavePublica, fetch: traer, version: VERSION, actual: cargada.version, prefijoRegistro, home: h });
  const publicarProgreso = (fase, version, error = null) => {
    progresoBaileys = { fase, version, error };
    poner({ actualizacionBaileys: progresoBaileys });
  };

  // La Baileys nueva queda en prueba hasta que abre una conexión: si no lo hace en el
  // plazo, vuelve sola a la anterior. El plazo corre con el reloj de pared desde `desde`:
  // tras una pausa queda lo que faltaba, no otro plazo entero.
  function arrancarPrueba() {
    clearTimeout(temporizadorPrueba);
    if (prueba.pausadaEn) prueba.desde += Date.now() - prueba.pausadaEn; // la pausa no cuenta
    prueba.pausadaEn = null;
    temporizadorPrueba = setTimeout(() => {
      temporizadorPrueba = null;
      volverAtras().catch(falloInterno);
    }, Math.max(0, T.pruebaBaileysMs - (Date.now() - prueba.desde)));
    publicarProgreso('conectando', prueba.version);
  }

  function confirmarPrueba() {
    const { version } = prueba;
    const anterior = leerPuntero(h)?.anterior?.version ?? null;
    // Primero se persiste y solo después se olvida en memoria: si el disco falla, la prueba
    // sigue (con su plazo) y la conexión no se interrumpe.
    try { quitarDeDisco(h); }
    catch (e) { return anotarRegistro({ evento: 'error_confirmar_baileys', version, error: String(e?.message || e) }, h); }
    clearTimeout(temporizadorPrueba);
    temporizadorPrueba = null;
    prueba = null;
    anotarRegistro({ evento: 'baileys_actualizada', version, anterior }, h);
    publicarProgreso('lista', version);
  }

  // Cambia la Baileys en uso sin cerrar la sesión: cierra el socket vigente (sin logout) y,
  // si la conexión está activa, vuelve a conectar con el módulo nuevo.
  async function cambiarDeModulo(nueva) {
    generacion++; // lo que aún esté abriendo con el módulo anterior ya no cuenta
    cargada = nueva;
    piezas = piezasDe(nueva.modulo);
    if (socketPropio) crearSocket = piezas.crearSocket;
    if (consultaPropia) obtenerVersionWa = piezas.versionVigenteWa;
    if (descargaPropia) descargarMedia = piezas.descargar;
    poner({ baileys: { version: nueva.version, origen: nueva.origen }, conectadoDesde: null });
    clearTimeout(temporizadorReconexion);
    clearInterval(temporizadorBandeja);
    temporizadorBandeja = null;
    clearTimeout(temporizadorFin);
    const s = sock;
    sock = null;
    conectado = false;
    fs.rmSync(r.qr, { force: true });
    try { await Promise.resolve(s?.end()); } catch {}
    intentos = 0;
    cierres = 0;
    rechazos = 0;
    if (!conexionParada()) await reabrir();
  }

  // Vuelve a la Baileys anterior (a la de fábrica si no la había) y reconecta con ella. Solo
  // mira `anterior` del puntero: nunca vuelve a consultar el manifiesto.
  async function volverAtras() {
    if (cambiando) return;
    cambiando = true;
    try {
      clearTimeout(temporizadorPrueba);
      temporizadorPrueba = null;
      const dejada = cargada;
      prueba = null;
      const anterior = revertirPuntero(h);
      const nueva = await importarBaileys({ home: h, motorDir });
      anotarRegistro({ evento: 'baileys_revertida', version: dejada.version, anterior: anterior?.version ?? null }, h);
      publicarProgreso('revertida', dejada.version);
      await cambiarDeModulo(nueva);
    } finally { cambiando = false; }
  }

  async function buscarActualizacion() {
    const entrada = await leerManifiesto(manifiesto());
    // `oferta` identifica el contenido exacto de lo que se ofrece: actualizar la exige.
    return { disponible: entrada ? { version: entrada.baileys, notas: entrada.notas, oferta: ofertaDe(entrada) } : null };
  }

  // Arranca la actualización en segundo plano. Lo que se rechaza al momento (ajuste en
  // «nunca», otra en curso, versión que no es tal) rechaza; el resto se cuenta en
  // estado.json (`actualizacionBaileys`) y en el registro.
  function actualizarBaileys(version, oferta) {
    if (detenido) return Promise.reject(new Error('servicio_detenido'));
    if (leerConfig(h).whatsapp.actualizarBaileys === 'nunca') return Promise.reject(new Error('actualizacion_desactivada'));
    if (cambiando || prueba) return Promise.reject(new Error('actualizacion_en_curso'));
    if (conexionParada()) return Promise.reject(new Error('actualizacion_requiere_conexion'));
    if (typeof version !== 'string' || !RE_VERSION_BAILEYS.test(version)) return Promise.reject(new Error('version_invalida'));
    if (typeof oferta !== 'string' || !RE_OFERTA.test(oferta)) return Promise.reject(new Error('oferta_invalida'));
    cambiando = true;
    correrActualizacion(version, oferta).catch(falloInterno);
    return Promise.resolve({ version });
  }

  async function correrActualizacion(version, oferta) {
    try {
      publicarProgreso('descargando', version); // el manifiesto y después los paquetes
      // El manifiesto se vuelve a leer y verificar: la versión pedida tiene que ser la que
      // ofrece ahora, y con el mismo contenido que vio quien aceptó la oferta.
      const entrada = await leerManifiesto(manifiesto());
      if (!entrada || entrada.baileys !== version) throw new Error('version_no_ofrecida');
      if (ofertaDe(entrada) !== oferta) throw new Error('oferta_cambiada');
      const instalada = await instalarBaileys({ entrada, motorDir, fetch: traer, prefijoRegistro, alAvance: fase => publicarProgreso(fase, version) });
      if (detenido) return; // se detuvo a mitad: la carpeta instalada queda sin usar
      // Antes de que la nueva toque la sesión, una copia de cómo estaba. Si no se puede
      // copiar, no se activa: sin respaldo no hay prueba.
      const sesionAntes = respaldarSesion(r.sesion, h, version);
      anotarRegistro({ evento: 'baileys_instalada', version, dir: instalada.dir, ...(sesionAntes ? { sesion_antes: sesionAntes } : {}) }, h);
      activarPuntero({
        version: instalada.version,
        dir: instalada.dir,
        anterior: cargada.origen === 'actualizada' ? { version: cargada.version, dir: cargada.dir } : null,
        prueba: { desde: new Date().toISOString() },
      }, h);
      const nueva = await importarBaileys({ home: h, motorDir });
      if (nueva.origen !== 'actualizada' || nueva.version !== instalada.version) {
        revertirPuntero(h);
        throw new Error('baileys_no_cargada');
      }
      prueba = { version: nueva.version, desde: Date.now() };
      await cambiarDeModulo(nueva);
    } catch (e) {
      const error = String(e?.message || e);
      anotarRegistro({ evento: 'baileys_actualizacion_fallida', version, error }, h);
      publicarProgreso('fallida', version, codigoEstable(e)); // el código; el detalle, en el registro
    } finally {
      cambiando = false;
    }
  }

  // Volver a la anterior a petición. Durante la prueba también vale: es darla por perdida.
  async function revertirBaileys() {
    if (detenido) throw new Error('servicio_detenido');
    if (cambiando) throw new Error('actualizacion_en_curso');
    if (conexionParada()) throw new Error('actualizacion_requiere_conexion');
    if (!prueba && cargada.origen !== 'actualizada') throw new Error('no_hay_anterior');
    await volverAtras();
  }

  // Lo que el panel enseña en Estado. `anterior` es a lo que se volvería: null si no hay
  // adónde, y `origen: 'fabrica'` si lo anterior era la de fábrica.
  function estadoBaileys() {
    const p = leerPuntero(h);
    return {
      actual: cargada.version,
      origen: cargada.origen,
      anterior: cargada.origen !== 'actualizada' ? null
        : p.anterior ? { version: p.anterior.version, origen: 'actualizada' } : { version: null, origen: 'fabrica' },
      prueba: prueba ? { version: prueba.version, desde: new Date(prueba.desde).toISOString() } : null,
      config: leerConfig(h).whatsapp,
      actualizacionBaileys: progresoBaileys,
    };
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
        // Primero se registra el mensaje. Una avería del asistente nunca lo pierde.
        try { await asistente?.recibir(rec); }
        catch (e) { anotarRegistro({ evento: 'error_asistente', error: codigoEstable(e) }, h); }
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
      // Baileys no reconoce todos estos envoltorios en la descarga. El circular
      // usa el mismo contenido y transporte que un video normal.
      const { ptvMessage, ...resto } = inner;
      const mensaje = ptvMessage ? { ...resto, videoMessage: ptvMessage } : inner;
      const normalizado = mensaje === msg.message ? msg : { ...msg, message: mensaje };
      const buf = await descargarMedia(normalizado, s);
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
    generacion++;
    clearInterval(latido);
    clearTimeout(temporizadorReconexion);
    clearTimeout(temporizadorPrueba);
    clearInterval(temporizadorBandeja);
    clearTimeout(temporizadorFin);
    try { await asistente?.detener(); }
    catch (e) { try { falloInterno(e); } catch {} }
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
    generacion++; // un socket que aún esté abriendo ya no cuenta
    clearTimeout(temporizadorReconexion);
    // El plazo de una Baileys en prueba se detiene con la conexión: al reanudar sigue por
    // donde iba (arrancarPrueba descuenta el tiempo de pausa).
    if (prueba) prueba.pausadaEn = Date.now();
    clearTimeout(temporizadorPrueba);
    temporizadorPrueba = null;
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
    // Lo que dejó la ejecución anterior sobre la conexión y sobre una actualización ya no vale.
    poner({ estado: 'iniciando', cuenta: null, conectadoDesde: null, ultimoError: undefined,
      versionWa: null, origenVersionWa: null, actualizacionBaileys: undefined });
    latido = setInterval(() => { poner({}); refrescarCandado(h); }, T.latidoMs);
    // Los recibos de lo enviado antes de una parada siguen llegando: se reconocen por su resultado.
    for (const t of listarBandeja(h, { limite: 500 }).enviados) {
      if (t.resultado?.message_id) mios.set(t.resultado.message_id, t.id);
    }
    // Una prueba cuyo plazo ya pasó con el proceso parado no se retoma: antes de cargar nada
    // se vuelve a la anterior. El plazo cuenta con el reloj de pared.
    const pendiente = leerPuntero(h);
    if (pendiente?.prueba && Date.now() - (Date.parse(pendiente.prueba.desde) || 0) > T.pruebaBaileysMs) {
      const anterior = revertirPuntero(h);
      anotarRegistro({ evento: 'baileys_revertida', version: pendiente.version ?? null, anterior: anterior?.version ?? null, motivo: 'plazo_vencido_al_arrancar' }, h);
      publicarProgreso('revertida', pendiente.version ?? null);
    }
    cargada = await importarBaileys({ home: h, motorDir });
    piezas = piezasDe(cargada.modulo);
    if (socketPropio) crearSocket = piezas.crearSocket;
    if (consultaPropia) obtenerVersionWa = piezas.versionVigenteWa;
    if (descargaPropia) descargarMedia = piezas.descargar;
    // Una actualización a la que el proceso anterior no llegó a probar sigue en prueba: queda
    // de su plazo lo que no haya pasado con el reloj, y cuenta en cuanto conecte.
    const enPrueba = leerPuntero(h)?.prueba;
    if (cargada.origen === 'actualizada' && enPrueba) prueba = { version: cargada.version, desde: Date.parse(enPrueba.desde) || Date.now() };
    poner({ baileys: { version: cargada.version, origen: cargada.origen } });
    try {
      asistente = crearMotorAsistente({ home: h });
      await asistente.iniciar();
    } catch (e) {
      try { await asistente?.detener(); } catch {}
      asistente = null;
      anotarRegistro({ evento: 'error_asistente', error: codigoEstable(e) }, h);
    }
    if (conApi) {
      try {
        const { iniciarApi } = await import('./api.mjs');
        await iniciarApi({
          home: h,
          servicio: { vincularDeNuevo, pausar, reanudar, desvincular, buscarActualizacion, actualizarBaileys, revertirBaileys, estadoBaileys, asistente },
        });
      } catch (e) {
        const error = String(e?.message || e);
        anotarRegistro({ evento: 'sin_api', error }, h);
        poner({ ultimoError: `sin_api: ${error}` });
      }
    }
    process.on('SIGTERM', alSenal);
    process.on('SIGINT', alSenal);
    await reabrir();
    if (!hastaVincular) {
      return { detener, vincularDeNuevo, pausar, reanudar, desvincular, buscarActualizacion, actualizarBaileys, revertirBaileys, estadoBaileys, asistente };
    }
    return await new Promise((resolver, rechazar) => { finVinculado = { resolver, rechazar }; });
  } catch (e) {
    await detener();
    throw e;
  }
}
