import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generarArchivos } from '../src/sistema.mjs';

const base = {
  node: '/opt/node/bin/node',
  script: '/opt/btochasqui/bin/btochasqui.mjs',
  home: '/tmp/btochasqui prueba',
  etiqueta: 'prueba.btochasqui',
};

test('darwin genera un LaunchAgent con KeepAlive y BTOCHASQUI_HOME', () => {
  const [archivo] = generarArchivos('darwin', base);
  assert.match(archivo.ruta, /Library\/LaunchAgents\/prueba\.btochasqui\.plist$/);
  assert.match(archivo.contenido, /<key>KeepAlive<\/key>\s*<true\/>/);
  assert.match(archivo.contenido, /<key>BTOCHASQUI_HOME<\/key>/);
  assert.match(archivo.contenido, /\/tmp\/btochasqui prueba/);
});

test('linux genera una unidad de usuario reiniciable', () => {
  const [archivo] = generarArchivos('linux', base);
  assert.match(archivo.ruta, /\.config\/systemd\/user\/prueba\.btochasqui\.service$/);
  assert.match(archivo.contenido, /^Restart=always$/m);
  assert.match(archivo.contenido, /^Environment="BTOCHASQUI_HOME=\/tmp\/btochasqui prueba"$/m);
});

test('win32 genera un VBS oculto con supervisor', () => {
  const [archivo] = generarArchivos('win32', {
    ...base,
    node: 'C:\\Program Files\\nodejs\\node.exe',
    script: 'C:\\Users\\Prueba\\.btochasqui\\motor\\bin\\btochasqui.mjs',
    home: 'C:\\Users\\Prueba\\.btochasqui',
  });
  assert.equal(archivo.ruta, 'C:\\Users\\Prueba\\.btochasqui\\btochasqui-servicio.vbs');
  assert.match(archivo.contenido, /--supervisar/);
  assert.match(archivo.contenido, /\.Run .*?, 0, False/i);
});

test('lanzador: orden btochasqui con BTOCHASQUI_HOME por defecto y comillas seguras', async () => {
  const { lanzador } = await import('../src/sistema.mjs');
  const fs = await import('node:fs'); const os = await import('node:os'); const path = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "btochasqui-lanz-o'k $X `x` "));
  const home = path.join(dir, "datos con 'comilla'");
  const script = path.join(dir, 'eco.mjs');
  fs.writeFileSync(script, "console.log(JSON.stringify({home: process.env.BTOCHASQUI_HOME, args: process.argv.slice(2)}))");
  const l = lanzador('darwin', { node: process.execPath, script, home, dirUsuario: dir });
  assert.equal(l.ruta, path.join(dir, '.local', 'bin', 'btochasqui'));
  fs.mkdirSync(l.dir, { recursive: true }); fs.writeFileSync(l.ruta, l.contenido, { mode: 0o755 });
  const env = { ...process.env }; delete env.BTOCHASQUI_HOME;
  const salida = JSON.parse(execFileSync(l.ruta, ['a b', '$(x)'], { env, encoding: 'utf8' }));
  assert.deepEqual(salida, { home, args: ['a b', '$(x)'] });
  const otra = JSON.parse(execFileSync(l.ruta, [], { env: { ...env, BTOCHASQUI_HOME: '/otra' }, encoding: 'utf8' }));
  assert.equal(otra.home, '/otra');
  const w = lanzador('win32', { node: 'C:\\node\\node.exe', script: 'C:\\c\\bin\\btochasqui.mjs', home: 'C:\\Users\\x\\.btochasqui' });
  assert.match(w.contenido, /if not defined BTOCHASQUI_HOME/);
  assert.throws(() => lanzador('win32', { node: 'C:\\a"b', script: 'x', home: 'y' }), /ruta_no_admitida/);
});
