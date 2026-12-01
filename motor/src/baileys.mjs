// La Baileys que carga el servicio y su actualización asistida (ficha 006): la de fábrica
// o una instalada desde el manifiesto firmado de compatibilidad, con instalación propia.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { VERSION, rutas, escribirJsonAtomico, anotarRegistro } from './datos.mjs';

// Clave pública Ed25519 con que el mantenedor firma compatibilidad.json.
export const CLAVE_PUBLICA_COMPAT = [
  '-----BEGIN PUBLIC KEY-----',
  'MCowBQYDK2VwAyEAKiiTrEoXevDc0bcqbdcw2ij9dKfUTWytC2q6iu3Hb4w=', // gitleaks:allow (clave pública, no secreta)
  '-----END PUBLIC KEY-----',
].join('\n');
// El manifiesto viaja en esa URL y su firma en la misma URL + .sig (base64 de la firma cruda).
export const URL_COMPAT = 'https://raw.githubusercontent.com/btoaldas/BtoChasqui/main/compatibilidad.json';
export const PREFIJO_REGISTRO = 'https://registry.npmjs.org/';

const DIR_MOTOR = fileURLToPath(new URL('../', import.meta.url));
const PAQUETE = '@whiskeysockets/baileys';
const RUTA_BAILEYS = `node_modules/${PAQUETE}`;
// Nombres como los de npm: nunca empiezan por punto, así que «.» y «..» no caben.
const NOMBRE = '[a-z0-9~-][a-z0-9._~-]*';
const RE_RUTA = new RegExp(`^node_modules/(@${NOMBRE}/)?${NOMBRE}(/node_modules/(@${NOMBRE}/)?${NOMBRE})*$`);
export const RE_VERSION_BAILEYS = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const RE_ALGORITMO = /^[a-z0-9]+-[A-Za-z0-9+/=]+$/;
// Topes de la instalación. `desempaquetado`, `archivos` y `profundidad` son presupuestos
// comunes a toda la instalación (todos sus paquetes), no de cada uno.
const LIMITE = {
  manifiesto: 1024 * 1024, paquete: 50 * 1024 * 1024, total: 200 * 1024 * 1024,
  desempaquetado: 400 * 1024 * 1024, archivos: 20000, profundidad: 40,
};
const PLAZO = { manifiestoMs: 15_000, paqueteMs: 120_000, humoMs: 30_000 };
const EXPORTACIONES_HUMO = ['makeWASocket', 'useMultiFileAuthState', 'downloadMediaMessage', 'fetchLatestWaWebVersion'];

// Error con un código estable al inicio del mensaje (`huella_invalida: <ruta>`): la API lo
// traduce a su estado HTTP y el panel puede enseñarlo.
const fallo = (codigo, detalle) => Object.assign(new Error(detalle ? `${codigo}: ${detalle}` : codigo), { code: codigo });

function dentroDe(raiz, ruta) {
  const rel = path.relative(raiz, ruta);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

// Positivo si a es mayor que b. Con el mismo triple, la que no trae prerelease es mayor;
// entre dos prerelease basta el orden del texto (solo sirve para desempatar fechas iguales).
export function compararVersion(a, b) {
  const partir = v => {
    const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(v));
    return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ?? null] : null;
  };
  const x = partir(a); const y = partir(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  if (x[3] === y[3]) return 0;
  if (x[3] === null) return 1;
  if (y[3] === null) return -1;
  return x[3] < y[3] ? -1 : 1;
}

// Descarga con tope de tamaño y de plazo. Lo que no llega (sin red, error HTTP, plazo
// cumplido) es `descarga_no_disponible`; lo que llega pero pasa del tope es
// `descarga_demasiado_grande`. Quien llama les da su sentido.
async function bajar(traer, url, maxBytes, timeoutMs) {
  try {
    // Sin seguir redirecciones: el manifiesto y los paquetes salen de su URL o de ninguna.
    const r = await traer(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'error' });
    if (!r.ok) throw new Error(`http_${r.status}`);
    const trozos = [];
    let total = 0;
    for await (const trozo of r.body) {
      total += trozo.length;
      if (total > maxBytes) throw fallo('descarga_demasiado_grande');
      trozos.push(trozo);
    }
    return Buffer.concat(trozos);
  } catch (e) {
    if (e?.code === 'descarga_demasiado_grande') throw e;
    throw fallo('descarga_no_disponible');
  }
}

// ---- puntero: qué Baileys usa el servicio --------------------------------------
// <home>/baileys-activa.json = {version, dir, motor, anterior: {version, dir}|null,
// prueba: {desde}|null}. Sin dir significa la de fábrica (así queda tras volver a ella).

export function leerPuntero(home) {
  try {
    const p = JSON.parse(fs.readFileSync(rutas(home).baileysActiva, 'utf8'));
    return p && typeof p === 'object' && !Array.isArray(p) ? p : null;
  } catch { return null; }
}

export function activarPuntero({ version, dir, anterior = null, prueba = null }, home) {
  escribirJsonAtomico(rutas(home).baileysActiva, { version, dir, motor: VERSION, anterior, prueba });
}

// La Baileys nueva ya abrió conexión: deja de estar en prueba.
export function quitarPrueba(home) {
  const p = leerPuntero(home);
  if (p) escribirJsonAtomico(rutas(home).baileysActiva, { ...p, prueba: null });
}

// Vuelve a la anterior y la devuelve ({version, dir}); si la anterior era la de fábrica,
// devuelve null y el puntero queda sin dir. El archivo nunca se borra.
export function revertirPuntero(home) {
  const p = leerPuntero(home);
  if (!p) return null;
  const anterior = typeof p.anterior?.dir === 'string' ? p.anterior : null;
  const motor = p.motor ?? VERSION;
  escribirJsonAtomico(rutas(home).baileysActiva, anterior
    ? { version: anterior.version, dir: anterior.dir, motor, anterior: null, prueba: null }
    : { version: null, dir: null, motor, anterior: null, prueba: null });
  return anterior;
}

// ---- carga ----------------------------------------------------------------------

// La carpeta real del puntero, solo si queda dentro de <motor>/baileys/. Se compara la
// ruta real: un enlace desde dentro no sirve para salir.
function dirDentroDe(motorDir, dir) {
  try {
    const raiz = fs.realpathSync(path.join(motorDir, 'baileys'));
    const real = fs.realpathSync(dir);
    return dentroDe(raiz, real) ? real : null;
  } catch { return null; }
}

// Entrada del paquete según su package.json (exports o main), como la resuelve Node al
// importarlo por su nombre. Solo vale una ruta que quede dentro del paquete, mirando rutas
// reales: un enlace desde dentro no sirve para salir.
function resolverEntrada(dirPaquete) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dirPaquete, 'package.json'), 'utf8'));
  const rel = pkg.exports !== undefined ? deExports(pkg.exports) : pkg.main;
  if (typeof rel !== 'string' || !rel) throw new Error('sin_entrada');
  const entrada = path.resolve(dirPaquete, rel);
  let reales;
  try { reales = [fs.realpathSync(path.resolve(dirPaquete)), fs.realpathSync(entrada)]; }
  catch { throw new Error('sin_entrada'); }
  if (!dentroDe(reales[0], reales[1])) throw new Error('entrada_fuera_del_paquete');
  return entrada;
}

function deExports(ex) {
  if (typeof ex === 'string') return ex.startsWith('./') ? ex : null;
  if (Array.isArray(ex)) return ex.map(deExports).find(Boolean) || null;
  if (ex && typeof ex === 'object') {
    if (ex['.'] !== undefined) return deExports(ex['.']);
    for (const condicion of ['import', 'node', 'default', 'require']) {
      if (ex[condicion] !== undefined) { const r = deExports(ex[condicion]); if (r) return r; }
    }
  }
  return null;
}

function leerVersion(dirPaquete) {
  const pkg = JSON.parse(fs.readFileSync(path.join(dirPaquete, 'package.json'), 'utf8'));
  if (typeof pkg.version !== 'string' || !pkg.version) throw new Error('sin_version');
  return pkg.version;
}

// Qué Baileys carga el servicio: la del puntero, si es de esta versión del motor y vive
// dentro de <motor>/baileys/; si no, la de fábrica, que nunca se toca y es el respaldo.
export async function cargarBaileys({ home, motorDir = DIR_MOTOR, registrar = evento => anotarRegistro(evento, home) } = {}) {
  const p = leerPuntero(home);
  if (typeof p?.dir === 'string') {
    const dir = p.motor === VERSION ? dirDentroDe(motorDir, p.dir) : null;
    if (!dir) {
      registrar({ evento: 'baileys_puntero_ignorado', motivo: p.motor === VERSION ? 'dir' : 'motor', dir: p.dir });
    } else {
      try {
        const dirPaquete = path.join(dir, RUTA_BAILEYS);
        const modulo = await import(pathToFileURL(resolverEntrada(dirPaquete)).href);
        return { modulo, version: leerVersion(dirPaquete), origen: 'actualizada', dir };
      } catch (e) {
        registrar({ evento: 'baileys_puntero_ignorado', motivo: 'carga', dir, error: String(e?.message || e) });
      }
    }
  }
  const modulo = await import(PAQUETE);
  return { modulo, version: leerVersion(path.join(motorDir, RUTA_BAILEYS)), origen: 'fabrica', dir: null };
}

// ---- manifiesto -----------------------------------------------------------------

// Una entrada del manifiesto, validada entera. Un defecto en la entrada que sea invalida
// el manifiesto: nunca se elige una versión a ciegas.
function validarEntrada(entrada, prefijoRegistro) {
  const invalido = detalle => { throw fallo('manifiesto_invalido', detalle); };
  if (!entrada || typeof entrada !== 'object' || Array.isArray(entrada)) invalido('entrada');
  if (typeof entrada.motor !== 'string' || !/^\d+\.\d+$/.test(entrada.motor)) invalido('motor');
  if (typeof entrada.baileys !== 'string' || !RE_VERSION_BAILEYS.test(entrada.baileys)) invalido('baileys');
  if (typeof entrada.publicada !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(entrada.publicada)) invalido('publicada');
  if (entrada.notas !== undefined && typeof entrada.notas !== 'string') invalido('notas');
  if (!Array.isArray(entrada.paquetes) || entrada.paquetes.length === 0) invalido('paquetes');
  const vistas = new Set();
  const paquetes = entrada.paquetes.map(p => {
    if (!p || typeof p !== 'object' || Array.isArray(p)) invalido('paquete');
    if (typeof p.ruta !== 'string' || p.ruta.length > 512 || !RE_RUTA.test(p.ruta)) invalido('ruta');
    if (vistas.has(p.ruta)) invalido('ruta_repetida');
    vistas.add(p.ruta);
    if (typeof p.url !== 'string' || p.url.length > 2048 || !p.url.startsWith(prefijoRegistro) || /[\s\\]/.test(p.url)) invalido('url');
    const integridades = typeof p.integrity === 'string' ? p.integrity.split(/\s+/) : [];
    if (!/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(integridades[0] ?? '') || !integridades.every(t => RE_ALGORITMO.test(t))) invalido('integrity');
    return { ruta: p.ruta, url: p.url, integrity: p.integrity };
  });
  if (!vistas.has(RUTA_BAILEYS)) invalido('sin_baileys');
  return {
    motor: entrada.motor, baileys: entrada.baileys, publicada: entrada.publicada, notas: entrada.notas ?? '', paquetes,
  };
}

// El documento entero, validado. Una misma línea de motor con una misma Baileys no puede
// venir dos veces (haría ambigua la oferta), y la secuencia es un entero firmado que solo crece.
function validarManifiesto(doc, prefijoRegistro) {
  const invalido = detalle => { throw fallo('manifiesto_invalido', detalle); };
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || doc.esquema !== 1 || !Array.isArray(doc.entradas)) invalido('esquema');
  if (!Number.isInteger(doc.secuencia) || doc.secuencia < 1) invalido('secuencia');
  const entradas = doc.entradas.map(e => validarEntrada(e, prefijoRegistro));
  const lineas = entradas.map(e => `${e.motor}+${e.baileys}`);
  if (new Set(lineas).size !== lineas.length) invalido('duplicada');
  return { secuencia: doc.secuencia, entradas };
}

// La mayor secuencia de manifiesto vista en esta carpeta de datos. Un manifiesto firmado con
// una menor es una repetición o una vuelta atrás: un par json+firma viejo se reproduce sin
// la clave privada, así que no vuelve a valer.
const RUTA_VISTA = 'compatibilidad-vista.json';
function mayorSecuenciaVista(home) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(home, RUTA_VISTA), 'utf8'))?.secuencia;
    return Number.isInteger(v) ? v : 0;
  } catch { return 0; }
}

// Baja el manifiesto y su firma (1 MB y 15 s cada uno), comprueba la firma Ed25519 sobre
// los bytes exactos y valida el esquema 1. Devuelve la entrada más nueva de la línea del
// motor (mayor.menor) cuya Baileys sea estrictamente mayor que `actual`, o null si no hay
// ninguna. Con `home`, además, un manifiesto de secuencia menor que la mayor vista se rechaza.
export async function leerManifiesto({
  url = URL_COMPAT, clave = CLAVE_PUBLICA_COMPAT, fetch: traer = globalThis.fetch, version, actual,
  prefijoRegistro = PREFIJO_REGISTRO, timeoutMs = PLAZO.manifiestoMs, home = null,
} = {}) {
  const [bytes, firma] = await Promise.all([
    bajar(traer, url, LIMITE.manifiesto, timeoutMs),
    bajar(traer, `${url}.sig`, LIMITE.manifiesto, timeoutMs),
  ]).catch(e => {
    throw e?.code === 'descarga_demasiado_grande' ? fallo('manifiesto_invalido', 'demasiado_grande') : fallo('manifiesto_no_disponible');
  });

  let clavePublica;
  try { clavePublica = crypto.createPublicKey(clave); } catch { throw fallo('manifiesto_invalido', 'clave'); }
  if (clavePublica.asymmetricKeyType !== 'ed25519') throw fallo('manifiesto_invalido', 'clave');
  const texto = firma.toString('utf8').trim();
  let valida = false;
  if (texto.length <= 256 && /^[A-Za-z0-9+/]+={0,2}$/.test(texto)) {
    try { valida = crypto.verify(null, bytes, clavePublica, Buffer.from(texto, 'base64')); } catch {}
  }
  if (!valida) throw fallo('manifiesto_invalido', 'firma');

  let doc;
  try { doc = JSON.parse(bytes.toString('utf8')); } catch { throw fallo('manifiesto_invalido', 'json'); }
  const { secuencia, entradas } = validarManifiesto(doc, prefijoRegistro);
  if (home) {
    const vista = mayorSecuenciaVista(home);
    if (secuencia < vista) throw fallo('manifiesto_invalido', 'secuencia');
    if (secuencia > vista) {
      try { escribirJsonAtomico(path.join(home, RUTA_VISTA), { secuencia }); }
      catch { throw fallo('manifiesto_no_disponible', 'vista'); }
    }
  }
  const [, mayor, menor] = /^(\d+)\.(\d+)\./.exec(version) ?? [];
  const candidatas = entradas
    .filter(e => e.motor === `${mayor}.${menor}`)
    .sort((a, b) => b.publicada.localeCompare(a.publicada) || compararVersion(b.baileys, a.baileys));
  const nueva = candidatas[0];
  return nueva && compararVersion(nueva.baileys, actual) > 0 ? nueva : null;
}

// Lo que el panel vio al buscar tiene que ser lo que se instale: la oferta es la huella del
// contenido exacto de la entrada validada. Una entrada nueva con el mismo número de versión
// (misma firma del mantenedor, otras huellas) no entra con el consentimiento de la anterior.
export const RE_OFERTA = /^[0-9a-f]{64}$/;
export const ofertaDe = entrada => crypto.createHash('sha256').update(JSON.stringify(entrada)).digest('hex');

// ---- instalación ----------------------------------------------------------------

const texto = campo => campo.toString('utf8').replace(/\0[\s\S]*$/, '');
function octal(campo) {
  const s = texto(campo).trim();
  if (!/^[0-7]{1,11}$/.test(s)) throw fallo('paquete_invalido', 'tamano');
  return parseInt(s, 8);
}

// Registros pax «<longitud> clave=valor\n». Solo se usan path y size.
function leerPax(contenido) {
  const s = contenido.toString('utf8');
  const registros = {};
  let i = 0;
  while (i < s.length) {
    const espacio = s.indexOf(' ', i);
    const n = Number(s.slice(i, espacio));
    const fin = i + n;
    const igual = s.indexOf('=', espacio);
    if (!(n > 0) || espacio < 0 || fin > s.length || s[fin - 1] !== '\n' || igual < espacio) throw fallo('paquete_invalido', 'pax');
    registros[s.slice(espacio + 1, igual)] = s.slice(igual + 1, fin - 1);
    i = fin;
  }
  return registros;
}

// Lector de tar mínimo: formato ustar más las cabeceras pax `x` que usa npm para las rutas
// largas. Quita la carpeta raíz, como npm: casi siempre `package/`, pero no siempre
// (@types/node usa `node/`); todas las entradas deben compartirla. No crea enlaces, no
// aplica permisos ni horas y no ejecuta nada. Cualquier cosa que no sea un archivo o una
// carpeta de esa raíz, cuya ruta intente salir de ahí o que pise otra, invalida el
// paquete entero. `presupuesto` es común a toda la instalación y se va gastando: lo que
// queda de descomprimido y de archivos, y la profundidad máxima de ruta.
const pliegue = ruta => ruta.normalize('NFC').toLowerCase();

function extraer(tgz, destino, presupuesto) {
  let tar;
  try { tar = zlib.gunzipSync(tgz, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: presupuesto.desempaquetado }); }
  catch (e) { throw fallo('paquete_invalido', e.code === 'ERR_BUFFER_TOO_LARGE' ? 'demasiado_grande' : 'gzip'); }
  presupuesto.desempaquetado -= tar.length;
  const archivos = new Set(); // rutas (relativas a destino) ya escritas como archivo
  const carpetas = new Set();
  const vistas = new Map();   // ruta plegada → la primera ruta de este paquete que la ocupa
  let pax = null;             // registros pax de la entrada que sigue
  let raizTar = null;         // primera carpeta de la primera entrada
  for (let pos = 0; pos + 512 <= tar.length; pos += 512) {
    const h = tar.subarray(pos, pos + 512);
    if (h.every(b => b === 0)) break; // fin del archivo
    const tipo = String.fromCharCode(h[156]);
    const tam = octal(h.subarray(124, 136));
    const bloques = Math.ceil(tam / 512) * 512;
    if (pos + 512 + bloques > tar.length) throw fallo('paquete_invalido', 'truncado');
    const contenido = tar.subarray(pos + 512, pos + 512 + tam);
    pos += bloques;
    if (tipo === 'x') { pax = leerPax(contenido); continue; }
    let nombre = texto(h.subarray(0, 100));
    if (tar.toString('latin1', 257, 262) === 'ustar') nombre = [texto(h.subarray(345, 500)), nombre].filter(Boolean).join('/');
    const meta = pax;
    pax = null;
    if (meta?.path !== undefined) nombre = meta.path;
    if (meta?.linkpath !== undefined) throw fallo('paquete_invalido', 'enlace');
    if (meta?.size !== undefined && Number(meta.size) !== tam) throw fallo('paquete_invalido', 'pax');
    if (tipo !== '0' && tipo !== '\0' && tipo !== '5') throw fallo('paquete_invalido', 'tipo');
    if (tipo === '5' && nombre.endsWith('/')) nombre = nombre.slice(0, -1);
    const primera = nombre.split('/')[0];
    raizTar ??= primera;
    if (primera !== raizTar || ['', '.', '..'].includes(primera)) throw fallo('paquete_invalido', 'raiz');
    if (nombre === raizTar) { if (tipo === '5') continue; throw fallo('paquete_invalido', 'raiz'); }
    const partes = nombre.slice(raizTar.length + 1).split('/');
    if (partes.some(x => x === '' || x === '.' || x === '..' || /[\\\0]/.test(x))) throw fallo('paquete_invalido', 'ruta');
    if (partes.length > presupuesto.profundidad) throw fallo('paquete_invalido', 'profundidad');
    const rel = partes.join('/');
    // Ninguna carpeta por el camino puede ser un archivo ya escrito.
    for (let i = 1; i < partes.length; i++) {
      if (archivos.has(partes.slice(0, i).join('/'))) throw fallo('paquete_invalido', 'ruta');
    }
    if (tipo === '5') {
      if (archivos.has(rel)) throw fallo('paquete_invalido', 'ruta');
      carpetas.add(rel);
    } else {
      if (archivos.has(rel) || carpetas.has(rel)) throw fallo('paquete_invalido', 'repetido');
      if (presupuesto.archivos <= 0) throw fallo('paquete_invalido', 'demasiados_archivos');
      presupuesto.archivos -= 1;
      archivos.add(rel);
    }
    // En un disco que no distingue mayúsculas (macOS) `Lib/a` y `lib/b` funden carpetas: el
    // árbol quedaría distinto según la plataforma. Dos rutas que solo se diferencian en
    // mayúsculas o en forma Unicode son la misma: se rechaza. Cuenta cada tramo del camino,
    // aunque la carpeta no traiga su propia entrada.
    for (let i = 1; i <= partes.length; i++) {
      const tramo = partes.slice(0, i).join('/');
      if (vistas.has(pliegue(tramo)) && vistas.get(pliegue(tramo)) !== tramo) throw fallo('paquete_invalido', 'colision');
      vistas.set(pliegue(tramo), tramo);
    }
    if (tipo === '5') continue;
    try {
      const archivo = path.join(destino, ...partes);
      fs.mkdirSync(path.dirname(archivo), { recursive: true });
      fs.writeFileSync(archivo, contenido, { flag: 'wx' });
    } catch { throw fallo('paquete_invalido', 'escritura'); }
  }
  if (!archivos.size) throw fallo('paquete_invalido', 'vacio');
}

// La prueba de humo carga la Baileys preparada en otro proceso: un módulo que tira el
// proceso o se cuelga no se lleva al servicio.
const GUION_HUMO = `
  import { writeSync } from 'node:fs';
  let modulo;
  try { modulo = await import(process.argv[1]); }
  catch { writeSync(1, 'HUMO_FALLO:importacion\\n'); process.exit(1); }
  for (const nombre of ${JSON.stringify(EXPORTACIONES_HUMO)}) {
    if (typeof modulo[nombre] !== 'function') { writeSync(1, 'HUMO_FALLO:falta_' + nombre + '\\n'); process.exit(1); }
  }
  if (!modulo.DisconnectReason || typeof modulo.DisconnectReason !== 'object') { writeSync(1, 'HUMO_FALLO:DisconnectReason\\n'); process.exit(1); }
  writeSync(1, 'HUMO_OK\\n');
  process.exit(0);
`;

function pruebaDeHumo(dirPaquete, motorDir, humoMs) {
  const entrada = pathToFileURL(resolverEntrada(dirPaquete)).href;
  return new Promise((resolver, rechazar) => {
    const hijo = spawn(process.execPath, ['--input-type=module', '--eval', GUION_HUMO, '--', entrada],
      { cwd: motorDir, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let salida = '';
    const plazo = setTimeout(() => hijo.kill('SIGKILL'), humoMs);
    const terminar = error => { clearTimeout(plazo); if (error) rechazar(error); else resolver(); };
    hijo.stdout.on('data', d => { salida = (salida + d).slice(-500); });
    hijo.stderr.resume(); // se drena: con la tubería llena el hijo se quedaría esperando
    hijo.on('error', () => terminar(fallo('prueba_humo_fallida', 'arranque')));
    hijo.on('close', code => {
      if (code === 0 && salida.includes('HUMO_OK')) return terminar();
      const motivo = /HUMO_FALLO:([A-Za-z_]+)/.exec(salida)?.[1] ?? (code === null ? 'tiempo' : `salida_${code}`);
      terminar(fallo('prueba_humo_fallida', motivo));
    });
  });
}

const huella = bytes => `sha512-${crypto.createHash('sha512').update(bytes).digest('base64')}`;
const codigoFs = e => (/^[A-Z]{2,12}$/.exec(String(e?.code ?? '')) || [])[0];

// Descarga los paquetes de la entrada (revalidada), comprueba cada huella sha512 ANTES de
// extraerla, extrae sin npm y pasa la prueba de humo. Todo ocurre en una carpeta de
// preparación de <motor>/baileys/ que solo al final pasa a llamarse
// <baileys>-<sello>: si algo falla se borra y no queda nada. Nunca toca
// <motor>/node_modules ni otras carpetas de baileys/.
export async function instalarBaileys({
  entrada, motorDir = DIR_MOTOR, fetch: traer = globalThis.fetch, alAvance = () => {},
  prefijoRegistro = PREFIJO_REGISTRO, timeoutMs = PLAZO.paqueteMs, humoMs = PLAZO.humoMs, maxBytes = {}, maxExtraccion = {},
} = {}) {
  const paquetes = validarEntrada(entrada, prefijoRegistro); // se vuelve a validar: pudo no pasar por leerManifiesto
  const topePaquete = maxBytes.paquete ?? LIMITE.paquete;
  const topeTotal = maxBytes.total ?? LIMITE.total;
  const presupuesto = {
    desempaquetado: maxExtraccion.desempaquetado ?? LIMITE.desempaquetado,
    archivos: maxExtraccion.archivos ?? LIMITE.archivos,
    profundidad: maxExtraccion.profundidad ?? LIMITE.profundidad,
  };
  const raiz = path.join(motorDir, 'baileys');
  let preparacion;
  try {
    fs.mkdirSync(raiz, { recursive: true });
    preparacion = fs.mkdtempSync(path.join(raiz, '.preparando-'));
  } catch (e) { throw fallo('instalacion_fallida', codigoFs(e)); }
  try {
    let total = 0;
    for (const p of paquetes.paquetes) {
      alAvance('descargando', p.ruta);
      let bytes;
      try { bytes = await bajar(traer, p.url, Math.min(topePaquete, topeTotal - total), timeoutMs); }
      catch (e) { throw fallo('descarga_fallida', e?.code === 'descarga_demasiado_grande' ? 'demasiado_grande' : p.ruta); }
      total += bytes.length;
      alAvance('verificando', p.ruta);
      if (!p.integrity.split(/\s+/).includes(huella(bytes))) throw fallo('huella_invalida', p.ruta);
      extraer(bytes, path.join(preparacion, p.ruta), presupuesto);
    }
    alAvance('probando');
    await pruebaDeHumo(path.join(preparacion, RUTA_BAILEYS), motorDir, humoMs);
    const f = new Date().toISOString();
    const sello = `${f.slice(0, 10).replace(/-/g, '')}-${f.slice(11, 19).replace(/:/g, '')}-${crypto.randomBytes(2).toString('hex')}`;
    const dir = path.join(raiz, `${entrada.baileys}-${sello}`);
    fs.renameSync(preparacion, dir);
    return { dir, version: entrada.baileys };
  } catch (e) {
    try { fs.rmSync(preparacion, { recursive: true, force: true }); } catch {}
    if (e?.code) throw e;
    throw fallo('instalacion_fallida', codigoFs(e));
  }
}
