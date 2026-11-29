import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { escribirLibreta } from '../src/contactos.mjs';
import { calcular } from '../src/estadisticas.mjs';

const tmpHome = () => fs.mkdtempSync(path.join(os.tmpdir(), 'btochasqui-estadisticas-'));

function fechaDiasAtras(dias, hora = 12) {
  const d = new Date();
  d.setUTCHours(hora, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() - dias);
  return d.toISOString();
}

test('calcula dias, enviados/recibidos, tipos, media y top con nombres priorizados', () => {
  const h = tmpHome();
  fs.mkdirSync(path.join(h, 'media'), { recursive: true });
  escribirLibreta([
    { nombre: 'Ana Contacto', numero: '593991234567', nota: '', origen: 'manual' },
  ], h);
  fs.writeFileSync(path.join(h, 'grupos.json'), JSON.stringify({
    'equipo@g.us': 'Equipo desde caché',
  }));
  const foto = path.join(h, 'media', 'foto.jpg');
  const audio = path.join(h, 'media', 'audio.ogg');
  fs.writeFileSync(foto, '12345');
  fs.writeFileSync(audio, '1234567');
  const mensajes = [
    { _id: 'm1', ts: fechaDiasAtras(0), chat: 'equipo@g.us', chatNombre: 'Equipo en vivo', fromMe: false, type: 'conversation', text: 'x'.repeat(70000) },
    { _id: 'm2', ts: fechaDiasAtras(0, 13), chat: 'equipo@g.us', fromMe: true, type: 'imageMessage', media: foto },
    { _id: 'm3', ts: fechaDiasAtras(1), chat: '593991234567@s.whatsapp.net', numero: '593991234567', fromMe: false, type: 'audioMessage', media: audio },
    { _id: 'servicio', ts: fechaDiasAtras(0), chat: 'equipo@g.us', fromMe: false, type: 'protocolMessage' },
    { _id: 'antiguo', ts: fechaDiasAtras(10), chat: 'viejo@s.whatsapp.net', fromMe: false, type: 'conversation' },
  ];
  fs.writeFileSync(path.join(h, 'mensajes.jsonl'), mensajes.map(x => JSON.stringify(x)).join('\n') + '\n');

  const r = calcular(h, { dias: 3 });
  const hoy = fechaDiasAtras(0).slice(0, 10);
  const ayer = fechaDiasAtras(1).slice(0, 10);
  assert.deepEqual(r.porDia.find(x => x.dia === hoy), { dia: hoy, recibidos: 1, enviados: 1 });
  assert.deepEqual(r.porDia.find(x => x.dia === ayer), { dia: ayer, recibidos: 1, enviados: 0 });
  assert.equal(r.total, 3);
  assert.deepEqual(r.porTipo, { conversation: 1, imageMessage: 1, audioMessage: 1 });
  assert.equal(r.mediaBytes, 12);
  assert.deepEqual(r.topChats, [
    { chat: 'equipo@g.us', nombre: 'Equipo en vivo', total: 2 },
    { chat: '593991234567@s.whatsapp.net', nombre: 'Ana Contacto', total: 1 },
  ]);
});
