import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import * as d from '../src/datos.mjs';
import { iniciarApi } from '../src/api.mjs';
import * as modelos from '../src/modelos.mjs';

before(() => {
  process.env.BTOCHASQUI_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-modelos-env-'));
});

const tmpHome = () => {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-modelos-'));
  d.prepararHome(h);
  return h;
};

function puertoLibre() {
  return new Promise((ok, falla) => {
    const s = net.createServer();
    s.once('error', falla);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); });
  });
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

// Servidor HTTP local controlable: puede cortar a la mitad, atender Range (206),
// devolver 200 completo ignorando Range, o entregar datos alterados.
async function iniciarServidorModelos(t, manejador) {
  const peticiones = [];
  const servidor = http.createServer((req, res) => {
    peticiones.push({ method: req.method, url: req.url, range: req.headers.range || null });
    manejador(req, res, peticiones.length);
  });
  await new Promise((ok, falla) => {
    servidor.once('error', falla);
    servidor.listen(0, '127.0.0.1', ok);
  });
  t.after(() => new Promise(ok => {
    servidor.close(ok);
    servidor.closeAllConnections?.();
  }));
  const { port } = servidor.address();
  return { urlBase: `http://127.0.0.1:${port}`, peticiones };
}

test('catálogo fijo: contiene los 4 modelos esperados en orden de preferencia con SHA y tamaño', () => {
  assert.deepEqual(
    modelos.CATALOGO.map(m => m.clave),
    ['large-v3-turbo', 'large-v3-turbo-q5_0', 'small', 'base'],
  );
  const esperado = {
    'large-v3-turbo': { tamano: 1624555275, sha256: '1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69' },
    'large-v3-turbo-q5_0': { tamano: 574041195, sha256: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2' },
    small: { tamano: 487601967, sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b' },
    base: { tamano: 147951465, sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe' },
  };
  for (const m of modelos.CATALOGO) {
    assert.equal(m.tamano, esperado[m.clave].tamano);
    assert.equal(m.sha256, esperado[m.clave].sha256);
    assert.equal(
      modelos.urlDeModelo(m.clave),
      `https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-${m.clave}.bin`,
    );
  }
});

test('CA-02: descarga cortada a la mitad reanuda con Range, verifica SHA-256 y deja .bin 0600', async t => {
  const home = tmpHome();
  const datos = crypto.randomBytes(64 * 1024);
  const mitad = Math.floor(datos.length / 2);
  const catalogo = [{ clave: 'base', tamano: datos.length, sha256: sha256(datos) }];

  const { urlBase, peticiones } = await iniciarServidorModelos(t, (req, res, n) => {
    assert.equal(req.url, '/ggml-base.bin');
    if (n === 1) {
      res.writeHead(200, { 'Content-Length': String(datos.length), 'Accept-Ranges': 'bytes' });
      res.write(datos.subarray(0, mitad));
      // Da margen a que el cliente reciba y escriba la primera mitad antes del corte.
      setTimeout(() => res.destroy(), 30);
      return;
    }
    const m = /^bytes=(\d+)-$/.exec(req.headers.range || '');
    assert.ok(m, 'la 2.ª petición debe traer cabecera Range');
    const inicio = Number(m[1]);
    assert.equal(inicio, mitad);
    const resto = datos.subarray(inicio);
    res.writeHead(206, {
      'Content-Length': String(resto.length),
      'Content-Range': `bytes ${inicio}-${datos.length - 1}/${datos.length}`,
    });
    res.end(resto);
  });

  const parcial = path.join(d.rutas(home).modelos, 'base.bin.parcial');
  const final = path.join(d.rutas(home).modelos, 'base.bin');

  await assert.rejects(
    modelos.descargar('base', home, { urlBase, catalogo }),
    /descarga_interrumpida/,
  );
  assert.equal(fs.existsSync(final), false, 'tras el corte no debe existir .bin');
  assert.equal(fs.statSync(parcial).size, mitad, 'debe conservar el .parcial con la mitad');

  const res = await modelos.descargar('base', home, { urlBase, catalogo });
  assert.equal(res.descargado, true);
  assert.equal(peticiones.length, 2);
  assert.equal(peticiones[0].range, null);
  assert.equal(peticiones[1].range, `bytes=${mitad}-`);
  assert.equal(fs.existsSync(parcial), false, 'el .parcial se renombra a .bin');
  assert.deepEqual(fs.readFileSync(final), datos);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(final).mode & 0o777, 0o600);
  }
});

test('CA-02: si el servidor responde 200 a un Range, reinicia desde cero y completa válido', async t => {
  const home = tmpHome();
  const datos = crypto.randomBytes(32 * 1024);
  const catalogo = [{ clave: 'base', tamano: datos.length, sha256: sha256(datos) }];
  fs.mkdirSync(d.rutas(home).modelos, { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(d.rutas(home).modelos, 'base.bin.parcial'), Buffer.from('basura-parcial'));

  const { urlBase, peticiones } = await iniciarServidorModelos(t, (req, res) => {
    res.writeHead(200, { 'Content-Length': String(datos.length) });
    res.end(datos);
  });

  const res = await modelos.descargar('base', home, { urlBase, catalogo });
  assert.equal(res.descargado, true);
  assert.match(peticiones[0].range, /^bytes=\d+-$/);
  assert.deepEqual(fs.readFileSync(path.join(d.rutas(home).modelos, 'base.bin')), datos);
});

test('CA-02: respuesta que termina limpia antes de tiempo conserva el parcial y luego reanuda', async t => {
  const home = tmpHome();
  const datos = crypto.randomBytes(32 * 1024);
  const mitad = datos.length / 2;
  const catalogo = [{ clave: 'base', tamano: datos.length, sha256: sha256(datos) }];

  // Sin Content-Length (chunked): el cliente no puede saber que faltan bytes.
  const { urlBase, peticiones } = await iniciarServidorModelos(t, (req, res, n) => {
    if (n === 1) { res.writeHead(200); res.end(datos.subarray(0, mitad)); return; }
    res.writeHead(206, { 'Content-Range': `bytes ${mitad}-${datos.length - 1}/${datos.length}` });
    res.end(datos.subarray(mitad));
  });

  await assert.rejects(modelos.descargar('base', home, { urlBase, catalogo }), /descarga_interrumpida/);
  assert.equal(fs.statSync(path.join(d.rutas(home).modelos, 'base.bin.parcial')).size, mitad);
  const res = await modelos.descargar('base', home, { urlBase, catalogo });
  assert.equal(res.descargado, true);
  assert.equal(peticiones[1].range, `bytes=${mitad}-`);
});

test('CA-02: archivo alterado da modelo_corrupto, borra parcial y no deja .bin', async t => {
  const home = tmpHome();
  const original = crypto.randomBytes(16 * 1024);
  const alterado = Buffer.from(original);
  alterado[100] ^= 0xff;
  const catalogo = [{ clave: 'small', tamano: original.length, sha256: sha256(original) }];

  const { urlBase } = await iniciarServidorModelos(t, (_req, res) => {
    res.writeHead(200, { 'Content-Length': String(alterado.length) });
    res.end(alterado);
  });

  await assert.rejects(
    modelos.descargar('small', home, { urlBase, catalogo }),
    /modelo_corrupto/,
  );
  assert.equal(fs.existsSync(path.join(d.rutas(home).modelos, 'small.bin')), false);
  assert.equal(fs.existsSync(path.join(d.rutas(home).modelos, 'small.bin.parcial')), false);
});

test('CA-02: clave desconocida se rechaza; espacio insuficiente da disco_insuficiente', async () => {
  const home = tmpHome();
  await assert.rejects(modelos.descargar('no-existe', home), /modelo_desconocido/);
  assert.throws(() => modelos.quitar('no-existe', home), /modelo_desconocido/);
  assert.throws(() => modelos.quitar('../config', home), /modelo_desconocido/);

  await assert.rejects(
    modelos.descargar('base', home, { margenDiscoBytes: Number.MAX_SAFE_INTEGER }),
    /disco_insuficiente/,
  );
});

test('una descarga a la vez, pausar conserva parcial y quitar borra solo esa clave', async t => {
  const home = tmpHome();
  const datos = crypto.randomBytes(64 * 1024);
  const catalogo = [
    { clave: 'base', tamano: datos.length, sha256: sha256(datos) },
    { clave: 'small', tamano: datos.length, sha256: sha256(datos) },
  ];

  // Servidor que envía un trozo y deja abierta la conexión hasta que el cliente aborte.
  let primerTrozoEnviado;
  const listo = new Promise(ok => { primerTrozoEnviado = ok; });
  const { urlBase } = await iniciarServidorModelos(t, (req, res) => {
    res.writeHead(200, { 'Content-Length': String(datos.length) });
    res.write(datos.subarray(0, 8192), () => primerTrozoEnviado());
    req.on('close', () => res.end());
  });

  const enCurso = modelos.descargar('base', home, { urlBase, catalogo });
  await listo;
  // Esperar un tick a que el cliente procese el primer trozo.
  await new Promise(r => setTimeout(r, 40));

  const estado = modelos.listarModelos(home, { catalogo });
  const itemBase = estado.find(m => m.clave === 'base');
  assert.equal(itemBase.descargando, true);
  assert.ok(itemBase.bytes >= 8192);

  await assert.rejects(
    modelos.descargar('small', home, { urlBase, catalogo }),
    /descarga_en_curso/,
  );
  assert.throws(() => modelos.quitar('base', home, { catalogo }), /descarga_en_curso/);

  await modelos.pausar('base', home, { catalogo });
  const resultado = await enCurso;
  assert.equal(resultado.pausado, true);
  assert.ok(fs.existsSync(path.join(d.rutas(home).modelos, 'base.bin.parcial')));

  // Un archivo ajeno en modelos/ no debe borrarse con quitar('base').
  const otro = path.join(d.rutas(home).modelos, 'small.bin');
  fs.writeFileSync(otro, 'intacto');
  modelos.quitar('base', home, { catalogo });
  assert.equal(fs.existsSync(path.join(d.rutas(home).modelos, 'base.bin.parcial')), false);
  assert.equal(fs.readFileSync(otro, 'utf8'), 'intacto');
});

test('CA-02 API: rutas de modelos y estado de transcripción exigen token de panel (agente → 403)', async t => {
  const home = tmpHome();
  let api;
  for (let i = 0; !api; i++) {
    d.guardarConfig({ puerto: await puertoLibre() }, home);
    try { api = await iniciarApi({ home }); } catch (e) { if (e.code !== 'EADDRINUSE' || i >= 3) throw e; }
  }
  t.after(() => api.cerrar());
  const base = `http://127.0.0.1:${api.puerto}`;
  const pedir = async (metodo, camino, { tipo = 'agente', cuerpo } = {}) => {
    const r = await fetch(base + camino, {
      method: metodo,
      headers: {
        Authorization: `Bearer ${d.leerToken(tipo, home)}`,
        ...(cuerpo === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    return { estado: r.status, datos: await r.json() };
  };

  for (const [metodo, camino] of [
    ['GET', '/api/transcripcion/estado'],
    ['POST', '/api/transcripcion/modelos/base/descargar'],
    ['POST', '/api/transcripcion/modelos/base/pausar'],
    ['DELETE', '/api/transcripcion/modelos/base'],
  ]) {
    const r = await pedir(metodo, camino, { tipo: 'agente', cuerpo: metodo === 'POST' ? {} : undefined });
    assert.equal(r.estado, 403, `${metodo} ${camino}`);
    assert.deepEqual(r.datos, { error: 'requiere_token_panel' });
  }

  const estado = await pedir('GET', '/api/transcripcion/estado', { tipo: 'panel' });
  assert.equal(estado.estado, 200);
  assert.equal(estado.datos.activa, false);
  assert.deepEqual(estado.datos.orden, ['whisper', 'apple']);
  assert.equal(estado.datos.idioma, 'es');
  assert.equal(estado.datos.modelo, 'large-v3-turbo-q5_0');
  assert.equal(estado.datos.modelos.length, 4);
  assert.equal(estado.datos.motores.length, 3);

  const mala = await pedir('POST', '/api/transcripcion/modelos/inventado/descargar', { tipo: 'panel', cuerpo: {} });
  assert.equal(mala.estado, 400);
  assert.equal(mala.datos.error, 'modelo_desconocido');
});

test('API modelos: 202 en segundo plano, 409 al quitar durante descarga, pausar 200, reanudar y quitar 200', async t => {
  const home = tmpHome();
  const datos = crypto.randomBytes(64 * 1024);
  const mitad = Math.floor(datos.length / 2);
  const catalogo = [{ clave: 'base', tamano: datos.length, sha256: sha256(datos) }];

  let primeraParteEnviada;
  const listo = new Promise(ok => { primeraParteEnviada = ok; });
  const { urlBase, peticiones } = await iniciarServidorModelos(t, (req, res, n) => {
    if (n === 1) {
      res.writeHead(200, { 'Content-Length': String(datos.length), 'Accept-Ranges': 'bytes' });
      res.write(datos.subarray(0, mitad), () => primeraParteEnviada());
      req.on('close', () => res.end());
      return;
    }
    const m = /^bytes=(\d+)-$/.exec(req.headers.range || '');
    const inicio = m ? Number(m[1]) : 0;
    const resto = datos.subarray(inicio);
    res.writeHead(m ? 206 : 200, {
      'Content-Length': String(resto.length),
      ...(m ? { 'Content-Range': `bytes ${inicio}-${datos.length - 1}/${datos.length}` } : {}),
    });
    res.end(resto);
  });

  let api;
  for (let i = 0; !api; i++) {
    d.guardarConfig({ puerto: await puertoLibre() }, home);
    try { api = await iniciarApi({ home, opcionesModelos: { urlBase, catalogo } }); }
    catch (e) { if (e.code !== 'EADDRINUSE' || i >= 3) throw e; }
  }
  t.after(() => api.cerrar());

  const base = `http://127.0.0.1:${api.puerto}`;
  const panel = async (metodo, camino, cuerpo) => {
    const r = await fetch(base + camino, {
      method: metodo,
      headers: {
        Authorization: `Bearer ${d.leerToken('panel', home)}`,
        ...(cuerpo === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    return { estado: r.status, datos: await r.json() };
  };

  const inicio = await panel('POST', '/api/transcripcion/modelos/base/descargar', {});
  assert.equal(inicio.estado, 202);
  assert.deepEqual(inicio.datos, { estado: 'descargando' });

  await listo;
  await new Promise(r => setTimeout(r, 40));

  // Mientras descarga: 409 en quitar y en iniciar otra descarga.
  assert.equal((await panel('DELETE', '/api/transcripcion/modelos/base')).estado, 409);
  assert.equal((await panel('POST', '/api/transcripcion/modelos/base/descargar', {})).estado, 409);

  // Pausar conserva el parcial.
  const pausa = await panel('POST', '/api/transcripcion/modelos/base/pausar', {});
  assert.equal(pausa.estado, 200);
  const trasPausa = await panel('GET', '/api/transcripcion/estado');
  assert.equal(trasPausa.datos.modelos[0].descargando, false);
  assert.equal(trasPausa.datos.modelos[0].parcial, mitad);

  // Reanudar completa en segundo plano usando Range.
  assert.equal((await panel('POST', '/api/transcripcion/modelos/base/descargar', {})).estado, 202);
  for (let i = 0; i < 40; i++) {
    const st = (await panel('GET', '/api/transcripcion/estado')).datos.modelos[0];
    if (st.descargado) break;
    await new Promise(r => setTimeout(r, 25));
  }
  const fin = (await panel('GET', '/api/transcripcion/estado')).datos.modelos[0];
  assert.equal(fin.descargado, true);
  assert.equal(fin.error, null);
  assert.equal(peticiones[1].range, `bytes=${mitad}-`);

  // Quitar elimina el .bin.
  const quitado = await panel('DELETE', '/api/transcripcion/modelos/base');
  assert.equal(quitado.estado, 200);
  assert.equal((await panel('GET', '/api/transcripcion/estado')).datos.modelos[0].descargado, false);
});

test('POST .../descargar comprueba espacio (507) y descarga_en_curso (409) antes de responder 202', async t => {
  const home = tmpHome();
  const datos = crypto.randomBytes(16 * 1024);
  const catalogo = [{ clave: 'base', tamano: datos.length, sha256: sha256(datos) }];
  const { urlBase, peticiones } = await iniciarServidorModelos(t, (_req, res) => {
    res.writeHead(200, { 'Content-Length': String(datos.length) });
    res.end(datos);
  });

  let api;
  for (let i = 0; !api; i++) {
    d.guardarConfig({ puerto: await puertoLibre() }, home);
    try {
      api = await iniciarApi({
        home,
        opcionesModelos: { urlBase, catalogo, margenDiscoBytes: Number.MAX_SAFE_INTEGER },
      });
    } catch (e) { if (e.code !== 'EADDRINUSE' || i >= 3) throw e; }
  }
  t.after(() => api.cerrar());

  const r = await fetch(`http://127.0.0.1:${api.puerto}/api/transcripcion/modelos/base/descargar`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${d.leerToken('panel', home)}`, 'Content-Type': 'application/json' },
    body: '{}',
  });
  const cuerpo = await r.json();
  assert.equal(r.status, 507);
  assert.deepEqual(cuerpo, { error: 'disco_insuficiente' });
  assert.equal(peticiones.length, 0, 'no debe iniciar petición HTTP si no alcanza el disco');
});

test('descarga sin datos durante inactividadMs aborta con descarga_interrumpida: sin datos y conserva parcial', async t => {
  const home = tmpHome();
  const datos = crypto.randomBytes(32 * 1024);
  const trozo = 4096;
  const catalogo = [{ clave: 'base', tamano: datos.length, sha256: sha256(datos) }];

  const conexiones = [];
  const { urlBase } = await iniciarServidorModelos(t, (req, res) => {
    conexiones.push(res);
    res.writeHead(200, { 'Content-Length': String(datos.length) });
    res.write(datos.subarray(0, trozo));
    req.on('close', () => res.destroy());
  });
  t.after(async () => {
    for (const c of conexiones) c.destroy();
    await modelos.pausar('base', home, { catalogo }).catch(() => {});
  });

  const descarga = modelos.descargar('base', home, { urlBase, catalogo, inactividadMs: 80 });
  descarga.catch(() => {});
  const tope = new Promise((_, falla) => setTimeout(() => falla(new Error('timeout_prueba_sin_inactividad')), 400));
  await assert.rejects(
    Promise.race([descarga, tope]),
    /descarga_interrumpida: sin datos/,
  );
  const parcial = path.join(d.rutas(home).modelos, 'base.bin.parcial');
  assert.equal(fs.statSync(parcial).size, trozo, 'debe conservar el avance parcial');
  assert.equal(fs.existsSync(path.join(d.rutas(home).modelos, 'base.bin')), false);
});

test('descarga que supera tamano aborta de inmediato con modelo_corrupto y borra parcial', async t => {
  const home = tmpHome();
  const datos = crypto.randomBytes(8 * 1024);
  const catalogo = [{ clave: 'base', tamano: datos.length, sha256: sha256(datos) }];

  const conexiones = [];
  const { urlBase } = await iniciarServidorModelos(t, (req, res) => {
    conexiones.push(res);
    res.writeHead(200);
    // Envía más bytes que tamano y mantiene la conexión abierta para probar el aborto inmediato.
    res.write(Buffer.concat([datos, Buffer.alloc(1024, 0x41)]));
    req.on('close', () => res.destroy());
  });
  t.after(async () => {
    for (const c of conexiones) c.destroy();
    await modelos.pausar('base', home, { catalogo }).catch(() => {});
  });

  const descarga = modelos.descargar('base', home, { urlBase, catalogo, inactividadMs: 5000 });
  descarga.catch(() => {});
  const tope = new Promise((_, falla) => setTimeout(() => falla(new Error('timeout_prueba_exceso_tamano')), 400));
  await assert.rejects(
    Promise.race([descarga, tope]),
    /modelo_corrupto/,
  );
  assert.equal(fs.existsSync(path.join(d.rutas(home).modelos, 'base.bin.parcial')), false, 'debe borrar el parcial');
  assert.equal(fs.existsSync(path.join(d.rutas(home).modelos, 'base.bin')), false);
});
