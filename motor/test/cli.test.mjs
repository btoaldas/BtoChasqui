import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const ejecutar = promisify(execFile);
const motor = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(motor, 'bin', 'btochasqui.mjs');

function homeTemporal() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-cli-'));
}

test('T6: CLI selecciona las nuevas IA, enumera estado y descarga y conserva apagado', async () => {
  const home = homeTemporal();
  for (const ia of ['codex', 'deepseek']) {
    const estado = JSON.parse((await btochasqui(['asistente', 'ia', ia, '--json'], home)).stdout);
    assert.equal(estado.ia, ia); assert.equal(estado.activo, false);
    assert.deepEqual(estado.disponibles.map(d => d.id), ['claude-code', 'codex', 'deepseek']);
    const texto = (await btochasqui(['asistente'], home)).stdout;
    assert.match(texto, /Codex/); assert.match(texto, /DeepSeek/);
    assert.match(texto, /https:\/\/learn.chatgpt.com\/docs\/app/);
    assert.match(texto, /https:\/\/opencode.ai\/download/);
  }
  for (const ia of ['hermes', 'antigravity']) await assert.rejects(btochasqui(['asistente', 'ia', ia], home), /config_invalida/);
});

test('007: asistente apagado sin servicio; nombre e IA se validan; activar exige TTY', async () => {
  const h = homeTemporal();
  assert.match((await btochasqui(['asistente'], h)).stdout, /apagado/i);
  assert.equal(JSON.parse((await btochasqui(['asistente', 'estado', '--json'], h)).stdout).activo, false);
  await btochasqui(['asistente', 'nombre', 'Anita'], h);
  assert.equal(JSON.parse((await btochasqui(['asistente', '--json'], h)).stdout).nombre, 'Anita');
  await assert.rejects(btochasqui(['asistente', 'activar'], h), e => e.code === 2 && /requiere_terminal/.test(e.stderr));
  await assert.rejects(btochasqui(['asistente', 'recursos', 'si'], h), e => e.code === 2 && /recursos_requiere_terminal/.test(e.stderr));
  await assert.rejects(btochasqui(['asistente', 'recursos', 'todo'], h), e => e.code === 2);
  assert.equal(JSON.parse((await btochasqui(['asistente', 'recursos', 'no', '--json'], h)).stdout).recursos, false);
  await assert.rejects(btochasqui(['asistente', 'ia', 'inexistente'], h), e => /config_invalida/.test(e.stderr));
  await btochasqui(['asistente', 'apagar'], h);
  assert.equal(JSON.parse((await btochasqui(['asistente', '--json'], h)).stdout).activo, false);
  await btochasqui(['asistente', 'vista', 'panel'], h);
  const config = JSON.parse(fs.readFileSync(path.join(h, 'config.json')));
  assert.equal(config.asistente.vista, 'panel');
  await assert.rejects(btochasqui(['asistente', 'vista', 'hostil'], h), /config_invalida/);
});

test('RF-10: CLI cerrar y reabrir sin servicio conserva la conversación y muestra omitidos', async () => {
  const { crearAsistente } = await import('../src/asistente.mjs');
  const d = await import('../src/datos.mjs');
  const home = homeTemporal(); d.prepararHome(home);
  d.guardarConfig({ asistente: { activo: true, quien: 'todos', vista: 'panel', abrir: 'nunca', avisar: false } }, home);
  const a = crearAsistente({ home, conectores: { 'claude-code': { detectar: () => ({ disponible: true }) } } });
  await a.iniciar();
  a.recibir({ _id: 'mensaje-ficticio', ts: new Date().toISOString(), chat: '593990000001@s.whatsapp.net', text: '@asistente hola' });
  const id = a.estado().conversaciones[0].id; await a.detener();
  const cierre = JSON.parse((await btochasqui(['asistente', 'cerrar', id, '--json'], home)).stdout);
  assert.deepEqual(cierre, { estado: 'cerrada', omitidos: 1 });
  assert.deepEqual(JSON.parse((await btochasqui(['asistente', 'reabrir', id, '--json'], home)).stdout), { estado: 'lista' });
  await assert.rejects(btochasqui(['asistente', 'cerrar', '../escape'], home), /id_invalido/);
});

test('CA-11: activar pregunta la vista y ofrece descarga sin instalar ni abrir ventanas reales', async () => {
  const { main } = await import('../src/cli.mjs');
  const preguntas = [], enlaces = [], terminales = []; let texto = '';
  const opciones = { home: homeTemporal(), stdin: { isTTY: true }, stdout: { isTTY: true, write: s => { texto += s; } },
    stderr: { write: s => { texto += s; } }, preguntar: async s => {
      preguntas.push(s); return s.includes('activar') ? 'si' : s.includes('Dónde') ? 'app' : 'descargar';
    }, vistas: { detectar: () => ({ nombre: 'IA ficticia', disponible: true,
      app: { nombre: 'App ficticia', instalada: false, descarga: 'https://claude.com/download' } }),
      descargar: async (ia, app) => { enlaces.push({ ia, app }); },
      confianza: async o => { terminales.push(o); return { vista: 'terminal' }; } } };
  assert.equal(await main(['asistente', 'activar'], opciones), 0);
  assert.ok(preguntas.some(s => s.includes('Dónde')));
  assert.match(texto, /App ficticia/); assert.match(texto, /https:\/\/claude\.com\/download/);
  assert.deepEqual(enlaces, [{ ia: 'claude-code', app: true }]);
  assert.deepEqual(terminales, [{ ia: 'claude-code', carpeta: path.join(opciones.home, 'asistente') }]);
  assert.match(texto, /confianza/i); assert.match(texto, /una sola vez/);
});

test('ronda 3 A: activar abre la terminal de confianza y cancelar no abre ninguna', async () => {
  const { main } = await import('../src/cli.mjs');
  for (const aceptar of [false, true]) {
    const llamadas = [], home = homeTemporal(); let texto = '';
    const opciones = { home, stdin: { isTTY: true }, stdout: { isTTY: true, write: s => { texto += s; } },
      stderr: { write: s => { texto += s; } }, preguntar: async s => s.includes('activar') ? aceptar ? 'si' : 'no' : 'panel',
      vistas: { detectar: () => ({ disponible: true, app: { instalada: true } }),
        confianza: async o => { llamadas.push(o); return { vista: 'terminal' }; } } };
    assert.equal(await main(['asistente', 'activar'], opciones), 0);
    assert.equal(llamadas.length, aceptar ? 1 : 0);
    if (aceptar) assert.equal(llamadas[0].carpeta, path.join(home, 'asistente'));
  }
});

async function btochasqui(args, home) {
  return ejecutar(process.execPath, [bin, ...args], {
    cwd: motor,
    env: { ...process.env, BTOCHASQUI_HOME: home },
    timeout: 15000,
  });
}

test('estado --json funciona sin servicio', async () => {
  const home = homeTemporal();
  const { stdout } = await btochasqui(['estado', '--json'], home);
  const estado = JSON.parse(stdout);
  assert.equal(estado.estado, 'detenido');
  assert.equal(estado.sano, false);
});

test('enviar a un número crea un trabajo pendiente', async () => {
  const home = homeTemporal();
  const { stdout } = await btochasqui(['enviar', '593991234567', 'mensaje de prueba', '--json'], home);
  const creado = JSON.parse(stdout);
  assert.equal(creado.estado, 'pendiente');
  const archivo = path.join(home, 'bandeja', 'pendientes', `${creado.id}.json`);
  assert.ok(fs.existsSync(archivo));
  const trabajo = JSON.parse(fs.readFileSync(archivo, 'utf8'));
  assert.equal(trabajo.to, '593991234567');
  assert.equal(trabajo.origen, 'cli');
  assert.equal(trabajo.text, 'mensaje de prueba');
});

test('aprobar sin TTY devuelve código 2 y conserva el pendiente', async () => {
  const home = homeTemporal();
  const { stdout } = await btochasqui(['enviar', '593991234567', 'no aprobar', '--json'], home);
  const { id } = JSON.parse(stdout);

  await assert.rejects(
    btochasqui(['aprobar', id], home),
    error => error.code === 2 && /aprobar_requiere_terminal/.test(error.stderr),
  );
  assert.ok(fs.existsSync(path.join(home, 'bandeja', 'pendientes', `${id}.json`)));
  assert.equal(fs.existsSync(path.join(home, 'bandeja', 'salida', `${id}.json`)), false);
});

test('integrar codex imprime la ruta real del binario', async () => {
  const home = homeTemporal();
  const { stdout } = await btochasqui(['integrar', 'codex'], home);
  assert.match(stdout, /codex mcp add btochasqui/);
  assert.ok(stdout.includes(bin));
  assert.ok(stdout.includes(process.execPath));
  assert.ok(stdout.includes(`BTOCHASQUI_HOME=${home}`));
});

test('visible neutraliza escapes de terminal y caracteres de dirección', async () => {
  const { visible } = await import('../src/cli.mjs');
  const sucio = 'hola\u001b[2J\u001b]0;x\u0007\u202eabc\r';
  const limpio = visible(sucio);
  assert.equal(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e]/.test(limpio), false);
  assert.match(limpio, /\\u001b\[2J/);
  const nombre = visible('Ana\nNúmero: 593000000000\u2028x\u200by\tz');
  assert.equal(/[\n\t\u2028\u200b]/.test(nombre), false, 'campos de una línea sin saltos ni invisibles');
});

test('la CLI neutraliza escapes de terceros en toda salida legible', async () => {
  const home = homeTemporal();
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'mensajes.jsonl'), JSON.stringify({ _id: 'e1', ts: new Date().toISOString(),
    chat: '593990000001@s.whatsapp.net', from: '593990000001', pushName: 'Malo\u001b]52;c;ZXZpbA==\u0007',
    fromMe: false, type: 'conversation', text: 'hola\u001b[2Jfalso\u202e' }) + '\n');
  const { stdout } = await btochasqui(['leer', '--limite', '5'], home);
  assert.equal(/[\u0000-\u0009\u000b-\u001f\u202e]/.test(stdout), false, stdout);
  assert.match(stdout, /\\u001b/);
});

test('005: CLI contactos agregar, editar, exportar (stdout y archivo wx 0600) y ayuda', async () => {
  const home = homeTemporal();
  const { guardarConfig, prepararHome } = await import('../src/datos.mjs');
  prepararHome(home);
  guardarConfig({ pais: 'EC' }, home);

  const agregado = await btochasqui(['contactos', 'agregar', 'Ana Alfa', '0991234567', 'nota uno', '--json'], home);
  assert.equal(JSON.parse(agregado.stdout).numero, '593991234567');

  const editado = await btochasqui(['contactos', 'editar', '593991234567', '--nombre', 'Ana Editada', '--nota', 'nota dos', '--json'], home);
  assert.equal(JSON.parse(editado.stdout).nombre, 'Ana Editada');
  assert.equal(JSON.parse(editado.stdout).nota, 'nota dos');

  const vcfStd = await btochasqui(['contactos', 'exportar', '--formato', 'vcf'], home);
  assert.ok(vcfStd.stdout.includes('FN:Ana Editada\r\n'));

  const destino = path.join(homeTemporal(), 'salida.csv');
  await btochasqui(['contactos', 'exportar', '--formato', 'csv', destino], home);
  const contenido = fs.readFileSync(destino, 'utf8');
  assert.equal(contenido.charCodeAt(0), 0xfeff);
  assert.ok(contenido.includes('Ana Editada,593991234567,nota dos,manual'));
  if (process.platform !== 'win32') assert.equal(fs.statSync(destino).mode & 0o777, 0o600);
  // No sobrescribe archivo existente (flag wx).
  await assert.rejects(btochasqui(['contactos', 'exportar', '--formato', 'csv', destino], home));

  const ayuda = await btochasqui(['--help'], home);
  assert.match(ayuda.stdout, /contactos agregar/);
  assert.match(ayuda.stdout, /contactos editar/);
  assert.match(ayuda.stdout, /contactos exportar/);
  assert.match(ayuda.stdout, /desvincular/);
  const ver = await btochasqui(['--version'], home);
  assert.equal(ver.stdout.trim(), JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
});

test('005: CLI desvincular exige TTY, servicio vivo y confirmación escrita', async t => {
  const home = homeTemporal();
  // Sin TTY → código 2.
  await assert.rejects(
    btochasqui(['desvincular'], home),
    error => error.code === 2 && /desvincular_requiere_terminal/.test(error.stderr),
  );

  // Con TTY simulada sin servicio vivo → error claro.
  const { PassThrough } = await import('node:stream');
  const { main } = await import('../src/cli.mjs');
  const crearTty = () => {
    const stdin = new PassThrough(); const stdout = new PassThrough(); const stderr = new PassThrough();
    stdin.isTTY = true; stdout.isTTY = true;
    let out = '', err = '';
    stdout.on('data', d => { out += d.toString('utf8'); });
    stderr.on('data', d => { err += d.toString('utf8'); });
    return { stdin, stdout, stderr, out: () => out, err: () => err };
  };

  const ttySin = crearTty();
  const codSin = await main(['desvincular'], { home, stdin: ttySin.stdin, stdout: ttySin.stdout, stderr: ttySin.stderr });
  assert.equal(codSin, 1);
  assert.match(ttySin.err(), /servicio_detenido/);

  // Con servicio vivo (API simulada y candado) y confirmación escrita.
  const net = await import('node:net');
  const d = await import('../src/datos.mjs');
  const { iniciarApi } = await import('../src/api.mjs');
  d.prepararHome(home);
  const puerto = await new Promise((ok, falla) => {
    const s = net.createServer(); s.once('error', falla);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
  d.guardarConfig({ puerto }, home);
  let desvinculado = 0;
  const api = await iniciarApi({ home, servicio: { desvincular: async () => { desvinculado++; } } });
  t.after(() => api.cerrar());
  d.tomarCandado(home);
  t.after(() => d.liberarCandado(home));

  // Cancelado si no escribe "desvincular".
  const ttyNo = crearTty();
  ttyNo.stdin.end('no\n');
  const codNo = await main(['desvincular'], { home, stdin: ttyNo.stdin, stdout: ttyNo.stdout, stderr: ttyNo.stderr });
  assert.equal(codNo, 0);
  assert.equal(desvinculado, 0);

  // Confirmado escribiendo "desvincular".
  const ttySi = crearTty();
  ttySi.stdin.end('desvincular\n');
  const codSi = await main(['desvincular'], { home, stdin: ttySi.stdin, stdout: ttySi.stdout, stderr: ttySi.stderr });
  assert.equal(codSi, 0);
  assert.equal(desvinculado, 1);
});
