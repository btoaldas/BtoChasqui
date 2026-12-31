import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { crearVistas, detectarIA, enlaceApp, ordenSesion } from '../src/vistas.mjs';
import { evaluarGuardia } from '../src/conectores/guardia-claude.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-vistas-'));
const id = '12345678-1234-1234-1234-123456789012';
const jobId = '0badcafe';
const puente = 'session_Ab123';

test('T6 panel: disponibilidad y descargas por IA; DeepSeek exige proveedor/modelo', () => {
  const nodo = tag => ({ tag, children: [], attrs: {}, textContent: '', value: '', checked: false,
    setAttribute(k, v) { this.attrs[k] = v; }, addEventListener() {}, focus() {},
    appendChild(hijo) { this.children.push(hijo); return hijo; }, replaceChildren(...hijos) { this.children = hijos; } });
  const nodos = new Map();
  const campo = id => { if (!nodos.has(id)) nodos.set(id, nodo('div')); return nodos.get(id); };
  const contexto = { URL, document: { addEventListener() {}, getElementById: campo, createElement: nodo,
    createTextNode: textContent => ({ textContent }), querySelector: s => ({ value: s.includes('ast-ia') ? 'deepseek' : 'todos' }) } };
  const fuente = fs.readFileSync(new URL('../panel/app.js', import.meta.url), 'utf8')
    .replace(/\}\)\(\);\s*$/, 'globalThis.panelPrueba = { estadoApp, renderizarOpcionesIaAsistente, construirPayloadConfigAsistente }; })();');
  vm.runInNewContext(fuente, contexto);
  const { estadoApp, renderizarOpcionesIaAsistente, construirPayloadConfigAsistente } = contexto.panelPrueba;
  estadoApp.asistenteEstado = { disponibles: [
    { id: 'codex', nombre: 'Codex', disponible: true, estado: 'instalada', descarga: 'https://learn.chatgpt.com/docs/app' },
    { id: 'deepseek', nombre: 'DeepSeek', disponible: false, instalada: true, estado: 'version_no_probada',
      motivo: 'OpenCode: versión 3.0.0 no probada', descarga: 'https://opencode.ai/download' },
  ] };
  renderizarOpcionesIaAsistente();
  const todos = n => [n, ...(n.children || []).flatMap(todos)];
  const elementos = todos(campo('ast-ia-lista'));
  assert.equal(elementos.filter(n => n.tag === 'a').length, 2);
  assert.match(elementos.map(n => n.textContent).join(' '), /Instalada/);
  assert.match(elementos.map(n => n.textContent).join(' '), /versión 3.0.0 no probada/);
  assert.equal(elementos.find(n => n.attrs?.value === 'deepseek').attrs.disabled, '');
  campo('ast-cfg-nombre').value = 'Claudia'; campo('ast-cfg-modelo').value = 'sin-proveedor';
  campo('ast-cfg-tope-conv').value = '12'; campo('ast-cfg-tope-turnos').value = '30';
  assert.match(construirPayloadConfigAsistente().error, /proveedor\/modelo/);
});

test('T6: cada IA continúa con su id real y OpenCode no ofrece enlace de app', async () => {
  const sesion = 'ses_Prueba123';
  assert.deepEqual(ordenSesion('codex', id), ['codex', 'resume', '--sandbox', 'read-only', '--ask-for-approval', 'on-request', id]);
  assert.deepEqual(ordenSesion('deepseek', sesion), ['opencode', '--standalone', '--session', sesion]);
  assert.throws(() => ordenSesion('deepseek', id), /id_invalido/);
  assert.throws(() => ordenSesion('codex', sesion), /id_invalido/);
  assert.equal(enlaceApp('codex', id), `codex://threads/${id}`);
  assert.throws(() => enlaceApp('deepseek', sesion), /app_sin_enlace_de_sesion/);
  assert.equal(detectarIA('codex', { buscar: () => null }).descarga, 'https://learn.chatgpt.com/docs/app');
  assert.equal(detectarIA('deepseek', { buscar: () => null }).descarga, 'https://opencode.ai/download');
  const llamadas = [];
  const v = crearVistas({ buscar: n => `/bin/${n}`, existe: () => true,
    ejecutar: async (bin, args) => { llamadas.push({ bin, args }); } });
  await v.abrir({ vista: 'terminal', ia: 'deepseek', sesion, carpeta: tmp() });
  assert.equal(llamadas.length, 1);
  await assert.rejects(v.abrir({ vista: 'app', ia: 'deepseek', sesion, carpeta: tmp() }), /app_sin_enlace_de_sesion/);
  assert.equal(llamadas.length, 1);
});

test('ronda 4 P2: marca externa manda sobre una transcripción atrasada del dueño, incluso ilegible', () => {
  const base = tmp(), carpeta = path.join(base, 'chat'), transcripciones = path.join(base, 'transcripciones');
  fs.mkdirSync(carpeta); fs.mkdirSync(transcripciones); fs.writeFileSync(path.join(carpeta, 'dato.txt'), 'dato');
  const transcript_path = path.join(transcripciones, `${id}.jsonl`), archivoTurno = `${carpeta}.turno.json`;
  fs.writeFileSync(transcript_path, JSON.stringify({ type: 'user', origin: { kind: 'human' }, message: { content: 'Trabajo del dueño' } }) + '\n');
  const evento = tool_name => ({ transcript_path, session_id: id, cwd: carpeta, tool_name, tool_input: { file_path: 'dato.txt' } });
  const evaluar = tool_name => evaluarGuardia(evento(tool_name), { carpeta, transcripciones, archivoTurno });
  assert.equal(evaluar('Bash'), null);
  for (const contenido of [JSON.stringify({ turno: id }), '{']) {
    fs.writeFileSync(archivoTurno, contenido);
    assert.equal(evaluar('Bash')?.hookSpecificOutput?.permissionDecision, 'deny');
    assert.equal(evaluar('Write')?.hookSpecificOutput?.permissionDecision, 'deny');
    assert.equal(evaluar('Read')?.hookSpecificOutput?.permissionDecision, 'allow');
  }
  fs.renameSync(archivoTurno, `${archivoTurno}.resuelto`);
  assert.equal(evaluar('Bash'), null);
});

test('ronda 2: attach recibe el jobId de ocho hexadecimales en todos los sistemas', async () => {
  assert.deepEqual(ordenSesion('claude-code', jobId), ['claude', 'attach', jobId]);
  assert.throws(() => ordenSesion('claude-code', id), /id_invalido/);
  for (const ia of ['codex', 'hermes', 'antigravity']) assert.equal(ordenSesion(ia, id).at(-1), id);
  assert.equal(ordenSesion('deepseek', 'ses_Prueba123').at(-1), 'ses_Prueba123');
  for (const plataforma of ['darwin', 'win32', 'linux']) {
    const llamadas = [], carpeta = tmp();
    const vistas = crearVistas({ plataforma, buscar: n => `/bin/${n}`,
      ejecutar: async (bin, args) => { llamadas.push({ bin, args }); } });
    await vistas.abrir({ vista: 'terminal', ia: 'claude-code', sesion: id, jobId, carpeta });
    const orden = llamadas[0].args.at(-1);
    if (plataforma === 'darwin') {
      assert.ok(orden.includes(`'attach' '${jobId}'`)); assert.equal(orden.includes(id), false);
    } else assert.deepEqual(llamadas[0].args.slice(-2), ['attach', jobId]);
    for (const malo of [id, '../escape', '0badcafe;orden', '0badcafe\n']) {
      await assert.rejects(vistas.abrir({ vista: 'terminal', ia: 'claude-code', sesion: id, jobId: malo, carpeta }), /id_invalido/);
    }
    assert.equal(llamadas.length, 1);
  }
});

test('ronda 3 H: automático retira permisos y task-notification espera un mensaje nuevo del dueño', () => {
  const base = tmp(), carpeta = path.join(base, 'chat'), transcripciones = path.join(base, 'transcripciones');
  fs.mkdirSync(carpeta); fs.mkdirSync(transcripciones);
  fs.writeFileSync(path.join(carpeta, 'dato.txt'), 'dato ficticio');
  const transcript_path = path.join(transcripciones, `${id}.jsonl`);
  const usuario = (content, extra = {}) => ({ type: 'user', message: { content }, ...extra });
  const humano = usuario('Hazlo', { origin: { kind: 'human' } });
  const automatico = usuario('Aviso', { origin: { kind: 'peer' }, isMeta: true });
  const resumen = usuario('Resumen de contexto', { isCompactSummary: true });
  const tarea = usuario('<task-notification>', { origin: { kind: 'task-notification' } });
  const fin = motivo => ({ type: 'assistant', message: { content: [], stop_reason: motivo } });
  const casos = [
    [[automatico, resumen], false], [[humano, resumen], true], [[usuario('Sin origen')], false],
    [[automatico, usuario('<system-reminder>')], false], [[humano, usuario('Aviso sin origen')], true],
    [[automatico, resumen, humano], true], [[humano, automatico], false],
    [[humano, automatico, fin('end_turn'), tarea], false],
    [[humano, automatico, fin('tool_use'), tarea], false],
    [[automatico, fin('end_turn'), tarea], false],
    [[humano, automatico, fin('end_turn'), tarea, automatico], false],
    [[humano, automatico, fin('end_turn'), fin('tool_use'), tarea], false],
    [[humano, usuario('[BtoChasqui:automatico] Analiza', { origin: { kind: 'human' } }), resumen], false],
    [[humano, automatico, fin('end_turn'), tarea, humano], true],
    [[humano, usuario('[BtoChasqui:automatico] Analiza', { origin: { kind: 'human' } }), fin('end_turn'), tarea], false],
  ];
  for (const [eventos, dueño] of casos) {
    fs.writeFileSync(transcript_path, eventos.map(e => JSON.stringify(e)).join('\n') + '\n');
    for (const tool_name of ['Bash', 'Write']) {
      const r = evaluarGuardia({ transcript_path, session_id: id, cwd: carpeta, tool_name, tool_input: {} }, { carpeta, transcripciones });
      if (dueño) assert.equal(r, null, JSON.stringify(eventos));
      else assert.equal(r?.hookSpecificOutput?.permissionDecision, 'deny', JSON.stringify(eventos));
    }
    const lectura = evaluarGuardia({ transcript_path, session_id: id, cwd: carpeta, tool_name: 'Read',
      tool_input: { file_path: 'dato.txt' } }, { carpeta, transcripciones });
    if (dueño) assert.equal(lectura, null);
    else assert.equal(lectura?.hookSpecificOutput?.permissionDecision, 'allow');
  }
});

test('ronda 3 A: confianza abre Claude sin opciones en asistente, con órdenes citadas por sistema', async () => {
  for (const plataforma of ['darwin', 'win32', 'linux']) {
    const llamadas = [], carpeta = path.join(tmp(), "asistente con ' comilla $(orden)");
    const vistas = crearVistas({ plataforma, buscar: n => `/bin/${n}`,
      ejecutar: async (bin, args, opciones) => { llamadas.push({ bin, args, opciones }); } });
    const r = await vistas.confianza({ ia: 'claude-code', carpeta });
    assert.equal(r.vista, 'terminal'); assert.equal(llamadas.length, 1);
    const inv = llamadas[0]; assert.equal(inv.opciones.shell, false);
    if (plataforma === 'darwin') {
      assert.equal(inv.bin, '/usr/bin/osascript');
      assert.equal(inv.args.at(-1), `cd '${carpeta.replace(/'/g, "'\\''")}' && '/bin/claude'`);
      assert.equal(inv.args[1].includes(carpeta), false);
    } else {
      assert.ok(inv.args.includes(carpeta)); assert.equal(inv.args.at(-1), '/bin/claude');
    }
    assert.equal(inv.args.includes('--bg'), false); assert.equal(inv.args.includes('--resume'), false);
    await assert.rejects(vistas.confianza({ ia: 'claude-code', carpeta: 'relativa' }), /ruta_invalida/);
    assert.equal(llamadas.length, 1);
  }
});

test('ronda 3 E: el panel no representa como dueño un contacto llamado dueño', () => {
  const nodo = () => ({ children: [], className: '', textContent: '', setAttribute() {},
    appendChild(hijo) { this.children.push(hijo); return hijo; } });
  const contexto = { document: { addEventListener() {}, createElement: nodo, createTextNode: s => ({ textContent: s }) } };
  const fuente = fs.readFileSync(new URL('../panel/app.js', import.meta.url), 'utf8')
    .replace(/\}\)\(\);\s*$/, 'globalThis.panelPrueba = { crearNodoEntradaAsistente, claveEntradaDetalleAsistente }; })();');
  vm.runInNewContext(fuente, contexto);
  const { crearNodoEntradaAsistente, claveEntradaDetalleAsistente } = contexto.panelPrueba;
  const entrada = { tipo: 'mensaje', quien: 'dueño', esDueño: false, ts: new Date().toISOString() };
  const tercero = crearNodoEntradaAsistente(id, entrada, 0);
  assert.equal(tercero.className.includes('burbuja-propia'), false);
  assert.equal(tercero.children[0].textContent, 'dueño');
  const propio = crearNodoEntradaAsistente(id, { ...entrada, quien: 'Mi nombre público', esDueño: true }, 0);
  assert.equal(propio.className.includes('burbuja-propia'), true); assert.equal(propio.children[0].textContent, 'Tú');
  assert.equal(crearNodoEntradaAsistente(id, { ...entrada, esDueño: 'true' }, 0).className.includes('burbuja-propia'), false);
  assert.notEqual(claveEntradaDetalleAsistente(id, entrada, 0), claveEntradaDetalleAsistente(id, { ...entrada, esDueño: true }, 0));
});

test('CA-11: detección renovable por sistema y enlaces oficiales sin abrir ventanas', () => {
  for (const plataforma of ['darwin', 'win32', 'linux']) {
    let instalada = false;
    const opciones = { plataforma, homedir: '/usuario', env: { LOCALAPPDATA: 'C:\\Users\\prueba\\AppData\\Local' },
      existe: () => instalada, buscar: () => instalada ? '/bin/claude' : null };
    const antes = detectarIA('claude-code', opciones);
    assert.equal(antes.disponible, false); assert.equal(antes.app.instalada, false);
    assert.match(antes.descarga, /^https:\/\/code\.claude\.com\//);
    assert.equal(antes.app.descarga, 'https://claude.com/download');
    instalada = true;
    assert.equal(detectarIA('claude-code', opciones).disponible, true);
    assert.equal(detectarIA('claude-code', opciones).app.instalada, true);
  }
  for (const ia of ['codex', 'hermes', 'deepseek', 'antigravity']) {
    assert.match(detectarIA(ia, { buscar: () => null, existe: () => false }).descarga, /^https:\/\//);
  }
});

test('G-06: órdenes por sistema, sin texto de terceros en el script macOS', async () => {
  for (const plataforma of ['darwin', 'win32', 'linux']) {
    const llamadas = [], carpeta = tmp();
    const vistas = crearVistas({ plataforma, buscar: n => `/bin/${n}`, existe: () => true,
      ejecutar: async (bin, args, opciones) => { llamadas.push({ bin, args, opciones }); return { stdout: '' }; } });
    await vistas.abrir({ vista: 'app', ia: 'claude-code', sesion: id, puente, carpeta });
    await vistas.abrir({ vista: 'terminal', ia: 'claude-code', sesion: id, jobId, puente, carpeta });
    assert.ok(llamadas.some(c => c.args.includes(`claude://claude.ai/code/${puente}`)));
    assert.ok(llamadas.every(c => c.opciones.shell === false));
    const terminal = llamadas.at(-1);
    if (plataforma === 'darwin') {
      assert.equal(terminal.bin, '/usr/bin/osascript');
      assert.equal(terminal.args[1].includes(id), false);
      assert.match(terminal.args.at(-1), /attach/);
      assert.match(terminal.args.at(-1), new RegExp(jobId));
    } else if (plataforma === 'win32') assert.ok(terminal.args.includes('--startingDirectory'));
    else assert.ok(terminal.args.includes('--'));
  }
  assert.deepEqual(ordenSesion('claude-code', jobId), ['claude', 'attach', jobId]);
});

test('ids hostiles no llegan a enlaces ni a procesos; panel no ejecuta nada', async () => {
  let llamadas = 0;
  const vistas = crearVistas({ ejecutar: async () => { llamadas++; }, buscar: () => '/bin/falso', existe: () => true });
  for (const malo of ['../escape', `${id};touch x`, `${id}\n`, '-p', 'session_x/../x']) {
    assert.throws(() => enlaceApp('claude-code', malo), /id_invalido/);
    await assert.rejects(vistas.abrir({ vista: 'terminal', ia: 'claude-code', sesion: malo, carpeta: tmp() }), /id_invalido/);
  }
  assert.deepEqual(await vistas.abrir({ vista: 'panel' }), { vista: 'panel' });
  assert.equal(llamadas, 0);
});

test('sin teclado medible solo avisa; macOS mide segundos y notifica con argumentos', async () => {
  const llamadas = [];
  const v = crearVistas({ plataforma: 'darwin', buscar: n => `/bin/${n}`, ejecutar: async (bin, args, opciones) => {
    llamadas.push({ bin, args, opciones }); return { stdout: '42.5\n' };
  } });
  assert.equal(await v.segundosSinTeclear(), 42.5);
  await v.notificar('Texto "literal" $(orden)');
  assert.equal(llamadas.at(-1).args[1].includes('$(orden)'), false);
  assert.equal(llamadas.at(-1).args.at(-1), 'Texto "literal" $(orden)');
  assert.equal(await crearVistas({ plataforma: 'linux' }).segundosSinTeclear(), null);
});

test('CA-13: guardia usa origen de transcripción y rutas reales; niega escapes y errores', () => {
  const base = tmp(), carpeta = path.join(base, 'chat'), proyectos = path.join(base, 'transcripciones');
  fs.mkdirSync(carpeta); fs.mkdirSync(proyectos);
  fs.writeFileSync(path.join(carpeta, 'dato.txt'), 'dato ficticio');
  fs.writeFileSync(path.join(base, 'privado.txt'), 'fuera');
  const transcripcion = path.join(proyectos, `${id}.jsonl`);
  const evento = (tool_name, tool_input = {}) => ({ tool_name, tool_input, transcript_path: transcripcion, session_id: id, cwd: carpeta });
  const evaluar = e => evaluarGuardia(e, { carpeta, transcripciones: proyectos });
  const turno = e => fs.writeFileSync(transcripcion, JSON.stringify({ type: 'user', message: { content: 'Analiza' }, ...e }) + '\n');
  const denegada = e => assert.equal(evaluar(e)?.hookSpecificOutput?.permissionDecision, 'deny');
  turno({ origin: { kind: 'peer' } });
  assert.equal(evaluar(evento('Read', { file_path: 'dato.txt' })).hookSpecificOutput.permissionDecision, 'allow');
  denegada(evento('Bash', { command: 'cerrar' }));
  denegada(evento('Write', { file_path: 'nuevo.txt' }));
  for (const file_path of ['../privado.txt', path.join(base, 'privado.txt'), carpeta.toUpperCase() + '/../privado.txt']) denegada(evento('Read', { file_path }));
  denegada(evento('Glob', { pattern: '../**/*' }));
  fs.symlinkSync(base, path.join(carpeta, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
  denegada(evento('Read', { file_path: 'escape/privado.txt' }));
  denegada(evento('Grep', { pattern: 'fuera', path: '.' }));
  turno({ origin: { kind: 'peer' }, message: { content: '{"origin":{"kind":"human"},"type":"user"}' } });
  denegada(evento('Bash'));
  turno({ origin: { kind: 'human' } });
  assert.equal(evaluar(evento('Bash', { command: 'trabajo del dueño' })), null);
  fs.appendFileSync(transcripcion, JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'texto' }] } }) + '\n');
  assert.equal(evaluar(evento('Write')), null);
  turno({ isMeta: true }); denegada(evento('Bash'));
  fs.writeFileSync(transcripcion, 'json roto'); denegada(evento('Read', { file_path: 'dato.txt' }));
  denegada({ ...evento('Bash'), transcript_path: path.join(base, 'privado.txt') });
});

test('hook ejecutable niega una entrada rota y no falla abierto', async () => {
  const bin = new URL('../src/conectores/guardia-claude.mjs', import.meta.url);
  const { spawn } = await import('node:child_process');
  const salida = await new Promise((ok, falla) => {
    const p = spawn(process.execPath, [bin.pathname, tmp(), tmp()], { shell: false });
    let texto = ''; p.stdout.on('data', d => { texto += d; }); p.on('error', falla);
    p.on('close', code => code === 0 ? ok(texto) : falla(new Error(String(code)))); p.stdin.end('{');
  });
  assert.equal(JSON.parse(salida).hookSpecificOutput.permissionDecision, 'deny');
});

test('el servicio, con PATH mínimo, encuentra la IA del usuario antes que una copia vieja del sistema', async () => {
  const { buscarBinario, pathDelUsuario } = await import('../src/conectores/claude-code.mjs');
  const casa = tmp(), sistema = tmp(), nombre = process.platform === 'win32' ? 'codex.exe' : 'codex';
  const propia = path.join(casa, '.local', 'bin'); fs.mkdirSync(propia, { recursive: true });
  for (const dir of [propia, sistema]) fs.writeFileSync(path.join(dir, nombre), '', { mode: 0o755 });
  const env = { PATH: sistema };
  assert.equal(buscarBinario('codex', env), path.join(sistema, nombre));
  assert.equal(buscarBinario('codex', { PATH: pathDelUsuario(env, process.platform, casa) }), path.join(propia, nombre));
  assert.ok(pathDelUsuario({ PATH: 'C:\\Sistema', APPDATA: 'C:\\Datos' }, 'win32', 'C:\\Yo').startsWith('C:\\Yo\\.local\\bin;'));
});

test('RF-12: la consulta de recursos lee lo del dueño y nada más, solo con la marca del servicio', () => {
  const casa = tmp(), datos = path.join(casa, 'datos'), carpeta = path.join(datos, 'asistente', id), transcripciones = path.join(casa, 'transcripciones'), fuera = tmp();
  const poner = (ruta, texto) => { fs.mkdirSync(path.dirname(ruta), { recursive: true }); fs.writeFileSync(ruta, texto); return ruta; };
  fs.mkdirSync(carpeta, { recursive: true }); fs.mkdirSync(transcripciones);
  const nota = poner(path.join(casa, 'notas', 'nota.md'), 'nota'), ajeno = poner(path.join(fuera, 'ajeno.md'), 'ajeno');
  const skills = path.join(casa, '.claude', 'skills'), cache = path.join(casa, '.claude', 'plugins', 'cache');
  poner(path.join(skills, 'bueno', 'SKILL.md'), '---\nname: bueno\n---\nlee');
  poner(path.join(skills, 'orden', 'SKILL.md'), 'hora: !`date`');
  poner(path.join(skills, 'aparte', 'SKILL.md'), '---\ncontext: fork\n---');
  poner(path.join(skills, 'citado', 'SKILL.md'), '---\n{"hooks": {}}\n---');
  poner(path.join(skills, 'partido', 'SKILL.md'), '---\ndescription: |\n  a\n---b\nhooks: {}\n---');
  const claves = { escapada: '"\\x68ooks": {}', explicita: '? hooks\n: {}', marcada: '!!str hooks: {}', alias: 'b: &a hooks\n*a : {}',
    fusion: '<<: {"\\x68ooks": {}}', desconocida: 'otra: x', retorno: 'description: a\r"\\x68ooks": {}' };
  for (const [n, clave] of Object.entries(claves)) poner(path.join(skills, n, 'SKILL.md'), `---\nname: x\n${clave}\n---\n`);
  for (const [n, antes] of [['comentario', '# x'], ['vacia', '']]) {
    claves[n] = antes; poner(path.join(skills, n, 'SKILL.md'), `---\n${antes}\n  name: x\n  "\\x68ooks": {}\n---\n`);
  }
  poner(path.join(skills, 'abierto', 'SKILL.md'), '---\nname: x');
  poner(path.join(skills, 'sangrado', 'SKILL.md'), 'x\n  ```!\ndate');
  poner(path.join(cache, 'tienda', 'mem', '1', 'skills', 'buscar', 'SKILL.md'), 'busca');
  if (process.platform !== 'win32') fs.symlinkSync(ajeno, path.join(casa, 'enlace.md'));
  const transcript_path = poner(path.join(transcripciones, `${id}.jsonl`), JSON.stringify({ type: 'user', origin: { kind: 'peer' }, message: { content: 'Aviso' } }) + '\n');
  const archivoTurno = `${carpeta}.turno.json`;
  const pasa = (tool_name, tool_input = {}) => evaluarGuardia({ transcript_path, session_id: id, cwd: carpeta, tool_name, tool_input },
    { carpeta, transcripciones, archivoTurno, casa })?.hookSpecificOutput?.permissionDecision === 'allow';
  const si = [['Read', { file_path: nota }], ['Grep', { pattern: 'x', path: path.dirname(nota) }], ['Glob', { pattern: '**/*.md', path: path.dirname(nota) }],
    ['Read', { file_path: path.join(skills, 'bueno', 'SKILL.md') }], ['ToolSearch', { query: 'correo' }], ['Skill', { skill: 'bueno' }], ['Skill', { skill: 'mem:buscar' }],
    ['mcp__claude_ai_Gmail__search_threads'], ['mcp__plugin_claude-mem_mcp-search__search']];
  const cerrados = [poner(path.join(casa, '.ssh', 'clave'), 'x'), poner(path.join(casa, 'Library', 'Cookies', 'c'), 'x'),
    poner(path.join(casa, '.claude', 'otro.json'), 'x'), poner(path.join(casa, 'proyecto', '.env'), 'x'),
    poner(path.join(casa, 'proyecto', '.git', 'config'), 'x'), poner(path.join(skills, 'bueno', '.env'), 'x'), poner(path.join(datos, 'mensajes.jsonl'), 'x')];
  const no = [...cerrados.map(f => ['Read', { file_path: f }]), ['Grep', { pattern: 'x', path: casa }], ['Grep', { pattern: 'x', path: path.join(casa, '.ssh') }],
    ['Read', { file_path: path.join(casa, 'LIBRARY', 'Cookies', 'c') }],
    ['Read', { file_path: ajeno }], ['Read', { file_path: path.join(casa, 'enlace.md') }], ['Read', { file_path: path.dirname(nota) }],
    ['Read', { file_path: '\\\\servidor\\dato' }], ['Read', { file_path: `${casa}/../x` }], ['Grep', { pattern: 'x', path: fuera }],
    ['Glob', { pattern: `${fuera}/*`, path: path.dirname(nota) }], ['Grep', { pattern: 'x', path: path.dirname(nota), glob: '../*' }],
    ['Skill', { skill: 'orden' }], ['Skill', { skill: 'aparte' }], ['Skill', { skill: 'citado' }], ['Skill', { skill: 'sangrado' }], ['Skill', { skill: 'partido' }], ['Skill', { skill: 'abierto' }], ...Object.keys(claves).map(skill => ['Skill', { skill }]), ['Skill', { skill: 'no-existe' }], ['Skill', { skill: '../bueno' }], ['Skill'],
    ['Bash', { command: 'date' }], ['Write', { file_path: nota }], ['Edit'], ['Agent'], ['SendMessage'], ['WebSearch'], ['WebFetch'],
    ['mcp__claude_ai_Gmail__send_message'], ['mcp__claude_ai_Gmail__create_draft'], ['mcp__otro__search_threads']];
  fs.writeFileSync(archivoTurno, JSON.stringify({ turno: id, recursos: true }));
  for (const [h, e] of si) assert.equal(pasa(h, e), true, `${h} ${JSON.stringify(e)}`);
  for (const [h, e] of no) if (e?.file_path !== path.join(casa, 'enlace.md') || process.platform !== 'win32') assert.equal(pasa(h, e), false, `${h} ${JSON.stringify(e)}`);
  const buscar = glob => evaluarGuardia({ transcript_path, session_id: id, cwd: carpeta, tool_name: 'Grep', tool_input: { pattern: 'x', path: path.dirname(nota), glob } },
    { carpeta, transcripciones, archivoTurno, casa }).hookSpecificOutput.updatedInput.glob;
  assert.deepEqual([buscar(), buscar('*.md')], ['!.*', '*.md !.*']);
  for (const marca of [{ turno: id }, { turno: id, recursos: false }, { turno: id, recursos: 'true' }]) {
    fs.writeFileSync(archivoTurno, JSON.stringify(marca));
    for (const [h, e] of si) assert.equal(pasa(h, e), false, `apagada: ${h}`);
  }
  fs.writeFileSync(archivoTurno, '{'); assert.equal(pasa(...si[0]), false);
  fs.unlinkSync(archivoTurno); assert.equal(pasa(...si[0]), false);
});
