import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { fileURLToPath } from 'node:url';
import * as d from '../src/datos.mjs';
import { iniciarApi } from '../src/api.mjs';
import { main as cliMain } from '../src/cli.mjs';
import { transcribir, estadoMotores } from '../src/transcribir.mjs';

before(() => {
  process.env.BTOCHASQUI_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-tr-env-'));
});

const tmpHome = () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-tr-'));
  d.prepararHome(h);
  return h;
};

function escribirScript(dir, nombre, cuerpo) {
  const ruta = path.join(dir, nombre);
  fs.writeFileSync(ruta, cuerpo, { mode: 0o755 });
  return ruta;
}

function puertoLibre() {
  return new Promise((ok, falla) => {
    const s = net.createServer();
    s.once('error', falla);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

function crearSalida() {
  let texto = '';
  const flujo = new Writable({
    write(chunk, _enc, cb) { texto += chunk.toString('utf8'); cb(); },
  });
  return { flujo, leer: () => texto };
}

test('config: defecto de transcripción, validación y compatibilidad con config vieja', () => {
  const home = tmpHome();
  const def = d.leerConfig(home);
  assert.deepEqual(def.transcripcion, {
    activa: false,
    comando: '',
    orden: ['whisper', 'apple'],
    idioma: 'es',
    modelo: 'large-v3-turbo-q5_0',
  });
  assert.equal(d.rutas(home).modelos, path.join(path.resolve(home), 'modelos'));

  // Config vieja sin orden/idioma/modelo pero con comando no vacío: añade comando al final.
  fs.writeFileSync(d.rutas(home).config, JSON.stringify({
    puerto: 7979,
    aprobacion: 'manual',
    transcripcion: { activa: true, comando: 'mi-transcriptor {archivo}' },
  }));
  const vieja = d.leerConfig(home);
  assert.deepEqual(vieja.transcripcion.orden, ['whisper', 'apple', 'comando']);
  assert.equal(vieja.transcripcion.idioma, 'es');
  assert.equal(vieja.transcripcion.modelo, 'large-v3-turbo-q5_0');

  // Config vieja con comando vacío mantiene el orden por defecto.
  fs.writeFileSync(d.rutas(home).config, JSON.stringify({
    transcripcion: { activa: false, comando: '' },
  }));
  assert.deepEqual(d.leerConfig(home).transcripcion.orden, ['whisper', 'apple']);

  // Validaciones.
  d.guardarConfig({ transcripcion: { orden: ['apple', 'whisper'], idioma: 'auto', modelo: 'base' } }, home);
  const nueva = d.leerConfig(home);
  assert.deepEqual(nueva.transcripcion.orden, ['apple', 'whisper']);
  assert.equal(nueva.transcripcion.idioma, 'auto');
  assert.equal(nueva.transcripcion.modelo, 'base');

  assert.throws(() => d.guardarConfig({ transcripcion: { orden: [] } }, home), /transcripcion\.orden/);
  assert.throws(() => d.guardarConfig({ transcripcion: { orden: ['whisper', 'whisper'] } }, home), /transcripcion\.orden/);
  assert.throws(() => d.guardarConfig({ transcripcion: { orden: ['otro'] } }, home), /transcripcion\.orden/);
  assert.throws(() => d.guardarConfig({ transcripcion: { idioma: 'es-EC' } }, home), /transcripcion\.idioma/);
  assert.throws(() => d.guardarConfig({ transcripcion: { modelo: 'no-existe' } }, home), /transcripcion\.modelo/);
});

test('CA-01: respaldo whisper → apple: sin modelo usa apple, con modelo usa whisper, si falla whisper cae a apple, si ambos fallan da transcripcion_sin_motor',
  { skip: process.platform === 'win32' }, async () => {
    const home = tmpHome();
    const dirNativos = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-nativos-'));
    const media = d.rutas(home).media;
    const modelosDir = d.rutas(home).modelos;
    fs.mkdirSync(modelosDir, { recursive: true, mode: 0o700 });

    const audio1 = path.join(media, 'a1.ogg');
    const audio2 = path.join(media, 'a2.ogg');
    const audio3 = path.join(media, 'a3.ogg');
    const audio4 = path.join(media, 'a4.ogg');
    for (const a of [audio1, audio2, audio3, audio4]) fs.writeFileSync(a, 'ogg-falso');

    const flagWhisperRoto = path.join(dirNativos, 'whisper.roto');
    const flagAppleRoto = path.join(dirNativos, 'apple.roto');
    const regWhisper = path.join(dirNativos, 'whisper.args');

    escribirScript(dirNativos, 'btochasqui-voz', `#!/bin/sh
if [ "$1" = "--wav" ]; then
  cp "$2" "$3"
  exit 0
fi
if [ -f "${flagAppleRoto}" ]; then
  echo "apple_fallido: simulado" >&2
  exit 1
fi
echo "texto desde apple ($2)"
`);

    escribirScript(dirNativos, 'whisper-cli', `#!/bin/sh
printf '%s\\n' "$@" > "${regWhisper}"
if [ -f "${flagWhisperRoto}" ]; then
  echo "whisper fallo simulado" >&2
  exit 1
fi
echo "texto desde whisper"
`);

    d.guardarConfig({ transcripcion: { activa: true, orden: ['whisper', 'apple'], idioma: 'es', modelo: 'base' } }, home);
    const opts = { dirNativos, plataforma: 'darwin' };

    // 1. Sin modelo: whisper no disponible, cae a apple.
    const e1 = estadoMotores(home, opts);
    assert.deepEqual(e1.find(m => m.id === 'whisper'), { id: 'whisper', disponible: false, motivo: 'modelo_no_descargado' });
    assert.deepEqual(e1.find(m => m.id === 'apple'), { id: 'apple', disponible: true, motivo: null });

    const r1 = await transcribir('a1.ogg', home, opts);
    assert.equal(r1.texto, 'texto desde apple (es)');
    assert.equal(r1.motor, 'apple');
    assert.equal(r1.saltos.length, 1);
    assert.equal(r1.saltos[0].motor, 'whisper');
    assert.match(r1.saltos[0].motivo, /modelo_no_descargado/);

    // 2. Con modelo descargado: usa whisper y le pasa -m -f -l -nt -np -t.
    const rutaModelo = path.join(modelosDir, 'base.bin');
    fs.writeFileSync(rutaModelo, 'binario-falso');
    const r2 = await transcribir('a2.ogg', home, opts);
    assert.equal(r2.texto, 'texto desde whisper');
    assert.equal(r2.motor, 'whisper');
    assert.deepEqual(r2.saltos, []);
    const argsW = fs.readFileSync(regWhisper, 'utf8').trim().split('\n');
    assert.equal(argsW[0], '-m');
    assert.equal(argsW[1], rutaModelo);
    assert.equal(argsW[2], '-f');
    assert.equal(argsW[4], '-l');
    assert.equal(argsW[5], 'es');
    assert.ok(argsW.includes('-nt'));
    assert.ok(argsW.includes('-np'));
    assert.ok(argsW.includes('-t'));
    // El WAV temporal ya fue retirado.
    assert.equal(fs.existsSync(path.dirname(argsW[3])), false);

    // 3. Con whisper roto a propósito: cae a apple.
    fs.writeFileSync(flagWhisperRoto, '1');
    const r3 = await transcribir('a3.ogg', home, opts);
    assert.equal(r3.texto, 'texto desde apple (es)');
    assert.equal(r3.motor, 'apple');
    assert.equal(r3.saltos.length, 1);
    assert.equal(r3.saltos[0].motor, 'whisper');
    assert.match(r3.saltos[0].motivo, /whisper_fallido/);

    // 4. Con ambos rotos: transcripcion_sin_motor con los dos motivos.
    fs.writeFileSync(flagAppleRoto, '1');
    await assert.rejects(
      transcribir('a4.ogg', home, opts),
      err => {
        assert.match(err.message, /^transcripcion_sin_motor/);
        assert.match(err.message, /whisper/);
        assert.match(err.message, /apple/);
        assert.equal(err.saltos.length, 2);
        return true;
      },
    );
  });

test('CA-04: dos transcripciones a la vez se ejecutan en cola sin solaparse',
  { skip: process.platform === 'win32' }, async () => {
    const home = tmpHome();
    const dirNativos = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-cola-'));
    const log = path.join(dirNativos, 'eventos.log');
    fs.writeFileSync(path.join(d.rutas(home).media, 'uno.ogg'), '1');
    fs.writeFileSync(path.join(d.rutas(home).media, 'dos.ogg'), '2');

    escribirScript(dirNativos, 'btochasqui-voz', `#!/bin/sh
nombre=$(basename "$1")
echo "INICIO $nombre" >> "${log}"
sleep 0.15
echo "FIN $nombre" >> "${log}"
echo "ok $nombre"
`);

    d.guardarConfig({ transcripcion: { activa: true, orden: ['apple'] } }, home);
    const [r1, r2] = await Promise.all([
      transcribir('uno.ogg', home, { dirNativos, plataforma: 'darwin' }),
      transcribir('dos.ogg', home, { dirNativos, plataforma: 'darwin' }),
    ]);
    assert.equal(r1.texto, 'ok uno.ogg');
    assert.equal(r2.texto, 'ok dos.ogg');

    const lineas = fs.readFileSync(log, 'utf8').trim().split('\n');
    assert.equal(lineas.length, 4);
    assert.equal(lineas[0], 'INICIO uno.ogg');
    assert.equal(lineas[1], 'FIN uno.ogg');
    assert.equal(lineas[2], 'INICIO dos.ogg');
    assert.equal(lineas[3], 'FIN dos.ogg');
  });

test('RF-09 caché: guarda media/<archivo>.transcripcion.json (0600), evita repetir trabajo y GET /api/mensajes la incluye',
  { skip: process.platform === 'win32' }, async t => {
    const home = tmpHome();
    const dirNativos = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-cache-'));
    const contador = path.join(dirNativos, 'veces.txt');
    const audio = path.join(d.rutas(home).media, 'nota.ogg');
    fs.writeFileSync(audio, 'OggS-falso');

    escribirScript(dirNativos, 'btochasqui-voz', `#!/bin/sh
echo x >> "${contador}"
echo "hola cache"
`);
    d.guardarConfig({ transcripcion: { activa: true, orden: ['apple'] } }, home);

    const primera = await transcribir('nota.ogg', home, { dirNativos, plataforma: 'darwin' });
    assert.equal(primera.texto, 'hola cache');
    assert.equal(primera.motor, 'apple');

    const rutaCache = `${fs.realpathSync(audio)}.transcripcion.json`;
    assert.ok(fs.existsSync(rutaCache));
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(rutaCache).mode & 0o777, 0o600);
    }
    const cache = JSON.parse(fs.readFileSync(rutaCache, 'utf8'));
    assert.equal(cache.texto, 'hola cache');
    assert.equal(cache.motor, 'apple');
    assert.ok(cache.ts);

    const segunda = await transcribir('nota.ogg', home, { dirNativos, plataforma: 'darwin' });
    assert.equal(segunda.texto, 'hola cache');
    assert.equal(segunda.motor, 'apple');
    assert.equal(fs.readFileSync(contador, 'utf8').trim().split('\n').length, 1, 'no debe re-ejecutar el motor');

    // GET /api/mensajes incluye transcripcion: {texto, motor} para el mensaje con esa media.
    fs.writeFileSync(d.rutas(home).mensajes, JSON.stringify({
      _id: 'm1',
      ts: '2026-11-29T10:00:00.000Z',
      chat: '593991234567@s.whatsapp.net',
      from: '593991234567',
      fromMe: false,
      type: 'audioMessage',
      text: '',
      media: audio,
    }) + '\n');
    let api;
    for (let i = 0; !api; i++) {
      d.guardarConfig({ puerto: await puertoLibre() }, home);
      try { api = await iniciarApi({ home }); } catch (e) { if (e.code !== 'EADDRINUSE' || i >= 3) throw e; }
    }
    t.after(() => api.cerrar());
    const resp = await fetch(`http://127.0.0.1:${api.puerto}/api/mensajes`, {
      headers: { Authorization: `Bearer ${d.leerToken('agente', home)}` },
    });
    const lista = await resp.json();
    assert.deepEqual(lista[0].transcripcion, { texto: 'hola cache', motor: 'apple' });
  });

test('compatibilidad config vieja con comando y --motor fuerza un solo motor sin respaldo', async () => {
  const home = tmpHome();
  const audio = path.join(d.rutas(home).media, 'viejo.ogg');
  fs.writeFileSync(audio, 'OggS-falso');
  // Config vieja sin campo `orden`, solo `comando`.
  fs.writeFileSync(d.rutas(home).config, JSON.stringify({
    puerto: 7979,
    aprobacion: 'manual',
    transcripcion: {
      activa: true,
      comando: `"${process.execPath}" -e "process.stdout.write('desde comando')" -- {archivo}`,
    },
  }));
  const dirVacio = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-vacio-'));
  const res = await transcribir('viejo.ogg', home, { dirNativos: dirVacio, plataforma: 'linux' });
  assert.equal(res.texto, 'desde comando');
  assert.equal(res.motor, 'comando');
  assert.equal(res.saltos.length, 2);

  // Forzar --motor apple en linux (no disponible) falla sin caer a comando.
  await assert.rejects(
    transcribir('viejo.ogg', home, { dirNativos: dirVacio, plataforma: 'linux', motor: 'apple', sinCache: true }),
    /transcripcion_sin_motor.*solo_macos/,
  );
});

test('CLI: modelos listar y transcribir --motor --json', async () => {
  const home = tmpHome();
  const out = crearSalida();
  const err = crearSalida();
  const code = await cliMain(['modelos', 'listar', '--json'], { home, stdout: out.flujo, stderr: err.flujo });
  assert.equal(code, 0, err.leer());
  const lista = JSON.parse(out.leer());
  assert.equal(lista.length, 4);
  assert.ok(lista.every(m => m.descargado === false));

  const audio = path.join(d.rutas(home).media, 'cli.ogg');
  fs.writeFileSync(audio, 'OggS-falso');
  d.guardarConfig({
    transcripcion: {
      activa: true,
      comando: `"${process.execPath}" -e "process.stdout.write('hola cli')" -- {archivo}`,
      orden: ['comando'],
    },
  }, home);
  const outT = crearSalida();
  const errT = crearSalida();
  const codeT = await cliMain(['transcribir', audio, '--motor', 'comando', '--json'], { home, stdout: outT.flujo, stderr: errT.flujo });
  assert.equal(codeT, 0, errT.leer());
  const tr = JSON.parse(outT.leer());
  assert.deepEqual(tr, { texto: 'hola cli', motor: 'comando', saltos: [] });
});

test('whisper: en macOS cae a ffmpeg si btochasqui-voz --wav falla y selecciona el mejor modelo disponible',
  { skip: process.platform === 'win32' }, async () => {
    const home = tmpHome();
    const dirNativos = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-wav-fb-'));
    const audio = path.join(d.rutas(home).media, 'nota.ogg');
    fs.writeFileSync(audio, 'OggS-falso');
    fs.writeFileSync(path.join(d.rutas(home).modelos, 'small.bin'), 'modelo-small');

    const marcoFfmpeg = path.join(dirNativos, 'uso-ffmpeg');
    const regModelo = path.join(dirNativos, 'modelo.usado');
    escribirScript(dirNativos, 'btochasqui-voz', '#!/bin/sh\necho "wav_fallido: simulado" >&2\nexit 1\n');
    const ffmpeg = escribirScript(dirNativos, 'ffmpeg', `#!/bin/sh
echo si > "${marcoFfmpeg}"
cp "\${10}" "\${15}"
`);
    escribirScript(dirNativos, 'whisper-cli', `#!/bin/sh
echo "$2" > "${regModelo}"
echo "transcrito con small"
`);

    // Configura large-v3-turbo-q5_0 (no descargado), pero small sí existe → debe usar small.
    d.guardarConfig({ transcripcion: { activa: true, orden: ['whisper'], modelo: 'large-v3-turbo-q5_0' } }, home);
    const res = await transcribir('nota.ogg', home, { dirNativos, binarios: { ffmpeg }, plataforma: 'darwin' });
    assert.equal(res.texto, 'transcrito con small');
    assert.equal(res.motor, 'whisper');
    assert.equal(fs.readFileSync(marcoFfmpeg, 'utf8').trim(), 'si');
    assert.equal(path.basename(fs.readFileSync(regModelo, 'utf8').trim()), 'small.bin');
  });

test('MCP: transcribir_audio devuelve texto y motor usado', async () => {
  const home = tmpHome();
  const audio = path.join(d.rutas(home).media, 'voz.ogg');
  fs.writeFileSync(audio, 'OggS-falso');
  d.guardarConfig({
    transcripcion: {
      activa: true,
      orden: ['comando'],
      comando: `"${process.execPath}" -e "process.stdout.write('desde mcp')" -- {archivo}`,
    },
  }, home);

  const motorDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const bin = path.join(motorDir, 'bin', 'btochasqui.mjs');
  const transporte = new StdioClientTransport({
    command: process.execPath,
    args: [bin, 'mcp'],
    cwd: motorDir,
    env: { ...process.env, BTOCHASQUI_HOME: home },
    stderr: 'pipe',
  });
  const cliente = new Client({ name: 'prueba-transcripcion', version: '1.0.0' });
  try {
    await cliente.connect(transporte);
    const resp = await cliente.callTool({ name: 'transcribir_audio', arguments: { archivo: 'voz.ogg' } });
    assert.equal(resp.isError, undefined);
    const crudo = resp.content.find(c => c.type === 'text')?.text || '';
    const jsonInicio = crudo.indexOf('{');
    const parsed = JSON.parse(crudo.slice(jsonInicio));
    assert.deepEqual(parsed, { texto: 'desde mcp', motor: 'comando', saltos: [] });
  } finally {
    await cliente.close();
  }
});

test('apple disponible solo en macOS 26+ (Darwin >= 25); si no, requiere_macos_26',
  { skip: process.platform === 'win32' }, async () => {
    const home = tmpHome();
    const dirNativos = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-mac26-'));
    const audio = path.join(d.rutas(home).media, 'nota.ogg');
    fs.writeFileSync(audio, 'OggS-falso');
    escribirScript(dirNativos, 'btochasqui-voz', '#!/bin/sh\necho "ok apple"\n');
    d.guardarConfig({ transcripcion: { activa: true, orden: ['apple'] } }, home);

    const viejo = estadoMotores(home, { dirNativos, plataforma: 'darwin', release: '24.6.0' });
    assert.deepEqual(viejo.find(m => m.id === 'apple'), {
      id: 'apple',
      disponible: false,
      motivo: 'requiere_macos_26',
    });

    await assert.rejects(
      transcribir('nota.ogg', home, { dirNativos, plataforma: 'darwin', release: '24.6.0' }),
      err => {
        assert.match(err.message, /^transcripcion_sin_motor/);
        assert.deepEqual(err.saltos, [{ motor: 'apple', motivo: 'requiere_macos_26' }]);
        return true;
      },
    );

    const nuevo = estadoMotores(home, { dirNativos, plataforma: 'darwin', release: '25.0.0' });
    assert.deepEqual(nuevo.find(m => m.id === 'apple'), {
      id: 'apple',
      disponible: true,
      motivo: null,
    });
  });

test('con motor explícito no lee ni escribe la caché compartida',
  { skip: process.platform === 'win32' }, async () => {
    const home = tmpHome();
    const dirNativos = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-cache-exp-'));
    const audio = path.join(d.rutas(home).media, 'nota.ogg');
    fs.writeFileSync(audio, 'OggS-falso');
    const cuentaApple = path.join(dirNativos, 'apple.count');
    escribirScript(dirNativos, 'btochasqui-voz', `#!/bin/sh
echo x >> "${cuentaApple}"
echo "desde apple"
`);
    d.guardarConfig({
      transcripcion: {
        activa: true,
        orden: ['apple'],
        comando: `"${process.execPath}" -e "process.stdout.write('desde comando')" -- {archivo}`,
      },
    }, home);

    const rutaCache = `${fs.realpathSync(audio)}.transcripcion.json`;

    // 1. Con motor explícito sin caché previa: no crea .transcripcion.json.
    const r1 = await transcribir('nota.ogg', home, { dirNativos, plataforma: 'darwin', release: '25.0.0', motor: 'comando' });
    assert.equal(r1.texto, 'desde comando');
    assert.equal(r1.motor, 'comando');
    assert.equal(fs.existsSync(rutaCache), false, 'motor explícito no debe escribir caché compartida');

    // 2. Sin motor explícito: sí crea la caché compartida con apple.
    const r2 = await transcribir('nota.ogg', home, { dirNativos, plataforma: 'darwin', release: '25.0.0' });
    assert.equal(r2.texto, 'desde apple');
    assert.equal(fs.existsSync(rutaCache), true);
    assert.equal(fs.readFileSync(cuentaApple, 'utf8').trim().split('\n').length, 1);

    // 3. Con motor explícito igual al de la caché: NO lee la caché (re-ejecuta).
    const r3 = await transcribir('nota.ogg', home, { dirNativos, plataforma: 'darwin', release: '25.0.0', motor: 'apple' });
    assert.equal(r3.texto, 'desde apple');
    assert.equal(fs.readFileSync(cuentaApple, 'utf8').trim().split('\n').length, 2, 'motor explícito no debe leer caché');

    // 4. Con otro motor explícito: devuelve su resultado sin pisar la caché compartida.
    const r4 = await transcribir('nota.ogg', home, { dirNativos, plataforma: 'darwin', release: '25.0.0', motor: 'comando' });
    assert.equal(r4.texto, 'desde comando');
    const cacheGuardada = JSON.parse(fs.readFileSync(rutaCache, 'utf8'));
    assert.equal(cacheGuardada.texto, 'desde apple');
    assert.equal(cacheGuardada.motor, 'apple');
  });

test('ffmpeg usa -nostats -loglevel error, maxBuffer 16 MiB y reporta salida excesiva antes que tiempo agotado',
  { skip: process.platform === 'win32' }, async () => {
    const home = tmpHome();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-ffmpeg7-'));
    const audio = path.join(d.rutas(home).media, 'nota.ogg');
    fs.writeFileSync(audio, 'OggS-falso');
    const argsFile = path.join(dir, 'ffmpeg.args');

    // 1. ffmpeg que escribe 1.5 MiB en stderr (> 1 MiB default de Node, < 16 MiB).
    const ffmpegGrande = escribirScript(dir, 'ffmpeg-grande', `#!/bin/sh
printf '%s\\n' "$@" > "${argsFile}"
"${process.execPath}" -e "process.stderr.write('x'.repeat(1500 * 1024))"
out=""
for a in "$@"; do out="$a"; done
echo wav > "$out"
`);
    d.guardarConfig({
      transcripcion: {
        activa: true,
        orden: ['comando'],
        comando: `"${process.execPath}" -e "process.stdout.write('ok')" -- {wav}`,
      },
    }, home);

    const ok = await transcribir('nota.ogg', home, { binarios: { ffmpeg: ffmpegGrande }, sinCache: true });
    assert.equal(ok.texto, 'ok');
    const args = fs.readFileSync(argsFile, 'utf8').trim().split('\n');
    assert.ok(args.includes('-nostats'), 'debe pasar -nostats');
    const idxLog = args.indexOf('-loglevel');
    assert.ok(idxLog >= 0 && args[idxLog + 1] === 'error', 'debe pasar -loglevel error');

    // 2. Si supera maxBuffer, reporta salida excesiva (no tiempo agotado aunque Node ponga killed=true).
    const ffmpegDesborde = escribirScript(dir, 'ffmpeg-desborde', `#!/bin/sh
"${process.execPath}" -e "process.stderr.write('y'.repeat(4096))"
`);
    await assert.rejects(
      transcribir('nota.ogg', home, {
        binarios: { ffmpeg: ffmpegDesborde },
        maxBuffer: 512,
        tiempoMaximoMs: 10_000,
        sinCache: true,
      }),
      /ffmpeg_salida_demasiada/,
    );
  });

test('cola con tope rechaza más de 10 pedidos esperando con cola_llena y API 429',
  { skip: process.platform === 'win32' }, async t => {
    const home = tmpHome();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-cola10-'));
    const bandera = path.join(dir, 'seguir');
    for (let i = 0; i < 12; i++) {
      fs.writeFileSync(path.join(d.rutas(home).media, `a${i}.ogg`), `ogg-${i}`);
    }
    const script = escribirScript(dir, 'lento.mjs', `
import fs from 'node:fs';
const esperar = () => {
  if (fs.existsSync(${JSON.stringify(bandera)})) {
    process.stdout.write('listo');
    return;
  }
  setTimeout(esperar, 20);
};
esperar();
`);
    d.guardarConfig({
      transcripcion: {
        activa: true,
        orden: ['comando'],
        comando: `"${process.execPath}" "${script}" {archivo}`,
      },
    }, home);

    let api;
    for (let i = 0; !api; i++) {
      d.guardarConfig({ puerto: await puertoLibre() }, home);
      try { api = await iniciarApi({ home }); } catch (e) { if (e.code !== 'EADDRINUSE' || i >= 3) throw e; }
    }
    t.after(() => {
      fs.writeFileSync(bandera, '1');
      return api.cerrar();
    });

    const pedirTr = nombre => fetch(`http://127.0.0.1:${api.puerto}/api/transcribir`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${d.leerToken('agente', home)}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ media: nombre }),
    }).then(async r => ({ estado: r.status, datos: await r.json() }));

    // 1 ejecutando + 10 esperando = 11 aceptados.
    const aceptados = [];
    for (let i = 0; i < 11; i++) aceptados.push(pedirTr(`a${i}.ogg`));
    // Esperar a que las 11 peticiones lleguen al servidor y entren en cola.
    await new Promise(r => setTimeout(r, 80));

    // El 12.º pedido encuentra ya 10 esperando → 429 cola_llena de inmediato.
    // Respaldo de 400 ms para no bloquear si todavía no existe el tope (rojo previo).
    const respaldo = setTimeout(() => { fs.writeFileSync(bandera, '1'); }, 400);
    t.after(() => clearTimeout(respaldo));
    const rechazado = await pedirTr('a11.ogg');
    clearTimeout(respaldo);
    assert.equal(rechazado.estado, 429);
    assert.deepEqual(rechazado.datos, { error: 'cola_llena' });

    fs.writeFileSync(bandera, '1');
    const resultados = await Promise.all(aceptados);
    assert.ok(resultados.every(r => r.estado === 200 && r.datos.texto === 'listo'));
  });

test('GET /api/mensajes no incluye transcripcion cuando la transcripción está apagada', async t => {
  const home = tmpHome();
  const audio = path.join(d.rutas(home).media, 'nota.ogg');
  fs.writeFileSync(audio, 'OggS-falso');
  fs.writeFileSync(`${fs.realpathSync(audio)}.transcripcion.json`, JSON.stringify({
    texto: 'guardada antes',
    motor: 'whisper',
    ts: '2026-11-29T10:00:00.000Z',
  }));
  fs.writeFileSync(d.rutas(home).mensajes, JSON.stringify({
    _id: 'm1',
    ts: '2026-11-29T10:00:00.000Z',
    chat: '593991234567@s.whatsapp.net',
    from: '593991234567',
    fromMe: false,
    type: 'audioMessage',
    text: '',
    media: audio,
  }) + '\n');

  let api;
  for (let i = 0; !api; i++) {
    d.guardarConfig({ puerto: await puertoLibre(), transcripcion: { activa: false } }, home);
    try { api = await iniciarApi({ home }); } catch (e) { if (e.code !== 'EADDRINUSE' || i >= 3) throw e; }
  }
  t.after(() => api.cerrar());

  const pedir = async () => {
    const r = await fetch(`http://127.0.0.1:${api.puerto}/api/mensajes`, {
      headers: { Authorization: `Bearer ${d.leerToken('agente', home)}` },
    });
    return r.json();
  };

  const apagada = await pedir();
  assert.equal(apagada[0].transcripcion, undefined, 'con transcripción apagada no debe adjuntar transcripcion');

  d.guardarConfig({ transcripcion: { activa: true } }, home);
  const encendida = await pedir();
  assert.deepEqual(encendida[0].transcripcion, { texto: 'guardada antes', motor: 'whisper' });
});

test('CLI con servicio vivo delega modelos descargar|quitar y transcribir (media/) en la API; fuera de media/ sigue local', async t => {
  // Parte A: modelos descargar y quitar delegan en la API y muestran progreso.
  const home = tmpHome();
  const datos = crypto.randomBytes(16 * 1024);
  const mitad = Math.floor(datos.length / 2);
  const hash = crypto.createHash('sha256').update(datos).digest('hex');
  const catalogo = [{ clave: 'prueba-cli', tamano: datos.length, sha256: hash }];

  const srvModelos = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Length': String(datos.length) });
    res.write(datos.subarray(0, mitad));
    setTimeout(() => res.end(datos.subarray(mitad)), 60);
  });
  await new Promise((ok, falla) => { srvModelos.once('error', falla); srvModelos.listen(0, '127.0.0.1', ok); });
  t.after(() => new Promise(ok => srvModelos.close(ok)));
  const urlBase = `http://127.0.0.1:${srvModelos.address().port}`;

  let api;
  for (let i = 0; !api; i++) {
    d.guardarConfig({ puerto: await puertoLibre() }, home);
    try { api = await iniciarApi({ home, opcionesModelos: { urlBase, catalogo } }); }
    catch (e) { if (e.code !== 'EADDRINUSE' || i >= 3) throw e; }
  }
  d.tomarCandado(home);
  t.after(async () => {
    d.liberarCandado(home);
    await api.cerrar();
  });

  const outDesc = crearSalida();
  const errDesc = crearSalida();
  const codeDesc = await cliMain(['modelos', 'descargar', 'prueba-cli'], {
    home, stdout: outDesc.flujo, stderr: errDesc.flujo, sondeoMs: 20,
  });
  assert.equal(codeDesc, 0, errDesc.leer());
  assert.match(outDesc.leer(), /prueba-cli:.*%/, 'debe mostrar progreso consultando la API');
  assert.match(outDesc.leer(), /Modelo prueba-cli descargado\./);
  const binRuta = path.join(d.rutas(home).modelos, 'prueba-cli.bin');
  assert.deepEqual(fs.readFileSync(binRuta), datos);

  const outQuit = crearSalida();
  const errQuit = crearSalida();
  const codeQuit = await cliMain(['modelos', 'quitar', 'prueba-cli'], {
    home, stdout: outQuit.flujo, stderr: errQuit.flujo,
  });
  assert.equal(codeQuit, 0, errQuit.leer());
  assert.equal(fs.existsSync(binRuta), false);

  // Parte B: btochasqui transcribir con servicio vivo pasa por POST /api/transcribir para media/,
  // y sigue local para una ruta absoluta fuera de media/.
  const homeTr = tmpHome();
  const enMedia = path.join(d.rutas(homeTr).media, 'nota.ogg');
  const fueraMedia = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-ext-')), 'externo.ogg');
  fs.writeFileSync(enMedia, 'ogg-media');
  fs.writeFileSync(fueraMedia, 'ogg-externo');

  const llamadasApi = [];
  const espia = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'GET' && u.pathname === '/api/identidad') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ prueba: d.pruebaIdentidad(u.searchParams.get('reto'), homeTr) }));
      return;
    }
    if (req.method === 'POST' && u.pathname === '/api/transcribir') {
      let raw = '';
      for await (const c of req) raw += c;
      llamadasApi.push(JSON.parse(raw));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ texto: 'desde api servicio', motor: 'comando', saltos: [] }));
      return;
    }
    res.writeHead(404);
    res.end('{}');
  });
  await new Promise((ok, falla) => { espia.once('error', falla); espia.listen(0, '127.0.0.1', ok); });
  t.after(() => new Promise(ok => espia.close(ok)));

  d.guardarConfig({
    puerto: espia.address().port,
    transcripcion: {
      activa: true,
      orden: ['comando'],
      comando: `"${process.execPath}" -e "process.stdout.write('desde local cli')" -- {archivo}`,
    },
  }, homeTr);
  d.tomarCandado(homeTr);
  t.after(() => d.liberarCandado(homeTr));

  const outM = crearSalida();
  const errM = crearSalida();
  const codeM = await cliMain(['transcribir', enMedia, '--motor', 'comando', '--json'], {
    home: homeTr, stdout: outM.flujo, stderr: errM.flujo,
  });
  assert.equal(codeM, 0, errM.leer());
  assert.deepEqual(JSON.parse(outM.leer()), { texto: 'desde api servicio', motor: 'comando', saltos: [] });
  assert.deepEqual(llamadasApi, [{ media: 'nota.ogg', motor: 'comando' }]);

  const outExt = crearSalida();
  const errExt = crearSalida();
  const codeExt = await cliMain(['transcribir', fueraMedia, '--json'], {
    home: homeTr, stdout: outExt.flujo, stderr: errExt.flujo,
  });
  assert.equal(codeExt, 0, errExt.leer());
  assert.deepEqual(JSON.parse(outExt.leer()), { texto: 'desde local cli', motor: 'comando', saltos: [] });
  assert.equal(llamadasApi.length, 1, 'ruta absoluta fuera de media/ no debe ir a la API');
});

test('CLI: una ruta absoluta se transcribe aunque media/ aún no exista (instalación recién hecha)', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-tr-sinmedia-'));
  d.guardarConfig({ transcripcion: { activa: true, orden: ['comando'],
    comando: `"${process.execPath}" -e "process.stdout.write('ok')" -- {archivo}` } }, home);
  fs.rmSync(d.rutas(home).media, { recursive: true, force: true });
  const audio = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-audio-')), 'nota.ogg');
  fs.writeFileSync(audio, 'OggS-falso');
  const dirVacio = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-vacio-'));
  const res = await transcribir(audio, home, { permitirAbsoluta: true, dirNativos: dirVacio, plataforma: 'linux' });
  assert.equal(res.texto, 'ok');
  // Sin permiso de ruta absoluta sigue rechazándose.
  await assert.rejects(transcribir(audio, home, { dirNativos: dirVacio, plataforma: 'linux' }), /archivo_invalido|archivo_no_existe/);
});
