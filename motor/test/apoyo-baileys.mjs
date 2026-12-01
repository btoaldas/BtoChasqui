// Apoyo de las pruebas de la ficha 006, sin red real: un servidor HTTP local que hace de
// host del manifiesto firmado y de registro npm, paquetes .tgz armados aquí y una Baileys
// falsa que cumple la prueba de humo. Todo vive en carpetas temporales de la prueba.
import http from 'node:http';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const carpetaTemporal = prefijo => fs.mkdtempSync(path.join(os.tmpdir(), prefijo));

// Un par Ed25519 por prueba: la pública se inyecta como clave del motor y la privada firma.
export function clavesDePrueba() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    publica: publicKey.export({ type: 'spki', format: 'pem' }),
    firmar: bytes => crypto.sign(null, bytes, privateKey).toString('base64'),
  };
}

export const huella = bytes => `sha512-${crypto.createHash('sha512').update(bytes).digest('base64')}`;

// Huella de una carpeta: qué hay, de qué tamaño, con qué contenido y fecha de modificación.
// Sirve para demostrar que una carpeta no cambió (sesion/, motor/node_modules). Con
// `sinFecha` solo cuenta el contenido: para comparar una copia con su original.
export function huellaDe(dir, sinFecha = false) {
  const lineas = [];
  const recorrer = (d, rel) => {
    if (!fs.existsSync(d)) return;
    for (const n of fs.readdirSync(d).sort()) {
      const p = path.join(d, n); const r = rel ? `${rel}/${n}` : n;
      const s = fs.lstatSync(p);
      if (s.isDirectory()) { lineas.push(`d ${r}`); recorrer(p, r); }
      else lineas.push(`f ${r} ${s.size} ${sinFecha ? '' : s.mtimeMs} ${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}`);
    }
  };
  recorrer(dir, '');
  return crypto.createHash('sha256').update(lineas.join('\n')).digest('hex');
}

// ---- paquetes .tgz -----------------------------------------------------------
function cabecera({ nombre, tam = 0, tipo = '0', enlace = '', prefijo = '' }) {
  const h = Buffer.alloc(512);
  const octal = (n, pos, largo) => h.write(n.toString(8).padStart(largo - 1, '0') + '\0', pos);
  h.write(nombre, 0, 100);
  octal(0o644, 100, 8); octal(0, 108, 8); octal(0, 116, 8);
  octal(tam, 124, 12); octal(1796000000, 136, 12);
  h.write('        ', 148); // la suma se calcula con este campo lleno de espacios
  h.write(tipo, 156);
  h.write(enlace, 157, 100);
  h.write('ustar\0', 257); h.write('00', 263); h.write('prueba', 265); h.write('prueba', 297);
  h.write(prefijo, 345, 155);
  const suma = h.reduce((a, b) => a + b, 0);
  h.write(suma.toString(8).padStart(6, '0') + '\0 ', 148);
  return h;
}
const relleno = n => Buffer.alloc((512 - (n % 512)) % 512);

// Registro pax «<longitud> clave=valor\n»; la longitud cuenta también sus propios dígitos.
function registroPax(clave, valor) {
  const resto = ` ${clave}=${valor}\n`;
  let digitos = String(resto.length).length;
  while (String(resto.length + digitos).length !== digitos) digitos = String(resto.length + digitos).length;
  return `${resto.length + digitos}${resto}`;
}

// Archivo .tgz con la raíz `package/`, como los de npm. Cada entrada es
// { nombre, contenido, tipo?, enlace?, pax? }; `tipo` y `enlace` permiten armar enlaces y
// tipos raros, y `pax` emite una cabecera pax `x` con esos registros. Sin `pax`, las rutas
// largas van como las escribe npm: prefijo ustar si caben y, si no, cabecera pax.
export function tgz(entradas) {
  const bloques = [];
  for (const e of entradas) {
    const datos = Buffer.from(e.contenido ?? '');
    let nombre = e.nombre; let prefijo = ''; let pax = e.pax || null;
    if (!pax && nombre.length > 100) {
      const corte = nombre.lastIndexOf('/', 148);
      if (corte > 0 && nombre.length - corte - 1 <= 100) { prefijo = nombre.slice(0, corte); nombre = nombre.slice(corte + 1); }
      else { pax = { path: nombre }; nombre = nombre.slice(0, 100); }
    }
    if (pax) {
      const registros = Buffer.from(Object.entries(pax).map(([k, v]) => registroPax(k, v)).join(''));
      bloques.push(cabecera({ nombre: 'package/PaxHeaders/x', tam: registros.length, tipo: 'x' }), registros, relleno(registros.length));
    }
    bloques.push(cabecera({ nombre, tam: datos.length, tipo: e.tipo ?? '0', enlace: e.enlace ?? '', prefijo }), datos, relleno(datos.length));
  }
  bloques.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(bloques));
}
export const tgzDePaquete = archivos => tgz(Object.entries(archivos).map(([nombre, contenido]) => ({ nombre: `package/${nombre}`, contenido })));

// ---- Baileys falsa -----------------------------------------------------------
// Código de una Baileys falsa que cumple la prueba de humo. `sin` quita exportaciones para
// provocar su fallo; `colgarse` deja la importación sin terminar; `alImportar` anota en ese
// archivo el pid de cada proceso que la carga; `escribirSesion` hace que guardar credenciales
// escriba en la carpeta de la sesión, como la Baileys real. Cada socket que crea queda en
// globalThis. Al resolver la sesión pregunta a globalThis.__btochasquiRetenerSockets(MARCA):
// si devuelve una promesa, espera a que se resuelva (simula un crearSocket lento).
export function fuenteFalsa(nombre, version, { sin = [], colgarse = false, alImportar, escribirSesion = false } = {}) {
  const cuerpo = {
    downloadMediaMessage: "Buffer.from('media-falsa')",
    fetchLatestWaWebVersion: '({ isLatest: true, version: [2, 3000, 1] })',
  };
  return [
    "import { EventEmitter } from 'node:events';",
    "import fs from 'node:fs';",
    "import path from 'node:path';",
    'let guardarCreds = null;',
    ...(alImportar ? [`fs.appendFileSync(${JSON.stringify(alImportar)}, process.ppid + ' ' + process.pid + '\\n');`] : []),
    ...(colgarse ? ['await new Promise(() => setInterval(() => {}, 1000));'] : []), // cuelga de verdad: deja un temporizador vivo
    `export const MARCA = ${JSON.stringify(`${nombre}@${version}`)};`,
    ...Object.keys(cuerpo).filter(f => !sin.includes(f)).map(f => `export const ${f} = async () => ${cuerpo[f]};`),
    'export const DisconnectReason = { restartRequired: 515, loggedOut: 401, connectionReplaced: 440, timedOut: 408 };',
    ...(sin.includes('useMultiFileAuthState') ? [] : [`
export async function useMultiFileAuthState(dir) {
  const retencion = globalThis.__btochasquiRetenerSockets?.(MARCA);
  if (retencion) await retencion;
  ${escribirSesion
    ? "guardarCreds = () => fs.writeFileSync(path.join(dir, 'pre-keys.json'), JSON.stringify({ marcado: Date.now() }));"
    : 'guardarCreds = () => {};'}
  return { state: {}, saveCreds: guardarCreds };
}`]),
    ...(sin.includes('makeWASocket') ? [] : [`
export function makeWASocket() {
  const socket = {
    ev: new EventEmitter(), user: { id: '593990000009:7@s.whatsapp.net' }, MARCA, cerrado: false, logouts: 0,
    async sendMessage() { return { key: { id: '3EB0FALSO' } }; },
    async onWhatsApp(numero) { return [{ jid: numero + '@s.whatsapp.net', exists: true }]; },
    async logout() { this.logouts++; },
    end() { this.cerrado = true; },
  };
  socket.saveCreds = guardarCreds;
  (globalThis.__btochasquiSocketsDePrueba ??= []).push(socket);
  return socket;
}`]),
  ].join('\n') + '\n';
}

// Los archivos del paquete `@whiskeysockets/baileys` versión `version`. Incluye dos rutas
// largas (una que cabe en el prefijo ustar y otra que exige cabecera pax).
const LARGA_USTAR = `lib/${'x'.repeat(60)}/${'y'.repeat(30)}/`;
const LARGA_PAX = `lib/${'z'.repeat(200)}/`;
export function paqueteFalso(nombre, version, opciones = {}) {
  return {
    'package.json': JSON.stringify({ name: nombre, version, type: 'module', main: 'index.js' }, null, 2),
    'index.js': fuenteFalsa(nombre, version, opciones),
    [`${LARGA_USTAR}profundo.js`]: 'export const profundo = 1;\n',
    [`${LARGA_PAX}final.js`]: 'export const final = 1;\n',
    ...(opciones.extra || {}),
  };
}

// Un módulo en memoria a partir de una fuente (la «de fábrica» de las pruebas del servicio).
export const moduloDesdeFuente = fuente => import(`data:text/javascript;base64,${Buffer.from(fuente).toString('base64')}`);

// ---- manifiesto y servidor ---------------------------------------------------
// El manifiesto firmado: los bytes exactos que viajan y su .sig (base64 de la firma cruda).
export function manifiestoFirmado(doc, claves) {
  const bytes = Buffer.from(JSON.stringify(doc, null, 2));
  return { bytes, sig: Buffer.from(claves.firmar(bytes)) };
}
export const entradaDe = (motor, baileys, paquetes, extra = {}) => ({
  motor, baileys, publicada: '2026-11-30T12:00:00Z', notas: 'probada en laboratorio', paquetes, ...extra,
});

// Servidor local: entrega `archivos[<ruta>]` tal cual y anota cada petición. Devuelve
// `archivos` para que la prueba lo cambie; `antesDeResponder` puede tomar la respuesta.
export async function servidor({ archivos = {}, antesDeResponder } = {}) {
  const peticiones = [];
  const s = http.createServer((req, res) => {
    peticiones.push(req.url);
    if (antesDeResponder?.(req, res)) return;
    const a = archivos[req.url];
    if (!a) { res.writeHead(404); return res.end('no_existe'); }
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': a.length });
    res.end(a);
  });
  await new Promise(ok => s.listen(0, '127.0.0.1', ok));
  return {
    base: `http://127.0.0.1:${s.address().port}`,
    archivos,
    peticiones,
    cerrar: () => new Promise(ok => { if (!s.listening) return ok(); s.closeAllConnections(); s.close(ok); }),
  };
}
