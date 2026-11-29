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
