// PreToolUse por sesión. La marca del servicio prevalece sobre la transcripción.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MARCA_AUTOMATICA = '[BtoChasqui:automatico]';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dentro = (raiz, ruta) => { const r = path.relative(raiz, ruta); return !path.isAbsolute(r) && r !== '..' && !r.startsWith(`..${path.sep}`); };
const negar = () => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
  permissionDecisionReason: 'Turno automático: solo Read, Grep y Glob dentro de esta conversación. Las demás acciones esperan al dueño.' } });

function texto(e) {
  const c = e.message?.content;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c) || c.some(p => p.type === 'tool_result')) return null;
  return c.filter(p => p.type === 'text').map(p => p.text).join('\n');
}
function esDueño(archivo) {
  let dueño = false, escribio = false, terminado = false;
  for (const linea of fs.readFileSync(archivo, 'utf8').split('\n').filter(Boolean)) {
    const e = JSON.parse(linea);
    if (e.type === 'assistant') {
      terminado = e.message?.stop_reason === 'end_turn';
      continue;
    }
    if (e.type !== 'user') continue;
    const contenido = texto(e);
    if (contenido === null) continue;
    const origen = e.origin?.kind;
    if (origen === 'peer' || contenido.trimStart().startsWith(MARCA_AUTOMATICA)) {
      dueño = escribio = terminado = false;
    }
    else if (!e.isMeta && origen === 'human') dueño = escribio = true;
    else if (origen === 'task-notification' && escribio && terminado) dueño = true;
  }
  return dueño;
}
function sinEscape(ruta) {
  return typeof ruta === 'string' && !/[\0\r\n]/.test(ruta) && !ruta.split(/[\\/]/).includes('..')
    && !ruta.startsWith('~') && !(process.platform !== 'win32' && /\\|^[A-Za-z]:/.test(ruta));
}
function sinEnlaces(carpeta, limite = { n: 0 }) {
  if (++limite.n > 10000) throw new Error('demasiadas_rutas');
  const st = fs.lstatSync(carpeta);
  if (st.isSymbolicLink()) return false;
  return !st.isDirectory() || fs.readdirSync(carpeta).every(n => sinEnlaces(path.join(carpeta, n), limite));
}
export function evaluarGuardia(datos, { carpeta, transcripciones, archivoTurno } = {}) {
  try {
    const raiz = fs.realpathSync(carpeta), proyecto = fs.realpathSync(transcripciones);
    const archivo = fs.realpathSync(datos.transcript_path), nombre = path.basename(archivo, '.jsonl');
    if (!dentro(proyecto, archivo) || !UUID.test(nombre) || path.extname(archivo) !== '.jsonl'
      || (datos.session_id && datos.session_id !== nombre)) return negar();
    let automatico = false;
    if (archivoTurno) {
      try { fs.lstatSync(archivoTurno); automatico = true; }
      catch (error) { automatico = error.code !== 'ENOENT'; }
    }
    if (!automatico && esDueño(archivo)) return null;
    if (!['Read', 'Grep', 'Glob'].includes(datos.tool_name)) return negar();
    if (datos.cwd && !dentro(raiz, fs.realpathSync(datos.cwd))) return negar();
    const entrada = datos.tool_input;
    if (!entrada || typeof entrada !== 'object') return negar();
    const solicitada = datos.tool_name === 'Read' ? entrada.file_path : entrada.path ?? '.';
    if (!sinEscape(solicitada)) return negar();
    const real = fs.realpathSync(path.resolve(raiz, solicitada));
    if (!dentro(raiz, real)) return negar();
    if (datos.tool_name !== 'Read') {
      for (const patron of [entrada.glob, datos.tool_name === 'Glob' ? entrada.pattern : null]) {
        if (patron != null && (!sinEscape(patron) || path.isAbsolute(patron))) return negar();
      }
      // Las búsquedas pueden recorrer todo el subárbol. No se siguen enlaces.
      if (!sinEnlaces(real)) return negar();
    } else if (!fs.statSync(real).isFile()) return negar();
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' } };
  } catch { return negar(); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let resultado;
  try {
    const entrada = fs.readFileSync(0, 'utf8');
    resultado = entrada.length <= 1024 * 1024 ? evaluarGuardia(JSON.parse(entrada), {
      carpeta: process.argv[2], transcripciones: process.argv[3], archivoTurno: process.argv[4],
    }) : negar();
  } catch { resultado = negar(); }
  if (resultado) process.stdout.write(JSON.stringify(resultado));
}
