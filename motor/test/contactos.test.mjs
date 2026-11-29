import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  agregar,
  buscar,
  escribirLibreta,
  importar,
  leerLibreta,
  normalizarNumero,
  resolverDestino,
} from '../src/contactos.mjs';

const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-contactos-'));

function prepararPais(home, pais = 'EC') {
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, 'config.json'), JSON.stringify({ pais }));
}

test('normaliza con ISO, prefijo, cuenta vinculada y exige contexto para nacionales', () => {
  const h = tmpHome();
  fs.writeFileSync(path.join(h, 'estado.json'), JSON.stringify({ cuenta: '593991234567' }));
  assert.equal(normalizarNumero('099 123 4567', 'EC'), '593991234567');
  assert.equal(normalizarNumero('099-123-4567', '593'), '593991234567');
  assert.equal(normalizarNumero('0991234567', '', h), '593991234567');
  assert.equal(normalizarNumero('+593 99 123 4567', ''), '593991234567');
  assert.equal(normalizarNumero('593991234567', '', h), '593991234567');
  assert.equal(normalizarNumero('0991234567', '', tmpHome()), null);
});

test('busca todas las palabras sin orden, tildes ni mayusculas y normaliza un nacional', () => {
  const h = tmpHome(); prepararPais(h);
  agregar('IBARRA ROSERO SANDRA', '+593 99 123 4567', 'Compras Públicas', h);
  assert.deepEqual(buscar('sandra compras', h).map(x => x.nombre), ['IBARRA ROSERO SANDRA']);
  assert.deepEqual(buscar('PUBLICAS ibarra', h).map(x => x.nombre), ['IBARRA ROSERO SANDRA']);
  assert.equal(buscar('0991234567', h)[0].numero, '593991234567');
});

test('importa vCard con dos TEL, linea plegada y quoted-printable', () => {
  const h = tmpHome(); prepararPais(h);
  const contenido = [
    'BEGIN:VCARD',
    'VERSION:3.0',
    'FN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:Jos=C3=A9=20P=C3=A9rez=20',
    ' de Compras',
    'TEL;TYPE=CELL:0991234567',
    'TEL;TYPE=WORK:+593 98 765 4321',
    'ORG:Empresa Ejemplo',
    'TITLE:Gerente',
    'END:VCARD',
  ].join('\r\n');
  const resumen = importar({ formato: 'vcf', contenido }, h);
  const filas = leerLibreta(h);
  assert.equal(resumen.nuevos, 2);
  assert.equal(filas.length, 2);
  assert.ok(filas.every(f => f.nombre === 'José Pérez de Compras'));
  assert.ok(filas.every(f => f.nota.includes('Empresa Ejemplo') && f.nota.includes('Gerente')));
});

test('importa CSV de Google con varios telefonos separados por :::', () => {
  const h = tmpHome(); prepararPais(h);
  const contenido = [
    'First Name,Last Name,Name,Organization Name,Phone 1 - Value',
    'Ana,Pérez,,Institución,"0991234567 ::: +593 98 765 4321"',
  ].join('\n');
  const resumen = importar({ formato: 'csv', contenido }, h);
  assert.equal(resumen.nuevos, 2);
  assert.deepEqual(leerLibreta(h).map(f => f.nombre), ['Ana Pérez', 'Ana Pérez']);
  assert.ok(leerLibreta(h).every(f => f.nota.includes('Institución')));
});

test('fusion idempotente: manual gana, conserva notas y registra el nombre perdedor', () => {
  const h = tmpHome(); prepararPais(h);
  agregar('Nombre Manual', '0991234567', 'nota propia; segmento irremplazable', h);
  const vcf = [
    'BEGIN:VCARD',
    'VERSION:4.0',
    'FN:Nombre de Archivo',
    'TEL:0991234567',
    'ORG:Otra Organización',
    'END:VCARD',
  ].join('\n');
  const primera = importar({ formato: 'vcf', contenido: vcf }, h);
  const despuesPrimera = leerLibreta(h);
  const segunda = importar({ formato: 'vcf', contenido: vcf }, h);
  assert.equal(primera.actualizados, 1);
  assert.equal(segunda.actualizados, 0);
  assert.deepEqual(leerLibreta(h), despuesPrimera);
  const fila = despuesPrimera[0];
  assert.equal(fila.nombre, 'Nombre Manual');
  assert.match(fila.origen, /manual/);
  assert.match(fila.origen, /vcf/);
  assert.ok(fila.nota.includes('nota propia'));
  assert.ok(fila.nota.includes('segmento irremplazable'));
  assert.ok(fila.nota.includes('también «Nombre de Archivo»'));
});

test('la guarda aborta antes de escribir si se pierde una fila o un segmento de nota', () => {
  const h = tmpHome();
  const originales = [
    { nombre: 'Ana Uno', numero: '593991234567', nota: 'uno; dos', origen: 'manual' },
    { nombre: 'Beto Dos', numero: '593987654321', nota: 'tres', origen: 'manual' },
  ];
  escribirLibreta(originales, h);
  const ruta = path.join(h, 'contactos.tsv');
  const antes = fs.readFileSync(ruta, 'utf8');
  assert.throws(
    () => escribirLibreta([originales[0]], h),
    e => e?.code === 'perdida_contactos',
  );
  assert.equal(fs.readFileSync(ruta, 'utf8'), antes);
  assert.throws(
    () => escribirLibreta([{ ...originales[0], nota: 'uno' }, originales[1]], h),
    e => e?.code === 'perdida_contactos',
  );
  assert.equal(fs.readFileSync(ruta, 'utf8'), antes);
});

test('crea respaldo fechado antes de modificar una libreta existente', () => {
  const h = tmpHome(); prepararPais(h);
  agregar('Ana Uno', '0991234567', 'primera', h);
  const antes = fs.readFileSync(path.join(h, 'contactos.tsv'), 'utf8');
  agregar('Beto Dos', '0987654321', 'segunda', h);
  const respaldos = fs.readdirSync(path.join(h, 'contactos-respaldos'));
  assert.equal(respaldos.length, 1);
  assert.match(respaldos[0], /^contactos\.\d{8}T\d{6}(?:\.\d{3})?(?:-\d+)?\.tsv$/);
  assert.equal(fs.readFileSync(path.join(h, 'contactos-respaldos', respaldos[0]), 'utf8'), antes);
});

test('WhatsApp resuelve LID, descarta LID sin mapa y nombres sin dos letras', () => {
  const h = tmpHome(); prepararPais(h);
  const sesion = path.join(h, 'sesion'); fs.mkdirSync(sesion);
  fs.writeFileSync(path.join(sesion, 'lid-mapping-123456789012345_reverse.json'), JSON.stringify('593991234567'));
  const agenda = [
    { id: '123456789012345@lid', name: 'Nombre de Agenda' },
    { id: '999999999999999@lid', name: 'Sin Mapa' },
    { id: '593987654321@s.whatsapp.net', name: '🥷🍃🖤' },
    { id: '593987654321@s.whatsapp.net', notify: 'Nombre Mostrado' },
  ];
  fs.writeFileSync(path.join(h, 'agenda-wa.jsonl'), agenda.map(x => JSON.stringify(x)).join('\n') + '\n');
  const mensajes = [
    { ts: '2026-01-01T00:00:00.000Z', from: '123456789012345', chat: '123456789012345@s.whatsapp.net', pushName: 'Nombre Push', fromMe: false },
    { ts: '2026-01-02T00:00:00.000Z', from: '888888888888888', chat: '888888888888888@s.whatsapp.net', pushName: 'Otro Sin Mapa', fromMe: false },
  ];
  fs.writeFileSync(path.join(h, 'mensajes.jsonl'), mensajes.map(x => JSON.stringify(x)).join('\n') + '\n');
  const resumen = importar({ formato: 'whatsapp' }, h);
  const filas = leerLibreta(h);
  assert.equal(resumen.nuevos, 2);
  assert.deepEqual(filas.map(f => f.numero).sort(), ['593987654321', '593991234567']);
  const lid = filas.find(f => f.numero === '593991234567');
  assert.equal(lid.nombre, 'Nombre de Agenda');
  assert.ok(lid.nota.includes('activo en WhatsApp'));
  assert.match(lid.origen, /agenda/);
  assert.match(lid.origen, /whatsapp/);
});

test('resolverDestino devuelve un numero directo y expone candidatos si el nombre es ambiguo', () => {
  const h = tmpHome(); prepararPais(h);
  agregar('Ana Norte', '0991234567', '', h);
  agregar('Ana Sur', '0987654321', '', h);
  assert.deepEqual(resolverDestino('+593 99 123 4567', h), {
    numero: '593991234567',
    nombre: 'Ana Norte',
  });
  assert.throws(
    () => resolverDestino('Ana', h),
    e => e?.code === 'contacto_ambiguo' && e.candidatos.length === 2,
  );
  assert.throws(() => resolverDestino('Inexistente', h), e => e?.code === 'contacto_no_encontrado');
});

test('005: listar pagina y ordena la libreta, con tope de 500, y resumen cuenta por origen', async () => {
  const mod = await import('../src/contactos.mjs');
  const h = tmpHome(); prepararPais(h);
  assert.deepEqual(mod.listar(h), { total: 0, desde: 0, contactos: [] });
  assert.deepEqual(mod.resumen(h), { total: 0, porOrigen: {} });

  mod.agregar('Carlos Zeta', '0991000003', 'nota c', h);
  mod.agregar('Ana Alfa', '0991000001', 'nota a', h);
  mod.agregar('Beto Beta', '0991000002', 'nota b', h);
  mod.importar({
    formato: 'vcf',
    contenido: 'BEGIN:VCARD\nVERSION:3.0\nFN:Diana Delta\nTEL:0991000004\nEND:VCARD\n',
  }, h);

  const p1 = mod.listar(h, { limite: 2, desde: 0 });
  assert.equal(p1.total, 4);
  assert.equal(p1.desde, 0);
  assert.deepEqual(p1.contactos.map(c => c.nombre), ['Ana Alfa', 'Beto Beta']);

  const p2 = mod.listar(h, { limite: 2, desde: 2 });
  assert.equal(p2.total, 4);
  assert.equal(p2.desde, 2);
  assert.deepEqual(p2.contactos.map(c => c.nombre), ['Carlos Zeta', 'Diana Delta']);

  assert.deepEqual(mod.resumen(h), { total: 4, porOrigen: { manual: 3, vcf: 1 } });

  // Tope máximo de 500 respetado cuando hay más de 500 contactos.
  const muchos = [];
  for (let i = 0; i < 505; i++) {
    muchos.push({
      nombre: `Persona ${String(i).padStart(3, '0')}`,
      numero: `59399${String(1000000 + i)}`,
      nota: '',
      origen: 'csv',
    });
  }
  const hGrande = tmpHome();
  mod.escribirLibreta(muchos, hGrande);
  const tope = mod.listar(hGrande, { limite: 999, desde: 0 });
  assert.equal(tope.total, 505);
  assert.equal(tope.contactos.length, 500);
});

test('005: editar cambia nombre y nota, pasa origen a manual, respalda y falla con contacto_no_existe si falta', async () => {
  const mod = await import('../src/contactos.mjs');
  const h = tmpHome(); prepararPais(h);
  mod.importar({
    formato: 'vcf',
    contenido: 'BEGIN:VCARD\nVERSION:3.0\nFN:Viejo Nombre\nTEL:0991234567\nORG:Empresa\nEND:VCARD\n',
  }, h);
  mod.agregar('Otro Contacto', '0987654321', 'intacto', h);

  assert.throws(
    () => mod.editar('593990009999', { nombre: 'Nadie', nota: '' }, h),
    e => e?.code === 'contacto_no_existe',
  );
  assert.throws(
    () => mod.editar('593991234567', { nombre: 'X', nota: '' }, h),
    e => e?.code === 'nombre_contacto_invalido',
  );

  const editado = mod.editar('0991234567', { nombre: 'Nombre Editado', nota: 'nueva nota' }, h);
  assert.deepEqual(editado, {
    nombre: 'Nombre Editado',
    numero: '593991234567',
    nota: 'nueva nota',
    origen: 'manual',
  });
  // Editar un manual ya existente también permite cambiar nombre y limpiar nota.
  const reeditado = mod.editar('593991234567', { nombre: 'Segundo Nombre', nota: '' }, h);
  assert.deepEqual(reeditado, {
    nombre: 'Segundo Nombre',
    numero: '593991234567',
    nota: '',
    origen: 'manual',
  });
  // Si nota es undefined, conserva la nota existente.
  mod.editar('593991234567', { nombre: 'Con Nota', nota: 'conservar' }, h);
  const sinTocarNota = mod.editar('593991234567', { nombre: 'Nombre Tres' }, h);
  assert.equal(sinTocarNota.nota, 'conservar');

  // El otro contacto sigue intacto y se crearon respaldos.
  const otro = mod.leerLibreta(h).find(f => f.numero === '593987654321');
  assert.equal(otro.nombre, 'Otro Contacto');
  assert.equal(otro.nota, 'intacto');
  assert.ok(fs.readdirSync(path.join(h, 'contactos-respaldos')).length >= 2);
});

test('005: exportar vCard 3.0 y CSV con BOM, escapes RFC 4180 y sin fórmulas', async () => {
  const mod = await import('../src/contactos.mjs');
  const h = tmpHome(); prepararPais(h);
  mod.agregar('Ana, "La Jefa"; Ventas\\TI', '0991234567', 'nota; con, coma y "comillas"\\barra', h);
  mod.agregar('=SUM(A1)', '0981111111', '+cmd|evil', h);
  mod.agregar('-Alerta Roja', '0982222222', '@HYPERLINK("x")', h);

  const vcf = mod.exportar(h, 'vcf');
  assert.match(vcf, /^BEGIN:VCARD\r\nVERSION:3\.0\r\n/);
  assert.ok(vcf.includes('FN:Ana\\, "La Jefa"\\; Ventas\\\\TI\r\n'), vcf);
  assert.ok(vcf.includes('TEL;TYPE=CELL:+593991234567\r\n'), vcf);
  assert.ok(vcf.includes('NOTE:nota\\; con\\, coma y "comillas"\\\\barra\r\n'), vcf);
  assert.ok(vcf.includes('END:VCARD\r\n'));

  const csv = mod.exportar(h, 'csv');
  assert.equal(csv.charCodeAt(0), 0xfeff, 'debe iniciar con BOM UTF-8');
  const lineas = csv.slice(1).trimEnd().split('\r\n');
  assert.equal(lineas[0], 'nombre,numero,nota,origen');
  assert.ok(lineas.some(l => l.includes('"\'=SUM(A1)"') || l.includes("'=SUM(A1),593981111111,'+cmd|evil,manual")), lineas.join('\n'));
  assert.ok(lineas.some(l => l.includes("'-Alerta Roja,593982222222,\"'@HYPERLINK(\"\"x\"\")\",manual")), lineas.join('\n'));
  assert.ok(lineas.some(l => l.includes('"Ana, ""La Jefa""; Ventas\\TI",593991234567,"nota; con, coma y ""comillas""\\barra",manual')), lineas.join('\n'));

  assert.throws(() => mod.exportar(h, 'xml'), e => e?.code === 'formato_contactos_no_admitido');
});
