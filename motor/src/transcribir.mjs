// Transcripción local de audio con respaldo en orden (whisper, apple, comando),
// cola de una ejecución a la vez y caché junto al archivo de media/.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { escribirJsonAtomico, homeDefecto, leerConfig, rutas } from './datos.mjs';
import { CATALOGO, modeloDisponible } from './modelos.mjs';

const ejecutar = promisify(execFile);
const DIR_NATIVOS = fileURLToPath(new URL('../nativos/', import.meta.url));
const TIEMPO_MAXIMO_MS = 10 * 60 * 1000;
const MAX_BUFFER = 16 * 1024 * 1024;
const MAX_COLA_ESPERA = 10;
const MARCAS = /\{(archivo|wav)\}/g;
const MOTORES_VALIDOS = new Set(['whisper', 'apple', 'comando']);

// Cola de una transcripción a la vez por proceso con tope de 10 esperando.
let cola = Promise.resolve();
let activos = 0; // 1 ejecutando + hasta MAX_COLA_ESPERA esperando
function encolar(tarea) {
  if (activos > MAX_COLA_ESPERA) {
    return Promise.reject(new Error('cola_llena'));
  }
  activos++;
  const turno = cola.then(tarea, tarea);
  const liberar = () => { activos--; };
  cola = turno.then(liberar, liberar);
  return turno;
}

function esMacos26OMas(release) {
  const mayor = Number.parseInt(String(release ?? '').split('.')[0], 10);
  return Number.isInteger(mayor) && mayor >= 25;
}

function resolverRelease(opciones, plataforma) {
  if (opciones.release !== undefined) return opciones.release;
  return plataforma === process.platform ? os.release() : '25.0.0';
}

function dentroDe(ruta, raiz) {
  const rel = path.relative(raiz, ruta);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function esEjecutable(ruta, plataforma) {
  if (!ruta) return false;
  try {
    if (!fs.statSync(ruta).isFile()) return false;
    if (plataforma !== 'win32') fs.accessSync(ruta, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function buscarEnPath(nombre, plataforma) {
  const pathEnv = process.env.PATH || '';
  for (const dir of pathEnv.split(path.delimiter)) {
    if (!dir) continue;
    const candidato = path.join(dir, nombre);
    if (esEjecutable(candidato, plataforma)) return candidato;
  }
  return null;
}

function binarioWhisper({ dirNativos, binarios, plataforma }) {
  if (binarios && Object.hasOwn(binarios, 'whisper')) {
    return esEjecutable(binarios.whisper, plataforma) ? binarios.whisper : null;
  }
  const nombre = plataforma === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
  const incluido = path.join(dirNativos, nombre);
  if (esEjecutable(incluido, plataforma)) return incluido;
  return buscarEnPath(nombre, plataforma);
}

function binarioApple({ dirNativos, binarios, plataforma }) {
  if (plataforma !== 'darwin') return null;
  if (binarios && Object.hasOwn(binarios, 'apple')) {
    return esEjecutable(binarios.apple, plataforma) ? binarios.apple : null;
  }
  const incluido = path.join(dirNativos, 'btochasqui-voz');
  return esEjecutable(incluido, plataforma) ? incluido : null;
}

function binarioFfmpeg({ binarios }) {
  if (binarios && Object.hasOwn(binarios, 'ffmpeg')) return binarios.ffmpeg;
  return 'ffmpeg';
}

// Divide la plantilla en argumentos como haría un shell, pero sin shell: los
// espacios separan y las comillas agrupan. La barra invertida es literal
// (separa carpetas en Windows).
function argumentos(plantilla) {
  const args = [];
  let actual = '', comilla = null, empezado = false;
  for (const c of plantilla) {
    if (comilla) {
      if (c === comilla) comilla = null; else actual += c;
    } else if (c === "'" || c === '"') {
      comilla = c; empezado = true;
    } else if (/\s/.test(c)) {
      if (empezado) { args.push(actual); actual = ''; empezado = false; }
    } else {
      actual += c; empezado = true;
    }
  }
  if (comilla) throw new Error('comando_invalido: comillas sin cerrar');
  if (empezado) args.push(actual);
  return args;
}

// Cada marcador se sustituye dentro de su argumento y execFile entrega los
// argumentos tal cual al programa: un nombre con espacios o `;` sigue siendo uno.
function sustituir(arg, valores) {
  let salida = '', desde = 0;
  for (const m of arg.matchAll(MARCAS)) {
    salida += arg.slice(desde, m.index) + valores[m[1]];
    desde = m.index + m[0].length;
  }
  return salida + arg.slice(desde);
}

// Por defecto (API y MCP) solo vale un archivo de media/: un nombre o una ruta que,
// resuelta con realpath, quede dentro. Una ruta absoluta cualquiera solo la admite
// la CLI local con { permitirAbsoluta: true }.
function resolver(archivo, home, permitirAbsoluta) {
  if (typeof archivo !== 'string' || !archivo.trim()) throw new Error('archivo_invalido');
  const absoluto = path.isAbsolute(archivo);
  // Sin permiso para rutas absolutas, la ruta se juzga antes de tocar el disco:
  // fuera de media/ siempre es archivo_invalido, exista o no (no se revela).
  if (!(absoluto && permitirAbsoluta)) {
    const lexica = path.resolve(rutas(home).media, archivo);
    if (!dentroDe(lexica, path.resolve(rutas(home).media))) throw new Error('archivo_invalido: fuera de media/');
  }
  // media/ puede no existir aún (instalación recién hecha): una ruta absoluta de la CLI vale igual.
  let media = null;
  try { media = fs.realpathSync(rutas(home).media); } catch {}
  let real;
  try {
    if (!absoluto && !media) throw new Error();
    real = fs.realpathSync(absoluto ? archivo : path.resolve(media, archivo));
  } catch { throw new Error('archivo_no_existe'); }
  if (!fs.statSync(real).isFile()) throw new Error('archivo_no_existe');
  const enMedia = Boolean(media) && dentroDe(real, media);
  if (!(absoluto && permitirAbsoluta) && !enMedia) throw new Error('archivo_invalido: fuera de media/');
  return { real, enMedia };
}

const recortar = s => String(s ?? '').trim().slice(0, 500);

export function leerCacheTranscripcion(archivo, home = homeDefecto()) {
  if (typeof archivo !== 'string' || !archivo.trim()) return null;
  let real, media;
  try {
    media = fs.realpathSync(rutas(home).media);
    const candidato = path.isAbsolute(archivo) ? archivo : path.resolve(media, archivo);
    real = fs.realpathSync(candidato);
  } catch { return null; }
  if (!dentroDe(real, media)) return null;
  try {
    const datos = JSON.parse(fs.readFileSync(`${real}.transcripcion.json`, 'utf8'));
    if (typeof datos?.texto === 'string' && typeof datos?.motor === 'string') {
      return { texto: datos.texto, motor: datos.motor };
    }
  } catch {}
  return null;
}

function leerCacheRuta(real) {
  try {
    const datos = JSON.parse(fs.readFileSync(`${real}.transcripcion.json`, 'utf8'));
    if (typeof datos?.texto === 'string' && typeof datos?.motor === 'string') {
      return { texto: datos.texto, motor: datos.motor };
    }
  } catch {}
  return null;
}

function escribirCacheRuta(real, { texto, motor }) {
  escribirJsonAtomico(`${real}.transcripcion.json`, { texto, motor, ts: new Date().toISOString() }, 0o600);
}

function cabecera(archivo) {
  const fd = fs.openSync(archivo, 'r'), firma = Buffer.alloc(12);
  try { fs.readSync(fd, firma, 0, firma.length, 0); } finally { fs.closeSync(fd); }
  return firma;
}
export function formatoVideo(archivo) {
  const firma = cabecera(archivo);
  if (firma.toString('latin1', 4, 8) === 'ftyp') return 'mov';
  if (firma.readUInt32BE(0) === 0x1a45dfa3) return 'matroska';
  return null;
}
function formatoAudio(archivo) {
  const firma = cabecera(archivo), inicio = firma.toString('latin1');
  if (inicio.startsWith('OggS')) return 'ogg';
  if (inicio.startsWith('RIFF') && inicio.slice(8, 12) === 'WAVE') return 'wav';
  if (inicio.startsWith('fLaC')) return 'flac';
  if (inicio.startsWith('#!AMR')) return 'amr';
  if (firma[0] === 0xff && (firma[1] & 0xf6) === 0xf0) return 'aac';
  if (inicio.startsWith('ID3') || firma[0] === 0xff && (firma[1] & 0xe0) === 0xe0) return 'mp3';
  return null;
}
async function convertirConFfmpeg(real, wav, ctx) {
  const formato = formatoVideo(real) || formatoAudio(real);
  if (!formato) throw new Error('formato_media_no_reconocido');
  const ffmpeg = binarioFfmpeg(ctx);
  if (!ffmpeg) throw new Error('ffmpeg_no_disponible');
  try {
    await ejecutar(ffmpeg, ['-nostats', '-loglevel', 'error', '-y', '-f', formato, '-protocol_whitelist', 'file', '-i', real, '-ar', '16000', '-ac', '1', wav], {
      timeout: ctx.tiempoMaximoMs, killSignal: 'SIGKILL', maxBuffer: ctx.maxBuffer,
      windowsHide: true, shell: false,
    });
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error('ffmpeg_no_disponible');
    if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error('ffmpeg_salida_demasiada');
    if (e.killed) throw new Error('ffmpeg_interrumpido: tiempo máximo de 10 minutos agotado');
    if (e.signal) throw new Error(`ffmpeg_interrumpido: ${e.signal}`);
    throw new Error(`ffmpeg_fallido: ${recortar(e.stderr || e.message)}`);
  }
}

async function convertirAWavParaWhisper(real, wav, ctx) {
  if (ctx.plataforma === 'darwin' && esMacos26OMas(ctx.release)) {
    const voz = binarioApple(ctx);
    if (voz) {
      try {
        await ejecutar(voz, ['--wav', real, wav], {
          timeout: ctx.tiempoMaximoMs, killSignal: 'SIGKILL', maxBuffer: ctx.maxBuffer,
          windowsHide: true, shell: false,
        });
        return;
      } catch {
        // Si btochasqui-voz --wav falla, cae a ffmpeg (RF-06).
      }
    }
  }
  await convertirConFfmpeg(real, wav, ctx);
}

async function ejecutarWhisper(real, t, home, ctx) {
  const bin = binarioWhisper(ctx);
  if (!bin) throw new Error('whisper_no_disponible');
  const modelo = modeloDisponible(home, t.modelo, { catalogo: ctx.catalogo });
  if (!modelo) throw new Error('modelo_no_descargado');

  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-wav-'));
  try {
    const wav = path.join(temporal, 'audio.wav');
    await convertirAWavParaWhisper(real, wav, ctx);
    const hilos = Math.max(1, Math.floor((os.cpus()?.length || 1) / 2));
    const idioma = t.idioma || 'es';
    const args = ['-m', modelo.ruta, '-f', wav, '-l', idioma, '-nt', '-np', '-t', String(hilos)];
    try {
      const { stdout } = await ejecutar(bin, args, {
        timeout: ctx.tiempoMaximoMs, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024,
        encoding: 'utf8', windowsHide: true, shell: false,
      });
      return stdout.trim();
    } catch (e) {
      if (e.code === 'ENOENT') throw new Error('whisper_no_disponible');
      if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error('transcripcion_salida_demasiada');
      if (e.killed) throw new Error('whisper_interrumpido: tiempo máximo de 10 minutos agotado');
      if (e.signal) throw new Error(`whisper_interrumpido: ${e.signal}`);
      // whisper escribe su registro de carga en stderr; la causa está al final.
      throw new Error(`whisper_fallido: ${String(e.stderr || e.message).trim().slice(-500)}`);
    }
  } finally {
    fs.rmSync(temporal, { recursive: true, force: true });
  }
}

async function ejecutarApple(real, t, ctx) {
  if (ctx.plataforma !== 'darwin') throw new Error('solo_macos');
  if (!esMacos26OMas(ctx.release)) throw new Error('requiere_macos_26');
  const bin = binarioApple(ctx);
  if (!bin) throw new Error('apple_no_disponible');
  const idioma = t.idioma || 'es';
  try {
    const { stdout } = await ejecutar(bin, [real, idioma], {
      timeout: ctx.tiempoMaximoMs, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024,
      encoding: 'utf8', windowsHide: true, shell: false,
    });
    return stdout.trim();
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error('apple_no_disponible');
    if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error('transcripcion_salida_demasiada');
    if (e.killed) throw new Error('apple_interrumpido: tiempo máximo de 10 minutos agotado');
    if (e.signal) throw new Error(`apple_interrumpido: ${e.signal}`);
    const detalle = recortar(e.stderr || e.message);
    if (/^[a-z][a-z0-9_]*(:|$)/.test(detalle)) throw new Error(detalle);
    throw new Error(`apple_fallido: ${detalle}`);
  }
}

async function ejecutarComando(real, t, ctx) {
  if (!t.comando.trim()) throw new Error('transcripcion_sin_comando');
  const marcas = new Set([...t.comando.matchAll(MARCAS)].map(m => m[1]));
  if (!marcas.size) throw new Error('comando_invalido: falta {archivo} o {wav}');
  const valores = { archivo: real };
  // El WAV intermedio vive en una carpeta temporal propia y se retira al terminar.
  const temporal = marcas.has('wav') ? fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-wav-')) : null;
  // Ambas ejecuciones van sin shell. Al vencer el tope el hijo muere de golpe
  // (SIGKILL): el tope se cumple aunque el comando ignore la terminación normal.
  try {
    if (temporal) {
      valores.wav = path.join(temporal, 'audio.wav');
      await convertirConFfmpeg(real, valores.wav, ctx);
    }
    const [programa, ...args] = argumentos(t.comando).map(a => sustituir(a, valores));
    if (!programa) throw new Error('comando_invalido');
    try {
      const { stdout } = await ejecutar(programa, args, {
        timeout: ctx.tiempoMaximoMs, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024,
        encoding: 'utf8', windowsHide: true, shell: false,
      });
      return stdout.trim();
    } catch (e) {
      if (e.code === 'ENOENT') throw new Error('comando_no_encontrado');
      if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error('transcripcion_salida_demasiada');
      // `killed` solo es true cuando lo cortó el tope; una señal sin `killed` vino de fuera.
      if (e.killed) throw new Error('transcripcion_interrumpida: tiempo máximo de 10 minutos agotado');
      if (e.signal) throw new Error(`transcripcion_interrumpida: ${e.signal}`);
      throw new Error(`transcripcion_fallida: ${recortar(e.stderr || e.message)}`);
    }
  } finally {
    if (temporal) fs.rmSync(temporal, { recursive: true, force: true });
  }
}

function disponibilidadMotor(id, t, home, ctx) {
  if (id === 'whisper') {
    if (!binarioWhisper(ctx)) return { id, disponible: false, motivo: 'whisper_no_disponible' };
    if (!modeloDisponible(home, t.modelo, { catalogo: ctx.catalogo })) {
      return { id, disponible: false, motivo: 'modelo_no_descargado' };
    }
    return { id, disponible: true, motivo: null };
  }
  if (id === 'apple') {
    if (ctx.plataforma !== 'darwin') return { id, disponible: false, motivo: 'solo_macos' };
    if (!esMacos26OMas(ctx.release)) return { id, disponible: false, motivo: 'requiere_macos_26' };
    if (!binarioApple(ctx)) return { id, disponible: false, motivo: 'apple_no_disponible' };
    return { id, disponible: true, motivo: null };
  }
  if (id === 'comando') {
    if (!t.comando.trim()) return { id, disponible: false, motivo: 'transcripcion_sin_comando' };
    return { id, disponible: true, motivo: null };
  }
  return { id, disponible: false, motivo: 'motor_invalido' };
}

export function estadoMotores(home = homeDefecto(), opciones = {}) {
  const { transcripcion: t } = leerConfig(home);
  const plataforma = opciones.plataforma ?? process.platform;
  const ctx = {
    dirNativos: opciones.dirNativos ?? DIR_NATIVOS,
    binarios: opciones.binarios ?? null,
    plataforma,
    release: resolverRelease(opciones, plataforma),
    catalogo: opciones.catalogo ?? CATALOGO,
  };
  return ['whisper', 'apple', 'comando'].map(id => disponibilidadMotor(id, t, home, ctx));
}

// Devuelve { texto, motor, saltos: [{ motor, motivo }] }.
export async function transcribir(archivo, home = homeDefecto(), opciones = {}) {
  const {
    permitirAbsoluta = false,
    motor = null,
    sinCache = false,
    dirNativos = DIR_NATIVOS,
    binarios = null,
    plataforma = process.platform,
    catalogo = CATALOGO,
    tiempoMaximoMs = TIEMPO_MAXIMO_MS,
    maxBuffer = MAX_BUFFER,
  } = opciones;

  const { transcripcion: t } = leerConfig(home);
  if (!t.activa) throw new Error('transcripcion_apagada');
  if (motor != null && !MOTORES_VALIDOS.has(motor)) throw new Error('motor_invalido');
  const { real, enMedia } = resolver(archivo, home, permitirAbsoluta);

  // Con motor explícito no se lee ni escribe la caché compartida.
  const usarCache = enMedia && !sinCache && !motor;
  if (usarCache) {
    const cache = leerCacheRuta(real);
    if (cache) return { texto: cache.texto, motor: cache.motor, saltos: [] };
  }

  const ctx = {
    dirNativos,
    binarios,
    plataforma,
    release: resolverRelease(opciones, plataforma),
    catalogo,
    tiempoMaximoMs,
    maxBuffer,
  };
  const lista = motor ? [motor] : [...t.orden];

  return encolar(async () => {
    if (usarCache) {
      const cache = leerCacheRuta(real);
      if (cache) return { texto: cache.texto, motor: cache.motor, saltos: [] };
    }

    const saltos = [];
    let ultimoErrorComando = null;

    for (const id of lista) {
      const disp = disponibilidadMotor(id, t, home, ctx);
      if (!disp.disponible) {
        if (id === 'comando') ultimoErrorComando = new Error(disp.motivo);
        saltos.push({ motor: id, motivo: disp.motivo });
        continue;
      }
      try {
        let texto;
        if (id === 'whisper') texto = await ejecutarWhisper(real, t, home, ctx);
        else if (id === 'apple') texto = await ejecutarApple(real, t, ctx);
        else texto = await ejecutarComando(real, t, ctx);
        if (enMedia && !motor) escribirCacheRuta(real, { texto, motor: id });
        return { texto, motor: id, saltos };
      } catch (e) {
        if (id === 'comando') ultimoErrorComando = e;
        saltos.push({ motor: id, motivo: String(e?.message || e) });
      }
    }

    // Si solo estaba configurado el motor `comando`, conserva su error exacto (RF-01).
    if (lista.length === 1 && lista[0] === 'comando' && ultimoErrorComando) {
      throw ultimoErrorComando;
    }

    const detalle = saltos.map(s => `${s.motor}: ${s.motivo}`).join('; ');
    const error = new Error(`transcripcion_sin_motor: ${detalle}`);
    error.saltos = saltos;
    throw error;
  });
}
