// Catálogo fijo de modelos Whisper y descarga reanudable con verificación SHA-256.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { homeDefecto, rutas } from './datos.mjs';

export const URL_BASE = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1';
const MARGEN_DISCO_BYTES = 200 * 1024 * 1024;
const INACTIVIDAD_DESCARGA_MS = 60_000;

// Orden de preferencia de calidad (RF-03).
export const CATALOGO = Object.freeze([
  Object.freeze({
    clave: 'large-v3-turbo',
    tamano: 1624555275,
    sha256: '1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69',
  }),
  Object.freeze({
    clave: 'large-v3-turbo-q5_0',
    tamano: 574041195,
    sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2',
  }),
  Object.freeze({
    clave: 'small',
    tamano: 487601967,
    sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b',
  }),
  Object.freeze({
    clave: 'base',
    tamano: 147951465,
    sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe',
  }),
]);

// Una sola descarga activa por proceso; los errores recientes se conservan por carpeta y clave.
let descargaActual = null;
const errores = new Map();

const claveError = (home, clave) => `${path.resolve(home)}::${clave}`;
const tamanoSiExiste = ruta => { try { return fs.statSync(ruta).size; } catch { return 0; } };

export function buscarModelo(clave, catalogo = CATALOGO) {
  const encontrado = catalogo.find(m => m.clave === clave);
  if (!encontrado) throw new Error('modelo_desconocido');
  return encontrado;
}

export function urlDeModelo(clave, { catalogo = CATALOGO, urlBase = URL_BASE } = {}) {
  const m = buscarModelo(clave, catalogo);
  return `${urlBase.replace(/\/$/, '')}/ggml-${m.clave}.bin`;
}

export function rutaModelo(clave, home = homeDefecto(), catalogo = CATALOGO) {
  const m = buscarModelo(clave, catalogo);
  return path.join(rutas(home).modelos, `${m.clave}.bin`);
}

function rutaParcial(clave, home) {
  return path.join(rutas(home).modelos, `${clave}.bin.parcial`);
}

export function estadoDescarga() {
  if (!descargaActual) return null;
  const { clave, bytes, total, velocidad, error } = descargaActual;
  return { clave, bytes, total, velocidad, error };
}

export function listarModelos(home = homeDefecto(), { catalogo = CATALOGO } = {}) {
  const homeAbs = path.resolve(home);
  return catalogo.map(m => {
    const activo = descargaActual && descargaActual.home === homeAbs && descargaActual.clave === m.clave;
    const rutaBin = path.join(rutas(homeAbs).modelos, `${m.clave}.bin`);
    const descargado = fs.existsSync(rutaBin);
    const parcial = activo ? descargaActual.bytes : (descargado ? 0 : tamanoSiExiste(rutaParcial(m.clave, homeAbs)));
    return {
      clave: m.clave,
      tamano: m.tamano,
      descargado,
      parcial,
      descargando: Boolean(activo),
      bytes: activo ? descargaActual.bytes : (descargado ? m.tamano : parcial),
      velocidad: activo ? descargaActual.velocidad : 0,
      error: activo ? null : (errores.get(claveError(homeAbs, m.clave)) || null),
    };
  });
}

// Devuelve el modelo preferido si está descargado; si no, el primero del catálogo disponible.
export function modeloDisponible(home = homeDefecto(), preferido = null, { catalogo = CATALOGO } = {}) {
  const orden = [];
  if (preferido) {
    const p = catalogo.find(m => m.clave === preferido);
    if (p) orden.push(p);
  }
  for (const m of catalogo) {
    if (!orden.includes(m)) orden.push(m);
  }
  for (const m of orden) {
    const ruta = path.join(rutas(home).modelos, `${m.clave}.bin`);
    if (fs.existsSync(ruta)) return { clave: m.clave, ruta };
  }
  return null;
}

function sha256Archivo(ruta) {
  return new Promise((ok, falla) => {
    const hash = crypto.createHash('sha256');
    const lectura = fs.createReadStream(ruta);
    lectura.on('data', trozo => hash.update(trozo));
    lectura.on('end', () => ok(hash.digest('hex')));
    lectura.on('error', falla);
  });
}

function comprobarEspacio(dir, faltaBytes, margenBytes) {
  const sf = fs.statfsSync(dir);
  const libre = Number(sf.bavail) * Number(sf.bsize);
  if (libre < faltaBytes + margenBytes) throw new Error('disco_insuficiente');
}

export function iniciarDescarga(clave, home = homeDefecto(), opciones = {}) {
  const {
    catalogo = CATALOGO,
    urlBase = URL_BASE,
    margenDiscoBytes = MARGEN_DISCO_BYTES,
    inactividadMs = INACTIVIDAD_DESCARGA_MS,
    alProgreso = null,
  } = opciones;

  const modelo = buscarModelo(clave, catalogo);
  if (descargaActual) throw new Error('descarga_en_curso');

  const homeAbs = path.resolve(home);
  const dir = rutas(homeAbs).modelos;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const destino = path.join(dir, `${modelo.clave}.bin`);
  const parcial = rutaParcial(modelo.clave, homeAbs);

  // Comprueba espacio de forma síncrona antes de aceptar la descarga (HTTP 507 antes de 202).
  let parcialInicial = tamanoSiExiste(parcial);
  if (!fs.existsSync(destino)) {
    if (parcialInicial > modelo.tamano) {
      fs.rmSync(parcial, { force: true });
      parcialInicial = 0;
    }
    const falta = Math.max(0, modelo.tamano - parcialInicial);
    comprobarEspacio(dir, falta, margenDiscoBytes);
  }

  errores.delete(claveError(homeAbs, modelo.clave));

  const controlador = new AbortController();
  const estado = {
    home: homeAbs,
    clave: modelo.clave,
    bytes: parcialInicial,
    total: modelo.tamano,
    velocidad: 0,
    error: null,
    pausada: false,
    controlador,
    promesa: null,
  };
  descargaActual = estado;

  const ejecutar = async () => {
    let temporizador = null;
    let sinDatos = false;
    const limpiarTemporizador = () => {
      if (temporizador) {
        clearTimeout(temporizador);
        temporizador = null;
      }
    };
    const reiniciarTemporizador = () => {
      limpiarTemporizador();
      if (!(inactividadMs > 0)) return;
      temporizador = setTimeout(() => {
        sinDatos = true;
        controlador.abort();
      }, inactividadMs);
      temporizador.unref?.();
    };

    try {
      if (fs.existsSync(destino)) {
        return { clave: modelo.clave, ruta: destino, tamano: modelo.tamano, descargado: true };
      }

      let parcialBytes = parcialInicial;
      estado.bytes = parcialBytes;

      if (parcialBytes < modelo.tamano) {
        const url = urlDeModelo(modelo.clave, { catalogo, urlBase });
        const headers = parcialBytes > 0 ? { Range: `bytes=${parcialBytes}-` } : {};
        let resp;
        try {
          reiniciarTemporizador();
          resp = await fetch(url, { headers, signal: controlador.signal, redirect: 'follow' });
        } catch (e) {
          limpiarTemporizador();
          if (estado.pausada) return { clave: modelo.clave, pausado: true, bytes: estado.bytes };
          if (sinDatos) throw new Error('descarga_interrumpida: sin datos');
          if (controlador.signal.aborted) return { clave: modelo.clave, pausado: true, bytes: estado.bytes };
          throw new Error(`descarga_interrumpida: ${e?.message || 'error de red'}`);
        }

        let modoEscritura = 'w';
        if (parcialBytes > 0 && resp.status === 206) {
          const cr = resp.headers.get('content-range');
          if (cr && !cr.startsWith(`bytes ${parcialBytes}-`)) {
            limpiarTemporizador();
            throw new Error(`descarga_fallida: content-range inesperado (${cr})`);
          }
          modoEscritura = 'a';
        } else if (resp.status === 200) {
          // Si el servidor ignora Range y devuelve 200, se reinicia desde el byte 0.
          parcialBytes = 0;
          estado.bytes = 0;
          modoEscritura = 'w';
        } else {
          limpiarTemporizador();
          throw new Error(`descarga_fallida: HTTP ${resp.status}`);
        }

        const inicioMs = Date.now();
        const bytesInicio = parcialBytes;
        let excedido = false;
        const fh = await fs.promises.open(parcial, modoEscritura, 0o600);
        try {
          reiniciarTemporizador();
          for await (const trozo of resp.body) {
            if (trozo.length > 0) reiniciarTemporizador();
            if (estado.bytes + trozo.length > modelo.tamano) {
              excedido = true;
              controlador.abort();
              throw new Error('modelo_corrupto');
            }
            await fh.write(trozo);
            estado.bytes += trozo.length;
            const seg = (Date.now() - inicioMs) / 1000;
            estado.velocidad = seg > 0 ? Math.round((estado.bytes - bytesInicio) / seg) : 0;
            if (alProgreso) alProgreso({ clave: modelo.clave, bytes: estado.bytes, total: modelo.tamano, velocidad: estado.velocidad });
          }
        } catch (e) {
          if (excedido) throw new Error('modelo_corrupto');
          if (estado.pausada) return { clave: modelo.clave, pausado: true, bytes: estado.bytes };
          if (sinDatos) throw new Error('descarga_interrumpida: sin datos');
          if (controlador.signal.aborted) return { clave: modelo.clave, pausado: true, bytes: estado.bytes };
          throw new Error(`descarga_interrumpida: ${e?.message || 'conexión cortada'}`);
        } finally {
          limpiarTemporizador();
          await fh.close();
          if (excedido) fs.rmSync(parcial, { force: true });
        }
        // Un cierre limpio antes de tiempo no es un archivo corrupto: se conserva el parcial.
        if (!estado.pausada && estado.bytes < modelo.tamano) throw new Error('descarga_interrumpida: faltan bytes');
      }

      if (estado.pausada) return { clave: modelo.clave, pausado: true, bytes: estado.bytes };

      // Verifica el archivo completo en disco (cubre descargas reanudadas en varias partes).
      const hash = await sha256Archivo(parcial);
      if (hash !== modelo.sha256) {
        fs.rmSync(parcial, { force: true });
        throw new Error('modelo_corrupto');
      }
      if (process.platform !== 'win32') fs.chmodSync(parcial, 0o600);
      fs.renameSync(parcial, destino);
      errores.delete(claveError(homeAbs, modelo.clave));
      return { clave: modelo.clave, ruta: destino, tamano: modelo.tamano, descargado: true };
    } catch (e) {
      const msg = String(e?.message || e);
      estado.error = msg;
      errores.set(claveError(homeAbs, modelo.clave), msg);
      throw e;
    } finally {
      limpiarTemporizador();
      if (descargaActual === estado) descargaActual = null;
    }
  };

  estado.promesa = ejecutar();
  return estado.promesa;
}

export async function descargar(clave, home = homeDefecto(), opciones = {}) {
  return iniciarDescarga(clave, home, opciones);
}

export async function pausar(clave = null, home = homeDefecto(), { catalogo = CATALOGO } = {}) {
  if (clave != null) buscarModelo(clave, catalogo);
  if (!descargaActual) return { ok: true, pausado: false };
  const homeAbs = path.resolve(home);
  if (descargaActual.home !== homeAbs) return { ok: true, pausado: false };
  if (clave != null && descargaActual.clave !== clave) return { ok: true, pausado: false };

  const enCurso = descargaActual;
  enCurso.pausada = true;
  enCurso.controlador.abort();
  await enCurso.promesa.catch(() => {});
  return { ok: true, pausado: true, clave: enCurso.clave, bytes: enCurso.bytes };
}

export function quitar(clave, home = homeDefecto(), { catalogo = CATALOGO } = {}) {
  const modelo = buscarModelo(clave, catalogo);
  const homeAbs = path.resolve(home);
  if (descargaActual && descargaActual.home === homeAbs && descargaActual.clave === modelo.clave) {
    throw new Error('descarga_en_curso');
  }
  const dir = rutas(homeAbs).modelos;
  fs.rmSync(path.join(dir, `${modelo.clave}.bin`), { force: true });
  fs.rmSync(path.join(dir, `${modelo.clave}.bin.parcial`), { force: true });
  errores.delete(claveError(homeAbs, modelo.clave));
  return { ok: true, clave: modelo.clave };
}
