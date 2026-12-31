import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as d from '../src/datos.mjs';
import { iniciarApi } from '../src/api.mjs';
import { transcribir } from '../src/transcribir.mjs';

const DIR_PANEL = fileURLToPath(new URL('../panel/', import.meta.url));
const DIR_MODULOS = fileURLToPath(new URL('../src/', import.meta.url));
const NUM = '593991234567';
const MAX_CUERPO = 1024 * 1024;
const CSP = "default-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; " +
  "style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'";

// Ninguna prueba toca una instalación real: la carpeta por defecto también es temporal.
before(() => { process.env.BTOCHASQUI_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-api-env-')); });

function puertoLibre() {
  return new Promise((ok, falla) => {
    const s = net.createServer();
    s.once('error', falla);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

// Una API por prueba, sobre su propia carpeta de datos y un puerto alto libre.
async function abrir(t, { servicio = null, dirPanel, opcionesNovedades } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-api-'));
  d.prepararHome(home);
  let api;
  for (let intento = 0; !api; intento++) {
    d.guardarConfig({ puerto: await puertoLibre() }, home);
    try { api = await iniciarApi({ home, servicio, dirPanel, opcionesNovedades }); }
    catch (e) { if (e.code !== 'EADDRINUSE' || intento >= 3) throw e; }
  }
  t.after(() => api.cerrar());
  const base = `http://127.0.0.1:${api.puerto}`;
  const bearer = tipo => ({ Authorization: `Bearer ${d.leerToken(tipo, home)}` });
  // Petición JSON (sin token si `tipo` es null). Devuelve estado, cabeceras y cuerpo.
  const pedir = async (metodo, camino, { tipo = 'agente', cuerpo, cabeceras = {} } = {}) => {
    const r = await fetch(base + camino, {
      method: metodo,
      headers: { ...(tipo ? bearer(tipo) : {}), ...(cuerpo === undefined ? {} : { 'Content-Type': 'application/json' }), ...cabeceras },
      body: cuerpo === undefined ? undefined : typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo),
    });
    const bytes = Buffer.from(await r.arrayBuffer());
    const texto = bytes.toString('utf8');
    let datos = texto;
    try { datos = JSON.parse(texto); } catch {}
    return { estado: r.status, cabeceras: r.headers, datos, texto, bytes };
  };
  return { home, rutas: d.rutas(home), api, base, pedir, bearer };
}

// Petición cruda: envía la ruta tal cual (fetch reescribe `%2e%2e` y `../`) y
// admite un Host propio.
function crudo(base, { metodo = 'GET', camino, cabeceras = {}, cuerpo, sinHost = false } = {}) {
  const { hostname, port } = new URL(base);
  return new Promise((ok, falla) => {
    const opciones = { hostname, port, method: metodo, path: camino, headers: cabeceras };
    if (sinHost) opciones.setHost = false;
    const peticion = http.request(opciones, resp => {
      let texto = '';
      resp.setEncoding('utf8');
      resp.on('data', trozo => { texto += trozo; });
      resp.on('end', () => ok({ estado: resp.statusCode, texto }));
    });
    peticion.on('error', falla);
    peticion.end(cuerpo);
  });
}

// Comando de prueba inofensivo: node imprime la ruta que recibe como argumento.
const plantillaNode = script => `"${process.execPath}" -e "${script}" -- {archivo}`;

test('007: cuatro rutas solo panel, estado apagado y borrador pendiente con aprobación automática', async t => {
  const { crearAsistente } = await import('../src/asistente.mjs');
  let a;
  const servicio = { get asistente() { return a; } };
  const { home, pedir } = await abrir(t, { servicio });
  const idFalso = '12345678-1234-1234-1234-123456789012';
  for (const [metodo, camino, cuerpo] of [
    ['GET', '/api/asistente'], ['GET', `/api/asistente/${idFalso}`],
    ['POST', `/api/asistente/${idFalso}/detener`, {}], ['POST', `/api/asistente/${idFalso}/borrador`, { texto: 'Hola' }],
    ['POST', `/api/asistente/${idFalso}/abrir`, {}], ['POST', `/api/asistente/${idFalso}/cerrar`, {}],
    ['POST', `/api/asistente/${idFalso}/reabrir`, {}],
  ]) assert.equal((await pedir(metodo, camino, { cuerpo })).estado, 403, camino);
  const apagado = await pedir('GET', '/api/asistente', { tipo: 'panel' });
  assert.equal(apagado.estado, 200); assert.equal(apagado.datos.activo, false);
  assert.deepEqual(Object.keys(apagado.datos).sort(), ['activo', 'nombre', 'ia', 'recursos', 'disponibles', 'conversaciones', 'topes', 'aviso'].sort());
  a = crearAsistente({ home, conectores: { 'claude-code': {
    detectar: () => ({ id: 'claude-code', nombre: 'Ficticia', disponible: true, motivo: '' }),
    turno: async () => ({ texto: 'Análisis ficticio' }),
  } } });
  await a.iniciar(); t.after(() => a.detener());
  const config = await pedir('PUT', '/api/config', { tipo: 'panel', cuerpo: {
    aprobacion: 'automatica', asistente: { activo: true, nombre: 'Anita', quien: 'todos', vista: 'panel', abrir: 'nunca', avisar: false },
  } });
  assert.equal(config.estado, 200);
  a.recibir({ _id: 'ficticio', ts: new Date().toISOString(), chat: '593990000001@s.whatsapp.net',
    numero: '593990000001', text: '@Anita ayuda', pushName: 'Prueba', fromMe: false });
  const id = a.estado().conversaciones[0].id;
  const consulta = await pedir('GET', `/api/asistente/${id}`, { tipo: 'panel' });
  assert.equal(consulta.estado, 200);
  assert.equal(consulta.datos.chat, '593990000001@s.whatsapp.net');
  assert.ok(Array.isArray(consulta.datos.entradas)); assert.match(consulta.datos.continuar, /claude/);
  assert.deepEqual((await pedir('POST', `/api/asistente/${id}/abrir`, { tipo: 'panel', cuerpo: { vista: 'panel' } })).datos, { vista: 'panel' });
  assert.equal((await pedir('POST', `/api/asistente/${id}/abrir`, { tipo: 'panel', cuerpo: { vista: 'hostil' } })).estado, 400);
  const cerrado = await pedir('POST', `/api/asistente/${id}/cerrar`, { tipo: 'panel', cuerpo: {} });
  assert.deepEqual(cerrado.datos, { estado: 'cerrada', omitidos: 1 });
  assert.deepEqual((await pedir('POST', `/api/asistente/${id}/reabrir`, { tipo: 'panel', cuerpo: {} })).datos, { estado: 'lista' });
  const disponible = (await pedir('GET', '/api/asistente', { tipo: 'panel' })).datos.disponibles[0];
  assert.match(disponible.descarga, /^https:\/\//); assert.equal(typeof disponible.app.instalada, 'boolean');
  const borrador = await pedir('POST', `/api/asistente/${id}/borrador`, { tipo: 'panel', cuerpo: { texto: 'Respuesta preparada' } });
  assert.equal(borrador.estado, 200); assert.equal(borrador.datos.estado, 'pendiente');
  assert.equal(d.listarBandeja(home).salida.length, 0);
  assert.equal(d.listarBandeja(home).pendientes[0].text, 'Respuesta preparada');
  assert.deepEqual((await pedir('POST', `/api/asistente/${id}/detener`, { tipo: 'panel', cuerpo: {} })).datos, { estado: 'detenida' });
  assert.equal((await pedir('GET', '/api/asistente/no-valido', { tipo: 'panel' })).estado, 400);
});

test('ronda 3 A: confianza es solo panel y abre la terminal de la carpeta asistente', async t => {
  const { crearAsistente } = await import('../src/asistente.mjs');
  let a; const llamadas = [], servicio = { get asistente() { return a; } };
  const { home, pedir } = await abrir(t, { servicio });
  a = crearAsistente({ home, vistas: { confianza: async o => { llamadas.push(o); return { vista: 'terminal' }; } } });
  const denegada = await pedir('POST', '/api/asistente/confianza', { cuerpo: {} });
  assert.equal(denegada.estado, 403); assert.equal(llamadas.length, 0);
  const aprobada = await pedir('POST', '/api/asistente/confianza', { tipo: 'panel', cuerpo: { carpeta: '/otra', ia: 'otra' } });
  assert.equal(aprobada.estado, 200); assert.equal(aprobada.datos.vista, 'terminal');
  assert.deepEqual(llamadas, [{ ia: 'claude-code', carpeta: path.join(home, 'asistente') }]);
});

test('ronda 3 E: API identifica al dueño solo por fromMe y conserva el nombre público', async t => {
  const { crearAsistente } = await import('../src/asistente.mjs');
  let a; const { home, pedir } = await abrir(t, { servicio: { get asistente() { return a; } } });
  d.guardarConfig({ asistente: { activo: true, quien: 'todos', vista: 'panel', abrir: 'nunca', avisar: false } }, home);
  a = crearAsistente({ home, conectores: { 'claude-code': { detectar: () => ({ disponible: true }) } } });
  await a.iniciar(); t.after(() => a.detener());
  const base = { ts: new Date().toISOString(), chat: '593990000001@s.whatsapp.net', pushName: 'dueño' };
  a.recibir({ ...base, _id: 'tercero', text: '@asistente', fromMe: false, esDueño: true });
  a.recibir({ ...base, _id: 'humano', text: 'Contexto', fromMe: true, pushName: 'Mi nombre público' });
  a.recibir({ ...base, _id: 'marca-no-booleana', text: 'No soy dueño', fromMe: 'true' });
  const id = a.estado().conversaciones[0].id;
  const r = await pedir('GET', `/api/asistente/${id}`, { tipo: 'panel' });
  assert.equal(r.estado, 200);
  assert.deepEqual(r.datos.entradas.map(e => [e.quien, e.esDueño]), [['dueño', false], ['Mi nombre público', true], ['dueño', false]]);
});

test('API: sin token o con token malo responde 401, y el token se relee en cada petición', async t => {
  const { rutas, pedir } = await abrir(t);
  for (const autorizacion of [undefined, 'Bearer abc', `Bearer ${'0'.repeat(64)}`, `Basic ${d.leerToken('agente', rutas.home)}`]) {
    const r = await pedir('GET', '/api/estado', { tipo: null, cabeceras: autorizacion ? { Authorization: autorizacion } : {} });
    assert.equal(r.estado, 401, String(autorizacion));
    assert.deepEqual(r.datos, { error: 'token_invalido' });
    assert.equal(r.cabeceras.get('www-authenticate'), 'Bearer');
  }
  assert.equal((await pedir('GET', '/api/estado')).estado, 200);
  // Una ruta que no existe tampoco se revela sin token.
  assert.equal((await pedir('GET', '/api/no-existe', { tipo: null })).estado, 401);
  // Rota el token del agente: el anterior deja de servir sin reiniciar nada.
  const viejo = d.leerToken('agente', rutas.home);
  fs.writeFileSync(rutas.credenciales.agente, 'f'.repeat(64));
  assert.equal((await pedir('GET', '/api/estado', { tipo: null, cabeceras: { Authorization: `Bearer ${viejo}` } })).estado, 401);
  assert.equal((await pedir('GET', '/api/estado')).estado, 200);
});

test('API: las rutas de panel exigen el token del panel; con el de agente, 403', async t => {
  const { pedir } = await abrir(t);
  for (const [metodo, camino, cuerpo] of [
    ['POST', '/api/vincular', {}],
    ['POST', '/api/contactos/importar', { formato: 'whatsapp' }],
    ['POST', '/api/bandeja/20261128-120000-abcdef/aprobar', {}],
    ['POST', '/api/bandeja/20261128-120000-abcdef/rechazar', {}],
    ['PUT', '/api/config', { pais: 'EC' }],
  ]) {
    const r = await pedir(metodo, camino, { tipo: 'agente', cuerpo });
    assert.equal(r.estado, 403, `${metodo} ${camino}`);
    assert.deepEqual(r.datos, { error: 'requiere_token_panel' });
  }
  // Sin token, una ruta de panel responde 401 (no revela que existe).
  assert.equal((await pedir('PUT', '/api/config', { tipo: null, cuerpo: {} })).estado, 401);
  // El resto de rutas admite los dos tokens.
  assert.equal((await pedir('GET', '/api/estado', { tipo: 'agente' })).estado, 200);
  assert.equal((await pedir('GET', '/api/estado', { tipo: 'panel' })).estado, 200);
  assert.equal((await pedir('GET', '/api/config', { tipo: 'agente' })).estado, 403, 'la config (con el comando de transcripción) es solo del panel');
  assert.equal((await pedir('GET', '/api/config', { tipo: 'panel' })).estado, 200);
  const cambiada = await pedir('PUT', '/api/config', { tipo: 'panel', cuerpo: { pais: 'EC' } });
  assert.equal(cambiada.estado, 200);
  assert.equal(cambiada.datos.pais, 'EC');
  assert.equal((await pedir('POST', '/api/enviar', { tipo: 'panel', cuerpo: { to: NUM, text: 'hola' } })).datos.estado, 'pendiente');
});

test('API: Host ajeno a 127.0.0.1 o localhost con el puerto propio responde 421', async t => {
  const { base, api, bearer } = await abrir(t);
  const { puerto } = api;
  // Con `host === null` la petición viaja sin cabecera Host.
  const pedir = (camino, host) => (host === null
    ? crudo(base, { camino, cabeceras: bearer('agente'), sinHost: true })
    : crudo(base, { camino, cabeceras: { ...bearer('agente'), Host: host } }));
  // Con token válido: la comprobación de Host va antes que la de token.
  for (const camino of ['/api/estado', '/']) {
    for (const host of ['evil.example', `127.0.0.1:${puerto + 1}`, `localhost:${puerto + 1}`, '127.0.0.1']) {
      const r = await pedir(camino, host);
      assert.equal(r.estado, 421, `${camino} Host=${host}`);
      assert.deepEqual(JSON.parse(r.texto), { error: 'host_rechazado' });
    }
    // Sin cabecera Host no se atiende: Node la rechaza (400) antes del manejador.
    assert.ok([400, 421].includes((await pedir(camino, null)).estado), `${camino} sin Host`);
  }
  for (const host of [`127.0.0.1:${puerto}`, `localhost:${puerto}`, `LOCALHOST:${puerto}`]) {
    assert.equal((await pedir('/api/estado', host)).estado, 200, host);
  }
  // No escucha en otra interfaz: ni el loopback de IPv6 ni una dirección no local de
  // esta máquina aceptan la conexión.
  const conecta = host => new Promise(ok => {
    const s = net.connect({ host, port: puerto });
    s.setTimeout(2000, () => { s.destroy(); ok('sin respuesta'); });
    s.once('connect', () => { s.destroy(); ok('conectó'); });
    s.once('error', e => ok(e.code));
  });
  assert.notEqual(await conecta('::1'), 'conectó', 'IPv6 loopback');
  const lan = Object.values(os.networkInterfaces()).flat().find(i => i && i.family === 'IPv4' && !i.internal)?.address;
  if (lan) assert.notEqual(await conecta(lan), 'conectó', `dirección no local ${lan}`);
});

test('API: estado devuelve estado.json con sano; config se lee y se valida al guardar', async t => {
  const { rutas, api, pedir } = await abrir(t);
  d.escribirEstado({ estado: 'conectado', cuenta: NUM }, rutas.home);
  const e = await pedir('GET', '/api/estado');
  assert.equal(e.estado, 200);
  assert.deepEqual(e.datos, d.leerEstado(rutas.home));
  assert.equal(e.datos.sano, true);
  assert.equal(e.cabeceras.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(e.cabeceras.get('cache-control'), 'no-store');

  assert.deepEqual((await pedir('GET', '/api/config', { tipo: 'panel' })).datos, d.leerConfig(rutas.home));
  const mala = await pedir('PUT', '/api/config', { tipo: 'panel', cuerpo: { puerto: 80 } });
  assert.equal(mala.estado, 400);
  assert.equal(mala.datos.error, 'config_invalida: puerto');
  const desconocida = await pedir('PUT', '/api/config', { tipo: 'panel', cuerpo: { otra: 1 } });
  assert.equal(desconocida.estado, 400);
  assert.equal(desconocida.datos.error, 'config_invalida: clave otra');
  const rota = await pedir('PUT', '/api/config', { tipo: 'panel', cuerpo: '{no es json' });
  assert.equal(rota.estado, 400);
  assert.equal(rota.datos.error, 'json_invalido');
  assert.equal(d.leerConfig(rutas.home).puerto, api.puerto, 'una config inválida no se escribe');
});

test('API: enviar crea un trabajo pendiente con origen api; aprobar y rechazar lo mueven de carpeta', async t => {
  const { rutas, pedir } = await abrir(t);
  const enviado = await pedir('POST', '/api/enviar', { cuerpo: { to: '+593 99 123 4567', text: 'hola' } });
  assert.equal(enviado.estado, 200);
  assert.deepEqual(Object.keys(enviado.datos).sort(), ['estado', 'id']);
  assert.equal(enviado.datos.estado, 'pendiente');
  const { id } = enviado.datos;
  const pendiente = path.join(rutas.bandeja.pendientes, `${id}.json`);
  assert.ok(fs.existsSync(pendiente), 'queda en pendientes/, no en salida/');
  const trabajo = JSON.parse(fs.readFileSync(pendiente, 'utf8'));
  assert.equal(trabajo.origen, 'api');
  assert.equal(trabajo.to, NUM);
  const bandeja = await pedir('GET', '/api/bandeja');
  assert.deepEqual([bandeja.datos.pendientes[0].id, bandeja.datos.salida.length], [id, 0]);

  for (const [cuerpo, error] of [[{ text: 'sin destino' }, /^trabajo_invalido: to/], [{ to: NUM }, /^trabajo_invalido: sin contenido/]]) {
    const r = await pedir('POST', '/api/enviar', { cuerpo });
    assert.equal(r.estado, 400);
    assert.match(r.datos.error, error);
  }
  assert.equal(fs.readdirSync(rutas.bandeja.pendientes).length, 1, 'los inválidos no dejan trabajo');

  assert.equal((await pedir('POST', `/api/bandeja/${id}/aprobar`, { tipo: 'panel' })).estado, 200);
  assert.equal(fs.existsSync(pendiente), false);
  assert.ok(fs.existsSync(path.join(rutas.bandeja.salida, `${id}.json`)), 'aprobado: salió a salida/');
  assert.equal((await pedir('POST', `/api/bandeja/${id}/aprobar`, { tipo: 'panel' })).estado, 404);
  const idMalo = await pedir('POST', '/api/bandeja/..%2F..%2Fx/aprobar', { tipo: 'panel' });
  assert.equal(idMalo.estado, 400);
  assert.equal(idMalo.datos.error, 'id_invalido');

  const segundo = (await pedir('POST', '/api/enviar', { cuerpo: { to: NUM, text: 'otro' } })).datos.id;
  assert.equal((await pedir('POST', `/api/bandeja/${segundo}/rechazar`, { tipo: 'panel' })).estado, 200);
  assert.ok(fs.existsSync(path.join(rutas.bandeja.rechazados, `${segundo}.json`)), 'rechazado: salió a rechazados/');
  assert.deepEqual(fs.readdirSync(rutas.bandeja.pendientes), []);

  // Con aprobación automática, enviar deja el trabajo directamente en salida/.
  await pedir('PUT', '/api/config', { tipo: 'panel', cuerpo: { aprobacion: 'automatica' } });
  const auto = await pedir('POST', '/api/enviar', { cuerpo: { to: NUM, text: 'directo' } });
  assert.equal(auto.datos.estado, 'en_cola');
  assert.ok(fs.existsSync(path.join(rutas.bandeja.salida, `${auto.datos.id}.json`)));
});

test('API: media sirve solo archivos reales de media/; rutas, `..` y enlaces que salen se rechazan', async t => {
  const { base, rutas, pedir, bearer } = await abrir(t);
  fs.writeFileSync(path.join(rutas.media, 'foto.jpg'), 'jpeg-falso');
  fs.mkdirSync(path.join(rutas.media, 'carpeta'));
  if (process.platform !== 'win32') {
    fs.symlinkSync(rutas.credenciales.panel, path.join(rutas.media, 'enlace'));
    fs.symlinkSync('bucle', path.join(rutas.media, 'bucle'), 'file'); // enlace que apunta a sí mismo
  }
  const token = fs.readFileSync(rutas.credenciales.panel, 'utf8');

  const buena = await pedir('GET', '/api/media/foto.jpg');
  assert.equal(buena.estado, 200);
  assert.equal(buena.texto, 'jpeg-falso');
  assert.equal(buena.cabeceras.get('content-type'), 'image/jpeg');
  assert.equal(buena.cabeceras.get('x-content-type-options'), 'nosniff');
  assert.equal((await pedir('GET', '/api/media/foto.jpg', { tipo: null })).estado, 401, 'la media también exige token');

  // En crudo: fetch reescribe `..` y `%2e%2e` antes de enviarlos.
  const rechazados = ['/api/media/..%2Ftoken-panel', '/api/media/%2e%2e', '/api/media/%2e%2e%2Fcredenciales%2Ftoken-panel',
    '/api/media/..', '/api/media/.', '/api/media/foto.jpg%00', '/api/media/a%2Fb', '/api/media/%252e%252e'];
  if (process.platform !== 'win32') rechazados.push('/api/media/enlace');
  for (const camino of rechazados) {
    const r = await crudo(base, { camino, cabeceras: bearer('agente') });
    assert.equal(r.estado, 400, camino);
    assert.ok(!r.texto.includes(token), `${camino}: nunca entrega el token`);
  }
  // Sin archivo, en carpeta, demasiado largo o en bucle de enlaces: no hay tal archivo.
  const ausentes = ['/api/media/no-existe.jpg', '/api/media/carpeta', `/api/media/${'a'.repeat(5000)}.jpg`];
  if (process.platform !== 'win32') ausentes.push('/api/media/bucle');
  for (const camino of ausentes) {
    const r = await crudo(base, { camino, cabeceras: bearer('agente') });
    assert.equal(r.estado, 404, camino);
    assert.equal(JSON.parse(r.texto).error, 'no_existe', camino);
  }
  // Sin nombre no hay ruta de media.
  assert.equal((await crudo(base, { camino: '/api/media/', cabeceras: bearer('agente') })).estado, 404);
});

test('API: un cuerpo mayor de 1 MB responde 413 y el límite exacto pasa', async t => {
  const { pedir } = await abrir(t);
  const inicio = `{"to":"${NUM}","text":"`, fin = '"}';
  const justo = inicio + 'x'.repeat(MAX_CUERPO - inicio.length - fin.length) + fin;
  assert.equal(Buffer.byteLength(justo), MAX_CUERPO);
  const pasado = await pedir('POST', '/api/enviar', { cuerpo: justo });
  assert.equal(pasado.estado, 400, 'llega al manejador: lo rechaza la validación del texto, no el tamaño');
  assert.match(pasado.datos.error, /^trabajo_invalido: text demasiado largo/);
  const grande = await pedir('POST', '/api/enviar', { cuerpo: justo + ' ' });
  assert.equal(grande.estado, 413);
  assert.deepEqual(grande.datos, { error: 'cuerpo_demasiado_grande' });
});

test('API: `/` sirve el panel sin token, con CSP estricta y sin caché', async t => {
  // Usa el panel real en cuanto exista; hasta entonces, uno de prueba en una carpeta temporal.
  const temporal = fs.existsSync(path.join(DIR_PANEL, 'index.html')) ? null : fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-panel-'));
  if (temporal) {
    fs.writeFileSync(path.join(temporal, 'index.html'), '<!doctype html>\n<html><body>panel de prueba</body></html>\n');
    fs.writeFileSync(path.join(temporal, 'app.js'), 'console.log("panel de prueba");\n');
  }
  const { base, pedir } = await abrir(t, { dirPanel: temporal ?? undefined });
  for (const camino of ['/', '/panel', '/panel/']) {
    const r = await pedir('GET', camino, { tipo: null });
    assert.equal(r.estado, 200, camino);
    assert.equal(r.cabeceras.get('content-type'), 'text/html; charset=utf-8', camino);
    assert.equal(r.cabeceras.get('content-security-policy'), CSP, camino);
    assert.equal(r.cabeceras.get('x-content-type-options'), 'nosniff', camino);
    assert.equal(r.cabeceras.get('referrer-policy'), 'no-referrer', camino);
    assert.equal(r.cabeceras.get('cache-control'), 'no-store', camino);
    assert.equal(r.cabeceras.get('access-control-allow-origin'), null, 'sin cabeceras CORS');
    assert.match(r.texto, /<html/i, camino);
  }
  if (temporal) {
    const js = await pedir('GET', '/panel/app.js', { tipo: null });
    assert.equal(js.texto, 'console.log("panel de prueba");\n');
    assert.equal(js.cabeceras.get('content-type'), 'text/javascript; charset=utf-8');
  }
  // Confinado a la carpeta del panel: no alcanza el código del motor. Todo `..` se
  // rechaza, incluso el que sube y vuelve a entrar.
  for (const camino of ['/..%2Fsrc%2Fdatos.mjs', '/panel/..%2F..%2Fsrc%2Fdatos.mjs', '/src/datos.mjs',
    '/panel/estilo.css/../../app.js', '/panel/../panel/index.html', `/${'a'.repeat(5000)}.js`]) {
    const r = await crudo(base, { camino });
    assert.equal(r.estado, 404, camino);
    assert.equal(JSON.parse(r.texto).error, 'no_encontrado', camino);
    assert.ok(!r.texto.includes('homeDefecto'), `${camino}: no entrega código del motor`);
  }
  // Una ruta que no se puede resolver es error del cliente, no del servidor.
  for (const camino of ['/panel/app.js%00', '/%FF']) {
    const r = await crudo(base, { camino });
    assert.equal(r.estado, 400, camino);
    assert.equal(JSON.parse(r.texto).error, 'ruta_invalida', camino);
  }
  assert.equal((await crudo(base, { metodo: 'POST', camino: '/', cuerpo: 'x' })).estado, 405);

  // Un enlace de dentro del panel no expone archivos de fuera. Solo donde se puede crear uno.
  if (process.platform !== 'win32') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-panel-enlace-'));
    fs.symlinkSync(path.join(DIR_MODULOS, 'datos.mjs'), path.join(dir, 'enlace.js'));
    const otra = await abrir(t, { dirPanel: dir });
    const r = await otra.pedir('GET', '/enlace.js', { tipo: null });
    assert.equal(r.estado, 404);
    assert.ok(!r.texto.includes('homeDefecto'), 'no entrega código del motor');
  }
});

test('API: qr devuelve null sin qr.txt y {qr, svg} cuando hay un QR vigente', async t => {
  const { rutas, pedir } = await abrir(t);
  assert.deepEqual((await pedir('GET', '/api/qr')).datos, { qr: null, svg: null });
  fs.writeFileSync(rutas.qr, '2@abc123,datos-de-prueba\n');
  const r = await pedir('GET', '/api/qr');
  assert.equal(r.datos.qr, '2@abc123,datos-de-prueba');
  assert.match(r.datos.svg, /^<svg[\s>]/);
});

test('API: chats agrega mensajes.jsonl por chat, con nombre, último, total y no leídos aproximados', async t => {
  const { rutas, pedir } = await abrir(t);
  assert.deepEqual((await pedir('GET', '/api/chats')).datos, [], 'sin mensajes todavía');
  const ts = minuto => new Date(Date.UTC(2026, 10, 1, 12, 0, minuto)).toISOString();
  const mensaje = (_id, minuto, chat, mas = {}) =>
    JSON.stringify({ _id, ts: ts(minuto), chat, from: '593990000009', fromMe: false, type: 'conversation', text: 'texto', ...mas });
  fs.writeFileSync(rutas.mensajes, [
    mensaje('g1', 1, 'familia@g.us', { chatNombre: 'Familia' }),
    mensaje('g2', 5, 'familia@g.us', { chatNombre: 'Familia' }),
    mensaje('g3', 9, 'familia@g.us', { fromMe: true }),
    mensaje('g4', 12, 'familia@g.us', { chatNombre: '' }),
    mensaje('g5', 13, 'familia@g.us', { type: 'protocolMessage' }),
    mensaje('t1', 3, 'oficina@g.us'),
    mensaje('t2', 20, 'oficina@g.us'),
    mensaje('a1', 30, `${NUM}@s.whatsapp.net`, { chatNombre: 'Ana', from: NUM }),
    'línea-rota{',
    '',
  ].join('\n') + '\n');
  fs.writeFileSync(rutas.grupos, JSON.stringify({ 'oficina@g.us': 'Oficina' }));
  const r = await pedir('GET', '/api/chats');
  assert.deepEqual(r.datos, [
    { chat: `${NUM}@s.whatsapp.net`, nombre: 'Ana', ultimo: ts(30), total: 1, noLeidosAprox: 1, numero: NUM, enviable: true },
    { chat: 'oficina@g.us', nombre: 'Oficina', ultimo: ts(20), total: 2, noLeidosAprox: 2, numero: null, enviable: false },
    { chat: 'familia@g.us', nombre: 'Familia', ultimo: ts(12), total: 4, noLeidosAprox: 1, numero: null, enviable: false },
  ]);
  // Un grupos.json dañado no tumba la lista: solo deja el grupo sin nombre.
  fs.writeFileSync(rutas.grupos, 'null');
  const dañado = await pedir('GET', '/api/chats');
  assert.equal(dañado.estado, 200);
  assert.equal(dañado.datos[1].chat, 'oficina@g.us');
  assert.equal(dañado.datos[1].nombre, null);
});

test('API: mensajes aplica chat, q y de, y devuelve los últimos en orden', async t => {
  const { rutas, pedir } = await abrir(t);
  const linea = (i, chat, text) => JSON.stringify({
    _id: `m${i}`, ts: new Date(Date.UTC(2026, 10, 2, 0, 0, i)).toISOString(), chat, from: NUM,
    fromMe: i % 2 === 0, type: 'conversation', text,
  });
  fs.writeFileSync(rutas.mensajes, [
    linea(1, 'a@s.whatsapp.net', 'uno'), linea(2, 'b@g.us', 'dos canción'), linea(3, 'a@s.whatsapp.net', 'tres'),
    linea(4, 'a@s.whatsapp.net', 'cuatro CANCION'), linea(5, 'b@g.us', 'cinco'),
  ].join('\n') + '\n');
  const ids = async consulta => (await pedir('GET', `/api/mensajes${consulta}`)).datos.map(m => m._id);
  assert.deepEqual(await ids('?chat=a@s.whatsapp.net&limite=2'), ['m3', 'm4']);
  assert.deepEqual(await ids('?q=cancion&limite=500'), ['m2', 'm4']);
  assert.deepEqual(await ids('?de=593991234567'), ['m1', 'm2', 'm3', 'm4', 'm5']);
  assert.deepEqual(await ids('?desde=2026-11-02T00:00:04Z'), ['m4', 'm5']);
});

test('API: vincular llama al servicio; 409 si ya hay sesión y 503 sin servicio', async t => {
  const sin = await abrir(t);
  const r = await sin.pedir('POST', '/api/vincular', { tipo: 'panel', cuerpo: {} });
  assert.equal(r.estado, 503);
  assert.deepEqual(r.datos, { error: 'servicio_no_disponible' });

  let llamadas = 0;
  const bueno = await abrir(t, { servicio: { vincularDeNuevo: async () => { llamadas++; } } });
  assert.deepEqual((await bueno.pedir('POST', '/api/vincular', { tipo: 'panel', cuerpo: {} })).datos, { ok: true });
  assert.equal(llamadas, 1);

  for (const error of [Object.assign(new Error('ya hay sesión'), { code: 'ya_vinculado' }), new Error('ya_vinculado: hay sesión')]) {
    const malo = await abrir(t, { servicio: { vincularDeNuevo: async () => { throw error; } } });
    const x = await malo.pedir('POST', '/api/vincular', { tipo: 'panel', cuerpo: {} });
    assert.equal(x.estado, 409);
    assert.match(x.datos.error, /^ya_vinculado/);
  }
});

// Los módulos de las piezas paralelas se construyen a la vez que esta prueba.
test('API: contactos y estadísticas sirven lo de su módulo, o 503 si aún no está construido', async t => {
  const { home, pedir } = await abrir(t);
  for (const [camino, fichero] of [['/api/contactos?q=ana', 'contactos.mjs'], ['/api/estadisticas', 'estadisticas.mjs']]) {
    const r = await pedir('GET', camino);
    if (!fs.existsSync(path.join(DIR_MODULOS, fichero))) {
      assert.equal(r.estado, 503, camino);
      assert.deepEqual(r.datos, { error: 'modulo_no_disponible' });
      continue;
    }
    const modulo = await import(`../src/${fichero}`);
    assert.equal(r.estado, 200, camino);
    assert.deepEqual(r.datos, fichero === 'contactos.mjs' ? modulo.buscar('ana', home) : modulo.calcular(home));
  }
});

test('API: enviar por nombre resuelve el destino; uno ambiguo responde 409 con candidatos', async t => {
  if (!fs.existsSync(path.join(DIR_MODULOS, 'contactos.mjs'))) return t.skip('contactos.mjs aún no construido');
  const { agregar } = await import('../src/contactos.mjs');
  const { home, rutas, pedir } = await abrir(t);
  agregar('Ana Norte', '593991234567', '', home);
  agregar('Ana Sur', '593987654321', '', home);
  agregar('Luis Perez', '593990000006', '', home);

  const unico = await pedir('POST', '/api/enviar', { cuerpo: { nombre: 'Luis Perez', text: 'hola' } });
  assert.equal(unico.estado, 200);
  const trabajo = JSON.parse(fs.readFileSync(path.join(rutas.bandeja.pendientes, `${unico.datos.id}.json`), 'utf8'));
  assert.deepEqual([trabajo.to, trabajo.nombre], ['593990000006', 'Luis Perez']);

  const ambiguo = await pedir('POST', '/api/enviar', { cuerpo: { nombre: 'Ana', text: 'hola' } });
  assert.equal(ambiguo.estado, 409);
  assert.equal(ambiguo.datos.candidatos.length, 2);
  assert.match(ambiguo.datos.error, /^contacto_ambiguo/);
  const ninguno = await pedir('POST', '/api/enviar', { cuerpo: { nombre: 'Inexistente', text: 'hola' } });
  assert.equal(ninguno.estado, 404);
  assert.match(ninguno.datos.error, /^contacto_no_encontrado/);
  assert.equal(fs.readdirSync(rutas.bandeja.pendientes).length, 1, 'ni el ambiguo ni el inexistente dejan trabajo');

  // Un chat individual sin chatNombre toma su nombre de la libreta.
  const mensaje = { _id: 'm1', ts: '2026-11-01T12:00:00.000Z', chat: '593990000006@s.whatsapp.net', from: '593990000006', fromMe: false, type: 'conversation', text: 'hola' };
  fs.writeFileSync(rutas.mensajes, JSON.stringify(mensaje) + '\n');
  const chats = await pedir('GET', '/api/chats');
  assert.equal(chats.datos[0].nombre, 'Luis Perez');
});

test('transcribir: apagada de fábrica rechaza; con {archivo} corre el comando sin shell', async t => {
  const { rutas } = await abrir(t);
  const archivo = path.join(rutas.media, 'voz ; echo inyectado.ogg');
  fs.writeFileSync(archivo, 'OggS-falso');
  await assert.rejects(transcribir(archivo, rutas.home), /transcripcion_apagada/);

  d.guardarConfig({ transcripcion: { activa: true, orden: ['comando'], comando: plantillaNode('process.stdout.write(process.argv[1])') } }, rutas.home);
  const real = fs.realpathSync(archivo);
  // Con un shell, `; echo inyectado` habría corrido aparte y el stdout no sería la ruta.
  assert.deepEqual(await transcribir(archivo, rutas.home), { texto: real, motor: 'comando', saltos: [] });
  assert.deepEqual(await transcribir('voz ; echo inyectado.ogg', rutas.home), { texto: real, motor: 'comando', saltos: [] }, 'un nombre relativo se busca en media/');
  await assert.rejects(transcribir('no-existe.ogg', rutas.home), /archivo_no_existe/);
  await assert.rejects(transcribir('../config.json', rutas.home), /archivo_invalido: fuera de media\//);
  await assert.rejects(transcribir(rutas.media, rutas.home), /archivo_invalido|archivo_no_existe/);

  d.guardarConfig({ transcripcion: { activa: true, orden: ['comando'], comando: '   ' } }, rutas.home);
  await assert.rejects(transcribir(archivo, rutas.home, { sinCache: true }), /transcripcion_sin_comando/);
});

test('transcribir: con {wav} convierte antes con ffmpeg a 16 kHz mono y retira el temporal',
  { skip: process.platform === 'win32' }, async t => {
    const { rutas } = await abrir(t);
    // El nombre lleva `;`: ni ffmpeg ni el comando pueden pasar por un shell.
    const archivo = path.join(rutas.media, 'nota ; echo inyectado.ogg');
    fs.writeFileSync(archivo, 'OggS-falso');
    // ffmpeg y el comando son dos programas falsos que dejan constancia de lo que reciben.
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-bin-'));
    const programa = (nombre, cuerpo) => fs.writeFileSync(path.join(bin, nombre), cuerpo, { mode: 0o755 });
    programa('ffmpeg', '#!/bin/sh\nprintf "%s\\n" "$@" > "$BTOCHASQUI_PRUEBA_BIN/ffmpeg.args"\ncp "${10}" "${15}"\n');
    programa('describir', '#!/bin/sh\ntest -f "$1" && echo "existe|$1" || echo "ausente|$1"\n');
    const { PATH: PATH0, BTOCHASQUI_PRUEBA_BIN: ENV0 } = process.env;
    process.env.PATH = `${bin}${path.delimiter}${PATH0}`;
    process.env.BTOCHASQUI_PRUEBA_BIN = bin;
    t.after(() => { process.env.PATH = PATH0; process.env.BTOCHASQUI_PRUEBA_BIN = ENV0; });

    d.guardarConfig({ transcripcion: { activa: true, orden: ['comando'], comando: 'describir {wav}' } }, rutas.home);
    const { texto } = await transcribir(archivo, rutas.home);
    const [estado, wav] = texto.split('|');
    assert.equal(estado, 'existe', 'el WAV ya está convertido cuando corre el comando');
    assert.equal(path.basename(wav), 'audio.wav');
    assert.equal(fs.existsSync(path.dirname(wav)), false, 'la carpeta temporal se retira al terminar');
    assert.deepEqual(fs.readFileSync(path.join(bin, 'ffmpeg.args'), 'utf8').trim().split('\n'),
      ['-nostats', '-loglevel', 'error', '-y', '-f', 'ogg', '-protocol_whitelist', 'file', '-i', fs.realpathSync(archivo), '-ar', '16000', '-ac', '1', wav]);
  });

test('transcribir: errores claros si falta ffmpeg, el programa o falla el comando', async t => {
  const { rutas } = await abrir(t);
  const archivo = path.join(rutas.media, 'nota.ogg');
  fs.writeFileSync(archivo, 'OggS-falso');
  const config = comando => d.guardarConfig({ transcripcion: { activa: true, orden: ['comando'], comando } }, rutas.home);

  config('programa-sin-marcas');
  await assert.rejects(transcribir(archivo, rutas.home), /comando_invalido/);
  config('programa-que-no-existe {archivo}');
  await assert.rejects(transcribir(archivo, rutas.home), /comando_no_encontrado/);
  config(plantillaNode("process.stderr.write('falló en prueba'); process.exit(2)"));
  await assert.rejects(transcribir(archivo, rutas.home),
    e => e.message.startsWith('transcripcion_fallida: ') && e.message.includes('falló en prueba'));
  // Un comando que muere por una señal de fuera no se atribuye al tope de tiempo.
  config(plantillaNode("process.kill(process.pid, 'SIGTERM')"));
  await assert.rejects(transcribir(archivo, rutas.home), { message: 'transcripcion_interrumpida: SIGTERM' });

  // Sin ffmpeg en PATH: el programa de la plantilla no depende de PATH.
  const { PATH: PATH0 } = process.env;
  process.env.PATH = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-vacio-'));
  t.after(() => { process.env.PATH = PATH0; });
  config('ffmpeg {wav}');
  await assert.rejects(transcribir(archivo, rutas.home), /ffmpeg_no_disponible/);
});

test('API: transcribir responde {texto, motor, saltos} o el error de la transcripción', async t => {
  const { rutas, pedir } = await abrir(t);
  fs.writeFileSync(path.join(rutas.media, 'nota.ogg'), 'OggS-falso');
  const apagada = await pedir('POST', '/api/transcribir', { cuerpo: { media: 'nota.ogg' } });
  assert.equal(apagada.estado, 400);
  assert.deepEqual(apagada.datos, { error: 'transcripcion_apagada' });

  const comando = plantillaNode("process.stdout.write('texto: ' + process.argv[1])");
  assert.equal((await pedir('PUT', '/api/config', { tipo: 'panel', cuerpo: { transcripcion: { activa: true, orden: ['comando'], comando } } })).estado, 200);
  const r = await pedir('POST', '/api/transcribir', { cuerpo: { media: 'nota.ogg' } });
  assert.equal(r.estado, 200);
  assert.deepEqual(r.datos, { texto: `texto: ${fs.realpathSync(path.join(rutas.media, 'nota.ogg'))}`, motor: 'comando', saltos: [] });
  const falta = await pedir('POST', '/api/transcribir', { cuerpo: { media: 'nada.ogg' } });
  assert.equal(falta.estado, 404);
  assert.deepEqual(falta.datos, { error: 'archivo_no_existe' });

  // Sin motor disponible devuelve 502 transcripcion_sin_motor con los saltos.
  fs.writeFileSync(path.join(rutas.media, 'otra.ogg'), 'OggS-falso');
  assert.equal((await pedir('PUT', '/api/config', { tipo: 'panel', cuerpo: { transcripcion: { activa: true, orden: ['whisper'], idioma: 'auto', modelo: 'base' } } })).estado, 200);
  const sinMotor = await pedir('POST', '/api/transcribir', { cuerpo: { media: 'otra.ogg' } });
  assert.equal(sinMotor.estado, 502);
  assert.equal(sinMotor.datos.error, 'transcripcion_sin_motor');
  assert.equal(sinMotor.datos.saltos[0].motor, 'whisper');
});

test('005: API libreta paginada, resumen, agregar, editar, exportar y protección panel (403 agente)', async t => {
  const { home, pedir } = await abrir(t);
  d.guardarConfig({ pais: 'EC' }, home);

  // Sin q: paginado (incluso vacío), solo panel; el agente busca, no vuelca la libreta.
  assert.deepEqual((await pedir('GET', '/api/contactos', { tipo: 'panel' })).datos, { total: 0, desde: 0, contactos: [] });
  assert.equal((await pedir('GET', '/api/contactos')).estado, 403);
  assert.equal((await pedir('GET', '/api/contactos?q=&limite=500')).estado, 403);
  assert.deepEqual((await pedir('GET', '/api/contactos/resumen')).datos, { total: 0, porOrigen: {} });

  // Rutas nuevas del panel con token de agente → 403.
  for (const [metodo, camino, cuerpo] of [
    ['POST', '/api/contactos', { nombre: 'Ana Uno', numero: '0991234567' }],
    ['PUT', '/api/contactos/593991234567', { nombre: 'Ana Dos', nota: '' }],
    ['GET', '/api/contactos/exportar?formato=vcf', undefined],
    ['POST', '/api/conexion/pausar', {}],
    ['POST', '/api/conexion/reanudar', {}],
    ['POST', '/api/desvincular', {}],
  ]) {
    const r = await pedir(metodo, camino, { tipo: 'agente', cuerpo });
    assert.equal(r.estado, 403, `${metodo} ${camino}`);
    assert.deepEqual(r.datos, { error: 'requiere_token_panel' });
  }

  // Agregar y editar con panel.
  const c1 = await pedir('POST', '/api/contactos', {
    tipo: 'panel', cuerpo: { nombre: 'Beto Dos', numero: '0992222222', nota: 'oficina' },
  });
  assert.equal(c1.estado, 200);
  assert.equal(c1.datos.numero, '593992222222');
  assert.equal(c1.datos.origen, 'manual');

  const c2 = await pedir('POST', '/api/contactos', {
    tipo: 'panel', cuerpo: { nombre: 'Ana Uno', numero: '0991111111', nota: '=FORMULA()' },
  });
  assert.equal(c2.estado, 200);

  const listado = await pedir('GET', '/api/contactos?limite=1&desde=0', { tipo: 'panel' });
  assert.equal(listado.estado, 200);
  assert.equal(listado.datos.total, 2);
  assert.equal(listado.datos.desde, 0);
  assert.deepEqual(listado.datos.contactos.map(x => x.nombre), ['Ana Uno']);

  // Con q mantiene array por compatibilidad.
  // El agente con q busca como antes; un limite pedido por él no amplía los 20.
  assert.equal((await pedir('GET', '/api/contactos?q=5939&limite=1000')).datos.length <= 20, true);
  const busqueda = await pedir('GET', '/api/contactos?q=beto');
  assert.equal(busqueda.estado, 200);
  assert.ok(Array.isArray(busqueda.datos));
  assert.equal(busqueda.datos[0].nombre, 'Beto Dos');

  const res = await pedir('GET', '/api/contactos/resumen');
  assert.deepEqual(res.datos, { total: 2, porOrigen: { manual: 2 } });

  // Editar existente y 404 inexistente.
  const edit = await pedir('PUT', '/api/contactos/593992222222', {
    tipo: 'panel', cuerpo: { nombre: 'Beto Editado', nota: 'actualizado' },
  });
  assert.equal(edit.estado, 200);
  assert.equal(edit.datos.nombre, 'Beto Editado');
  assert.equal(edit.datos.nota, 'actualizado');

  const falta = await pedir('PUT', '/api/contactos/593990009999', {
    tipo: 'panel', cuerpo: { nombre: 'Nadie', nota: '' },
  });
  assert.equal(falta.estado, 404);
  assert.match(falta.datos.error, /^contacto_no_existe/);

  // Exportar vCard y CSV.
  const vcf = await pedir('GET', '/api/contactos/exportar?formato=vcf', { tipo: 'panel' });
  assert.equal(vcf.estado, 200);
  assert.equal(vcf.cabeceras.get('content-type'), 'text/vcard; charset=utf-8');
  assert.equal(vcf.cabeceras.get('content-disposition'), 'attachment; filename="btochasqui-contactos.vcf"');
  assert.ok(vcf.texto.includes('FN:Beto Editado\r\n'));

  const csv = await pedir('GET', '/api/contactos/exportar?formato=csv', { tipo: 'panel' });
  assert.equal(csv.estado, 200);
  assert.equal(csv.cabeceras.get('content-type'), 'text/csv; charset=utf-8');
  assert.equal(csv.cabeceras.get('content-disposition'), 'attachment; filename="btochasqui-contactos.csv"');
  // fetch().text() quita el BOM al decodificar: se miran los bytes.
  assert.deepEqual([...csv.bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.ok(csv.texto.includes("'=FORMULA()"));

  const malo = await pedir('GET', '/api/contactos/exportar?formato=xml', { tipo: 'panel' });
  assert.equal(malo.estado, 400);
});

test('005: API grupos (apagado 403, desconocido 400, encendido humano directo / agente pendiente, /api/chats enviable)', async t => {
  const { rutas, pedir } = await abrir(t);
  const grupo = '120363000000000123@g.us';
  const desconocido = '120363000000000999@g.us';
  fs.writeFileSync(rutas.grupos, JSON.stringify({ [grupo]: 'Proyecto' }));
  fs.writeFileSync(rutas.mensajes, JSON.stringify({
    _id: 'g1', ts: '2026-11-29T12:00:00.000Z', chat: grupo, from: '593990000001',
    fromMe: false, type: 'conversation', text: 'hola', chatNombre: 'Proyecto',
  }) + '\n');

  // Apagado por defecto.
  assert.equal((await pedir('GET', '/api/chats')).datos[0].enviable, false);
  assert.equal((await pedir('POST', '/api/enviar', { cuerpo: { to: grupo, text: 'x' } })).estado, 403);
  assert.equal((await pedir('POST', '/api/chat/enviar', { tipo: 'panel', cuerpo: { to: grupo, text: 'x' } })).estado, 403);

  // Encender grupos + aprobación automática.
  const cfg = await pedir('PUT', '/api/config', {
    tipo: 'panel', cuerpo: { grupos: { permitirEnvio: true }, aprobacion: 'automatica' },
  });
  assert.equal(cfg.estado, 200);
  assert.equal(cfg.datos.grupos.permitirEnvio, true);
  assert.equal((await pedir('GET', '/api/chats')).datos[0].enviable, true);

  // Desconocido → 400.
  const desc = await pedir('POST', '/api/enviar', { cuerpo: { to: desconocido, text: 'x' } });
  assert.equal(desc.estado, 400);
  assert.equal(desc.datos.error, 'grupo_desconocido');

  // Agente → siempre pendiente incluso con aprobación automática.
  const ag = await pedir('POST', '/api/enviar', { cuerpo: { to: grupo, text: 'agente al grupo' } });
  assert.equal(ag.estado, 200);
  assert.equal(ag.datos.estado, 'pendiente');
  // Un nombre puesto por el agente no puede disfrazar el grupo de persona.
  const disfraz = await pedir('POST', '/api/enviar', { cuerpo: { to: grupo, nombre: 'Ana Pérez', text: 'parece privado' } });
  assert.equal(disfraz.datos.estado, 'pendiente');
  const pendiente = JSON.parse(fs.readFileSync(path.join(rutas.bandeja.pendientes, `${disfraz.datos.id}.json`), 'utf8'));
  assert.equal(pendiente.nombre, 'Proyecto');

  // Humano (chat/enviar JSON y binario) → directo en cola según envioDirecto.
  const hum = await pedir('POST', '/api/chat/enviar', { tipo: 'panel', cuerpo: { to: grupo, text: 'humano al grupo' } });
  assert.equal(hum.estado, 200);
  assert.equal(hum.datos.estado, 'en_cola');

  const binResp = await pedir('POST', `/api/chat/enviar?to=${encodeURIComponent(grupo)}&tipo=archivo&nombre=doc.txt`, {
    tipo: 'panel',
    cabeceras: { 'Content-Type': 'application/octet-stream' },
    cuerpo: 'contenido',
  });
  assert.equal(binResp.estado, 200);
  assert.equal(binResp.datos.estado, 'en_cola');

  // /api/chat/envios soporta jid de grupo.
  const envios = await pedir('GET', `/api/chat/envios?to=${encodeURIComponent(grupo)}`, { tipo: 'panel' });
  assert.equal(envios.estado, 200);
  assert.equal(envios.datos.length, 4); // 2 del agente (pendientes) + 2 del panel
});

test('005: API pausar, reanudar y desvincular llaman al servicio y responden 503 sin servicio', async t => {
  const sin = await abrir(t);
  for (const camino of ['/api/conexion/pausar', '/api/conexion/reanudar', '/api/desvincular']) {
    const r = await sin.pedir('POST', camino, { tipo: 'panel', cuerpo: {} });
    assert.equal(r.estado, 503, camino);
    assert.deepEqual(r.datos, { error: 'servicio_no_disponible' });
  }

  const llamadas = [];
  const con = await abrir(t, {
    servicio: {
      vincularDeNuevo: async () => { llamadas.push('vincular'); },
      pausar: async () => { llamadas.push('pausar'); },
      reanudar: async () => { llamadas.push('reanudar'); },
      desvincular: async () => { llamadas.push('desvincular'); },
    },
  });
  assert.equal((await con.pedir('POST', '/api/conexion/pausar', { tipo: 'panel', cuerpo: {} })).estado, 200);
  assert.equal((await con.pedir('POST', '/api/conexion/reanudar', { tipo: 'panel', cuerpo: {} })).estado, 200);
  assert.equal((await con.pedir('POST', '/api/desvincular', { tipo: 'panel', cuerpo: {} })).estado, 200);
  assert.deepEqual(llamadas, ['pausar', 'reanudar', 'desvincular']);
});

// ---- 006: Baileys y novedades (solo panel) -------------------------------------
// Un servicio de mentira con los métodos de la 006: anota las llamadas y responde o falla
// según se le indique. No hay red: la API solo traduce lo que el servicio devuelve.
function servicioBaileys({ alBuscar, alActualizar, alRevertir, estado } = {}) {
  const llamadas = [];
  return {
    llamadas,
    servicio: {
      vincularDeNuevo: async () => {}, pausar: async () => {}, reanudar: async () => {}, desvincular: async () => {},
      buscarActualizacion: async () => { llamadas.push(['buscar']); return alBuscar ? alBuscar() : { disponible: null }; },
      actualizarBaileys: async (version, oferta) => { llamadas.push(['actualizar', version, oferta]); return alActualizar ? alActualizar(version, oferta) : { version }; },
      revertirBaileys: async () => { llamadas.push(['revertir']); return alRevertir ? alRevertir() : undefined; },
      estadoBaileys: () => estado ?? {
        actual: '7.0.0-rc14', origen: 'fabrica', anterior: null, prueba: null,
        config: { versionWa: 'auto', actualizarBaileys: 'preguntar' }, actualizacionBaileys: null,
      },
    },
  };
}
const RUTAS_006 = [
  ['GET', '/api/baileys'], ['POST', '/api/baileys/buscar', {}], ['POST', '/api/baileys/actualizar', { version: '7.0.0-rc99' }],
  ['POST', '/api/baileys/revertir', {}], ['GET', '/api/novedades'],
];

test('006 API: las rutas de Baileys y de novedades son solo del panel; con el token de agente, 403', async t => {
  const { pedir } = await abrir(t, { servicio: servicioBaileys().servicio });
  for (const [metodo, camino, cuerpo] of RUTAS_006) {
    const r = await pedir(metodo, camino, { tipo: 'agente', cuerpo });
    assert.equal(r.estado, 403, `${metodo} ${camino}`);
    assert.deepEqual(r.datos, { error: 'requiere_token_panel' });
  }
  // Sin token, 401: tampoco se revela que existen.
  for (const [metodo, camino, cuerpo] of RUTAS_006) {
    assert.equal((await pedir(metodo, camino, { tipo: null, cuerpo })).estado, 401, `${metodo} ${camino}`);
  }
});

test('006 API: GET /api/baileys devuelve lo que sabe el servicio, y 503 sin servicio', async t => {
  const estado = {
    actual: '7.0.0-rc99', origen: 'actualizada', anterior: { version: null, origen: 'fabrica' },
    prueba: { version: '7.0.0-rc99', desde: '2026-11-30T12:00:00.000Z' },
    config: { versionWa: 'auto', actualizarBaileys: 'preguntar' },
    actualizacionBaileys: { fase: 'conectando', version: '7.0.0-rc99', error: null },
  };
  const con = await abrir(t, { servicio: servicioBaileys({ estado }).servicio });
  const r = await con.pedir('GET', '/api/baileys', { tipo: 'panel' });
  assert.deepEqual([r.estado, r.datos], [200, estado]);
  const sin = await abrir(t);
  const s = await sin.pedir('GET', '/api/baileys', { tipo: 'panel' });
  assert.deepEqual([s.estado, s.datos], [503, { error: 'servicio_no_disponible' }]);
});

test('006 API: POST /api/baileys/buscar devuelve la disponible, o el error claro: manifiesto inválido 502 y sin red 503', async t => {
  const casos = [
    [async () => ({ disponible: { version: '7.0.0-rc99', notas: 'probada' } }), 200, { disponible: { version: '7.0.0-rc99', notas: 'probada' } }],
    [async () => ({ disponible: null }), 200, { disponible: null }],
    [async () => { throw new Error('manifiesto_invalido: firma'); }, 502, { error: 'manifiesto_invalido: firma' }],
    [async () => { throw new Error('manifiesto_no_disponible'); }, 503, { error: 'manifiesto_no_disponible' }],
  ];
  for (const [alBuscar, estado, datos] of casos) {
    const f = servicioBaileys({ alBuscar });
    const { pedir } = await abrir(t, { servicio: f.servicio });
    const r = await pedir('POST', '/api/baileys/buscar', { tipo: 'panel', cuerpo: {} });
    assert.deepEqual([r.estado, r.datos, f.llamadas], [estado, datos, [['buscar']]], JSON.stringify(datos));
  }
});

test('006 API: POST /api/baileys/actualizar exige {version, oferta}, responde 202 y arranca en segundo plano; desactivada 403, en curso 409, versión mala 400', async t => {
  const f = servicioBaileys();
  const { pedir } = await abrir(t, { servicio: f.servicio });
  const r = await pedir('POST', '/api/baileys/actualizar', { tipo: 'panel', cuerpo: { version: '7.0.0-rc99', oferta: 'a'.repeat(64) } });
  assert.deepEqual([r.estado, r.datos, f.llamadas], [202, { estado: 'actualizando' }, [['actualizar', '7.0.0-rc99', 'a'.repeat(64)]]], 'la oferta viaja al servicio tal cual');
  // Sin oferta, o sin la forma de 64 hex: 400 antes de llegar al servicio.
  for (const oferta of [undefined, '', 'abc', 'A'.repeat(64), 'a'.repeat(63)]) {
    const q = await pedir('POST', '/api/baileys/actualizar', { tipo: 'panel', cuerpo: { version: '7.0.0-rc99', ...(oferta === undefined ? {} : { oferta }) } });
    assert.deepEqual([q.estado, q.datos], [400, { error: 'oferta_invalida' }], `oferta ${String(oferta)}`);
  }
  assert.equal(f.llamadas.length, 1, 'ninguna de esas llegó al servicio');
  for (const [error, estado] of [['actualizacion_desactivada', 403], ['actualizacion_en_curso', 409], ['actualizacion_requiere_conexion', 409], ['version_invalida', 400]]) {
    const g = servicioBaileys({ alActualizar: async () => { throw new Error(error); } });
    const { pedir: pedirG } = await abrir(t, { servicio: g.servicio });
    const q = await pedirG('POST', '/api/baileys/actualizar', { tipo: 'panel', cuerpo: { version: 'no-es-una-versión', oferta: 'a'.repeat(64) } });
    assert.deepEqual([q.estado, q.datos], [estado, { error }], error);
  }
});

test('006 API: POST /api/baileys/revertir vuelve a la anterior, o explica por qué no puede (409)', async t => {
  const f = servicioBaileys();
  const { pedir } = await abrir(t, { servicio: f.servicio });
  const r = await pedir('POST', '/api/baileys/revertir', { tipo: 'panel', cuerpo: {} });
  assert.deepEqual([r.estado, r.datos.ok, f.llamadas], [200, true, [['revertir']]]);
  for (const error of ['no_hay_anterior', 'actualizacion_en_curso', 'actualizacion_requiere_conexion']) {
    const g = servicioBaileys({ alRevertir: async () => { throw new Error(error); } });
    const { pedir: pedirG } = await abrir(t, { servicio: g.servicio });
    const q = await pedirG('POST', '/api/baileys/revertir', { tipo: 'panel', cuerpo: {} });
    assert.deepEqual([q.estado, q.datos], [409, { error }], error);
  }
});

// Respuesta HTTP de mentira para el fetch inyectado de novedades: el cuerpo como lo da fetch
// (un flujo asíncrono de trozos) y, además, ya leído.
const respuestaJson = (status, cuerpo) => {
  const bytes = Buffer.from(JSON.stringify(cuerpo));
  const trozos = () => ({ async *[Symbol.asyncIterator]() { yield bytes; } });
  return {
    ok: status >= 200 && status < 300, status, body: trozos(),
    text: async () => { const leidos = []; for await (const t of trozos()) leidos.push(t); return Buffer.concat(leidos).toString('utf8'); },
  };
};
const RELEASE = 'https://github.com/btoaldas/BtoChasqui/releases/tag/v99.0.0';

test('006 API: GET /api/novedades apagado responde {avisar:false} sin salir a la red', async t => {
  let peticiones = 0;
  const con = await abrir(t, { opcionesNovedades: { fetch: async () => { peticiones++; return respuestaJson(200, { tag_name: 'v99.0.0', html_url: RELEASE }); } } });
  const r = await con.pedir('GET', '/api/novedades', { tipo: 'panel' });
  assert.deepEqual([r.estado, r.datos, peticiones], [200, { avisar: false }, 0], 'apagado por defecto: no se le pregunta a GitHub');
  // Se enciende, se consulta, y al apagar vuelve a no salir ni a servir lo cacheado.
  d.guardarConfig({ actualizaciones: { avisar: true } }, con.home);
  await con.pedir('GET', '/api/novedades', { tipo: 'panel' });
  assert.equal(peticiones, 1);
  d.guardarConfig({ actualizaciones: { avisar: false } }, con.home);
  assert.deepEqual((await con.pedir('GET', '/api/novedades', { tipo: 'panel' })).datos, { avisar: false });
  assert.equal(peticiones, 1);
});

test('006 API: GET /api/novedades consulta la última release, la cachea 6 h y avisa solo si es más nueva', async t => {
  let tag = 'v99.0.0'; let peticiones = 0;
  const con = await abrir(t, {
    opcionesNovedades: { cacheMs: 80, fetch: async (url, opciones) => { peticiones++; assert.match(url, /^https:\/\/api\.github\.com\/repos\//); assert.ok(opciones.signal, 'con plazo'); return respuestaJson(200, { tag_name: tag, html_url: RELEASE.replace('v99.0.0', tag) }); } },
  });
  d.guardarConfig({ actualizaciones: { avisar: true } }, con.home);
  const r = await con.pedir('GET', '/api/novedades', { tipo: 'panel' });
  assert.deepEqual([r.estado, r.datos], [200, { actual: d.VERSION, ultima: '99.0.0', url: RELEASE, hayNueva: true }]);
  // Dentro del plazo de la caché no vuelve a pedir; al vencer, sí.
  await con.pedir('GET', '/api/novedades', { tipo: 'panel' });
  assert.equal(peticiones, 1, 'caché en memoria');
  await new Promise(ok => setTimeout(ok, 120));
  tag = `v${d.VERSION}`;
  const misma = await con.pedir('GET', '/api/novedades', { tipo: 'panel' });
  assert.deepEqual([peticiones, misma.datos.ultima, misma.datos.hayNueva, misma.datos.url], [2, d.VERSION, false, `https://github.com/btoaldas/BtoChasqui/releases/tag/v${d.VERSION}`]);
});

test('006 API: GET /api/novedades: una respuesta sin versión utilizable, o GitHub que no responde → 502 sin repetir en cada petición', async t => {
  let respuesta = respuestaJson(200, { tag_name: 'v99.0.0', html_url: RELEASE });
  let peticiones = 0;
  const con = await abrir(t, {
    opcionesNovedades: { reintentoMs: 400, fetch: async () => { peticiones++; if (respuesta instanceof Error) throw respuesta; return respuesta; } },
  });
  d.guardarConfig({ actualizaciones: { avisar: true } }, con.home);
  const pedir = () => con.pedir('GET', '/api/novedades', { tipo: 'panel' });
  for (const mala of [
    respuestaJson(200, { tag_name: 'sin-versión', html_url: RELEASE }),
    respuestaJson(200, { html_url: RELEASE }),
    respuestaJson(403, { message: 'rate limit' }),
    new Error('sin red'),
  ]) {
    respuesta = mala;
    const r = await pedir();
    assert.deepEqual([r.estado, r.datos], [502, { error: 'novedades_no_disponibles' }]);
    // Un fallo se recuerda un rato: no se le vuelve a pedir a GitHub en la petición siguiente.
    const antes = peticiones;
    assert.equal(((await pedir()).estado), 502);
    assert.equal(peticiones, antes, 'no reintenta en cada petición');
    await new Promise(ok => setTimeout(ok, 450));
  }
});

test('006 API: GET /api/novedades no sigue redirecciones, corta el cuerpo al pasar 1 MB y construye el enlace solo con la etiqueta', async t => {
  // 1) Redirección: con el fetch de verdad, un 302 es un fallo y no se pide la dirección del salto.
  const saltos = [];
  const serv = http.createServer((req, res) => {
    saltos.push(req.url);
    if (req.url === '/latest') { res.writeHead(302, { Location: '/real' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ tag_name: 'v99.0.0', html_url: RELEASE }));
  });
  await new Promise(ok => serv.listen(0, '127.0.0.1', ok));
  t.after(() => new Promise(ok => { serv.closeAllConnections(); serv.close(ok); }));
  const redir = await abrir(t, { opcionesNovedades: { url: `http://127.0.0.1:${serv.address().port}/latest` } });
  d.guardarConfig({ actualizaciones: { avisar: true } }, redir.home);
  assert.deepEqual([(await redir.pedir('GET', '/api/novedades', { tipo: 'panel' })).estado, saltos], [502, ['/latest']], 'el 302 no se sigue');

  // 2) Cuerpo: seis trozos de 600 KB; con el segundo ya pasa de 1 MB y ahí se corta.
  let respuesta; let leidos = 0;
  const grande = () => {
    const trozos = { async *[Symbol.asyncIterator]() { for (let i = 0; i < 6; i++) { leidos++; yield Buffer.alloc(600 * 1024, 32); } } };
    return {
      ok: true, status: 200, body: trozos,
      text: async () => { const t = []; for await (const x of trozos) t.push(x); return Buffer.concat(t).toString('utf8'); },
    };
  };
  respuesta = grande();
  const corta = await abrir(t, { opcionesNovedades: { reintentoMs: 400, fetch: async () => respuesta } });
  d.guardarConfig({ actualizaciones: { avisar: true } }, corta.home);
  assert.equal((await corta.pedir('GET', '/api/novedades', { tipo: 'panel' })).estado, 502);
  assert.ok(leidos >= 1 && leidos <= 2, `leyó ${leidos} trozos de 600 KB: corta al pasar el MB y no lee el cuerpo entero`);

  // 3) Etiqueta: solo vN.N.N, y el enlace sale de la etiqueta, nunca de html_url.
  for (const [cuerpo, estado, url] of [
    [{ tag_name: 'v99.0.0', html_url: 'https://github.com/btoaldas/BtoChasqui/../../otro/repo' }, 200, RELEASE],
    [{ tag_name: 'v99.0.0', html_url: 'https://evil.example/falso-release' }, 200, RELEASE],
    [{ tag_name: 'v99.0.0-falso', html_url: RELEASE }, 502, null],
    [{ tag_name: 'v99.0.0/../../otro', html_url: RELEASE }, 502, null],
    [{ tag_name: '99.0.0', html_url: RELEASE }, 502, null],
    [{ tag_name: 'v99.0.0extra', html_url: RELEASE }, 502, null],
  ]) {
    respuesta = respuestaJson(200, cuerpo);
    const c = await abrir(t, { opcionesNovedades: { fetch: async () => respuesta } });
    d.guardarConfig({ actualizaciones: { avisar: true } }, c.home);
    const r = await c.pedir('GET', '/api/novedades', { tipo: 'panel' });
    assert.equal(r.estado, estado, JSON.stringify(cuerpo));
    if (url) assert.equal(r.datos.url, url, JSON.stringify(cuerpo));
  }
});
