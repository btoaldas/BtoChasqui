import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import * as d from '../src/datos.mjs';
import {
  URL_COMPAT, cargarBaileys, leerManifiesto, instalarBaileys,
  activarPuntero, quitarPrueba, revertirPuntero, leerPuntero,
} from '../src/baileys.mjs';
import {
  carpetaTemporal, clavesDePrueba, huella, huellaDe, tgz, tgzDePaquete, paqueteFalso, fuenteFalsa,
  servidor, manifiestoFirmado, entradaDe,
} from './apoyo-baileys.mjs';

// Pruebas sin red real: el manifiesto y el registro npm son un servidor local, la firma
// sale de un par Ed25519 generado aquí y los paquetes son .tgz armados aquí.
const MOTOR_REAL = fileURLToPath(new URL('../', import.meta.url));
const MOTOR = d.VERSION.split('.').slice(0, 2).join('.'); // la entrada del manifiesto que vale para este motor
const NUEVA = '7.0.0-rc99';
const FABRICA_FALSA = '7.0.0-rc14';
const MARCA = `@whiskeysockets/baileys@${NUEVA}`;
const leerJson = ruta => JSON.parse(fs.readFileSync(ruta, 'utf8'));
const lineasDe = (home, evento) => (fs.existsSync(d.rutas(home).registro) ? fs.readFileSync(d.rutas(home).registro, 'utf8') : '')
  .split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(x => x.evento === evento);
const conCodigo = codigo => e => typeof e?.message === 'string' && e.message.startsWith(codigo);
const NOMBRADOS = dir => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
const conHuella = (e, bytes) => ({ ...e.entrada, paquetes: [{ ...e.paquetes[0], integrity: huella(bytes) }] });

// Un escenario completo y correcto: carpeta de datos, motor con una Baileys de fábrica
// falsa y servidor local con el manifiesto firmado y dos paquetes.
async function escenario({ paquete = {}, antesDeResponder } = {}) {
  const claves = clavesDePrueba();
  const home = carpetaTemporal('btochasqui-baileys-home-');
  const motorDir = carpetaTemporal('btochasqui-baileys-motor-');
  d.prepararHome(home);
  const dirFabrica = path.join(motorDir, 'node_modules');
  fs.mkdirSync(path.join(dirFabrica, '@whiskeysockets', 'baileys'), { recursive: true });
  fs.writeFileSync(path.join(dirFabrica, '@whiskeysockets', 'baileys', 'package.json'),
    JSON.stringify({ name: '@whiskeysockets/baileys', version: FABRICA_FALSA }));
  const importaciones = path.join(motorDir, 'importaciones.txt');
  fs.mkdirSync(path.join(motorDir, 'baileys')); // ya existe antes de empezar: las huellas de antes y después son comparables
  const archivos = {
    '/paquetes/baileys.tgz': tgzDePaquete(paqueteFalso('@whiskeysockets/baileys', NUEVA, { alImportar: importaciones, ...paquete })),
    '/paquetes/dependencia.tgz': tgzDePaquete({
      'package.json': '{"name":"dependencia-falsa","version":"1.0.0"}', 'index.js': 'export const valor = 1;\n',
    }),
  };
  const serv = await servidor({ archivos, antesDeResponder });
  const prefijo = `${serv.base}/`;
  const paquetes = [
    { ruta: 'node_modules/@whiskeysockets/baileys', url: `${prefijo}paquetes/baileys.tgz`, integrity: huella(archivos['/paquetes/baileys.tgz']) },
    { ruta: 'node_modules/dependencia-falsa', url: `${prefijo}paquetes/dependencia.tgz`, integrity: huella(archivos['/paquetes/dependencia.tgz']) },
  ];
  const entrada = entradaDe(MOTOR, NUEVA, paquetes);
  const opciones = { url: `${prefijo}compatibilidad.json`, clave: claves.publica, version: d.VERSION, actual: FABRICA_FALSA, prefijoRegistro: prefijo, home };
  // Todo manifiesto lleva su secuencia firmada: la prueba la fija salvo que indique otra.
  const publicar = (doc, firmante = claves) => {
    const { bytes, sig } = manifiestoFirmado({ secuencia: 1, ...doc }, firmante);
    archivos['/compatibilidad.json'] = bytes;
    archivos['/compatibilidad.json.sig'] = sig;
  };
  publicar({ esquema: 1, entradas: [entrada] });
  return {
    claves, home, motorDir, importaciones, archivos, peticiones: serv.peticiones, prefijo, paquetes, entrada, opciones, publicar,
    dirBaileys: path.join(motorDir, 'baileys'), dirFabrica,
    instalar: extra => instalarBaileys({ entrada, home, motorDir, prefijoRegistro: prefijo, ...extra }),
    leer: extra => leerManifiesto({ ...opciones, ...extra }),
    cerrar: serv.cerrar,
  };
}

// ---- manifiesto ---------------------------------------------------------------

test('leerManifiesto: con firma válida devuelve la entrada más nueva de esta línea del motor cuya Baileys no es la actual', async () => {
  const e = await escenario();
  try {
    const vieja = entradaDe(MOTOR, '7.0.0-rc15', e.paquetes, { publicada: '2026-11-01T10:00:00Z' });
    const otroMotor = entradaDe('9.9', '8.0.0', e.paquetes, { publicada: '2026-12-01T10:00:00Z' });
    e.publicar({ esquema: 1, entradas: [vieja, otroMotor, e.entrada] });
    assert.deepEqual(await e.leer(), e.entrada, 'la más nueva de este motor, no la de otro ni la vieja');
    assert.deepEqual([e.peticiones[0], e.peticiones[1]].sort(), ['/compatibilidad.json', '/compatibilidad.json.sig'], 'baja el json y la firma en la misma URL + .sig');
    assert.equal(await e.leer({ actual: NUEVA }), null, 'ya está en la más nueva: no se ofrece la vieja');
    assert.equal(await e.leer({ actual: '8.0.0' }), null, 'no se ofrece una Baileys menor que la actual, aunque venga firmada');
    const [mayor, menor] = d.VERSION.split('.');
    assert.deepEqual(await e.leer({ version: `${mayor}.${menor}.99` }), e.entrada, 'el motor se casa por mayor.menor');
    assert.equal(await e.leer({ version: `${mayor}.${Number(menor) + 1}.0` }), null, 'otra línea del motor no entra');
  } finally { await e.cerrar(); }
});

test('leerManifiesto: firma alterada, de otra clave o contenido tocado tras la firma → manifiesto_invalido', async () => {
  const e = await escenario();
  try {
    const doc = { esquema: 1, secuencia: 1, entradas: [e.entrada] };
    const buena = manifiestoFirmado(doc, e.claves);
    const casos = [
      ['contenido tocado después de firmar', buena.sig, Buffer.from(JSON.stringify(doc).replace(NUEVA, '7.0.0-rc98'))],
      ['contenido con un byte menos', buena.sig, buena.bytes.subarray(1)],
      ['firma de otra clave', Buffer.from(manifiestoFirmado(doc, clavesDePrueba()).sig), buena.bytes],
      ['firma recortada', buena.sig.subarray(0, 40), buena.bytes],
      ['firma vacía', Buffer.alloc(0), buena.bytes],
      ['firma que no es base64', Buffer.from('esto no es una firma'), buena.bytes],
    ];
    for (const [nombre, sig, bytes] of casos) {
      e.archivos['/compatibilidad.json.sig'] = sig;
      e.archivos['/compatibilidad.json'] = bytes;
      await assert.rejects(e.leer(), conCodigo('manifiesto_invalido'), nombre);
    }
    // La clave del motor tiene que ser una Ed25519 de verdad.
    e.archivos['/compatibilidad.json.sig'] = buena.sig;
    e.archivos['/compatibilidad.json'] = buena.bytes;
    await assert.rejects(e.leer({ clave: 'PENDIENTE' }), conCodigo('manifiesto_invalido'), 'un texto cualquiera no es una clave');
    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' });
    await assert.rejects(e.leer({ clave: rsa }), conCodigo('manifiesto_invalido'), 'una clave que no es Ed25519');
    assert.deepEqual(await e.leer(), e.entrada, 'y con la firma buena, sí');
  } finally { await e.cerrar(); }
});

test('leerManifiesto: esquema inválido → manifiesto_invalido aunque la firma sea buena', async () => {
  const e = await escenario();
  try {
    const conPaquete = cambio => ({ esquema: 1, entradas: [{ ...e.entrada, paquetes: [{ ...e.paquetes[0], ...cambio }] }] });
    const conDependencia = cambio => ({ esquema: 1, entradas: [{ ...e.entrada, paquetes: [e.paquetes[0], { ...e.paquetes[1], ...cambio }] }] });
    const casos = [
      ['esquema 2', { esquema: 2, entradas: [e.entrada] }],
      ['sin esquema', { entradas: [e.entrada] }],
      ['entradas que no es una lista', { esquema: 1, entradas: e.entrada }],
      ['un json que no es un objeto', [e.entrada]],
      ['motor con parche', { esquema: 1, entradas: [{ ...e.entrada, motor: `${MOTOR}.1` }] }],
      ['Baileys sin tres números', { esquema: 1, entradas: [{ ...e.entrada, baileys: '7.0' }] }],
      ['Baileys con barra', { esquema: 1, entradas: [{ ...e.entrada, baileys: '7.0.0/rc99' }] }],
      ['sin fecha', { esquema: 1, entradas: [{ ...e.entrada, publicada: undefined }] }],
      ['secuencia ausente', { esquema: 1, secuencia: undefined, entradas: [e.entrada] }],
      ['secuencia 0', { esquema: 1, secuencia: 0, entradas: [e.entrada] }],
      ['secuencia con decimales', { esquema: 1, secuencia: 1.5, entradas: [e.entrada] }],
      ['secuencia como texto', { esquema: 1, secuencia: '2', entradas: [e.entrada] }],
      ['dos entradas con el mismo motor y Baileys', { esquema: 1, entradas: [e.entrada, { ...e.entrada, publicada: '2026-12-02T10:00:00Z' }] }],
      ['sin paquetes', { esquema: 1, entradas: [{ ...e.entrada, paquetes: [] }] }],
      ['sin la ruta de Baileys', { esquema: 1, entradas: [{ ...e.entrada, paquetes: [e.paquetes[1]] }] }],
      ['ruta repetida', { esquema: 1, entradas: [{ ...e.entrada, paquetes: [e.paquetes[0], e.paquetes[0]] }] }],
      ['url fuera del registro', conPaquete({ url: 'https://evil.example/baileys.tgz' })],
      ['url con http', conPaquete({ url: 'http://registry.npmjs.org/baileys.tgz' })],
      ['url que solo se parece al registro', conPaquete({ url: 'https://registry.npmjs.org.evil.example/x.tgz' })],
      ['url vacía', conPaquete({ url: '' })],
      ['ruta con ..', conPaquete({ ruta: 'node_modules/../baileys' })],
      // En la dependencia, para que la de Baileys siga presente y solo falle la ruta.
      ['nombre ..', conDependencia({ ruta: 'node_modules/..' })],
      ['ámbito con punto', conDependencia({ ruta: 'node_modules/@../x' })],
      ['nombre oculto', conDependencia({ ruta: 'node_modules/ws/node_modules/.bin' })],
      ['ruta absoluta', conPaquete({ ruta: '/etc/passwd' })],
      ['ruta fuera de node_modules', conPaquete({ ruta: 'bin/x' })],
      ['ruta con mayúsculas', conPaquete({ ruta: 'node_modules/Ws' })],
      ['ruta de un archivo', conPaquete({ ruta: 'node_modules/@whiskeysockets/baileys/lib/index.js' })],
      ['integrity sha1', conPaquete({ integrity: e.paquetes[0].integrity.replace('sha512', 'sha1') })],
      ['integrity vacía', conPaquete({ integrity: '' })],
      ['integrity sin base64', conPaquete({ integrity: 'sha512-zzz*' })],
    ];
    for (const [nombre, doc] of casos) {
      e.publicar(doc);
      await assert.rejects(e.leer(), conCodigo('manifiesto_invalido'), nombre);
    }
    // En producción las url solo pueden salir de registry.npmjs.org; el prefijo de las pruebas se inyecta.
    await assert.rejects(e.leer({ prefijoRegistro: undefined }), conCodigo('manifiesto_invalido'), 'con el prefijo de producción no valen las url locales');
    e.publicar({ esquema: 1, entradas: [e.entrada] });
    assert.deepEqual(await e.leer(), e.entrada, 'y con el prefijo de prueba, sí');
  } finally { await e.cerrar(); }
});

test('leerManifiesto: sin red, con 404 o con 500 → manifiesto_no_disponible', async () => {
  let fallar = false;
  const e = await escenario({ antesDeResponder: (_req, res) => {
    if (!fallar) return false;
    res.writeHead(500); res.end('roto');
    return true;
  } });
  try {
    fallar = true;
    await assert.rejects(e.leer(), conCodigo('manifiesto_no_disponible'), '500');
    fallar = false;
    delete e.archivos['/compatibilidad.json.sig']; // publicaron el json pero no la firma
    await assert.rejects(e.leer(), conCodigo('manifiesto_no_disponible'), '404 de la firma');
    await e.cerrar();
    await assert.rejects(e.leer(), conCodigo('manifiesto_no_disponible'), 'puerto cerrado');
  } finally { await e.cerrar(); }
});

test('leerManifiesto: más de 1 MB, o un servidor que no responde en el plazo → no se usa', async () => {
  let colgar = false;
  const e = await escenario({ antesDeResponder: () => colgar });
  try {
    e.publicar({ esquema: 1, entradas: [{ ...e.entrada, notas: 'x'.repeat(1024 * 1024 + 10) }] });
    await assert.rejects(e.leer(), err => err.message === 'manifiesto_invalido: demasiado_grande');
    e.publicar({ esquema: 1, entradas: [e.entrada] });
    colgar = true;
    const t0 = Date.now();
    await assert.rejects(e.leer({ timeoutMs: 300 }), conCodigo('manifiesto_no_disponible'), 'colgado');
    assert.ok(Date.now() - t0 < 5000, 'el plazo corta la espera');
  } finally { await e.cerrar(); }
});

test('leerManifiesto: guarda la mayor secuencia vista en <home> y rechaza un manifiesto firmado con una menor (repetición o vuelta atrás)', async () => {
  const e = await escenario();
  try {
    const vista = path.join(e.home, 'compatibilidad-vista.json');
    e.publicar({ esquema: 1, entradas: [e.entrada], secuencia: 7 });
    assert.deepEqual(await e.leer(), e.entrada);
    assert.deepEqual(leerJson(vista), { secuencia: 7 }, 'queda la mayor vista en la carpeta de datos');
    // Un par json+firma antiguo (otra Baileys, misma firma de entonces) se reproduce sin la clave privada.
    e.publicar({ esquema: 1, entradas: [{ ...e.entrada, baileys: '7.0.0-rc50' }], secuencia: 6 });
    await assert.rejects(e.leer(), err => err.message === 'manifiesto_invalido: secuencia', 'una secuencia menor no vale');
    assert.deepEqual(leerJson(vista), { secuencia: 7 }, 'y la vista no retrocede');
    e.publicar({ esquema: 1, entradas: [e.entrada], secuencia: 7 });
    assert.deepEqual(await e.leer(), e.entrada, 'la misma secuencia (el mismo manifiesto) sigue valiendo');
    e.publicar({ esquema: 1, entradas: [e.entrada], secuencia: 8 });
    await e.leer();
    assert.deepEqual(leerJson(vista), { secuencia: 8 }, 'una mayor sí adelanta la vista');
  } finally { await e.cerrar(); }
});

test('leerManifiesto: no sigue redirecciones — un manifiesto servido tras un 302 es manifiesto_no_disponible', async () => {
  let redirigir = false;
  const e = await escenario({ antesDeResponder: (req, res) => {
    if (!redirigir) return false;
    res.writeHead(302, { Location: `/desvio${req.url}` }); res.end();
    return true;
  } });
  try {
    // La dirección del salto tiene el manifiesto bueno: si se siguiera el salto, valdría.
    for (const n of ['/compatibilidad.json', '/compatibilidad.json.sig']) e.archivos[`/desvio${n}`] = e.archivos[n];
    redirigir = true;
    await assert.rejects(e.leer(), conCodigo('manifiesto_no_disponible'));
    assert.equal(e.peticiones.some(u => u.startsWith('/desvio/')), false, 'no se llegó a pedir la dirección del salto');
  } finally { await e.cerrar(); }
});

// ---- carga ---------------------------------------------------------------------

test('cargarBaileys: sin puntero carga la de fábrica del motor', async () => {
  const home = carpetaTemporal('btochasqui-baileys-home-');
  const r = await cargarBaileys({ home, motorDir: MOTOR_REAL });
  const esperada = leerJson(path.join(MOTOR_REAL, 'node_modules', '@whiskeysockets', 'baileys', 'package.json')).version;
  assert.deepEqual([r.version, r.origen, r.dir], [esperada, 'fabrica', null]);
  assert.equal(typeof r.modulo.makeWASocket, 'function');
  assert.equal(URL_COMPAT, 'https://raw.githubusercontent.com/btoaldas/BtoChasqui/main/compatibilidad.json');
});

test('cargarBaileys: puntero de otro motor, fuera de baileys/ o roto → se ignora, se anota y se usa la de fábrica', async () => {
  const home = carpetaTemporal('btochasqui-baileys-home-');
  const motorDir = carpetaTemporal('btochasqui-baileys-motor-');
  d.prepararHome(home);
  // Paquetes trampa: si el servicio llegara a importar uno, deja su marca. Uno fuera de
  // baileys/ y otro perfectamente válido dentro (para aislar qué condición lo rechaza).
  const marcaDe = n => path.join(motorDir, `marca-${n}`);
  const trampa = (dir, n) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"@whiskeysockets/baileys","version":"0.0.1-trampa","type":"module","main":"index.js"}');
    fs.writeFileSync(path.join(dir, 'index.js'), `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marcaDe(n))}, 'importado');\nexport const makeWASocket = () => {};`);
    return path.dirname(path.dirname(dir));
  };
  const fuera = trampa(path.join(motorDir, 'trampa', 'node_modules', '@whiskeysockets', 'baileys'), 'fuera');
  const dentro = trampa(path.join(motorDir, 'baileys', '7.0.0-rc97-dentro', 'node_modules', '@whiskeysockets', 'baileys'), 'dentro');
  // Dentro de baileys/, pero sin el paquete: no se puede cargar.
  const vacia = path.join(motorDir, 'baileys', '7.0.0-rc98-vacia');
  fs.mkdirSync(vacia, { recursive: true });
  // La de fábrica de este motor de mentira: de ahí sale la versión que informa la carga.
  fs.mkdirSync(path.join(motorDir, 'node_modules', '@whiskeysockets', 'baileys'), { recursive: true });
  fs.writeFileSync(path.join(motorDir, 'node_modules', '@whiskeysockets', 'baileys', 'package.json'),
    JSON.stringify({ name: '@whiskeysockets/baileys', version: FABRICA_FALSA }));
  // El puntero se escribe a mano: activarPuntero siempre sella el motor con la versión propia.
  const puntero = cambios => d.escribirJsonAtomico(d.rutas(home).baileysActiva,
    { version: '0.0.1-trampa', dir: fuera, motor: d.VERSION, anterior: null, prueba: null, ...cambios });
  const casos = [
    ['motor distinto', { dir: dentro, motor: '0.0.9' }, 'motor'],
    ['dir fuera de baileys/', {}, 'dir'],
    ['dir que sale con ..', { dir: path.join(motorDir, 'baileys', '..', 'trampa') }, 'dir'],
    ['dir inexistente', { dir: path.join(motorDir, 'baileys', 'no-esta') }, 'dir'],
    ['dir sin el paquete', { dir: vacia }, 'carga'],
  ];
  if (process.platform !== 'win32') {
    fs.symlinkSync(motorDir, path.join(motorDir, 'baileys', 'enlace'));
    casos.push(['enlace desde dentro de baileys/ hacia fuera', { dir: path.join(motorDir, 'baileys', 'enlace', 'trampa') }, 'dir']);
  }
  for (const [nombre, cambios] of casos) {
    puntero(cambios);
    const r = await cargarBaileys({ home, motorDir });
    assert.deepEqual([r.origen, r.version, r.dir], ['fabrica', FABRICA_FALSA, null], nombre);
  }
  for (const n of ['fuera', 'dentro']) assert.equal(fs.existsSync(marcaDe(n)), false, `el paquete trampa de ${n} nunca se importó`);
  assert.deepEqual(lineasDe(home, 'baileys_puntero_ignorado').map(x => x.motivo), casos.map(([, , motivo]) => motivo), 'cada puntero ignorado queda en el registro con su motivo');
  // El puntero de quien volvió a la fábrica no tiene dir a propósito: no es una avería y no se anota.
  activarPuntero({ version: null, dir: null, anterior: null, prueba: null }, home);
  const r = await cargarBaileys({ home, motorDir });
  assert.deepEqual([r.origen, r.dir], ['fabrica', null]);
  assert.equal(lineasDe(home, 'baileys_puntero_ignorado').length, casos.length);
});

test('cargarBaileys: puntero válido carga la actualizada de dentro de baileys/, por la entrada de su package.json', async () => {
  const fuente = fuenteFalsa('@whiskeysockets/baileys', NUEVA);
  const base = { name: '@whiskeysockets/baileys', version: NUEVA, type: 'module' };
  const casos = [
    ['main', { ...base, main: 'lib/index.js' }],
    ['exports de texto', { ...base, exports: './lib/index.js' }],
    ['exports con condiciones', { ...base, exports: { '.': { import: './lib/index.js', require: './cjs.cjs' } } }],
    ['exports anidado', { ...base, exports: { node: { import: './lib/index.js' }, default: './cjs.cjs' } }],
    ['exports con subrutas', { ...base, exports: { '.': './lib/index.js', './paquete': './package.json' } }],
    // la entrada no existe: cae a la de fábrica y queda en el registro
    ['entrada rota', { ...base, main: 'lib/no-esta.js' }, 'fabrica'],
  ];
  for (const [nombre, pkg, origen = 'actualizada'] of casos) {
    const home = carpetaTemporal('btochasqui-baileys-home-');
    const motorDir = carpetaTemporal('btochasqui-baileys-motor-');
    d.prepararHome(home);
    const dir = path.join(motorDir, 'baileys', `${NUEVA}-sello`);
    const paquete = path.join(dir, 'node_modules', '@whiskeysockets', 'baileys');
    fs.mkdirSync(path.join(paquete, 'lib'), { recursive: true });
    fs.mkdirSync(path.join(motorDir, 'node_modules', '@whiskeysockets', 'baileys'), { recursive: true });
    fs.writeFileSync(path.join(motorDir, 'node_modules', '@whiskeysockets', 'baileys', 'package.json'), JSON.stringify({ name: '@whiskeysockets/baileys', version: FABRICA_FALSA }));
    fs.writeFileSync(path.join(paquete, 'package.json'), JSON.stringify(pkg));
    fs.writeFileSync(path.join(paquete, 'lib', 'index.js'), fuente);
    fs.writeFileSync(path.join(paquete, 'cjs.cjs'), 'throw new Error("no debía cargar la entrada require");');
    activarPuntero({ version: NUEVA, dir, anterior: null, prueba: { desde: '2026-11-30T12:00:00.000Z' } }, home);
    const r = await cargarBaileys({ home, motorDir });
    assert.deepEqual([r.origen, r.version, r.dir, typeof r.modulo.makeWASocket], [origen, origen === 'fabrica' ? FABRICA_FALSA : NUEVA, origen === 'fabrica' ? null : fs.realpathSync(dir), 'function'], nombre);
    if (origen === 'actualizada') assert.equal(r.modulo.MARCA, MARCA, nombre);
  }
});

test('cargarBaileys: una entrada que sale del paquete por un enlace se ignora (se comparan rutas reales) y nunca se importa', { skip: process.platform === 'win32' }, async () => {
  const home = carpetaTemporal('btochasqui-baileys-home-');
  const motorDir = carpetaTemporal('btochasqui-baileys-motor-');
  d.prepararHome(home);
  const dir = path.join(motorDir, 'baileys', `${NUEVA}-sello`);
  const paquete = path.join(dir, 'node_modules', '@whiskeysockets', 'baileys');
  fs.mkdirSync(path.join(paquete, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(motorDir, 'node_modules', '@whiskeysockets', 'baileys'), { recursive: true });
  fs.writeFileSync(path.join(motorDir, 'node_modules', '@whiskeysockets', 'baileys', 'package.json'),
    JSON.stringify({ name: '@whiskeysockets/baileys', version: FABRICA_FALSA }));
  // La entrada es un enlace que, por el texto, queda dentro del paquete; por destino, fuera.
  const marca = path.join(motorDir, 'trampa-importada');
  const trampa = path.join(motorDir, 'trampa.mjs');
  fs.writeFileSync(trampa, `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marca)}, 'importado');\nexport const makeWASocket = () => {};\n`);
  fs.writeFileSync(path.join(paquete, 'package.json'), JSON.stringify({ name: '@whiskeysockets/baileys', version: NUEVA, type: 'module', main: 'lib/index.js' }));
  fs.symlinkSync(trampa, path.join(paquete, 'lib', 'index.js'));
  activarPuntero({ version: NUEVA, dir, anterior: null, prueba: null }, home);
  const r = await cargarBaileys({ home, motorDir });
  assert.deepEqual([r.origen, r.version, r.dir, fs.existsSync(marca)], ['fabrica', FABRICA_FALSA, null, false], 'cae a la de fábrica y el destino del enlace no se importa');
  assert.deepEqual(lineasDe(home, 'baileys_puntero_ignorado').map(x => x.motivo), ['carga']);
});

// ---- instalación ---------------------------------------------------------------

test('instalarBaileys: manifiesto correcto → carpeta <versión>-<sello>, humo en otro proceso y ni node_modules ni otras carpetas tocadas', async () => {
  const e = await escenario();
  try {
    const fabricaAntes = huellaDe(e.dirFabrica);
    const fases = [];
    const r = await e.instalar({ alAvance: (fase, detalle) => fases.push(detalle ? `${fase}:${detalle}` : fase) });
    assert.equal(r.version, NUEVA);
    assert.equal(path.dirname(r.dir), e.dirBaileys);
    assert.match(path.basename(r.dir), /^7\.0\.0-rc99-\d{8}-\d{6}-[0-9a-f]+$/);
    const nm = path.join(r.dir, 'node_modules');
    assert.equal(leerJson(path.join(nm, '@whiskeysockets', 'baileys', 'package.json')).version, NUEVA);
    assert.equal(fs.readFileSync(path.join(nm, 'dependencia-falsa', 'index.js'), 'utf8'), 'export const valor = 1;\n', 'las dependencias del manifiesto quedan junto a la Baileys');
    // rutas largas: una que cabe en el prefijo ustar y otra que exige cabecera pax
    const carpeta = path.join(nm, '@whiskeysockets', 'baileys');
    assert.equal(fs.readFileSync(path.join(carpeta, 'lib', 'x'.repeat(60), 'y'.repeat(30), 'profundo.js'), 'utf8'), 'export const profundo = 1;\n');
    assert.equal(fs.readFileSync(path.join(carpeta, 'lib', 'z'.repeat(200), 'final.js'), 'utf8'), 'export const final = 1;\n');
    assert.deepEqual(NOMBRADOS(e.dirBaileys), [path.basename(r.dir)], 'no queda ninguna preparación');
    assert.equal(huellaDe(e.dirFabrica), fabricaAntes, 'motor/node_modules queda intacto');
    assert.deepEqual(fases, [
      'descargando:node_modules/@whiskeysockets/baileys', 'verificando:node_modules/@whiskeysockets/baileys',
      'descargando:node_modules/dependencia-falsa', 'verificando:node_modules/dependencia-falsa', 'probando',
    ]);
    // La prueba de humo corrió de verdad en otro proceso: alguien que no es este cargó la Baileys preparada.
    const pids = fs.readFileSync(e.importaciones, 'utf8').trim().split('\n').map(l => Number(l.split(' ')[1]));
    assert.ok(pids.length >= 1 && pids.every(pid => pid !== process.pid), `la importaron los pid ${pids.join(', ')}`);
    // y el servicio puede cargarla por el puntero
    activarPuntero({ version: NUEVA, dir: r.dir, anterior: null, prueba: null }, e.home);
    const cargada = await cargarBaileys({ home: e.home, motorDir: e.motorDir });
    assert.deepEqual([cargada.origen, cargada.version, cargada.dir, cargada.modulo.MARCA], ['actualizada', NUEVA, fs.realpathSync(r.dir), MARCA]);
  } finally { await e.cerrar(); }
});

test('instalarBaileys: huella alterada → huella_invalida, no se extrae ni se instala nada y baileys/ queda sin carpeta nueva', async () => {
  const e = await escenario();
  try {
    const fabricaAntes = huellaDe(e.dirFabrica);
    const motorAntes = huellaDe(e.motorDir);
    // 1) El registro sirve un paquete distinto del que firma el manifiesto.
    const original = e.archivos['/paquetes/baileys.tgz'];
    e.archivos['/paquetes/baileys.tgz'] = tgzDePaquete(paqueteFalso('@whiskeysockets/baileys', NUEVA, { extra: { 'malicioso.js': 'export const malo = true;\n' } }));
    await assert.rejects(e.instalar(), err => err.message === 'huella_invalida: node_modules/@whiskeysockets/baileys');
    assert.deepEqual(NOMBRADOS(e.dirBaileys), []);
    assert.equal(fs.existsSync(e.importaciones), false, 'no llegó a cargarse: la huella se comprueba ANTES de extraer');
    // 2) Mal la huella del segundo paquete: el primero ya se verificó y extrajo, y aun así la preparación se borra entera.
    e.archivos['/paquetes/baileys.tgz'] = original;
    const tocada = { ...e.entrada, paquetes: [e.paquetes[0], { ...e.paquetes[1], integrity: huella(Buffer.from('otra cosa')) }] };
    await assert.rejects(e.instalar({ entrada: tocada }), err => err.message === 'huella_invalida: node_modules/dependencia-falsa');
    assert.deepEqual(NOMBRADOS(e.dirBaileys), []);
    assert.equal(huellaDe(e.dirFabrica), fabricaAntes, 'motor/node_modules queda intacto');
    assert.equal(huellaDe(e.motorDir), motorAntes, 'no queda nada nuevo en el motor');
  } finally { await e.cerrar(); }
});

test('instalarBaileys: tar con ../, ruta absoluta, enlace, tipo raro o archivo repetido → paquete_invalido y nada instalado', async () => {
  const e = await escenario();
  try {
    const pkg = '{"name":"@whiskeysockets/baileys","version":"7.0.0-rc99","type":"module","main":"index.js"}';
    const casos = [
      ['../ en la ruta', [{ nombre: 'package/package.json', contenido: pkg }, { nombre: 'package/../escape.txt', contenido: 'salgo de aqui' }]],
      ['ruta absoluta', [{ nombre: 'package/package.json', contenido: pkg }, { nombre: '/escape-absoluto.txt', contenido: 'x' }]],
      ['dos raíces distintas', [{ nombre: 'package/package.json', contenido: pkg }, { nombre: 'otra/index.js', contenido: 'x' }]],
      ['archivo suelto en la raíz', [{ nombre: 'index.js', contenido: 'x' }]],
      ['carpeta raíz y luego otra raíz', [{ nombre: 'node/', tipo: '5' }, { nombre: 'package/index.js', contenido: 'x' }]],
      ['segmento vacío', [{ nombre: 'package//index.js', contenido: 'x' }]],
      ['segmento punto', [{ nombre: 'package/./index.js', contenido: 'x' }]],
      ['barra invertida', [{ nombre: 'package/..\\escape.txt', contenido: 'x' }]],
      ['enlace simbólico', [{ nombre: 'package/package.json', contenido: pkg }, { nombre: 'package/enlace', tipo: '2', enlace: '/etc/passwd' }]],
      ['enlace simbólico a carpeta', [{ nombre: 'package/enlace', tipo: '2', enlace: '../../..' }, { nombre: 'package/enlace/roto', contenido: 'x' }]],
      ['enlace duro', [{ nombre: 'package/package.json', contenido: pkg }, { nombre: 'package/duro', tipo: '1', enlace: 'package/package.json' }]],
      ['dispositivo de caracteres', [{ nombre: 'package/package.json', contenido: pkg }, { nombre: 'package/dev', tipo: '3' }]],
      ['tubería fifo', [{ nombre: 'package/package.json', contenido: pkg }, { nombre: 'package/fifo', tipo: '6' }]],
      ['cabecera global', [{ nombre: 'package/g', tipo: 'g' }, { nombre: 'package/index.js', contenido: 'x' }]],
      ['nombre largo GNU', [{ nombre: 'package/L', tipo: 'L', contenido: 'package/muy/largo' }, { nombre: 'corto', contenido: 'x' }]],
      ['archivo repetido', [{ nombre: 'package/a', contenido: 'uno' }, { nombre: 'package/a', contenido: 'dos' }]],
      ['carpeta sobre un archivo', [{ nombre: 'package/a', contenido: 'x' }, { nombre: 'package/a/', tipo: '5' }]],
      ['archivo sobre una carpeta', [{ nombre: 'package/a/b', contenido: 'x' }, { nombre: 'package/a', contenido: 'y' }]],
      ['archivo dentro de un archivo', [{ nombre: 'package/a', contenido: 'x' }, { nombre: 'package/a/b', contenido: 'y' }]],
      ['pax con enlace', [{ nombre: 'package/a', contenido: 'x', pax: { path: 'package/a', linkpath: '/etc/passwd' } }]],
      ['pax con ../', [{ nombre: 'package/corto', contenido: 'x', pax: { path: 'package/../escape.txt' } }]],
      ['pax con tamaño distinto', [{ nombre: 'package/a', contenido: 'x', pax: { size: '9' } }]],
      ['sin archivos', [{ nombre: 'package/', tipo: '5' }]],
    ];
    for (const [nombre, entradas] of casos) {
      const bytes = tgz(entradas);
      e.archivos['/paquetes/baileys.tgz'] = bytes;
      await assert.rejects(e.instalar({ entrada: conHuella(e, bytes) }), conCodigo('paquete_invalido'), nombre);
      assert.deepEqual(NOMBRADOS(e.dirBaileys), [], `${nombre}: nada instalado`);
    }
    // y lo que no es gzip, o viene cortado, tampoco
    for (const [nombre, bytes] of [['texto plano', Buffer.from('esto no es un tgz')], ['gzip cortado', zlib.gzipSync(Buffer.alloc(4096)).subarray(0, 20)]]) {
      e.archivos['/paquetes/baileys.tgz'] = bytes;
      await assert.rejects(e.instalar({ entrada: conHuella(e, bytes) }), conCodigo('paquete_invalido'), nombre);
    }
    assert.deepEqual(NOMBRADOS(e.dirBaileys), []);
    assert.equal(fs.existsSync(e.importaciones), false, 'ninguno llegó a la prueba de humo');
    assert.deepEqual(NOMBRADOS(e.motorDir).filter(n => !['node_modules', 'baileys'].includes(n)), [], 'nada escapó al motor');
  } finally { await e.cerrar(); }
});

test('instalarBaileys: presupuestos de extracción (descomprimido total, archivos en total, profundidad) y colisiones de ruta → paquete_invalido y nada instalado', async () => {
  const e = await escenario();
  try {
    const tam = p => zlib.gunzipSync(e.archivos[p]).length;
    const [t1, t2] = ['/paquetes/baileys.tgz', '/paquetes/dependencia.tgz'].map(tam);
    // 1) Descomprimido: un presupuesto común a toda la instalación. Sobra para el primer paquete, pero no para los dos.
    await assert.rejects(e.instalar({ maxExtraccion: { desempaquetado: t1 + t2 - 512 } }), err => err.message === 'paquete_invalido: demasiado_grande', 'el segundo paquete ya no cabe en lo que queda');
    assert.deepEqual(NOMBRADOS(e.dirBaileys), []);
    // 2) Archivos: la Baileys falsa trae 4; con tope 4, el primero de la dependencia no cabe.
    await assert.rejects(e.instalar({ maxExtraccion: { archivos: 4 } }), err => err.message === 'paquete_invalido: demasiados_archivos', 'se cuentan los de todos los paquetes');
    assert.deepEqual(NOMBRADOS(e.dirBaileys), []);
    // 3) Profundidad: la Baileys falsa llega a 4 carpetas. Con tope 4, un archivo a 5 no cabe y uno a 4 sí.
    const dependencia = (archivos, tope) => {
      const bytes = tgzDePaquete(archivos);
      e.archivos['/paquetes/dependencia.tgz'] = bytes;
      const entrada = { ...e.entrada, paquetes: [e.paquetes[0], { ...e.paquetes[1], integrity: huella(bytes) }] };
      return e.instalar({ entrada, maxExtraccion: { profundidad: tope } });
    };
    const nombre = '{"name":"dependencia-falsa","version":"1.0.0"}';
    await assert.rejects(dependencia({ 'package.json': nombre, 'a/b/c/d/e/f.js': 'x' }, 4), err => err.message === 'paquete_invalido: profundidad');
    assert.deepEqual(NOMBRADOS(e.dirBaileys), []);
    assert.equal((await dependencia({ 'package.json': nombre, 'a/b/c/d.js': 'x' }, 4)).version, NUEVA, 'dentro del tope, instala');
    const instaladas = NOMBRADOS(e.dirBaileys); // desde aquí, lo que falla no debe dejar nada más que esto
    // Y el tope de fábrica es 40: 41 carpetas por el camino ya no caben.
    await assert.rejects(dependencia({ 'package.json': nombre, [`${Array(41).fill('d').join('/')}/f.js`]: 'x' }, 40), err => err.message === 'paquete_invalido: profundidad');
    assert.deepEqual(NOMBRADOS(e.dirBaileys), instaladas);
    // 4) Colisiones dentro de un paquete tras NFC + minúsculas: en macOS se funden en la misma carpeta o el mismo archivo.
    const pkg = '{"name":"@whiskeysockets/baileys","version":"7.0.0-rc99","type":"module","main":"index.js"}';
    for (const [caso, entradas] of [
      ['carpeta Lib/ y lib/', [{ nombre: 'package/package.json', contenido: pkg }, { nombre: 'package/Lib/a', contenido: '1' }, { nombre: 'package/lib/b', contenido: '2' }]],
      ['café.js escrito de dos formas', [{ nombre: 'package/package.json', contenido: pkg }, { nombre: 'package/caf\u00e9.js', contenido: '1' }, { nombre: 'package/cafe\u0301.js', contenido: '2' }]],
    ]) {
      const bytes = tgz(entradas);
      e.archivos['/paquetes/baileys.tgz'] = bytes;
      await assert.rejects(e.instalar({ entrada: conHuella(e, bytes) }), err => err.message === 'paquete_invalido: colision', caso);
      assert.deepEqual(NOMBRADOS(e.dirBaileys), instaladas, caso);
    }
  } finally { await e.cerrar(); }
});

test('instalarBaileys: humo fallida — sin makeWASocket, o colgada — → prueba_humo_fallida y nada instalado', async () => {
  const e = await escenario({ paquete: { sin: ['makeWASocket'] } });
  try {
    await assert.rejects(e.instalar(), err => err.message === 'prueba_humo_fallida: falta_makeWASocket');
    assert.deepEqual(NOMBRADOS(e.dirBaileys), []);
  } finally { await e.cerrar(); }
  // Un módulo cuya importación no termina no cuelga al servicio: el hijo muere al plazo.
  const c = await escenario({ paquete: { colgarse: true } });
  try {
    const t0 = Date.now();
    await assert.rejects(c.instalar({ humoMs: 1500 }), err => err.message === 'prueba_humo_fallida: tiempo');
    assert.ok(Date.now() - t0 < 10000, `tardó ${Date.now() - t0} ms`);
    assert.deepEqual(NOMBRADOS(c.dirBaileys), []);
  } finally { await c.cerrar(); }
});

test('instalarBaileys: sin red al bajar, o topes de descarga sobrepasados → descarga_fallida y nada instalado', async () => {
  let fallar = false;
  const e = await escenario({ antesDeResponder: (req, res) => {
    if (!fallar || !req.url.endsWith('.tgz')) return false;
    res.writeHead(503); res.end('roto');
    return true;
  } });
  try {
    fallar = true;
    await assert.rejects(e.instalar(), err => err.message === 'descarga_fallida: node_modules/@whiskeysockets/baileys', '503 del registro');
    fallar = false;
    const tamanos = e.paquetes.map(p => e.archivos[new URL(p.url).pathname].length);
    await assert.rejects(e.instalar({ maxBytes: { paquete: tamanos[0] - 1, total: 1e9 } }), err => /^descarga_fallida: demasiado_grande/.test(err.message), 'un paquete por encima de su tope');
    await assert.rejects(e.instalar({ maxBytes: { paquete: 1e9, total: tamanos[0] + tamanos[1] - 1 } }), err => /^descarga_fallida: demasiado_grande/.test(err.message), 'el total por encima de su tope');
    assert.deepEqual(NOMBRADOS(e.dirBaileys), []);
  } finally { await e.cerrar(); }
});

test('instalarBaileys: vuelve a validar la entrada que recibe — url fuera del registro → manifiesto_invalido y no baja nada', async () => {
  const e = await escenario();
  try {
    const entrada = { ...e.entrada, paquetes: [{ ...e.paquetes[0], url: 'https://evil.example/baileys.tgz' }] };
    await assert.rejects(e.instalar({ entrada }), conCodigo('manifiesto_invalido'));
    assert.deepEqual(e.peticiones, []);
    assert.deepEqual(NOMBRADOS(e.dirBaileys), []);
  } finally { await e.cerrar(); }
});

// ---- puntero -------------------------------------------------------------------

test('puntero: activar guarda {version, dir, motor, anterior, prueba}; quitar la prueba la anula; revertir vuelve a la anterior o a la fábrica sin borrar el archivo', async () => {
  const e = await escenario();
  try {
    const ruta = d.rutas(e.home).baileysActiva;
    assert.equal(leerPuntero(e.home), null, 'sin puntero');
    activarPuntero({ version: NUEVA, dir: '/motor/baileys/a', anterior: null, prueba: { desde: '2026-11-30T12:00:00.000Z' } }, e.home);
    assert.deepEqual(leerJson(ruta), { version: NUEVA, dir: '/motor/baileys/a', motor: d.VERSION, anterior: null, prueba: { desde: '2026-11-30T12:00:00.000Z' } });
    quitarPrueba(e.home);
    assert.deepEqual(leerJson(ruta), { version: NUEVA, dir: '/motor/baileys/a', motor: d.VERSION, anterior: null, prueba: null });
    // De la actualizada A se pasó a B: revertir vuelve a A y ya no hay anterior.
    activarPuntero({ version: '7.0.0-rc100', dir: '/motor/baileys/b', anterior: { version: NUEVA, dir: '/motor/baileys/a' }, prueba: { desde: 'x' } }, e.home);
    assert.deepEqual(revertirPuntero(e.home), { version: NUEVA, dir: '/motor/baileys/a' });
    assert.deepEqual(leerJson(ruta), { version: NUEVA, dir: '/motor/baileys/a', motor: d.VERSION, anterior: null, prueba: null });
    // De la fábrica se pasó a B: revertir vuelve a la fábrica con un puntero sin dir; el archivo no se borra.
    activarPuntero({ version: '7.0.0-rc100', dir: '/motor/baileys/b', anterior: null, prueba: null }, e.home);
    assert.equal(revertirPuntero(e.home), null);
    assert.deepEqual(leerJson(ruta), { version: null, dir: null, motor: d.VERSION, anterior: null, prueba: null });
    if (process.platform !== 'win32') assert.equal(fs.statSync(ruta).mode & 0o777, 0o600, 'solo para el usuario');
    // Sin puntero no hay nada que revertir y no se crea.
    fs.rmSync(ruta);
    assert.equal(revertirPuntero(e.home), null);
    assert.equal(fs.existsSync(ruta), false);
  } finally { await e.cerrar(); }
});
