import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import * as d from '../src/datos.mjs';

const motor = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const bin = path.join(motor, 'bin', 'btochasqui.mjs');

test('MCP publica siete herramientas y enviar_mensaje queda pendiente', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-mcp-'));
  const transporte = new StdioClientTransport({
    command: process.execPath,
    args: [bin, 'mcp'],
    cwd: motor,
    env: { ...process.env, BTOCHASQUI_HOME: home },
    stderr: 'pipe',
  });
  const cliente = new Client({ name: 'prueba-btochasqui', version: '1.0.0' });

  try {
    await cliente.connect(transporte);
    const listado = await cliente.listTools();
    const nombres = listado.tools.map(h => h.name).sort();
    assert.deepEqual(nombres, [
      'buscar_contacto',
      'enviar_mensaje',
      'estado',
      'leer_mensajes',
      'listar_chats',
      'transcribir_audio',
      'ver_bandeja',
    ]);
    assert.equal(nombres.some(n => /aprobar|rechazar/.test(n)), false);

    const respuesta = await cliente.callTool({
      name: 'enviar_mensaje',
      arguments: { para: '593991234567', texto: 'desde MCP' },
    });
    assert.equal(respuesta.isError, undefined);
    const texto = respuesta.content.find(c => c.type === 'text')?.text || '';
    assert.match(texto, /aprobación humana/);
    const pendientes = fs.readdirSync(path.join(home, 'bandeja', 'pendientes'));
    assert.equal(pendientes.length, 1);
    const trabajo = JSON.parse(fs.readFileSync(path.join(home, 'bandeja', 'pendientes', pendientes[0]), 'utf8'));
    assert.equal(trabajo.origen, 'mcp');
    assert.equal(trabajo.to, '593991234567');
  } finally {
    await cliente.close();
  }
});

test('MCP transcribir_audio atrapa errores y devuelve solo código y saltos saneados sin stderr ni rutas', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-mcp-err-'));
  d.prepararHome(home);
  const audio = path.join(d.rutas(home).media, 'nota.ogg');
  fs.writeFileSync(audio, 'ogg');
  const secreto = 'SECRETO_STDERR_PRIVADO_/etc/shadow_no_filtrar';
  d.guardarConfig({
    transcripcion: {
      activa: true,
      orden: ['whisper', 'comando'],
      comando: `"${process.execPath}" -e "process.stderr.write('${secreto}'); process.exit(2)" -- {archivo}`,
    },
  }, home);

  const transporte = new StdioClientTransport({
    command: process.execPath,
    args: [bin, 'mcp'],
    cwd: motor,
    env: { ...process.env, BTOCHASQUI_HOME: home },
    stderr: 'pipe',
  });
  const cliente = new Client({ name: 'prueba-btochasqui-err', version: '1.0.0' });
  try {
    await cliente.connect(transporte);

    // 1. Varios motores fallan: devuelve transcripcion_sin_motor + saltos saneados, nunca stderr ni rutas.
    const resp = await cliente.callTool({ name: 'transcribir_audio', arguments: { archivo: 'nota.ogg' } });
    assert.equal(resp.isError, true);
    const texto = resp.content.find(c => c.type === 'text')?.text || '';
    assert.equal(texto.includes(secreto), false, 'nunca debe filtrar stderr');
    assert.equal(texto.includes(home), false, 'nunca debe filtrar rutas');
    const datos = JSON.parse(texto);
    assert.equal(datos.error, 'transcripcion_sin_motor');
    assert.equal(datos.saltos.length, 2);
    assert.equal(datos.saltos[0].motor, 'whisper');
    assert.match(datos.saltos[0].motivo, /^[a-z0-9_]+$/);
    assert.deepEqual(datos.saltos[1], { motor: 'comando', motivo: 'transcripcion_fallida' });

    // 2. Solo motor comando: devuelve código limpio sin stderr.
    d.guardarConfig({ transcripcion: { orden: ['comando'] } }, home);
    const resp2 = await cliente.callTool({ name: 'transcribir_audio', arguments: { archivo: 'nota.ogg' } });
    assert.equal(resp2.isError, true);
    const texto2 = resp2.content.find(c => c.type === 'text')?.text || '';
    assert.equal(texto2.includes(secreto), false);
    assert.deepEqual(JSON.parse(texto2), { error: 'transcripcion_fallida' });

    // 3. Ruta fuera de media/: solo código archivo_invalido sin detalle de ruta.
    const resp3 = await cliente.callTool({ name: 'transcribir_audio', arguments: { archivo: '../config.json' } });
    assert.equal(resp3.isError, true);
    assert.deepEqual(JSON.parse(resp3.content.find(c => c.type === 'text')?.text || ''), { error: 'archivo_invalido' });
  } finally {
    await cliente.close();
  }
});

test('005: MCP enviar_mensaje a grupo respeta permitirEnvio y siempre queda pendiente aunque aprobacion sea automatica', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-mcp-grupo-'));
  const r = d.prepararHome(home);
  const grupo = '120363000000000888@g.us';
  fs.writeFileSync(r.grupos, JSON.stringify({ [grupo]: 'Grupo MCP' }));
  d.guardarConfig({ aprobacion: 'automatica' }, home);

  const transporte = new StdioClientTransport({
    command: process.execPath,
    args: [bin, 'mcp'],
    cwd: motor,
    env: { ...process.env, BTOCHASQUI_HOME: home },
    stderr: 'pipe',
  });
  const cliente = new Client({ name: 'prueba-btochasqui-grupo', version: '1.0.0' });
  try {
    await cliente.connect(transporte);
    // Apagado → error envio_a_grupos_desactivado.
    const off = await cliente.callTool({ name: 'enviar_mensaje', arguments: { para: grupo, texto: 'hola' } });
    assert.equal(off.isError, true);
    assert.match(off.content.find(c => c.type === 'text')?.text || '', /envio_a_grupos_desactivado/);

    // Encendido: desconocido → error grupo_desconocido; conocido → siempre pendiente.
    d.guardarConfig({ grupos: { permitirEnvio: true } }, home);
    const desc = await cliente.callTool({ name: 'enviar_mensaje', arguments: { para: '120363000000000999@g.us', texto: 'hola' } });
    assert.equal(desc.isError, true);
    assert.match(desc.content.find(c => c.type === 'text')?.text || '', /grupo_desconocido/);

    const ok = await cliente.callTool({ name: 'enviar_mensaje', arguments: { para: grupo, texto: 'propuesta mcp' } });
    assert.equal(ok.isError, undefined);
    assert.match(ok.content.find(c => c.type === 'text')?.text || '', /aprobación humana/);
    assert.equal(d.listarBandeja(home).salida.length, 0);
    const pendientes = d.listarBandeja(home).pendientes;
    assert.equal(pendientes.length, 1);
    assert.equal(pendientes[0].to, grupo);
    assert.equal(pendientes[0].origen, 'mcp');
  } finally {
    await cliente.close();
  }
});
