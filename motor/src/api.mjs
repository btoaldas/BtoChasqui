// API HTTP local de BtoChasqui: solo 127.0.0.1, con token y Host comprobados.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import {
  homeDefecto, rutas, pruebaIdentidad, leerConfig, guardarConfig, leerToken, leerEstado, leerMensajes, VERSION,
  crearTrabajo, crearTrabajoDesdeBytes, moverTrabajo, listarBandeja, RE_JID_GRUPO, validarDestino,
} from './datos.mjs';
import { compararVersion, RE_OFERTA } from './baileys.mjs';
import { resolverLid } from './mensajes.mjs';
import { transcribir, estadoMotores, leerCacheTranscripcion } from './transcribir.mjs';
import { estadoAsistente, detalleAsistente, borradorAsistente, actualizarEstadoAsistente, cambiarSeguimiento, crearAsistente, abrirConfianzaAsistente } from './asistente.mjs';
import {
  buscarModelo, listarModelos, iniciarDescarga,
  pausar as pausarModelo, quitar as quitarModelo,
} from './modelos.mjs';

const DIR_PANEL = fileURLToPath(new URL('../panel/', import.meta.url));
const MAX_CUERPO = 1024 * 1024;
const GRACIA_CIERRE_MS = 2000;
const NOMBRE_MEDIA = /^[\w.-]+$/;
// Un nombre que no corresponde a ningún archivo: falta, sobra una carpeta, es demasiado
// largo o cae en un bucle de enlaces.
const NO_EXISTE = new Set(['ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'ELOOP']);
const RE_CHAT_INDIVIDUAL = /^(\d+)(?::\d+)?@s\.whatsapp\.net$/;
const RE_CHAT_LID = /^(\d+)(?::\d+)?@lid$/;

// Van en toda respuesta: el panel no admite nada en línea y nada se guarda en caché.
const CABECERAS_SEGURIDAD = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; " +
    "style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cache-Control': 'no-store',
};

const TIPO_POR_EXTENSION = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8', map: 'application/json', txt: 'text/plain; charset=utf-8',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2',
  webmanifest: 'application/manifest+json', mp4: 'video/mp4', webm: 'video/webm',
  ogg: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', mp3: 'audio/mpeg',
  wav: 'audio/wav', amr: 'audio/amr', pdf: 'application/pdf',
};
const tipoDe = archivo => TIPO_POR_EXTENSION[path.extname(archivo).slice(1).toLowerCase()] ?? 'application/octet-stream';

function dentroDe(ruta, raiz) {
  const rel = path.relative(raiz, ruta);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

// ---- errores ----------------------------------------------------------------
// Error con estado HTTP propio; `extra` viaja en el JSON junto a `error`.
class Fallo extends Error {
  constructor(estado, mensaje, extra = {}) { super(mensaje); this.estado = estado; this.extra = extra; }
}

// Los módulos ajenos señalan sus errores con un código: en `code` o al inicio
// del mensaje, como hace datos.mjs (`trabajo_invalido: to`).
const ESTADO_POR_CODIGO = {
  contacto_ambiguo: 409, ya_vinculado: 409, descarga_en_curso: 409,
  envio_a_grupos_desactivado: 403,
  desvincular_requiere_conexion: 409,
  desvincular_fallido: 502,
  // Baileys (006): el ajuste manda, y una a la vez; el manifiesto roto no es lo mismo que no haberlo podido leer.
  actualizacion_desactivada: 403, actualizacion_en_curso: 409, actualizacion_requiere_conexion: 409, no_hay_anterior: 409,
  servicio_detenido: 503,
  conversacion_mas_nueva: 409, sesion_eliminada: 409,
  manifiesto_invalido: 502, manifiesto_no_disponible: 503, novedades_no_disponibles: 502,
  no_existe: 404, archivo_no_existe: 404, contacto_no_encontrado: 404, contacto_no_existe: 404,
  adjunto_demasiado_grande: 413,
  disco_insuficiente: 507,
};
function comoFallo(e) {
  if (e instanceof Fallo) return e;
  const propio = /^[a-z][a-z0-9_]*$/.exec(String(e?.code ?? ''));
  const codigo = propio ? propio[0] : /^([a-z][a-z0-9_]*)/.exec(String(e?.message ?? ''))?.[1];
  if (!codigo) return new Fallo(500, 'error_interno'); // un fallo del propio código no se filtra
  const mensaje = e.message.startsWith(codigo) ? e.message : `${codigo}: ${e.message}`;
  return new Fallo(ESTADO_POR_CODIGO[codigo] ?? 400, mensaje, { candidatos: e.candidatos });
}

// Las piezas de otros constructores pueden no existir todavía.
async function modulo(nombre) {
  try { return await import(nombre); }
  catch (e) {
    if (!fs.existsSync(fileURLToPath(new URL(nombre, import.meta.url)))) throw new Fallo(503, 'modulo_no_disponible');
    throw e;
  }
}

// ---- autenticación ----------------------------------------------------------
// Comparación en tiempo constante sobre el resumen: no deja ver la longitud del token.
function tokenValido(presentado, esperado) {
  const resumen = s => crypto.createHash('sha256').update(String(s)).digest();
  return typeof presentado === 'string' && presentado !== '' &&
    crypto.timingSafeEqual(resumen(presentado), resumen(esperado));
}

// Devuelve 'panel', 'agente' o null. Los tokens se releen en cada petición: pueden rotar.
// Sesiones del panel: en memoria, nacen de un código de un solo uso (60 s) y
// mueren al reiniciar el servicio. El token maestro del panel no viaja en URLs.
const CODIGOS = new Map();   // código -> { vence, huella }
const SESIONES = new Map();  // sesión -> { vence, huella }
const VIDA_CODIGO_MS = 60_000;
const VIDA_SESION_MS = 12 * 60 * 60_000;
const MAX_SESIONES = 20;
// Una sesión vale solo mientras el token del panel que la originó siga vigente.
const huellaPanel = home => crypto.createHash('sha256').update(leerToken('panel', home)).digest('hex');

function emitirCodigo(home) {
  const ahora = Date.now();
  for (const [c, v] of CODIGOS) if (v.vence < ahora) CODIGOS.delete(c);
  if (CODIGOS.size > 20) throw new Fallo(429, 'demasiados_codigos');
  const codigo = crypto.randomBytes(24).toString('hex');
  CODIGOS.set(codigo, { vence: ahora + VIDA_CODIGO_MS, huella: huellaPanel(home) });
  return { codigo, venceEnSegundos: VIDA_CODIGO_MS / 1000 };
}

function canjearCodigo(codigo, home) {
  const v = typeof codigo === 'string' ? CODIGOS.get(codigo) : undefined;
  if (v) CODIGOS.delete(codigo);
  if (!v || v.vence < Date.now() || v.huella !== huellaPanel(home)) throw new Fallo(401, 'codigo_invalido');
  const ahora = Date.now();
  for (const [ses, d] of SESIONES) if (d.vence < ahora) SESIONES.delete(ses);
  // Al llegar al tope se descarta la más antigua (el Map conserva el orden de alta).
  while (SESIONES.size >= MAX_SESIONES) SESIONES.delete(SESIONES.keys().next().value);
  const sesion = crypto.randomBytes(32).toString('hex');
  SESIONES.set(sesion, { vence: ahora + VIDA_SESION_MS, huella: v.huella });
  return { sesion };
}

function sesionValida(sesion, home) {
  const d = SESIONES.get(sesion);
  if (!d) return false;
  if (d.vence < Date.now() || d.huella !== huellaPanel(home)) { SESIONES.delete(sesion); return false; }
  return true;
}

function rolDe(req, home) {
  const presentado = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
  try {
    if (presentado && sesionValida(presentado, home)) return 'panel';
    if (tokenValido(presentado, leerToken('panel', home))) return 'panel';
    if (tokenValido(presentado, leerToken('agente', home))) return 'agente';
  } catch { throw new Fallo(500, 'credenciales_no_legibles'); }
  return null;
}

// Solo la propia dirección: una página ajena (DNS rebinding) no llega a la API.
function hostValido(host, puerto) {
  const m = /^([a-z0-9.-]+):(\d+)$/i.exec(String(host ?? ''));
  return !!m && Number(m[2]) === puerto && ['127.0.0.1', 'localhost'].includes(m[1].toLowerCase());
}

// ---- cuerpo -----------------------------------------------------------------
// Cuerpo de hasta 1 MB. El exceso se descarta sin guardar, pero se sigue leyendo
// para responder 413 sin cortar la conexión a quien envía.
function leerCuerpo(req) {
  return new Promise((ok, falla) => {
    let total = 0;
    const trozos = [];
    req.on('data', trozo => { total += trozo.length; if (total <= MAX_CUERPO) trozos.push(trozo); });
    req.on('end', () => ok(total > MAX_CUERPO ? null : Buffer.concat(trozos).toString('utf8')));
    req.on('error', falla);
  });
}

async function leerJson(req) {
  const texto = await leerCuerpo(req);
  if (texto === null) throw new Fallo(413, 'cuerpo_demasiado_grande');
  if (!texto.trim()) return {};
  let valor;
  try { valor = JSON.parse(texto); } catch { throw new Fallo(400, 'json_invalido'); }
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) throw new Fallo(400, 'json_invalido: se esperaba un objeto');
  return valor;
}

// Lee un cuerpo binario de tamaño declarado (Content-Length obligatorio) en un solo
// búfer reservado una vez: la memoria por carga nunca pasa del límite, hay pocas cargas
// a la vez y una conexión que deja de enviar se corta.
const MAX_CARGAS = 2;
const INACTIVIDAD_CARGA_MS = 60_000;
const MARGEN_DESCARTE = 4 * 1024 * 1024;
let cargasActivas = 0;

function leerBinario(req, res, maxBytes) {
  const texto = req.headers['content-length'];
  const declarado = /^\d+$/.test(String(texto ?? '')) ? Number(texto) : NaN;
  // Un rechazo descarta el cuerpo sin guardarlo. Si es pequeño, se responde al terminar de
  // recibirlo (el cliente no ve un socket cortado a mitad de envío); si no, de inmediato.
  // Connection: close cierra el socket tras la respuesta.
  const cortar = fallo => {
    res.setHeader('Connection', 'close');
    req.resume();
    if (!(declarado <= maxBytes + MARGEN_DESCARTE)) return Promise.reject(fallo);
    return new Promise((_, falla) => {
      req.setTimeout(INACTIVIDAD_CARGA_MS, () => req.destroy());
      req.once('end', () => falla(fallo));
      req.once('close', () => falla(fallo));
    });
  };
  if (!Number.isSafeInteger(declarado)) return cortar(new Fallo(411, 'falta_content_length'));
  if (declarado > maxBytes) return cortar(new Fallo(413, 'adjunto_demasiado_grande'));
  if (cargasActivas >= MAX_CARGAS) return cortar(new Fallo(429, 'demasiadas_cargas'));
  cargasActivas++;
  return new Promise((ok, falla) => {
    const buf = Buffer.allocUnsafe(declarado);
    let total = 0;
    let terminado = false;
    const fin = (error, valor) => {
      if (terminado) return;
      terminado = true;
      cargasActivas--;
      req.setTimeout(0);
      if (error) { req.resume(); res.setHeader('Connection', 'close'); falla(error); } else ok(valor);
    };
    req.setTimeout(INACTIVIDAD_CARGA_MS, () => { fin(new Fallo(408, 'carga_inactiva')); req.destroy(); });
    req.on('data', trozo => {
      if (terminado) return;
      if (total + trozo.length > declarado) return fin(new Fallo(400, 'cuerpo_mayor_que_content_length'));
      trozo.copy(buf, total);
      total += trozo.length;
    });
    req.on('end', () => fin(total === declarado ? null : new Fallo(400, 'peticion_interrumpida'), buf));
    req.on('error', e => fin(e));
    req.on('aborted', () => fin(new Fallo(400, 'peticion_interrumpida')));
  });
}

// ---- manejadores ------------------------------------------------------------
async function qr({ home }) {
  let texto = '';
  try { texto = fs.readFileSync(rutas(home).qr, 'utf8').trim(); } catch {}
  if (!texto) return { qr: null, svg: null };
  return { qr: texto, svg: await QRCode.toString(texto, { type: 'svg' }) };
}

async function vincular({ servicio }) {
  if (!servicio) throw new Fallo(503, 'servicio_no_disponible');
  await servicio.vincularDeNuevo();
  return { ok: true };
}

async function pausarConexion({ servicio, home }) {
  if (!servicio?.pausar) throw new Fallo(503, 'servicio_no_disponible');
  await servicio.pausar();
  return { ok: true, estado: leerEstado(home).estado };
}

async function reanudarConexion({ servicio, home }) {
  if (!servicio?.reanudar) throw new Fallo(503, 'servicio_no_disponible');
  await servicio.reanudar();
  return { ok: true, estado: leerEstado(home).estado };
}

async function desvincular({ servicio, home }) {
  if (!servicio?.desvincular) throw new Fallo(503, 'servicio_no_disponible');
  await servicio.desvincular();
  return { ok: true, estado: leerEstado(home).estado };
}

// ---- Baileys (006): solo el panel busca, actualiza o revierte ----------------------
// Sin servicio (CLI y MCP no lo traen) no hay nada que consultar: el servicio es quien
// sabe qué Baileys carga y quien instala.
const delServicio = (servicio, metodo) => {
  if (!servicio?.[metodo]) throw new Fallo(503, 'servicio_no_disponible');
  return servicio[metodo];
};

async function estadoBaileys({ servicio }) {
  return delServicio(servicio, 'estadoBaileys')();
}

async function buscarBaileys({ servicio }) {
  const { disponible } = await delServicio(servicio, 'buscarActualizacion')();
  return { disponible };
}

// La actualización va atada a lo que el panel vio al buscar: `oferta` es la huella de esa
// entrada del manifiesto, y el servicio no instala con ella otra de igual número de versión.
async function actualizarBaileys({ servicio, cuerpo, res }) {
  if (typeof cuerpo.oferta !== 'string' || !RE_OFERTA.test(cuerpo.oferta)) throw new Fallo(400, 'oferta_invalida');
  await delServicio(servicio, 'actualizarBaileys')(cuerpo.version, cuerpo.oferta);
  // La instalación sigue en segundo plano; su progreso va en estado.json (actualizacionBaileys).
  json(res, 202, { estado: 'actualizando' });
}

async function revertirBaileys({ servicio, home }) {
  await delServicio(servicio, 'revertirBaileys')();
  return { ok: true, baileys: leerEstado(home).baileys };
}

// Aviso de versión nueva de BtoChasqui (RF-04): solo consulta, instala el usuario. El
// resultado se guarda 6 h en memoria para no pedírselo a GitHub en cada carga del panel
// (y no agotar su cupo); un fallo se reintentaría antes, pero tampoco en cada petición.
const URL_NOVEDADES = 'https://api.github.com/repos/btoaldas/BtoChasqui/releases/latest';
const URL_RELEASE = 'https://github.com/btoaldas/BtoChasqui/';
const NOVEDADES = { cacheMs: 6 * 60 * 60_000, reintentoMs: 5 * 60_000, timeoutMs: 10_000, maxBytes: 1024 * 1024 };
// Una etiqueta de versión limpia (vN.N.N): con ella se construye el enlace que enseña el panel.
const RE_TAG = /^v\d+\.\d+\.\d+$/;

// Una caché por API (muere con el proceso). Las opciones son para las pruebas.
function crearNovedades({
  url = URL_NOVEDADES, fetch: traer = globalThis.fetch,
  cacheMs = NOVEDADES.cacheMs, reintentoMs = NOVEDADES.reintentoMs, timeoutMs = NOVEDADES.timeoutMs,
} = {}) {
  let cache = null; // { ts, datos } o { ts, fallo }
  return async home => {
    // Apagado no se sale a la red, ni se sirve lo que pudiera quedar cacheado.
    if (!leerConfig(home).actualizaciones.avisar) return { avisar: false };
    const ahora = Date.now();
    if (cache && ahora - cache.ts < (cache.fallo ? reintentoMs : cacheMs)) {
      if (cache.fallo) throw cache.fallo;
      return cache.datos;
    }
    try {
      const r = await traer(url, {
        signal: AbortSignal.timeout(timeoutMs), redirect: 'error', // no sigue redirecciones
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': `BtoChasqui ${VERSION}` }, // GitHub exige User-Agent
      });
      if (!r.ok) throw new Error(`http_${r.status}`);
      // El cuerpo se corta al pasar el tope: no se lee entero para descubrir que sobra.
      const trozos = [];
      let total = 0;
      for await (const trozo of r.body) {
        total += trozo.length;
        if (total > NOVEDADES.maxBytes) throw new Error('demasiado_grande');
        trozos.push(trozo);
      }
      const release = JSON.parse(Buffer.concat(trozos).toString('utf8'));
      // Solo vale una etiqueta de versión limpia, y con ella se construye el enlace: lo demás
      // que venga en la respuesta (como html_url) no manda en el panel.
      const tag = typeof release?.tag_name === 'string' && RE_TAG.test(release.tag_name) ? release.tag_name : null;
      if (!tag) throw new Error('respuesta_invalida');
      const ultima = tag.slice(1);
      cache = { ts: ahora, datos: { actual: VERSION, ultima, url: `${URL_RELEASE}releases/tag/${tag}`, hayNueva: compararVersion(ultima, VERSION) > 0 } };
      return cache.datos;
    } catch {
      cache = { ts: ahora, fallo: new Fallo(502, 'novedades_no_disponibles') };
      throw cache.fallo;
    }
  };
}

// El agente busca como siempre (20 resultados); la libreta completa y los límites
// amplios son del panel, para que el agente no la vuelque entera.
async function contactosConsulta({ consulta, home, rol }) {
  const mod = await modulo('./contactos.mjs');
  const q = consulta.get('q');
  const limite = rol === 'panel' ? consulta.get('limite') : null;
  if (q != null && q.trim() !== '') {
    return mod.buscar(q, home, limite != null && limite !== '' ? { limite: Number(limite) } : {});
  }
  if (rol !== 'panel') throw new Fallo(403, 'requiere_token_panel');
  return mod.listar(home, {
    limite: consulta.get('limite') ?? undefined,
    desde: consulta.get('desde') ?? undefined,
  });
}

async function contactosAgregar({ cuerpo, home }) {
  return (await modulo('./contactos.mjs')).agregar(cuerpo.nombre, cuerpo.numero, cuerpo.nota ?? '', home);
}

async function contactosEditar({ params, cuerpo, home }) {
  let numero;
  try { numero = decodeURIComponent(params[0]); } catch { throw new Fallo(400, 'numero_contacto_invalido'); }
  return (await modulo('./contactos.mjs')).editar(numero, { nombre: cuerpo.nombre, nota: cuerpo.nota }, home);
}

async function contactosExportar({ consulta, home, res }) {
  const formato = String(consulta.get('formato') ?? '').toLowerCase();
  const contenido = (await modulo('./contactos.mjs')).exportar(home, formato);
  const buf = Buffer.from(contenido, 'utf8');
  const tipo = formato === 'vcf' ? 'text/vcard; charset=utf-8' : 'text/csv; charset=utf-8';
  res.writeHead(200, {
    'Content-Type': tipo,
    'Content-Disposition': `attachment; filename="btochasqui-contactos.${formato}"`,
    'Content-Length': buf.length,
  });
  res.end(buf);
}

// Recorre mensajes.jsonl sin cargarlo entero. `noLeidosAprox` cuenta los recibidos
// desde el último mensaje propio del chat: lo leído no se guarda.
async function chats({ home }) {
  const r = rutas(home);
  if (!fs.existsSync(r.mensajes)) return [];
  const permitirGrupos = leerConfig(home).grupos.permitirEnvio;
  // Un grupos.json ausente o dañado solo deja los grupos sin nombre.
  let grupos = {};
  try { grupos = JSON.parse(fs.readFileSync(r.grupos, 'utf8')) || {}; } catch {}
  const chats = new Map();
  const lineas = readline.createInterface({ input: fs.createReadStream(r.mensajes), crlfDelay: Infinity });
  for await (const linea of lineas) {
    let m;
    try { m = JSON.parse(linea); } catch { continue; }
    if (!m?.chat || m.type === 'protocolMessage') continue;
    let c = chats.get(m.chat);
    if (!c) chats.set(m.chat, c = { chat: m.chat, nombre: m.chatNombre || null, ultimo: m.ts, total: 0, noLeidosAprox: 0 });
    c.total++;
    if (m.chatNombre) c.nombre = m.chatNombre;
    c.noLeidosAprox = m.fromMe ? 0 : c.noLeidosAprox + 1;
    if (Date.parse(m.ts) > Date.parse(c.ultimo)) c.ultimo = m.ts;
  }
  const lista = [...chats.values()];
  for (const c of lista) {
    if (!c.nombre && typeof grupos[c.chat] === 'string') c.nombre = grupos[c.chat];
    const mInd = RE_CHAT_INDIVIDUAL.exec(c.chat);
    const mLid = mInd ? null : RE_CHAT_LID.exec(c.chat);
    if (mInd) {
      c.numero = mInd[1];
      c.enviable = c.numero.length >= 6 && c.numero.length <= 20;
    } else if (mLid) {
      c.numero = resolverLid(mLid[1], r.sesion);
      c.enviable = Boolean(c.numero);
    } else if (RE_JID_GRUPO.test(c.chat)) {
      c.numero = null;
      const valor = Object.hasOwn(grupos, c.chat) ? grupos[c.chat] : null;
      const conocido = Boolean(typeof valor === 'string'
        ? valor.trim()
        : (valor?.nombre || valor?.subject || valor?.name));
      c.enviable = Boolean(permitirGrupos && conocido);
    } else {
      c.numero = null;
      c.enviable = false;
    }
  }
  // Un chat individual (o @lid mapeado) sin nombre todavía lo toma de la libreta, por su número.
  const sinNombre = lista.filter(c => !c.nombre && c.numero);
  if (sinNombre.length) {
    const { buscar } = await modulo('./contactos.mjs');
    for (const c of sinNombre) {
      const fila = (await buscar(c.numero, home)).find(f => String(f?.numero ?? '').replace(/\D/g, '') === c.numero && f.nombre);
      if (fila) c.nombre = String(fila.nombre);
    }
  }
  return lista.sort((a, b) => Date.parse(b.ultimo) - Date.parse(a.ultimo));
}

// Solo un nombre de archivo de media/, resuelto con realpath: ni `..`, ni rutas,
// ni enlaces que salgan de la carpeta (tokens, sesión y libreta quedan fuera).
async function media({ res, home, params }) {
  let nombre;
  try { nombre = decodeURIComponent(params[0]); } catch { throw new Fallo(400, 'nombre_invalido'); }
  if (!NOMBRE_MEDIA.test(nombre)) throw new Fallo(400, 'nombre_invalido');
  let real, dirMedia;
  try {
    dirMedia = fs.realpathSync(rutas(home).media);
    real = fs.realpathSync(path.resolve(dirMedia, nombre));
  } catch (e) {
    if (NO_EXISTE.has(e.code)) throw new Fallo(404, 'no_existe');
    throw e;
  }
  if (!dentroDe(real, dirMedia)) throw new Fallo(400, 'fuera_de_media');
  const info = fs.statSync(real);
  if (!info.isFile()) throw new Fallo(404, 'no_existe');
  res.writeHead(200, { 'Content-Type': tipoDe(real), 'Content-Length': info.size });
  fs.createReadStream(real).on('error', () => res.destroy()).pipe(res);
}

// resolverDestino entrega {numero, nombre}; con varias coincidencias lanza
// contacto_ambiguo con los candidatos, que pasa a 409.
async function enviar({ cuerpo, home }) {
  const { to, nombre, ...resto } = cuerpo;
  let destino;
  if (to != null && String(to).trim()) destino = { to, ...(nombre ? { nombre } : {}) };
  else if (typeof nombre === 'string' && nombre.trim()) {
    const r = await (await modulo('./contactos.mjs')).resolverDestino(nombre, home);
    destino = { to: r?.numero ?? r?.to, nombre: r?.nombre };
  } else throw new Fallo(400, 'trabajo_invalido: to o nombre');
  const { id, estado } = crearTrabajo({ ...destino, ...resto }, { origen: 'api', home });
  return { id, estado };
}

// Envío humano desde el chat del panel: JSON para texto o binario octet-stream para
// archivo/voz. Nunca acepta rutas del disco del usuario.
async function chatEnviar({ req, res, consulta, home }) {
  const tipoContenido = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  if (tipoContenido === 'application/octet-stream') {
    const { to } = validarDestino(consulta.get('to'), home);
    const tipo = consulta.get('tipo') ?? 'archivo';
    if (tipo !== 'archivo' && tipo !== 'voz') throw new Fallo(400, 'trabajo_invalido: tipo');
    const segundos = consulta.get('segundos');
    let seconds;
    if (tipo === 'voz' && segundos != null && segundos !== '') {
      const s = Number(segundos);
      if (!Number.isInteger(s) || s < 0) throw new Fallo(400, 'trabajo_invalido: seconds');
      if (s > 0) seconds = s;
    }
    const maxBytes = leerConfig(home).maxAdjuntoMB * 1024 * 1024;
    const bytes = await leerBinario(req, res, maxBytes);
    const { id, estado } = crearTrabajoDesdeBytes({
      to,
      tipo,
      fileName: consulta.get('nombre') ?? '',
      text: consulta.get('texto') ?? undefined,
      seconds,
      bytes,
    }, { origen: 'panel-chat', home, humano: true });
    return { id, estado };
  }
  if (tipoContenido && tipoContenido !== 'application/json') {
    throw new Fallo(415, 'tipo_contenido_no_admitido');
  }
  const cuerpo = await leerJson(req);
  if (cuerpo.media != null || cuerpo.audio != null) {
    throw new Fallo(400, 'trabajo_invalido: usa subida binaria para adjuntos');
  }
  const { id, estado } = crearTrabajoDesdeBytes({
    to: cuerpo.to,
    nombre: cuerpo.nombre,
    text: cuerpo.text,
  }, { origen: 'panel-chat', home, humano: true });
  return { id, estado };
}

function chatEnvios({ consulta, home }) {
  const rawTo = String(consulta.get('to') ?? '').trim();
  const esGrupo = RE_JID_GRUPO.test(rawTo);
  const to = esGrupo ? rawTo : rawTo.replace(/\D/g, '');
  if (!esGrupo && (to.length < 6 || to.length > 20)) throw new Fallo(400, 'trabajo_invalido: to');
  const bandeja = listarBandeja(home, { limite: 200 });
  const estados = [
    ['pendientes', () => 'pendiente'],
    ['salida', () => 'en_cola'],
    ['enviados', t => (t.resultado?.success === false ? 'error' : 'enviado')],
    ['rechazados', () => 'rechazado'],
  ];
  const lista = [];
  for (const [carpeta, estadoDe] of estados) {
    for (const t of bandeja[carpeta] || []) {
      const destinoTrabajo = String(t.to ?? '').trim();
      const coincideDestino = esGrupo
        ? destinoTrabajo === to
        : (!RE_JID_GRUPO.test(destinoTrabajo) && destinoTrabajo.replace(/\D/g, '') === to);
      if (!coincideDestino) continue;
      lista.push({
        id: t.id,
        creado: t.creado,
        to: t.to,
        origen: t.origen || null,
        estado: estadoDe(t),
        tipo: t.audio ? 'voz' : t.media ? 'archivo' : 'texto',
        text: t.text || '',
        fileName: t.fileName || null,
        ...(t.audio ? { ptt: t.ptt !== false, seconds: t.seconds ?? null } : {}),
        estadoEntrega: t.resultado?.estado ?? null,
        messageId: t.resultado?.message_id ?? null,
        enviadoTs: t.resultado?.ts ?? null,
        error: t.resultado?.success === false ? (t.resultado.error || 'error_envio') : null,
        resultado: t.resultado ?? null,
      });
    }
  }
  return lista.sort((a, b) => String(a.creado || '').localeCompare(String(b.creado || '')) || a.id.localeCompare(b.id));
}

// El archivo exacto que saldrá con el trabajo (su copia privada), para la vista previa.
function adjuntoTrabajo({ params, home, res }) {
  const id = params[0];
  if (!/^\d{8}-\d{6}-[0-9a-f]{6}$/.test(id)) throw new Fallo(400, 'id_invalido');
  const r = rutas(home);
  let trabajo = null;
  for (const c of Object.values(r.bandeja)) {
    try { trabajo = JSON.parse(fs.readFileSync(path.join(c, `${id}.json`), 'utf8')); break; } catch {}
  }
  const ruta = trabajo?.media || trabajo?.audio;
  if (!ruta) throw new Fallo(404, 'no_existe');
  let real, raiz;
  try { real = fs.realpathSync(ruta); raiz = fs.realpathSync(r.adjuntos); }
  catch (e) { if (NO_EXISTE.has(e.code)) throw new Fallo(404, 'no_existe'); throw e; }
  if (path.dirname(real) !== raiz || !path.basename(real).startsWith(`${id}.`)) throw new Fallo(404, 'no_existe');
  const info = fs.statSync(real);
  res.writeHead(200, { 'Content-Type': tipoDe(trabajo.fileName || real), 'Content-Length': info.size });
  fs.createReadStream(real).on('error', () => res.destroy()).pipe(res);
}

const codigoDe = msg => /^[a-z0-9_]+/.exec(String(msg ?? ''))?.[0] || 'transcripcion_fallida';
const sanearSaltos = saltos => (saltos || []).map(s => ({ motor: s.motor, motivo: codigoDe(s.motivo) }));

function mensajesApi({ consulta, home }) {
  const lista = leerMensajes(Object.fromEntries(consulta), home);
  if (!leerConfig(home).transcripcion.activa) return lista;
  return lista.map(m => {
    if (!m.media) return m;
    const transcripcion = leerCacheTranscripcion(m.media, home);
    return transcripcion ? { ...m, transcripcion } : m;
  });
}

// Solo archivos de media/; un fallo del programa externo no devuelve su salida de error.
async function transcribirApi({ cuerpo, home }) {
  try {
    const opciones = cuerpo.motor !== undefined ? { motor: cuerpo.motor } : {};
    const res = await transcribir(cuerpo.media, home, opciones);
    return { texto: res.texto, motor: res.motor, saltos: sanearSaltos(res.saltos) };
  } catch (e) {
    const codigo = codigoDe(e?.message);
    const estado = codigo === 'archivo_no_existe' ? 404
      : codigo === 'cola_llena' ? 429
      : ['archivo_invalido', 'transcripcion_apagada', 'transcripcion_sin_comando', 'comando_invalido', 'motor_invalido'].includes(codigo) ? 400 : 502;
    throw new Fallo(estado, codigo, e.saltos ? { saltos: sanearSaltos(e.saltos) } : {});
  }
}

function decodificarClave(raw) {
  try { return decodeURIComponent(raw); } catch { throw new Fallo(400, 'modelo_desconocido'); }
}

function transcripcionEstado({ home, opcionesModelos }) {
  const t = leerConfig(home).transcripcion;
  return {
    activa: t.activa,
    orden: t.orden,
    idioma: t.idioma,
    modelo: t.modelo,
    motores: estadoMotores(home),
    modelos: listarModelos(home, opcionesModelos),
  };
}

function modeloDescargar({ params, home, res, opcionesModelos }) {
  const clave = decodificarClave(params[0]);
  buscarModelo(clave, opcionesModelos?.catalogo);
  const promesa = iniciarDescarga(clave, home, opcionesModelos);
  // La descarga sigue en segundo plano; cualquier fallo queda en el estado del modelo.
  promesa.catch(() => {});
  json(res, 202, { estado: 'descargando' });
}

async function modeloPausar({ params, home, opcionesModelos }) {
  const clave = decodificarClave(params[0]);
  return pausarModelo(clave, home, opcionesModelos);
}

function modeloQuitar({ params, home, opcionesModelos }) {
  const clave = decodificarClave(params[0]);
  return quitarModelo(clave, home, opcionesModelos);
}

const mover = (c, destino) => {
  moverTrabajo(c.params[0], 'pendientes', destino, c.home);
  return { ok: true, id: c.params[0] };
};

async function guardar({ cuerpo, home, servicio }) {
  try {
    const config = guardarConfig(cuerpo, home);
    if (cuerpo.asistente !== undefined) {
      if (servicio?.asistente) servicio.asistente.actualizar();
      else actualizarEstadoAsistente(home);
    }
    return config;
  }
  catch (e) { throw new Fallo(400, e.message); }
}

// Orden y marcas panel de la tabla §2.4.
const RUTAS = [
  { metodo: 'GET', patron: '/api/estado', manejador: c => leerEstado(c.home) },
  { metodo: 'GET', patron: '/api/qr', manejador: qr },
  { metodo: 'POST', patron: '/api/vincular', panel: true, manejador: vincular },
  { metodo: 'POST', patron: '/api/conexion/pausar', panel: true, manejador: pausarConexion },
  { metodo: 'POST', patron: '/api/conexion/reanudar', panel: true, manejador: reanudarConexion },
  { metodo: 'POST', patron: '/api/desvincular', panel: true, manejador: desvincular },
  { metodo: 'GET', patron: '/api/chats', manejador: chats },
  { metodo: 'GET', patron: '/api/mensajes', manejador: mensajesApi },
  { metodo: 'GET', patron: /^\/api\/media\/([^/]+)$/, manejador: media },
  { metodo: 'GET', patron: '/api/contactos', manejador: contactosConsulta },
  { metodo: 'GET', patron: '/api/contactos/resumen',
    manejador: async c => (await modulo('./contactos.mjs')).resumen(c.home) },
  { metodo: 'GET', patron: '/api/contactos/exportar', panel: true, manejador: contactosExportar },
  { metodo: 'POST', patron: '/api/contactos', panel: true, manejador: contactosAgregar },
  { metodo: 'PUT', patron: /^\/api\/contactos\/([^/]+)$/, panel: true, manejador: contactosEditar },
  { metodo: 'POST', patron: '/api/contactos/importar', panel: true,
    manejador: async c => (await modulo('./contactos.mjs')).importar(c.cuerpo, c.home) },
  { metodo: 'POST', patron: '/api/enviar', manejador: enviar },
  { metodo: 'POST', patron: '/api/chat/enviar', panel: true, cuerpoCrudo: true, manejador: chatEnviar },
  { metodo: 'GET', patron: '/api/chat/envios', panel: true, manejador: chatEnvios },
  { metodo: 'GET', patron: '/api/bandeja', manejador: c => listarBandeja(c.home) },
  { metodo: 'GET', patron: /^\/api\/bandeja\/([^/]+)\/adjunto$/, panel: true, manejador: adjuntoTrabajo },
  { metodo: 'POST', patron: /^\/api\/bandeja\/([^/]+)\/aprobar$/, panel: true, manejador: c => mover(c, 'salida') },
  { metodo: 'POST', patron: /^\/api\/bandeja\/([^/]+)\/rechazar$/, panel: true, manejador: c => mover(c, 'rechazados') },
  { metodo: 'GET', patron: '/api/estadisticas', manejador: async c => (await modulo('./estadisticas.mjs')).calcular(c.home) },
  { metodo: 'POST', patron: '/api/sesion/codigo', panel: true, manejador: c => emitirCodigo(c.home) },
  { metodo: 'GET', patron: '/api/config', panel: true, manejador: c => leerConfig(c.home) },
  { metodo: 'PUT', patron: '/api/config', panel: true, manejador: guardar },
  { metodo: 'GET', patron: '/api/asistente', panel: true,
    manejador: c => c.servicio?.asistente ? c.servicio.asistente.estado() : estadoAsistente(c.home) },
  { metodo: 'POST', patron: '/api/asistente/confianza', panel: true,
    manejador: c => c.servicio?.asistente ? c.servicio.asistente.abrirConfianza() : abrirConfianzaAsistente(c.home) },
  { metodo: 'GET', patron: /^\/api\/asistente\/([^/]+)$/, panel: true,
    manejador: c => c.servicio?.asistente ? c.servicio.asistente.detalle(c.params[0]) : detalleAsistente(c.params[0], c.home) },
  { metodo: 'POST', patron: /^\/api\/asistente\/([^/]+)\/detener$/, panel: true,
    manejador: c => delServicio(c.servicio?.asistente, 'detenerConversacion')(c.params[0]) },
  { metodo: 'POST', patron: /^\/api\/asistente\/([^/]+)\/abrir$/, panel: true,
    manejador: c => (c.servicio?.asistente || crearAsistente({ home: c.home })).abrirConversacion(c.params[0], c.cuerpo.vista) },
  { metodo: 'POST', patron: /^\/api\/asistente\/([^/]+)\/cerrar$/, panel: true,
    manejador: c => c.servicio?.asistente ? c.servicio.asistente.cerrarConversacion(c.params[0]) : cambiarSeguimiento('cerrar', c.params[0], c.home) },
  { metodo: 'POST', patron: /^\/api\/asistente\/([^/]+)\/reabrir$/, panel: true,
    manejador: c => c.servicio?.asistente ? c.servicio.asistente.reabrirConversacion(c.params[0]) : cambiarSeguimiento('reabrir', c.params[0], c.home) },
  { metodo: 'POST', patron: /^\/api\/asistente\/([^/]+)\/borrador$/, panel: true,
    manejador: c => borradorAsistente(c.params[0], c.cuerpo.texto, c.home) },
  { metodo: 'POST', patron: '/api/transcribir', manejador: transcribirApi },
  { metodo: 'GET', patron: '/api/transcripcion/estado', panel: true, manejador: transcripcionEstado },
  { metodo: 'POST', patron: /^\/api\/transcripcion\/modelos\/([^/]+)\/descargar$/, panel: true, manejador: modeloDescargar },
  { metodo: 'POST', patron: /^\/api\/transcripcion\/modelos\/([^/]+)\/pausar$/, panel: true, manejador: modeloPausar },
  { metodo: 'DELETE', patron: /^\/api\/transcripcion\/modelos\/([^/]+)$/, panel: true, manejador: modeloQuitar },
  { metodo: 'GET', patron: '/api/baileys', panel: true, manejador: estadoBaileys },
  { metodo: 'POST', patron: '/api/baileys/buscar', panel: true, manejador: buscarBaileys },
  { metodo: 'POST', patron: '/api/baileys/actualizar', panel: true, manejador: actualizarBaileys },
  { metodo: 'POST', patron: '/api/baileys/revertir', panel: true, manejador: revertirBaileys },
  { metodo: 'GET', patron: '/api/novedades', panel: true, manejador: c => c.novedades(c.home) },
];
const coincide = (patron, camino) => (typeof patron === 'string' ? patron === camino : patron.test(camino));

function json(res, codigo, datos, mas = {}) {
  res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8', ...mas });
  res.end(JSON.stringify(datos));
}

async function api(req, res, ctx) {
  // Sin token: prueba de identidad para que un cliente compruebe que habla con
  // este servicio antes de mandarle un token (otro programa podría ocupar el puerto).
  if (req.method === 'POST' && ctx.camino === '/api/sesion') {
    return json(res, 200, canjearCodigo((await leerJson(req))?.codigo, ctx.home));
  }
  if (req.method === 'GET' && ctx.camino === '/api/identidad') {
    try { return json(res, 200, { prueba: pruebaIdentidad(ctx.consulta.get('reto') ?? '', ctx.home) }); }
    catch (e) { if (e.message === 'reto_invalido') throw new Fallo(400, 'reto_invalido'); throw e; }
  }
  const ruta = RUTAS.find(r => r.metodo === req.method && coincide(r.patron, ctx.camino));
  // Sin token válido se responde 401 aun a rutas desconocidas: no se revela cuáles hay.
  const rol = rolDe(req, ctx.home);
  if (!rol) throw new Fallo(401, 'token_invalido');
  if (ruta?.panel && rol !== 'panel') throw new Fallo(403, 'requiere_token_panel');
  if (!ruta) throw new Fallo(404, 'no_encontrado');
  const peticion = { ...ctx, rol, req, res, params: typeof ruta.patron === 'string' ? [] : ruta.patron.exec(ctx.camino).slice(1), cuerpo: {} };
  if ((req.method === 'POST' || req.method === 'PUT') && !ruta.cuerpoCrudo) peticion.cuerpo = await leerJson(req);
  const datos = await ruta.manejador(peticion);
  if (datos !== undefined) json(res, 200, datos);
}

// `/` y `/panel/*` son la misma carpeta; la raíz sirve index.html. Confinada con
// realpath: un enlace de dentro no puede exponer archivos de fuera.
async function panel(req, res, camino, dirPanel) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new Fallo(405, 'metodo_no_permitido');
  let rel;
  try { rel = decodeURIComponent(camino); } catch { throw new Fallo(400, 'ruta_invalida'); }
  // Un byte nulo no es una ruta: Node lo rechaza al resolverla.
  if (rel.includes('\0')) throw new Fallo(400, 'ruta_invalida');
  const partes = rel.replace(/^\/panel(?=\/|$)/, '').split('/').filter(Boolean);
  if (partes.includes('..')) throw new Fallo(404, 'no_encontrado');
  let raiz, real;
  try {
    raiz = fs.realpathSync(dirPanel);
    real = fs.realpathSync(path.resolve(raiz, ...(partes.length ? partes : ['index.html'])));
  } catch (e) {
    if (NO_EXISTE.has(e.code)) throw new Fallo(404, 'no_encontrado');
    throw e;
  }
  if (!dentroDe(real, raiz)) throw new Fallo(404, 'no_encontrado');
  const info = fs.statSync(real);
  if (!info.isFile()) throw new Fallo(404, 'no_encontrado');
  res.writeHead(200, { 'Content-Type': tipoDe(real), 'Content-Length': info.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(real).on('error', () => res.destroy()).pipe(res);
}

async function atender(req, res, ctx) {
  for (const [nombre, valor] of Object.entries(CABECERAS_SEGURIDAD)) res.setHeader(nombre, valor);
  try {
    if (!hostValido(req.headers.host, ctx.puerto)) throw new Fallo(421, 'host_rechazado');
    // La ruta se toma tal cual llega: normalizarla convertiría `%2e%2e` en otra.
    const [camino, consulta = ''] = req.url.split('?');
    if (camino === '/api' || camino.startsWith('/api/')) await api(req, res, { ...ctx, camino, consulta: new URLSearchParams(consulta) });
    else await panel(req, res, camino, ctx.dirPanel);
  } catch (e) {
    const fallo = e instanceof Fallo ? e : comoFallo(e);
    if (fallo.estado === 500) console.error(JSON.stringify({ nivel: 'error', msg: 'api_error_interno', metodo: req.method, camino: req.url?.split('?')[0], error: String(e?.message ?? e) }));
    if (res.headersSent) return res.destroy();
    json(res, fallo.estado, { error: fallo.message, ...fallo.extra }, fallo.estado === 401 ? { 'WWW-Authenticate': 'Bearer' } : {});
  }
}

// Escucha solo en 127.0.0.1:<config.puerto>. `servicio` es el que mantiene la
// conexión (puede faltar: CLI y MCP no lo necesitan); `dirPanel` es solo para pruebas.
// `opcionesModelos` y `opcionesNovedades` también (catálogo de modelos; URL, fetch y
// plazos del aviso de versiones).
export async function iniciarApi({ home = homeDefecto(), servicio = null, dirPanel = DIR_PANEL, opcionesModelos = undefined, opcionesNovedades = undefined } = {}) {
  const puerto = leerConfig(home).puerto;
  const novedades = crearNovedades(opcionesNovedades);
  const servidor = http.createServer((req, res) => atender(req, res, { home, servicio, dirPanel, puerto, opcionesModelos, novedades }));
  await new Promise((ok, falla) => {
    servidor.once('error', falla);
    servidor.listen(puerto, '127.0.0.1', () => {
      servidor.off('error', falla);
      // Un fallo posterior del servidor se informa, pero no tira el servicio.
      servidor.on('error', e => console.error(JSON.stringify({ nivel: 'error', msg: 'api_error_servidor', error: String(e?.message ?? e) })));
      ok();
    });
  });
  return {
    puerto,
    cerrar: () => new Promise(ok => {
      servidor.close(ok);
      // Una conexión que acaba de responder pasa a inactiva un instante después:
      // se siguen cerrando las inactivas hasta que no quede ninguna.
      const inactivas = setInterval(() => servidor.closeIdleConnections(), 20);
      inactivas.unref();
      servidor.once('close', () => clearInterval(inactivas));
      // La que siga ocupada (petición detenida) se corta tras la gracia.
      setTimeout(() => servidor.closeAllConnections(), GRACIA_CIERRE_MS).unref();
    }),
  };
}
