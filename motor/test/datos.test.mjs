import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as d from '../src/datos.mjs';

const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-datos-'));

test('T6: Codex y DeepSeek se eligen sin encender; Hermes y Antigravity siguen rechazados', () => {
  const h = tmpHome(); d.prepararHome(h);
  for (const ia of ['codex', 'deepseek', 'claude-code']) {
    d.guardarConfig({ asistente: { ia } }, h);
    assert.equal(d.leerConfig(h).asistente.ia, ia);
    assert.equal(d.leerConfig(h).asistente.activo, false);
  }
  for (const ia of ['hermes', 'antigravity']) {
    assert.throws(() => d.guardarConfig({ asistente: { ia } }, h), /config_invalida: asistente.ia/);
  }
  d.guardarConfig({ asistente: { ia: 'deepseek', modelo: 'deepseek/deepseek-flash' } }, h);
  for (const modelo of ['sin-proveedor', '/modelo', 'proveedor/', 'uno/dos/tres', 'uno/--opcion']) {
    assert.throws(() => d.guardarConfig({ asistente: { modelo } }, h), /config_invalida: asistente.modelo/);
  }
  d.guardarConfig({ asistente: { modelo: '' } }, h);
  assert.equal(d.leerConfig(h).asistente.modelo, '');
});

test('007: asistente apagado, fusión anidada, validación estricta y pendientes forzados', () => {
  const h = tmpHome(); const r = d.prepararHome(h);
  const a = d.leerConfig(h).asistente;
  assert.equal(a.activo, false);
  assert.equal(a.quien, 'contactos');
  assert.deepEqual(a.acuse, { activo: false, texto: '' });
  assert.equal(a.conversacionesHora, 12);
  assert.equal(a.turnosHora, 30);
  assert.deepEqual([a.vista, a.siFalta, a.abrir, a.avisar], ['app', 'terminal', 'sin_teclear', true]);
  assert.ok(fs.statSync(r.asistente).isDirectory());
  if (process.platform !== 'win32') assert.equal(fs.statSync(r.asistente).mode & 0o777, 0o700);
  d.guardarConfig({ asistente: { nombre: 'Cláudia', acuse: { texto: 'Recibido' } } }, h);
  d.guardarConfig({ asistente: { acuse: { activo: true } } }, h);
  assert.deepEqual(d.leerConfig(h).asistente.acuse, { activo: true, texto: 'Recibido' });
  for (const cambio of [null, [], { activo: 'si' }, { nombre: 'ab' }, { nombre: 'dos palabras' },
    { nombre: 'a'.repeat(21) }, { ia: 'inexistente' }, { modelo: '--tools=Write' }, { modelo: 'x;z' },
    { quien: 'nadie' }, { lista: ['+593990000001'] }, { lista: Array(201).fill('593990000001') },
    { grupos: 1 }, { turnosHora: 0 }, { conversacionesHora: 201 }, { acuse: { texto: '' } },
    { acuse: { texto: 'x'.repeat(501) } }, { acuse: { otra: true } }, { otra: true },
    { vista: 'otra' }, { siFalta: 'app' }, { abrir: 'a_veces' }, { avisar: 1 }]) {
    assert.throws(() => d.guardarConfig({ asistente: cambio }, h), /config_invalida/, JSON.stringify(cambio));
  }
  d.guardarConfig({ aprobacion: 'automatica' }, h);
  const trabajo = d.crearTrabajo({ to: '593990000001', text: 'Borrador' }, { home: h, forzarPendiente: true });
  assert.equal(trabajo.estado, 'pendiente');
  assert.equal(d.listarBandeja(h).salida.length, 0);
});

test('prepararHome crea carpetas, tokens 600 y es idempotente', () => {
  const h = tmpHome();
  const r = d.prepararHome(h);
  for (const c of Object.values(r.bandeja)) assert.ok(fs.statSync(c).isDirectory());
  const a1 = d.leerToken('agente', h), p1 = d.leerToken('panel', h);
  assert.match(a1, /^[0-9a-f]{64}$/);
  assert.notEqual(a1, p1);
  if (process.platform !== 'win32') assert.equal(fs.statSync(r.credenciales.agente).mode & 0o777, 0o600);
  d.prepararHome(h);
  assert.equal(d.leerToken('agente', h), a1, 'no regenera tokens');
});

test('config: valores por defecto, cambios válidos y rechazo de claves o valores malos', () => {
  const h = tmpHome(); d.prepararHome(h);
  assert.equal(d.leerConfig(h).aprobacion, 'manual');
  d.guardarConfig({ aprobacion: 'automatica', transcripcion: { activa: true } }, h);
  const c = d.leerConfig(h);
  assert.equal(c.aprobacion, 'automatica');
  assert.equal(c.transcripcion.activa, true);
  assert.equal(c.transcripcion.comando, '');
  assert.throws(() => d.guardarConfig({ puerto: 80 }, h), /puerto/);
  assert.throws(() => d.guardarConfig({ otra: 1 }, h), /clave otra/);
});

test('crearTrabajo: manual va a pendientes, automática a salida, y valida', () => {
  const h = tmpHome(); d.prepararHome(h);
  const r = d.rutas(h);
  const t = d.crearTrabajo({ to: '+593 99 123 4567', text: 'hola' }, { origen: 'mcp', home: h });
  assert.equal(t.estado, 'pendiente');
  assert.equal(t.trabajo.to, '593991234567');
  assert.ok(fs.existsSync(path.join(r.bandeja.pendientes, `${t.id}.json`)));
  assert.equal(fs.readdirSync(r.bandeja.salida).length, 0);
  d.guardarConfig({ aprobacion: 'automatica' }, h);
  assert.equal(d.crearTrabajo({ to: '593991234567', text: 'x' }, { home: h }).estado, 'en_cola');
  const adj = path.join(tmpHome(), 'a.pdf'); fs.writeFileSync(adj, 'x');
  assert.equal(d.crearTrabajo({ to: '593991234567', media: adj }, { home: h }).estado, 'pendiente', 'adjunto siempre espera aprobación');
  assert.equal(d.crearTrabajo({ to: '593991234567', audio: adj }, { home: h }).estado, 'pendiente', 'voz siempre espera aprobación');
  assert.throws(() => d.crearTrabajo({ to: '12', text: 'x' }, { home: h }), /to/);
  assert.throws(() => d.crearTrabajo({ to: '593991234567' }, { home: h }), /sin contenido/);
  assert.throws(() => d.crearTrabajo({ to: '593991234567', media: 'relativo.pdf' }, { home: h }), /absoluta/);
  assert.throws(() => d.crearTrabajo({ to: '593991234567', media: path.join(h, 'no.pdf') }, { home: h }), /no existe/);
});

test('adjuntos: nada de la carpeta de datos salvo media/, ni por enlace simbólico', () => {
  const h = tmpHome(); const r = d.prepararHome(h);
  const fuera = path.join(tmpHome(), 'doc.pdf'); fs.writeFileSync(fuera, 'x');
  const recibido = path.join(r.media, 'foto.jpg'); fs.writeFileSync(recibido, 'x');
  assert.equal(d.crearTrabajo({ to: '593991234567', media: fuera }, { home: h }).estado, 'pendiente');
  assert.equal(d.crearTrabajo({ to: '593991234567', media: recibido }, { home: h }).estado, 'pendiente');
  assert.throws(() => d.crearTrabajo({ to: '593991234567', media: r.credenciales.panel }, { home: h }), /media\//);
  assert.throws(() => d.crearTrabajo({ to: '593991234567', audio: r.config }, { home: h }), /media\//);
  const otraGrafia = r.credenciales.panel.replace('btochasqui-datos-', 'BTOCHASQUI-DATOS-');
  if (fs.existsSync(otraGrafia)) {
    assert.throws(() => d.crearTrabajo({ to: '593991234567', media: otraGrafia }, { home: h }), /media\//, 'disco sin mayúsculas');
  }
  const enlace = path.join(path.dirname(fuera), 'enlace.pdf');
  fs.symlinkSync(r.credenciales.agente, enlace);
  assert.throws(() => d.crearTrabajo({ to: '593991234567', media: enlace }, { home: h }), /media\//);
});

test('el adjunto se copia al crear el trabajo: lo aprobado es lo que sale', () => {
  const h = tmpHome(); const r = d.prepararHome(h);
  const original = path.join(tmpHome(), 'Informe Final.PDF'); fs.writeFileSync(original, 'version aprobada');
  const { trabajo } = d.crearTrabajo({ to: '593991234567', media: original, text: 'pie' }, { home: h });
  assert.equal(path.dirname(trabajo.media), r.adjuntos);
  assert.equal(path.basename(trabajo.media), `${trabajo.id}.pdf`);
  assert.equal(trabajo.fileName, 'Informe Final.PDF');
  assert.equal(trabajo.archivoOriginal, fs.realpathSync.native(original));
  fs.writeFileSync(original, 'cambiado despues');
  assert.equal(fs.readFileSync(trabajo.media, 'utf8'), 'version aprobada');
  if (process.platform !== 'win32') assert.equal(fs.statSync(trabajo.media).mode & 0o777, 0o600);
  assert.equal(d.validarTrabajo(trabajo, h, { idTrabajo: trabajo.id }).media, fs.realpathSync.native(trabajo.media), 'el servicio acepta su propia copia');
  assert.throws(() => d.validarTrabajo(trabajo, h), /media\//, 'sin id no se acepta la copia');
  const otro = d.crearTrabajo({ to: '593991234567', text: 'x' }, { home: h }).id;
  assert.throws(() => d.validarTrabajo(trabajo, h, { idTrabajo: otro }), /media\//, 'la copia de otro trabajo no vale');
  assert.throws(() => d.crearTrabajo({ to: '593991234567', media: trabajo.media }, { home: h }), /media\//, 'un trabajo nuevo no reutiliza copias');
});

test('moverTrabajo aprueba y rechaza ids con rutas', () => {
  const h = tmpHome(); d.prepararHome(h);
  const { id } = d.crearTrabajo({ to: '593991234567', text: 'hola' }, { home: h });
  d.moverTrabajo(id, 'pendientes', 'salida', h);
  assert.equal(d.listarBandeja(h).salida[0].id, id);
  assert.throws(() => d.moverTrabajo(id, 'pendientes', 'salida', h), /no_existe/);
  assert.throws(() => d.moverTrabajo('../../etc/passwd', 'pendientes', 'salida', h), /id_invalido/);
  assert.throws(() => d.moverTrabajo(id, 'salida', '../x', h), /carpeta_invalida/);
});

test('leerMensajes lee desde el final, filtra sin tildes y cruza bloques', () => {
  const h = tmpHome(); d.prepararHome(h);
  const lineas = [];
  for (let i = 0; i < 3000; i++) {
    lineas.push(JSON.stringify({ _id: `m${i}`, ts: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
      chat: i % 2 ? 'a@s.whatsapp.net' : 'b@g.us', from: '593990000000', pushName: i % 3 ? 'José' : 'Ana',
      fromMe: false, type: i === 2999 ? 'protocolMessage' : 'conversation', text: `mensaje número ${i} canción` }));
  }
  fs.writeFileSync(d.rutas(h).mensajes, lineas.join('\n') + '\n');
  const ult = d.leerMensajes({ limite: 3 }, h);
  assert.deepEqual(ult.map(m => m._id), ['m2996', 'm2997', 'm2998'], 'orden cronológico y sin protocolMessage');
  assert.ok(d.leerMensajes({ chat: 'b@g.us', limite: 500 }, h).every(m => m.chat === 'b@g.us'));
  assert.ok(d.leerMensajes({ de: 'jose', limite: 10 }, h).every(m => m.pushName === 'José'));
  assert.equal(d.leerMensajes({ q: 'CANCION', limite: 9999 }, h).length, 500, 'tope 500');
  assert.equal(d.leerMensajes({ desde: new Date(Date.UTC(2026, 0, 1, 0, 49, 50)).toISOString(), limite: 500 }, h).length, 9);
});

test('candado: uno por carpeta; un pid muerto no bloquea', () => {
  const h = tmpHome(); d.prepararHome(h);
  const r = d.rutas(h);
  fs.writeFileSync(r.lock, JSON.stringify({ pid: process.ppid, ts: new Date().toISOString() }));
  assert.equal(d.servicioVivo(h), true);
  assert.throws(() => d.tomarCandado(h), /servicio_ya_activo/);
  fs.writeFileSync(r.lock, JSON.stringify({ pid: 999999, ts: new Date().toISOString() }));
  assert.equal(d.servicioVivo(h), false);
  d.tomarCandado(h);
  assert.equal(JSON.parse(fs.readFileSync(r.lock, 'utf8')).pid, process.pid);
  d.liberarCandado(h);
  assert.equal(fs.existsSync(r.lock), false);
});

test('estado: sano solo conectado y con latido reciente', () => {
  const h = tmpHome(); d.prepararHome(h);
  assert.equal(d.leerEstado(h).sano, false);
  d.escribirEstado({ estado: 'conectado' }, h);
  assert.equal(d.leerEstado(h).sano, true);
  const e = JSON.parse(fs.readFileSync(d.rutas(h).estado, 'utf8'));
  e.ts = new Date(Date.now() - 120000).toISOString();
  fs.writeFileSync(d.rutas(h).estado, JSON.stringify(e));
  assert.equal(d.leerEstado(h).sano, false);
});

test('cupos: tamaño máximo de adjunto y número de pendientes, antes de copiar', () => {
  const h = tmpHome(); const r = d.prepararHome(h);
  d.guardarConfig({ maxAdjuntoMB: 1, maxPendientes: 2 }, h);
  const grande = path.join(tmpHome(), 'grande.bin'); fs.writeFileSync(grande, Buffer.alloc(1024 * 1024 + 1));
  assert.throws(() => d.crearTrabajo({ to: '593991234567', media: grande }, { home: h }), /adjunto_demasiado_grande/);
  assert.equal(fs.readdirSync(r.adjuntos).filter(f => !f.endsWith('.json')).length, 0, 'no quedó copia');
  d.crearTrabajo({ to: '593991234567', text: 'uno' }, { home: h });
  d.crearTrabajo({ to: '593991234567', text: 'dos' }, { home: h });
  assert.throws(() => d.crearTrabajo({ to: '593991234567', text: 'tres' }, { home: h }), /demasiados_pendientes/);
  assert.throws(() => d.guardarConfig({ maxAdjuntoMB: 0 }, h), /maxAdjuntoMB/);
});

test('005: config.grupos.permitirEnvio es false por defecto, validado y controla envíos a grupos', () => {
  const h = tmpHome(); const r = d.prepararHome(h);
  const grupo = '120363000000000001@g.us';
  const desconocido = '120363999999999999@g.us';
  fs.writeFileSync(r.grupos, JSON.stringify({ [grupo]: 'Equipo' }));

  assert.deepEqual(d.leerConfig(h).grupos, { permitirEnvio: false });
  assert.throws(() => d.guardarConfig({ grupos: { permitirEnvio: 'si' } }, h), /config_invalida: grupos/);
  assert.throws(() => d.guardarConfig({ grupos: { otra: true } }, h), /config_invalida: grupos/);

  // Apagado: cualquier envío a grupo falla con envio_a_grupos_desactivado.
  assert.throws(() => d.crearTrabajo({ to: grupo, text: 'hola' }, { home: h }), /envio_a_grupos_desactivado/);
  assert.throws(() => d.crearTrabajoDesdeBytes({ to: grupo, text: 'hola' }, { home: h, humano: true }), /envio_a_grupos_desactivado/);

  // Encendido: desconocido → grupo_desconocido; conocido humano → salida; conocido agente → siempre pendientes.
  d.guardarConfig({ grupos: { permitirEnvio: true }, aprobacion: 'automatica' }, h);
  assert.throws(() => d.crearTrabajo({ to: desconocido, text: 'hola' }, { home: h }), /grupo_desconocido/);
  assert.throws(() => d.crearTrabajo({ to: 'abc@g.us', text: 'hola' }, { home: h }), /trabajo_invalido: to/);

  const agente = d.crearTrabajo({ to: grupo, text: 'propuesta' }, { origen: 'api', home: h });
  assert.equal(agente.estado, 'pendiente', 'agente a grupo siempre pendiente incluso con aprobación automática');
  assert.equal(agente.trabajo.to, grupo);
  assert.equal(agente.trabajo.nombre, 'Equipo');

  const humano = d.crearTrabajoDesdeBytes({ to: grupo, text: 'directo' }, { origen: 'panel-chat', home: h, humano: true });
  assert.equal(humano.estado, 'en_cola', 'humano a grupo sigue envioDirecto=true');
  assert.equal(humano.trabajo.to, grupo);

  d.guardarConfig({ chat: { envioDirecto: false } }, h);
  const humanoPend = d.crearTrabajoDesdeBytes({ to: grupo, text: 'espera' }, { origen: 'panel-chat', home: h, humano: true });
  assert.equal(humanoPend.estado, 'pendiente', 'humano a grupo sigue envioDirecto=false');
});

test('006: config.whatsapp y config.actualizaciones — por defecto, cambios válidos y rechazo de claves o valores malos', () => {
  const h = tmpHome(); d.prepararHome(h);
  assert.deepEqual(d.leerConfig(h).whatsapp, { versionWa: 'auto', actualizarBaileys: 'preguntar' });
  assert.deepEqual(d.leerConfig(h).actualizaciones, { avisar: false });
  assert.equal(d.rutas(h).baileysActiva, path.join(h, 'baileys-activa.json'));

  d.guardarConfig({ whatsapp: { versionWa: '2.3000.111' }, actualizaciones: { avisar: true } }, h);
  const c = d.leerConfig(h);
  assert.deepEqual(c.whatsapp, { versionWa: '2.3000.111', actualizarBaileys: 'preguntar' }, 'lo no cambiado se conserva');
  assert.deepEqual(c.actualizaciones, { avisar: true });
  d.guardarConfig({ whatsapp: { versionWa: 'auto', actualizarBaileys: 'nunca' } }, h);
  assert.deepEqual(d.leerConfig(h).whatsapp, { versionWa: 'auto', actualizarBaileys: 'nunca' });

  // versionWa solo admite 'auto' o una versión de tres números.
  for (const versionWa of ['2.3000', '2.3000.111.5', 'v2.3000.111', '2.3000.111 ', 2, null, '']) {
    assert.throws(() => d.guardarConfig({ whatsapp: { versionWa } }, h), /config_invalida: whatsapp/, String(versionWa));
  }
  assert.throws(() => d.guardarConfig({ whatsapp: { actualizarBaileys: 'si' } }, h), /config_invalida: whatsapp/);
  assert.throws(() => d.guardarConfig({ whatsapp: { otra: 1 } }, h), /config_invalida: whatsapp\.otra/);
  assert.throws(() => d.guardarConfig({ whatsapp: 'auto' }, h), /config_invalida: whatsapp$/);
  assert.throws(() => d.guardarConfig({ whatsapp: null }, h), /config_invalida: whatsapp$/);
  assert.throws(() => d.guardarConfig({ actualizaciones: { avisar: 'si' } }, h), /config_invalida: actualizaciones/);
  assert.throws(() => d.guardarConfig({ actualizaciones: { otra: true } }, h), /config_invalida: actualizaciones\.otra/);
  assert.throws(() => d.guardarConfig({ actualizaciones: true }, h), /config_invalida: actualizaciones$/);
  // tras los rechazos, la última config válida sigue intacta
  assert.deepEqual(d.leerConfig(h).whatsapp, { versionWa: 'auto', actualizarBaileys: 'nunca' });

  // Una config anterior a la 006, sin esas claves, se lee con los valores por defecto.
  const vieja = JSON.parse(fs.readFileSync(d.rutas(h).config, 'utf8'));
  delete vieja.whatsapp; delete vieja.actualizaciones;
  fs.writeFileSync(d.rutas(h).config, JSON.stringify(vieja));
  assert.deepEqual(d.leerConfig(h).whatsapp, { versionWa: 'auto', actualizarBaileys: 'preguntar' });
  assert.deepEqual(d.leerConfig(h).actualizaciones, { avisar: false });
  d.guardarConfig({ pais: 'EC' }, h); // y sigue pudiendo guardarse
  assert.equal(d.leerConfig(h).pais, 'EC');
});
