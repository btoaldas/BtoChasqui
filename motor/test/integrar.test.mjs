import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import {
  aplicar,
  arnesActual,
  detectarArneses,
  instruccionesIntegracion,
} from '../src/integrar.mjs';

const ejecutar = promisify(execFile);
const motor = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const binBtoChasqui = path.join(motor, 'bin', 'btochasqui.mjs');
const skillFuente = path.join(motor, 'skill', 'btochasqui', 'SKILL.md');

function temporal(nombre) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `btochasqui-${nombre}-`));
}

function entornoLimpio(extra = {}) {
  const env = { ...process.env };
  for (const nombre of Object.keys(env)) {
    if (nombre === 'CLAUDECODE' || nombre.startsWith('CODEX_')
      || nombre.startsWith('HERMES_') || nombre.startsWith('ZCODE_')) {
      delete env[nombre];
    }
  }
  return { ...env, ...extra };
}

function cliFalsa(dir, nombre) {
  fs.mkdirSync(dir, { recursive: true });
  const ruta = path.join(dir, nombre);
  fs.writeFileSync(ruta, `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
fs.appendFileSync(process.env.BTOCHASQUI_FAKE_LOG,
  JSON.stringify({ cli: path.basename(process.argv[1]), args }) + '\\n');
if (args[0] === 'mcp' && args[1] === 'get') {
  process.exit(process.env.BTOCHASQUI_FAKE_EXISTE === '1' ? 0 : 1);
}
if (args[0] === 'mcp' && args[1] === 'list') {
  if (process.env.BTOCHASQUI_FAKE_EXISTE === '1') process.stdout.write('otro\\nbtochasqui\\n');
  process.exit(0);
}
process.exit(0);
`, { mode: 0o755 });
  return ruta;
}

function escenarioCli(nombre, { existe = false } = {}) {
  const raiz = temporal(nombre);
  const homedir = path.join(raiz, 'usuario');
  const dirBin = path.join(raiz, 'bin');
  const log = path.join(raiz, 'llamadas.jsonl');
  fs.mkdirSync(homedir, { recursive: true });
  cliFalsa(dirBin, nombre);
  const env = entornoLimpio({
    HOME: homedir,
    USERPROFILE: homedir,
    PATH: `${dirBin}${path.delimiter}${process.env.PATH || ''}`,
    BTOCHASQUI_FAKE_LOG: log,
    BTOCHASQUI_FAKE_EXISTE: existe ? '1' : '0',
  });
  return { raiz, homedir, log, env };
}

function llamadas(log) {
  if (!fs.existsSync(log)) return [];
  return fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map(linea => JSON.parse(linea));
}

test('arnesActual reconoce las variables del proceso por precedencia', () => {
  assert.equal(arnesActual({ CLAUDECODE: '1', CODEX_HOME: '/x' }), 'claude-code');
  assert.equal(arnesActual({ CODEX_SESION: '' }), 'codex');
  assert.equal(arnesActual({ HERMES_PROFILE: 'p' }), 'hermes');
  assert.equal(arnesActual({ ZCODE_CONFIG: 'z' }), 'zcode');
  assert.equal(arnesActual({ CLAUDECODE: '0', PATH: '/bin' }), null);
});

test('detectarArneses combina PATH, carpetas conocidas y el genérico', () => {
  const raiz = temporal('detectar');
  const homedir = path.join(raiz, 'home');
  const dirBin = path.join(raiz, 'bin');
  fs.mkdirSync(path.join(homedir, '.codex'), { recursive: true });
  fs.mkdirSync(path.join(homedir, '.zcode', 'cli'), { recursive: true });
  fs.writeFileSync(path.join(homedir, '.zcode', 'cli', 'config.json'), '{}');
  cliFalsa(dirBin, 'claude');
  const env = entornoLimpio({ PATH: dirBin, BTOCHASQUI_FAKE_LOG: path.join(raiz, 'log') });

  const resultado = detectarArneses({ homedir, env });
  assert.deepEqual(resultado.map(item => [item.arnes, item.detectado]), [
    ['claude-code', true],
    ['codex', true],
    ['hermes', false],
    ['zcode', true],
    ['generico', true],
  ]);
  assert.match(resultado[0].motivo, /PATH/);
  assert.match(resultado[1].motivo, /\.codex/);
  assert.match(resultado[3].motivo, /config\.json/);
});

test('claude-code registra MCP con execFile y copia la skill', async () => {
  const escenario = escenarioCli('claude');
  const home = path.join(escenario.raiz, 'datos con espacio');
  const node = '/opt/Node con espacio/node';
  const bin = '/opt/BtoChasqui motor/bin/btochasqui.mjs';

  const resultado = await aplicar('claude-code', {
    node, bin, home, homedir: escenario.homedir, env: escenario.env,
  });

  assert.equal(resultado.mcp, 'registrado');
  assert.equal(resultado.skill, 'copiada');
  assert.deepEqual(llamadas(escenario.log).map(item => item.args), [
    ['mcp', 'get', 'btochasqui'],
    ['mcp', 'add', '--scope', 'user', 'btochasqui', '-e', `BTOCHASQUI_HOME=${home}`, '--', node, bin, 'mcp'],
  ]);
  assert.equal(
    fs.readFileSync(path.join(escenario.homedir, '.claude', 'skills', 'btochasqui', 'SKILL.md'), 'utf8'),
    fs.readFileSync(skillFuente, 'utf8'),
  );
});

test('codex respeta una MCP existente y omite BTOCHASQUI_HOME cuando es el predeterminado', async () => {
  const escenario = escenarioCli('codex', { existe: true });
  const home = path.join(escenario.homedir, '.btochasqui');
  const resultado = await aplicar('codex', {
    node: '/node', bin: '/btochasqui.mjs', home, homedir: escenario.homedir, env: escenario.env,
  });
  assert.equal(resultado.mcp, 'ya_estaba');
  assert.equal(resultado.skill, 'copiada');
  assert.deepEqual(llamadas(escenario.log).map(item => item.args), [['mcp', 'get', 'btochasqui']]);
});

test('hermes registra la MCP con command, env y args separados', async () => {
  const escenario = escenarioCli('hermes');
  const home = path.join(escenario.raiz, 'datos');
  const resultado = await aplicar('hermes', {
    node: '/node', bin: '/btochasqui.mjs', home, homedir: escenario.homedir, env: escenario.env,
  });
  assert.equal(resultado.mcp, 'registrado');
  assert.deepEqual(llamadas(escenario.log).map(item => item.args), [
    ['mcp', 'list'],
    ['mcp', 'add', 'btochasqui', '--command', '/node', '--env', `BTOCHASQUI_HOME=${home}`, '--args', '/btochasqui.mjs', 'mcp'],
  ]);
});

test('zcode respalda el JSON, conserva sus claves y añade la entrada de BtoChasqui', async () => {
  const raiz = temporal('zcode');
  const homedir = path.join(raiz, 'home');
  const dir = path.join(homedir, '.zcode', 'cli');
  const config = path.join(dir, 'config.json');
  const original = { tema: 'oscuro', mcp: { servers: { otro: { command: 'otro' } } } };
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(config, `${JSON.stringify(original, null, 2)}\n`);

  const opciones = {
    node: '/node', bin: '/btochasqui.mjs', home: path.join(raiz, 'datos'), homedir,
    env: entornoLimpio({ HOME: homedir }),
  };
  const resultado = await aplicar('zcode', opciones);
  assert.equal(resultado.mcp, 'registrado');
  assert.equal(resultado.skill, 'copiada');
  const respaldos = fs.readdirSync(dir).filter(nombre => nombre.startsWith('config.json.bak-btochasqui-'));
  assert.equal(respaldos.length, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, respaldos[0]), 'utf8')), original);
  const actualizado = JSON.parse(fs.readFileSync(config, 'utf8'));
  assert.deepEqual(actualizado.mcp.servers.btochasqui, {
    command: '/node',
    args: ['/btochasqui.mjs', 'mcp'],
    env: { BTOCHASQUI_HOME: path.join(raiz, 'datos') },
  });
  assert.deepEqual(actualizado.mcp.servers.otro, { command: 'otro' });
  assert.equal(fs.readdirSync(dir).some(nombre => nombre.includes('.tmp-btochasqui-')), false);

  const segunda = await aplicar('zcode', opciones);
  assert.equal(segunda.mcp, 'ya_estaba');
  assert.equal(fs.readdirSync(dir).filter(nombre => nombre.startsWith('config.json.bak-btochasqui-')).length, 1);
});

test('zcode no toca ni respalda una entrada btochasqui distinta', async () => {
  const raiz = temporal('zcode-ajeno');
  const homedir = path.join(raiz, 'home');
  const dir = path.join(homedir, '.zcode', 'cli');
  const config = path.join(dir, 'config.json');
  fs.mkdirSync(dir, { recursive: true });
  const contenido = '{\n  "mcp": {"servers": {"btochasqui": {"command": "ajeno"}}},\n  "otra": true\n}\n';
  fs.writeFileSync(config, contenido);

  const resultado = await aplicar('zcode', {
    node: '/node', bin: '/btochasqui.mjs', home: path.join(homedir, '.btochasqui'), homedir,
    env: entornoLimpio({ HOME: homedir }),
  });
  assert.equal(resultado.mcp, 'error');
  assert.match(resultado.detalle, /distinta/);
  assert.equal(fs.readFileSync(config, 'utf8'), contenido);
  assert.equal(fs.readdirSync(dir).some(nombre => nombre.startsWith('config.json.bak-btochasqui-')), false);
});

test('la skill propia se actualiza y una skill ajena se conserva intacta', async () => {
  const propia = escenarioCli('claude', { existe: true });
  const opcionesPropias = {
    node: '/node', bin: '/btochasqui.mjs', home: path.join(propia.homedir, '.btochasqui'),
    homedir: propia.homedir, env: propia.env,
  };
  assert.equal((await aplicar('claude-code', opcionesPropias)).skill, 'copiada');
  assert.equal((await aplicar('claude-code', opcionesPropias)).skill, 'ya_estaba');
  const skillPropia = path.join(propia.homedir, '.claude', 'skills', 'btochasqui', 'SKILL.md');
  fs.writeFileSync(skillPropia, '---\nname: btochasqui\n---\nversión anterior\n');
  assert.equal((await aplicar('claude-code', opcionesPropias)).skill, 'actualizada');
  assert.equal(fs.readFileSync(skillPropia, 'utf8'), fs.readFileSync(skillFuente, 'utf8'));

  const ajena = escenarioCli('codex', { existe: true });
  const skillAjena = path.join(ajena.homedir, '.codex', 'skills', 'btochasqui', 'SKILL.md');
  fs.mkdirSync(path.dirname(skillAjena), { recursive: true });
  const contenidoAjeno = '---\nname: mensajero-ajeno\n---\nno tocar\n';
  fs.writeFileSync(skillAjena, contenidoAjeno);
  const resultado = await aplicar('codex', {
    node: '/node', bin: '/btochasqui.mjs', home: path.join(ajena.homedir, '.btochasqui'),
    homedir: ajena.homedir, env: ajena.env,
  });
  assert.equal(resultado.skill, 'omitida');
  assert.match(resultado.detalle, /ajena/);
  assert.equal(fs.readFileSync(skillAjena, 'utf8'), contenidoAjeno);
});

test('generico no aplica cambios y muestra instrucciones manuales', async () => {
  const raiz = temporal('generico');
  const homedir = path.join(raiz, 'home');
  const opciones = { node: '/node', bin: '/btochasqui.mjs', home: path.join(homedir, '.btochasqui'), homedir };
  const resultado = await aplicar('generico', { ...opciones, env: entornoLimpio({ HOME: homedir }) });
  assert.equal(resultado.mcp, 'omitido');
  assert.equal(resultado.skill, 'omitida');
  assert.equal(fs.existsSync(path.join(homedir, '.agents', 'skills', 'btochasqui')), false);
  assert.match(resultado.detalle, /mcpServers/);
  assert.match(instruccionesIntegracion('zcode', opciones), /\.zcode\/cli\/config\.json/);
  assert.match(instruccionesIntegracion('zcode', opciones), /"servers"/);
});

test('integrar auto --json informa el arnés actual y todos los detectados', async () => {
  const escenario = escenarioCli('claude');
  const env = {
    ...escenario.env,
    CLAUDECODE: '1',
    BTOCHASQUI_HOME: path.join(escenario.raiz, 'datos'),
  };
  const { stdout } = await ejecutar(process.execPath, [binBtoChasqui, 'integrar', 'auto', '--json'], {
    cwd: motor,
    env,
    timeout: 15000,
  });
  const salida = JSON.parse(stdout);
  assert.equal(salida.actual, 'claude-code');
  assert.deepEqual(salida.arneses.map(item => item.arnes), [
    'claude-code', 'codex', 'hermes', 'zcode', 'generico',
  ]);
  assert.equal(salida.arneses.find(item => item.arnes === 'claude-code').detectado, true);
});

test('integrar auto --aplicar --json aplica únicamente el arnés actual detectado', async () => {
  const escenario = escenarioCli('codex');
  const env = {
    ...escenario.env,
    CODEX_TEST: '1',
    BTOCHASQUI_HOME: path.join(escenario.raiz, 'datos'),
  };
  const { stdout } = await ejecutar(process.execPath, [binBtoChasqui, 'integrar', 'auto', '--aplicar', '--json'], {
    cwd: motor,
    env,
    timeout: 15000,
  });
  const salida = JSON.parse(stdout);
  assert.equal(salida.arnes, 'codex');
  assert.equal(salida.mcp, 'registrado');
  assert.equal(salida.skill, 'copiada');
  assert.equal(llamadas(escenario.log).some(item => item.cli === 'claude'), false);
  assert.deepEqual(llamadas(escenario.log).map(item => item.args.slice(0, 2)), [
    ['mcp', 'get'],
    ['mcp', 'add'],
  ]);
});

test('órdenes: solo rutas absolutas del PATH y línea segura para .cmd', async () => {
  const { lineaCmd } = await import('../src/integrar.mjs');
  assert.equal(lineaCmd('C:\\npm\\claude.cmd', ['mcp', 'add', 'C:\\Program Files\\nodejs\\node.exe']),
    '""C:\\npm\\claude.cmd" "mcp" "add" "C:\\Program Files\\nodejs\\node.exe""');
  for (const malo of ['a&b', 'x|y', '%PATH%', 'q"r', 'a^b', '!v!']) {
    assert.throws(() => lineaCmd('C:\\c.cmd', [malo]), /argumento_no_admitido_en_cmd/);
  }
});
