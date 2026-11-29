// Libreta local de BtoChasqui. Nunca consulta servicios externos ni datos fuera del home indicado,
// salvo la importacion explicita de Contactos de macOS.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { leerConfig, leerEstado, normalizarTexto, rutas } from './datos.mjs';

const PESOS = Object.freeze({
  manual: 100,
  sistema: 50,
  macos: 50,
  vcf: 50,
  csv: 50,
  archivo: 50,
  agenda: 30,
  'wa-agenda': 30,
  whatsapp: 10,
});

function errorConCodigo(codigo, mensaje = codigo, extras = {}) {
  const error = new Error(mensaje);
  error.code = codigo;
  Object.assign(error, extras);
  return error;
}

function limpiarNombre(valor) {
  const nombre = String(valor ?? '').replace(/[\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  return /^(?:null|none|\(null\))$/i.test(nombre) ? '' : nombre;
}

function limpiarNota(valor) {
  return String(valor ?? '').replace(/[\t\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function nombreUtil(nombre) {
  return (limpiarNombre(nombre).match(/\p{L}/gu) || []).length >= 2;
}

function partesOrigen(origen) {
  return [...new Set(String(origen || '').split('+').map(x => x.trim()).filter(Boolean))].sort();
}

function pesoOrigen(origen) {
  return Math.max(0, ...partesOrigen(origen).map(x => PESOS[x] || 0));
}

function segmentosNota(nota) {
  return String(nota || '').split(/\s*;\s*/).map(x => x.trim()).filter(Boolean);
}

function unirNotas(...notas) {
  const vistos = new Set();
  const segmentos = [];
  for (const nota of notas) {
    for (const segmento of segmentosNota(nota)) {
      if (vistos.has(segmento)) continue;
      vistos.add(segmento);
      segmentos.push(segmento);
    }
  }
  return segmentos.join('; ');
}

function paisDesdeCuenta(cuenta) {
  const digitos = String(cuenta ?? '').replace(/\D/g, '');
  if (!digitos) return '';
  const telefono = parsePhoneNumberFromString(`+${digitos}`);
  if (!telefono?.isValid()) return '';
  return telefono.country || telefono.countryCallingCode || '';
}

/**
 * Devuelve un numero E.164 sin el signo +. `pais` acepta ISO (EC) o prefijo (593).
 * El tercer argumento existe para que los consumidores con home explicito no dependan del entorno.
 */
export function normalizarNumero(texto, pais = '', home) {
  let entrada = String(texto ?? '').trim();
  if (!entrada) return null;
  entrada = entrada.replace(/^tel:/i, '').trim();
  const digitos = entrada.replace(/\D/g, '');
  if (!digitos) return null;

  if (entrada.startsWith('+')) {
    try {
      const internacional = parsePhoneNumberFromString(entrada);
      return internacional?.isValid() ? internacional.number.slice(1) : null;
    } catch {
      return null;
    }
  }

  let contexto = String(pais ?? '').trim();
  if (!contexto) {
    try { contexto = paisDesdeCuenta(leerEstado(home).cuenta); } catch { contexto = ''; }
  }

  let telefono;
  try {
    if (contexto) {
      if (/^\d{1,3}$/.test(contexto) && digitos.startsWith(contexto)) {
        const internacional = parsePhoneNumberFromString(`+${digitos}`);
        if (internacional?.isValid()) telefono = internacional;
      }
      if (!telefono) {
        telefono = /^[A-Za-z]{2}$/.test(contexto)
          ? parsePhoneNumberFromString(entrada, contexto.toUpperCase())
          : /^\d{1,3}$/.test(contexto)
            ? parsePhoneNumberFromString(entrada, { defaultCallingCode: contexto })
            : null;
      }
    } else {
      // Sin pais, los digitos deben representar por si solos un E.164 valido.
      telefono = parsePhoneNumberFromString(`+${digitos}`);
    }
  } catch {
    return null;
  }
  return telefono?.isValid() ? telefono.number.slice(1) : null;
}

function paisParaHome(home) {
  try {
    const configurado = String(leerConfig(home).pais || '').trim();
    if (configurado) return configurado;
  } catch {}
  return '';
}

function normalizarEnHome(texto, home) {
  return normalizarNumero(texto, paisParaHome(home), home);
}

function analizarLibreta(home) {
  const archivo = rutas(home).contactos;
  let contenido;
  try { contenido = fs.readFileSync(archivo, 'utf8'); }
  catch (error) {
    if (error.code === 'ENOENT') return { contenido: null, filas: [], malformadas: [], duplicados: [] };
    throw error;
  }

  const filas = [];
  const malformadas = [];
  const vistos = new Set();
  const duplicados = [];
  for (const [indice, lineaOriginal] of contenido.split(/\r?\n/).entries()) {
    if (!lineaOriginal.trim() || lineaOriginal.startsWith('#')) continue;
    const partes = lineaOriginal.split('\t');
    if (partes.length < 2 || partes.length > 4) {
      malformadas.push(indice + 1);
      continue;
    }
    const numero = normalizarEnHome(partes[1], home);
    if (!numero) {
      malformadas.push(indice + 1);
      continue;
    }
    const fila = {
      nombre: limpiarNombre(partes[0]),
      numero,
      nota: limpiarNota(partes[2]),
      origen: partes[3]?.trim() || 'manual',
    };
    if (vistos.has(numero)) duplicados.push(numero);
    vistos.add(numero);
    filas.push(fila);
  }
  return { contenido, filas, malformadas, duplicados };
}

export function leerLibreta(home) {
  return analizarLibreta(home).filas.map(fila => ({ ...fila }));
}

function normalizarFilasParaEscribir(filas, home) {
  if (!Array.isArray(filas)) throw errorConCodigo('libreta_invalida', 'libreta_invalida: se esperaba una lista');
  const mapa = new Map();
  for (const dato of filas) {
    const numero = normalizarEnHome(dato?.numero, home);
    if (!numero) throw errorConCodigo('libreta_invalida', `libreta_invalida: numero ${dato?.numero ?? ''}`);
    if (mapa.has(numero)) throw errorConCodigo('libreta_invalida', `libreta_invalida: numero duplicado ${numero}`);
    mapa.set(numero, {
      nombre: limpiarNombre(dato?.nombre),
      numero,
      nota: limpiarNota(dato?.nota),
      origen: partesOrigen(dato?.origen).join('+') || 'manual',
    });
  }
  return mapa;
}

function comprobarSinPerdidas(anterior, siguientes, { editarNumero } = {}) {
  if (anterior.malformadas.length || anterior.duplicados.length) {
    throw errorConCodigo('perdida_contactos', 'perdida_contactos: la libreta existente contiene filas que no se pueden conservar', {
      filas: anterior.malformadas,
      duplicados: anterior.duplicados,
    });
  }
  const perdidas = [];
  const segmentosPerdidos = [];
  for (const vieja of anterior.filas) {
    const nueva = siguientes.get(vieja.numero);
    if (!nueva) {
      perdidas.push(vieja.numero);
      continue;
    }
    if (vieja.numero === editarNumero) continue;
    const nuevosSegmentos = new Set(segmentosNota(nueva.nota));
    for (const segmento of segmentosNota(vieja.nota)) {
      if (!nuevosSegmentos.has(segmento)) segmentosPerdidos.push({ numero: vieja.numero, segmento });
    }
    if (partesOrigen(vieja.origen).includes('manual') && nueva.nombre !== vieja.nombre) {
      perdidas.push(vieja.numero);
    }
  }
  if (perdidas.length || segmentosPerdidos.length) {
    throw errorConCodigo('perdida_contactos', 'perdida_contactos: se perderia una fila o un segmento de nota', {
      filas: [...new Set(perdidas)],
      segmentos: segmentosPerdidos,
    });
  }
}

function ordenarFilas(filas) {
  return [...filas].sort((a, b) => {
    const porNombre = normalizarTexto(a.nombre).localeCompare(normalizarTexto(b.nombre), 'es');
    return porNombre || a.numero.localeCompare(b.numero);
  });
}

function selloFecha(fecha = new Date()) {
  return fecha.toISOString().replace(/[-:]/g, '').replace('Z', '').replace(/\.(\d{3})$/, '.$1');
}

function proximoRespaldo(directorio) {
  const base = `contactos.${selloFecha()}`;
  for (let intento = 0; ; intento++) {
    const sufijo = intento ? `-${intento + 1}` : '';
    const candidato = path.join(directorio, `${base}${sufijo}.tsv`);
    if (!fs.existsSync(candidato)) return candidato;
  }
}

/** Escribe una libreta completa con respaldo, guarda anti-perdida y reemplazo atomico. */
export function escribirLibreta(filas, home, opciones = {}) {
  const r = rutas(home);
  const anterior = analizarLibreta(home);
  const mapa = normalizarFilasParaEscribir(filas, home);
  comprobarSinPerdidas(anterior, mapa, opciones);
  const ordenadas = ordenarFilas(mapa.values());
  const contenido = ordenadas.map(f => `${f.nombre}\t${f.numero}\t${f.nota}\t${f.origen}`).join('\n') + (ordenadas.length ? '\n' : '');

  fs.mkdirSync(r.home, { recursive: true, mode: 0o700 });
  fs.mkdirSync(r.respaldos, { recursive: true, mode: 0o700 });
  if (anterior.contenido !== null) {
    fs.copyFileSync(r.contactos, proximoRespaldo(r.respaldos), fs.constants.COPYFILE_EXCL);
  }
  const temporal = path.join(r.home, `.contactos.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(temporal, contenido, { flag: 'wx', mode: 0o600 });
  try {
    const vigente = anterior.contenido === null
      ? !fs.existsSync(r.contactos)
      : fs.readFileSync(r.contactos, 'utf8') === anterior.contenido;
    if (!vigente) throw errorConCodigo('libreta_modificada_concurrentemente');
    fs.renameSync(temporal, r.contactos);
  } catch (error) {
    try { fs.rmSync(temporal, { force: true }); } catch {}
    throw error;
  }
  return ordenadas.map(f => ({ ...f }));
}

function fusionarDos(actual, entrante) {
  if (!actual) return { ...entrante, nota: limpiarNota(entrante.nota), origen: partesOrigen(entrante.origen).join('+') };
  const entranteGana = pesoOrigen(entrante.origen) > pesoOrigen(actual.origen);
  const ganador = { ...(entranteGana ? entrante : actual) };
  const perdedor = entranteGana ? actual : entrante;
  ganador.nota = unirNotas(ganador.nota, perdedor.nota);
  if (perdedor.nombre && normalizarTexto(perdedor.nombre) !== normalizarTexto(ganador.nombre)) {
    ganador.nota = unirNotas(ganador.nota, `también «${perdedor.nombre}»`);
  }
  const origenes = [...new Set([...partesOrigen(actual.origen), ...partesOrigen(entrante.origen)])].sort();
  if (origenes.includes('whatsapp') && origenes.some(x => x !== 'whatsapp')) {
    ganador.nota = unirNotas(ganador.nota, 'activo en WhatsApp');
  }
  ganador.numero = actual.numero;
  ganador.origen = origenes.join('+');
  return ganador;
}

function fusionarFilas(filas) {
  const mapa = new Map();
  for (const fila of filas) mapa.set(fila.numero, fusionarDos(mapa.get(fila.numero), fila));
  return mapa;
}

function desescaparVcard(valor) {
  return String(valor ?? '')
    .replace(/\\[nN]/g, ' ')
    .replace(/\\([,;:])/g, '$1')
    .replace(/\\\\/g, '\\');
}

function decodificarQuotedPrintable(valor, izquierda) {
  const bytes = [];
  for (let i = 0; i < valor.length;) {
    if (valor[i] === '=' && /^[0-9A-Fa-f]{2}$/.test(valor.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(valor.slice(i + 1, i + 3), 16));
      i += 3;
    } else {
      bytes.push(...Buffer.from(valor[i], 'utf8'));
      i++;
    }
  }
  const charset = /(?:^|;)CHARSET=([^;:]+)/i.exec(izquierda)?.[1]?.replace(/["']/g, '') || 'utf-8';
  try { return new TextDecoder(charset).decode(Uint8Array.from(bytes)); }
  catch { return Buffer.from(bytes).toString('utf8'); }
}

function decodificarValorVcard(valor, izquierda) {
  const decodificado = /(?:^|;)ENCODING=QUOTED-PRINTABLE(?:;|$)/i.test(izquierda)
    ? decodificarQuotedPrintable(valor, izquierda)
    : valor;
  return desescaparVcard(decodificado);
}

function dividirSinEscape(valor, separador = ';') {
  const salida = [];
  let actual = '';
  let escapado = false;
  for (const caracter of String(valor ?? '')) {
    if (caracter === separador && !escapado) {
      salida.push(actual);
      actual = '';
      continue;
    }
    actual += caracter;
    if (caracter === '\\' && !escapado) escapado = true;
    else escapado = false;
  }
  salida.push(actual);
  return salida;
}

function desplegarVcard(contenido) {
  const fisicas = String(contenido ?? '').replace(/\r\n?/g, '\n').split('\n');
  const logicas = [];
  for (const linea of fisicas) {
    if (!logicas.length) {
      logicas.push(linea);
    } else if (logicas.at(-1).endsWith('=')) {
      logicas[logicas.length - 1] = logicas.at(-1).slice(0, -1) + linea.replace(/^[ \t]/, '');
    } else if (/^[ \t]/.test(linea)) {
      logicas[logicas.length - 1] += linea.slice(1);
    } else {
      logicas.push(linea);
    }
  }
  return logicas;
}

function importarVcard(contenido, home) {
  if (typeof contenido !== 'string') throw errorConCodigo('vcf_invalido', 'vcf_invalido: falta contenido');
  const tarjetas = [];
  let tarjeta = null;
  for (const linea of desplegarVcard(contenido)) {
    if (/^BEGIN:VCARD\s*$/i.test(linea)) {
      tarjeta = [];
    } else if (/^END:VCARD\s*$/i.test(linea)) {
      if (tarjeta) tarjetas.push(tarjeta);
      tarjeta = null;
    } else if (tarjeta) {
      tarjeta.push(linea);
    }
  }

  const filas = [];
  let ignorados = 0;
  for (const lineas of tarjetas) {
    const campos = [];
    for (const linea of lineas) {
      const indice = linea.indexOf(':');
      if (indice < 0) continue;
      const izquierda = linea.slice(0, indice);
      const propiedad = izquierda.split(';', 1)[0].split('.').at(-1).toUpperCase();
      campos.push({ propiedad, valor: decodificarValorVcard(linea.slice(indice + 1), izquierda) });
    }
    let nombre = limpiarNombre(campos.find(x => x.propiedad === 'FN')?.valor);
    if (!nombre) {
      const n = campos.find(x => x.propiedad === 'N')?.valor;
      if (n) {
        const [apellidos, nombres, adicionales, prefijo, sufijo] = dividirSinEscape(n).map(desescaparVcard);
        nombre = limpiarNombre([prefijo, nombres, adicionales, apellidos, sufijo].filter(Boolean).join(' '));
      }
    }
    const telefonos = campos.filter(x => x.propiedad === 'TEL').map(x => x.valor.replace(/^tel:/i, ''));
    if (!nombreUtil(nombre) || !telefonos.length) {
      ignorados++;
      continue;
    }
    const organizaciones = campos.filter(x => x.propiedad === 'ORG')
      .map(x => dividirSinEscape(x.valor).map(desescaparVcard).filter(Boolean).join(' / ')).filter(Boolean);
    const cargos = campos.filter(x => x.propiedad === 'TITLE').map(x => limpiarNota(x.valor)).filter(Boolean);
    const nota = unirNotas(
      organizaciones.map(x => `organización: ${x}`).join('; '),
      cargos.map(x => `cargo: ${x}`).join('; '),
    );
    for (const telefono of telefonos) {
      const numero = normalizarEnHome(telefono, home);
      if (!numero) {
        ignorados++;
        continue;
      }
      filas.push({ nombre, numero, nota, origen: 'vcf' });
    }
  }
  return { filas: [...fusionarFilas(filas).values()], ignorados };
}

function detectarSeparadorCsv(contenido) {
  const primera = String(contenido).split(/\r?\n/, 1)[0];
  const conteos = new Map([[',', 0], [';', 0], ['\t', 0]]);
  let comillas = false;
  for (let i = 0; i < primera.length; i++) {
    if (primera[i] === '"') {
      if (comillas && primera[i + 1] === '"') i++;
      else comillas = !comillas;
    } else if (!comillas && conteos.has(primera[i])) {
      conteos.set(primera[i], conteos.get(primera[i]) + 1);
    }
  }
  return [...conteos.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

function parsearCsv(contenido) {
  const separador = detectarSeparadorCsv(contenido);
  const filas = [];
  let fila = [];
  let campo = '';
  let comillas = false;
  const texto = String(contenido ?? '').replace(/^\uFEFF/, '');
  for (let i = 0; i < texto.length; i++) {
    const caracter = texto[i];
    if (comillas) {
      if (caracter === '"' && texto[i + 1] === '"') {
        campo += '"';
        i++;
      } else if (caracter === '"') {
        comillas = false;
      } else {
        campo += caracter;
      }
    } else if (caracter === '"' && !campo) {
      comillas = true;
    } else if (caracter === separador) {
      fila.push(campo);
      campo = '';
    } else if (caracter === '\n') {
      fila.push(campo.replace(/\r$/, ''));
      filas.push(fila);
      fila = [];
      campo = '';
    } else {
      campo += caracter;
    }
  }
  if (campo || fila.length) {
    fila.push(campo.replace(/\r$/, ''));
    filas.push(fila);
  }
  return filas.filter(x => x.some(c => c.trim()));
}

function cabeceraCanonica(valor) {
  return normalizarTexto(valor).replace(/[^a-z0-9]+/g, ' ').trim();
}

function importarCsv(contenido, home) {
  if (typeof contenido !== 'string' || !contenido.trim()) throw errorConCodigo('csv_invalido', 'csv_invalido: falta contenido');
  const registros = parsearCsv(contenido);
  if (registros.length < 2) throw errorConCodigo('csv_invalido', 'csv_invalido: sin filas');
  const cabeceras = registros[0].map(cabeceraCanonica);
  const indiceExacto = (...nombres) => cabeceras.findIndex(x => nombres.includes(x));
  const nombreCompleto = indiceExacto('name', 'nombre', 'full name', 'nombre completo', 'display name');
  const nombre = indiceExacto('first name', 'given name', 'primer nombre', 'nombres');
  const segundo = indiceExacto('middle name', 'segundo nombre');
  const apellido = indiceExacto('last name', 'family name', 'surname', 'apellido', 'apellidos');
  const telefonos = cabeceras.map((x, i) => ({ x, i })).filter(({ x }) =>
    /(?:^| )(?:phone|telefono|telephone|mobile|movil)(?: |$)/.test(x) && !/(?:^| )(?:type|tipo)(?: |$)/.test(x));
  if (nombreCompleto < 0 && nombre < 0 && apellido < 0) throw errorConCodigo('csv_invalido', 'csv_invalido: falta columna de nombre');
  if (!telefonos.length) throw errorConCodigo('csv_invalido', 'csv_invalido: falta columna de telefono');
  const organizacion = cabeceras.findIndex(x => /^(?:organization name|organization|organizacion|company|empresa)$/.test(x));
  const cargo = cabeceras.findIndex(x => /^(?:organization title|job title|title|cargo)$/.test(x));
  const valor = (fila, indice) => indice >= 0 ? String(fila[indice] ?? '').trim() : '';

  const filas = [];
  let ignorados = 0;
  for (const registro of registros.slice(1)) {
    const completo = valor(registro, nombreCompleto);
    const nombreFila = limpiarNombre(completo || [valor(registro, nombre), valor(registro, segundo), valor(registro, apellido)].filter(Boolean).join(' '));
    if (!nombreUtil(nombreFila)) {
      ignorados++;
      continue;
    }
    const nota = unirNotas(
      valor(registro, organizacion) && `organización: ${valor(registro, organizacion)}`,
      valor(registro, cargo) && `cargo: ${valor(registro, cargo)}`,
    );
    let encontroTelefono = false;
    for (const { i } of telefonos) {
      for (const crudo of valor(registro, i).split(/\s+:::\s*/).filter(Boolean)) {
        encontroTelefono = true;
        const numeroFila = normalizarEnHome(crudo, home);
        if (!numeroFila) {
          ignorados++;
          continue;
        }
        filas.push({ nombre: nombreFila, numero: numeroFila, nota, origen: 'csv' });
      }
    }
    if (!encontroTelefono) ignorados++;
  }
  return { filas: [...fusionarFilas(filas).values()], ignorados };
}

function permisoMacos(causa) {
  return errorConCodigo(
    'permiso_contactos_macos',
    'permiso_contactos_macos: concede Acceso total al disco a la aplicacion que ejecuta BtoChasqui',
    { cause: causa },
  );
}

function basesAddressBook(raiz) {
  const salida = [];
  const pendientes = [raiz];
  while (pendientes.length) {
    const actual = pendientes.pop();
    let entradas;
    try { entradas = fs.readdirSync(actual, { withFileTypes: true }); }
    catch (error) {
      if (['EACCES', 'EPERM'].includes(error.code)) throw permisoMacos(error);
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    for (const entrada of entradas) {
      const completa = path.join(actual, entrada.name);
      if (entrada.isDirectory()) pendientes.push(completa);
      else if (entrada.isFile() && entrada.name === 'AddressBook-v22.abcddb') salida.push(completa);
    }
  }
  return salida.sort();
}

function importarMacos(home) {
  if (process.platform !== 'darwin') throw errorConCodigo('formato_macos_no_disponible');
  const raiz = path.join(os.homedir(), 'Library', 'Application Support', 'AddressBook');
  const bases = basesAddressBook(raiz);
  const temporal = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-contactos-macos-'));
  const filas = [];
  let ignorados = 0;
  let leidas = 0;
  const consulta = `
    SELECT COALESCE(r.ZFIRSTNAME,'' ) AS nombre,
           COALESCE(r.ZLASTNAME,'' ) AS apellido,
           COALESCE(r.ZORGANIZATION,'' ) AS organizacion,
           p.ZFULLNUMBER AS telefono,
           COALESCE(r.ZMIDDLENAME,'' ) AS segundo,
           COALESCE(r.ZNICKNAME,'' ) AS apodo,
           COALESCE(r.ZDEPARTMENT,'' ) AS departamento,
           COALESCE(r.ZJOBTITLE,'' ) AS cargo
      FROM ZABCDPHONENUMBER p
      JOIN ZABCDRECORD r ON p.ZOWNER = r.Z_PK
     WHERE p.ZFULLNUMBER IS NOT NULL;`;
  try {
    for (const [indice, base] of bases.entries()) {
      const copia = path.join(temporal, `addressbook-${indice}.db`);
      try {
        fs.copyFileSync(base, copia);
        for (const sufijo of ['-wal', '-shm']) {
          try { fs.copyFileSync(base + sufijo, copia + sufijo); }
          catch (error) { if (error.code !== 'ENOENT') throw error; }
        }
        const salida = execFileSync('/usr/bin/sqlite3', ['-json', copia, consulta], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        const registros = salida.trim() ? JSON.parse(salida) : [];
        leidas++;
        for (const registro of registros) {
          const nombre = limpiarNombre(`${registro.nombre || ''} ${registro.apellido || ''}`) || limpiarNombre(registro.organizacion);
          const numero = normalizarEnHome(registro.telefono, home);
          if (!nombreUtil(nombre) || !numero) {
            ignorados++;
            continue;
          }
          const extras = [registro.organizacion, registro.segundo, registro.apodo, registro.departamento, registro.cargo]
            .map(limpiarNota).filter(x => x && normalizarTexto(x) !== normalizarTexto(nombre));
          filas.push({ nombre, numero, nota: unirNotas(extras.join('; ')), origen: 'sistema' });
        }
      } catch (error) {
        if (['EACCES', 'EPERM'].includes(error.code) || /operation not permitted|permission denied/i.test(error.message)) {
          throw permisoMacos(error);
        }
      }
    }
  } finally {
    try { fs.rmSync(temporal, { recursive: true, force: true }); } catch {}
  }
  if (bases.length && !leidas) throw errorConCodigo('contactos_macos_no_legibles');
  return { filas: [...fusionarFilas(filas).values()], ignorados };
}

function* lineasArchivo(archivo, tamano = 64 * 1024) {
  let fd;
  try { fd = fs.openSync(archivo, 'r'); }
  catch (error) { if (error.code === 'ENOENT') return; else throw error; }
  try {
    let resto = Buffer.alloc(0);
    const bloque = Buffer.alloc(tamano);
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
    const final = resto.toString('utf8').replace(/\r$/, '');
    if (final.trim()) yield final;
  } finally {
    fs.closeSync(fd);
  }
}

function cargarLids(home) {
  const mapa = new Map();
  const sesion = rutas(home).sesion;
  let archivos = [];
  try { archivos = fs.readdirSync(sesion); } catch {}
  for (const archivo of archivos) {
    const coincidencia = /^lid-mapping-(\d+)_reverse\.json$/.exec(archivo);
    if (!coincidencia) continue;
    try {
      const valor = JSON.parse(fs.readFileSync(path.join(sesion, archivo), 'utf8'));
      const crudo = typeof valor === 'string' ? valor : valor?.phoneNumber || valor?.number || valor?.jid || '';
      const numero = String(crudo).split('@')[0].replace(/\D/g, '');
      if (numero) mapa.set(coincidencia[1], numero);
    } catch {}
  }
  return mapa;
}

function resolverIdentificador(crudo, lids, { esLid = false, confiable = false } = {}) {
  const texto = String(crudo ?? '');
  if (!texto || /@g\.us|@broadcast|status@/i.test(texto)) return null;
  const identificador = texto.split('@')[0].split(':')[0].replace(/\D/g, '');
  if (!identificador) return null;
  if (lids.has(identificador)) return lids.get(identificador);
  if (esLid || (!confiable && identificador.length >= 13)) return null;
  return identificador;
}

function importarWhatsapp(home) {
  const r = rutas(home);
  const lids = cargarLids(home);
  const agenda = new Map();
  const whatsapp = new Map();
  let ignorados = 0;

  for (const linea of lineasArchivo(r.agenda)) {
    let contacto;
    try { contacto = JSON.parse(linea); } catch { ignorados++; continue; }
    const nombreAgenda = limpiarNombre(contacto.name);
    const nombreNotify = limpiarNombre(contacto.notify);
    const usaAgenda = nombreUtil(nombreAgenda);
    const nombre = usaAgenda ? nombreAgenda : nombreNotify;
    if (!nombreUtil(nombre)) { ignorados++; continue; }
    let crudo = '';
    let esLid = false;
    let confiable = false;
    for (const campo of ['phoneNumber', 'id', 'jid', 'lid']) {
      if (!contacto[campo]) continue;
      crudo = contacto[campo];
      esLid = campo === 'lid' || /@lid$/i.test(String(crudo));
      confiable = campo === 'phoneNumber';
      break;
    }
    const resuelto = resolverIdentificador(crudo, lids, { esLid, confiable });
    const numero = resuelto && normalizarEnHome(resuelto, home);
    if (!numero) { ignorados++; continue; }
    const fila = { nombre, numero, nota: '', origen: usaAgenda ? 'agenda' : 'whatsapp' };
    (usaAgenda ? agenda : whatsapp).set(numero, fila);
  }

  const marcas = new Map();
  for (const linea of lineasArchivo(r.mensajes)) {
    let mensaje;
    try { mensaje = JSON.parse(linea); } catch { ignorados++; continue; }
    if (mensaje.fromMe === true || /@g\.us|@broadcast|status@/i.test(String(mensaje.chat || ''))) continue;
    const nombre = limpiarNombre(mensaje.pushName);
    if (!nombreUtil(nombre)) { ignorados++; continue; }
    const tieneNumeroResuelto = Boolean(mensaje.numero);
    const crudo = mensaje.numero || mensaje.from || mensaje.chat;
    const esLid = /@lid$/i.test(String(crudo || ''));
    const resuelto = resolverIdentificador(crudo, lids, { esLid, confiable: tieneNumeroResuelto });
    const numero = resuelto && normalizarEnHome(resuelto, home);
    if (!numero) { ignorados++; continue; }
    const ts = String(mensaje.ts || '');
    if (!marcas.has(numero) || ts >= marcas.get(numero)) {
      marcas.set(numero, ts);
      whatsapp.set(numero, { nombre, numero, nota: '', origen: 'whatsapp' });
    }
  }
  const filas = [...agenda.values(), ...whatsapp.values()];
  return { filas: [...fusionarFilas(filas).values()], ignorados };
}

function firmaFila(fila) {
  return JSON.stringify([fila.nombre, fila.numero, fila.nota, partesOrigen(fila.origen)]);
}

export function importar(opciones, home) {
  const formato = String(opciones?.formato || '').toLowerCase();
  let fuente;
  if (formato === 'vcf') fuente = importarVcard(opciones.contenido, home);
  else if (formato === 'csv') fuente = importarCsv(opciones.contenido, home);
  else if (formato === 'macos') fuente = importarMacos(home);
  else if (formato === 'whatsapp') fuente = importarWhatsapp(home);
  else throw errorConCodigo('formato_contactos_no_admitido');

  const antes = leerLibreta(home);
  const mapaAntes = new Map(antes.map(fila => [fila.numero, fila]));
  const final = new Map(mapaAntes);
  for (const fila of fuente.filas) final.set(fila.numero, fusionarDos(final.get(fila.numero), fila));
  const filasFinales = ordenarFilas(final.values());
  let nuevos = 0;
  let actualizados = 0;
  for (const fila of filasFinales) {
    const vieja = mapaAntes.get(fila.numero);
    if (!vieja) nuevos++;
    else if (firmaFila(vieja) !== firmaFila(fila)) actualizados++;
  }
  if (nuevos || actualizados) escribirLibreta(filasFinales, home);
  return {
    filasAntes: antes.length,
    filasDespues: filasFinales.length,
    nuevos,
    actualizados,
    ignorados: fuente.ignorados,
  };
}

export function agregar(nombre, numero, nota = '', home) {
  const nombreLimpio = limpiarNombre(nombre);
  if (!nombreUtil(nombreLimpio)) throw errorConCodigo('nombre_contacto_invalido');
  const numeroNormalizado = normalizarEnHome(numero, home);
  if (!numeroNormalizado) throw errorConCodigo('numero_contacto_invalido');
  const antes = leerLibreta(home);
  const mapa = new Map(antes.map(fila => [fila.numero, fila]));
  const entrante = { nombre: nombreLimpio, numero: numeroNormalizado, nota: limpiarNota(nota), origen: 'manual' };
  const final = fusionarDos(mapa.get(numeroNormalizado), entrante);
  mapa.set(numeroNormalizado, final);
  const vieja = antes.find(fila => fila.numero === numeroNormalizado);
  if (!vieja || firmaFila(vieja) !== firmaFila(final)) escribirLibreta([...mapa.values()], home);
  return { ...final };
}

export function listar(home, { limite = 100, desde = 0 } = {}) {
  const nLim = Number(limite);
  const max = Number.isFinite(nLim) && nLim > 0 ? Math.min(500, Math.trunc(nLim)) : 100;
  const nDesde = Number(desde);
  const inicio = Number.isFinite(nDesde) && nDesde > 0 ? Math.trunc(nDesde) : 0;
  const filas = ordenarFilas(leerLibreta(home));
  return {
    total: filas.length,
    desde: inicio,
    contactos: filas.slice(inicio, inicio + max).map(fila => ({ ...fila })),
  };
}

export function resumen(home) {
  const filas = leerLibreta(home);
  const porOrigen = {};
  for (const fila of filas) {
    const origen = fila.origen || 'manual';
    porOrigen[origen] = (porOrigen[origen] || 0) + 1;
  }
  return { total: filas.length, porOrigen };
}

export function editar(numero, { nombre, nota } = {}, home) {
  const clave = normalizarEnHome(numero, home) || String(numero ?? '').replace(/\D/g, '');
  const antes = leerLibreta(home);
  const mapa = new Map(antes.map(fila => [fila.numero, fila]));
  const vieja = mapa.get(clave);
  if (!vieja) throw errorConCodigo('contacto_no_existe');
  const nombreLimpio = limpiarNombre(nombre);
  if (!nombreUtil(nombreLimpio)) throw errorConCodigo('nombre_contacto_invalido');
  const notaLimpia = nota === undefined ? vieja.nota : limpiarNota(nota);
  const actualizada = { nombre: nombreLimpio, numero: vieja.numero, nota: notaLimpia, origen: 'manual' };
  mapa.set(vieja.numero, actualizada);
  if (firmaFila(vieja) !== firmaFila(actualizada)) {
    escribirLibreta([...mapa.values()], home, { editarNumero: vieja.numero });
  }
  return { ...actualizada };
}

function escaparVcard(valor) {
  return String(valor ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function escaparCsv(valor) {
  let texto = String(valor ?? '');
  if (/^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`;
  if (/[",\r\n]/.test(texto)) texto = `"${texto.replace(/"/g, '""')}"`;
  return texto;
}

export function exportar(home, formato) {
  const fmt = String(formato ?? '').toLowerCase();
  if (fmt !== 'vcf' && fmt !== 'csv') throw errorConCodigo('formato_contactos_no_admitido');
  const filas = ordenarFilas(leerLibreta(home));
  if (fmt === 'vcf') {
    if (!filas.length) return '';
    return filas.map(fila => {
      const lineas = [
        'BEGIN:VCARD',
        'VERSION:3.0',
        `FN:${escaparVcard(fila.nombre)}`,
        `TEL;TYPE=CELL:+${fila.numero}`,
      ];
      if (fila.nota) lineas.push(`NOTE:${escaparVcard(fila.nota)}`);
      lineas.push('END:VCARD');
      return lineas.join('\r\n');
    }).join('\r\n') + '\r\n';
  }
  const lineas = [
    'nombre,numero,nota,origen',
    ...filas.map(fila => [fila.nombre, fila.numero, fila.nota, fila.origen].map(escaparCsv).join(',')),
  ];
  return `\uFEFF${lineas.join('\r\n')}\r\n`;
}

export function buscar(texto, home, { limite = 20 } = {}) {
  const maximo = Math.max(0, Math.min(1000, Math.trunc(Number(limite) || 0)));
  if (!maximo) return [];
  const consulta = String(texto ?? '').trim();
  if (!consulta) return [];
  let palabras;
  if (/^[+\d\s()./-]+$/.test(consulta)) {
    palabras = [normalizarEnHome(consulta, home) || consulta.replace(/\D/g, '')];
  } else {
    palabras = normalizarTexto(consulta).split(/\s+/).filter(Boolean).map(palabra => {
      if (!/^\+?\d[\d().-]*$/.test(palabra)) return palabra;
      return normalizarEnHome(palabra, home) || palabra.replace(/\D/g, '');
    });
  }
  return ordenarFilas(leerLibreta(home)).filter(fila => {
    const pajar = normalizarTexto(`${fila.nombre} ${fila.nota} ${fila.numero}`);
    return palabras.every(palabra => pajar.includes(normalizarTexto(palabra)));
  }).slice(0, maximo).map(fila => ({ ...fila }));
}

export function resolverDestino(para, home) {
  const entrada = String(para ?? '').trim();
  if (/^[+\d\s()./-]+$/.test(entrada)) {
    const numero = normalizarEnHome(entrada, home);
    if (numero) {
      const contacto = leerLibreta(home).find(fila => fila.numero === numero);
      return { numero, nombre: contacto?.nombre || null };
    }
  }
  const candidatos = buscar(entrada, home, { limite: 1000 });
  if (!candidatos.length) throw errorConCodigo('contacto_no_encontrado');
  if (candidatos.length > 1) {
    throw errorConCodigo('contacto_ambiguo', 'contacto_ambiguo', {
      candidatos: candidatos.map(({ nombre, numero, nota, origen }) => ({ nombre, numero, nota, origen })),
    });
  }
  return { numero: candidatos[0].numero, nombre: candidatos[0].nombre };
}
