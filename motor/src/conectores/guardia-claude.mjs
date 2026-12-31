// PreToolUse por sesión. La marca del servicio prevalece sobre la transcripción.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MARCA_AUTOMATICA = '[BtoChasqui:automatico]';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const dentro = (raiz, ruta) => { const r = path.relative(raiz, ruta); return !path.isAbsolute(r) && r !== '..' && !r.startsWith(`..${path.sep}`); };
const negar = (motivo = 'solo Read, Grep y Glob dentro de esta conversación') => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
  permissionDecisionReason: `Turno automático: ${motivo}. Las demás acciones esperan al dueño.` } });
const permitir = updatedInput => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', ...(updatedInput && { updatedInput }) } });

// Consulta de recursos del dueño, solo si él la encendió. Lista cerrada: el texto que abre el turno es de un
// tercero, así que no entra nada que escriba, envíe, ejecute o salga a internet.
const CONECTORES = {
  claude_ai_Gmail: 'search_threads get_thread get_message list_labels',
  claude_ai_Google_Drive: 'search_files read_file_content get_file_metadata list_recent_files',
  claude_ai_Google_Docs: 'read_doc',
  claude_ai_Google_Sheets: 'get_values get_spreadsheet',
  claude_ai_Google_Calendar: 'list_calendars list_events search_events get_event',
  claude_ai_Microsoft_365: 'outlook_email_search outlook_calendar_search',
  'plugin_claude-mem_mcp-search': 'search smart_search timeline get_observations',
};
const CONSULTAS = new Set(['ToolSearch', ...Object.entries(CONECTORES).flatMap(([s, n]) => n.split(' ').map(h => `mcp__${s}__${h}`))]);
// Un skill con esto ejecuta algo al cargarse, antes de que la guardia lo vea.
const EJECUTA = /!`|```!|^\s*["']?(?:hooks|context)["']?\s*:/m, CABECERA = /^\s*---[ \t]*\r?\n([\s\S]*?)\n---[ \t]*\r?(?:\n|$)/;
// Claves que solo describen. Cualquier otra línea sin sangría en la cabecera niega el skill, sin interpretar YAML.
const INERTE = /^(?:(?:name|description|version|license|metadata|author|tags|when_to_use|argument-hint|arguments|allowed-tools|model|effort|user-invocable|disable-model-invocation|compatibility|homepage|trigger)[ \t]*:(?:\s|$)|- |\s*$)/;
function soloTexto(t) {
  if (EJECUTA.test(t)) return false;
  const cabecera = CABECERA.exec(t)?.[1].split(/\r\n|[\n\r\x85\u2028\u2029]/);
  if (!cabecera) return !/^\s*---/.test(t);
  // La primera línea es una clave sin sangría: así ninguna clave de la raíz puede ir con sangría.
  return /^\w/.test(cabecera[0]) && cabecera.every(l => /^[ \t]/.test(l) || INERTE.test(l));
}
// De la carpeta personal queda fuera todo lo oculto, a cualquier nivel (.ssh, .env, .git), lo del sistema y los datos
// de BtoChasqui (otros chats). Buscar en una carpeta que contenga estos últimos también se niega.
const ABIERTAS = ['.claude/skills', '.claude/plugins', 'library/cloudstorage', 'library/mobile documents'];
function consultable(ruta, casa, datos) {
  const baja = r => r.toLowerCase(), partes = path.relative(baja(casa), baja(ruta)).split(path.sep), rel = partes.join('/');
  if (!dentro(baja(casa), baja(ruta)) || !rel || dentro(baja(datos), baja(ruta)) || dentro(baja(ruta), baja(datos))) return false;
  const abierta = ABIERTAS.find(a => rel === a || rel.startsWith(`${a}/`));
  return (abierta || !['library', 'appdata'].includes(partes[0])) && !(abierta ? rel.slice(abierta.length) : rel).split('/').some(p => p.startsWith('.'));
}
const listar = d => { try { return fs.readdirSync(d); } catch { return []; } };
function skillDeTexto(nombre, casa) {
  const partes = typeof nombre === 'string' && /^(?:([\w-]+):)?([\w-]+)$/.exec(nombre);
  if (!partes) return false;
  const [, complemento, propio] = partes, claude = path.join(casa, '.claude'), cache = path.join(claude, 'plugins', 'cache');
  const bases = complemento
    ? listar(cache).flatMap(t => listar(path.join(cache, t, complemento)).map(v => path.join(cache, t, complemento, v))) : [claude];
  const fichas = bases.flatMap(b => [path.join(b, 'skills', propio, 'SKILL.md'), path.join(b, 'commands', `${propio}.md`)]).filter(f => fs.existsSync(f));
  return fichas.length > 0 && fichas.every(f => soloTexto(fs.readFileSync(f, 'utf8')));
}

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
export function evaluarGuardia(datos, { carpeta, transcripciones, archivoTurno, casa = os.homedir() } = {}) {
  try {
    const raiz = fs.realpathSync(carpeta), proyecto = fs.realpathSync(transcripciones);
    const archivo = fs.realpathSync(datos.transcript_path), nombre = path.basename(archivo, '.jsonl');
    if (!dentro(proyecto, archivo) || !UUID.test(nombre) || path.extname(archivo) !== '.jsonl'
      || (datos.session_id && datos.session_id !== nombre)) return negar();
    let automatico = false, recursos = false;
    if (archivoTurno) {
      try { fs.lstatSync(archivoTurno); automatico = true; }
      catch (error) { automatico = error.code !== 'ENOENT'; }
    }
    if (!automatico && esDueño(archivo)) return null;
    // Solo el servicio escribe la marca, fuera de la carpeta. Ilegible o sin el dato: alcance mínimo.
    if (automatico) try { recursos = JSON.parse(fs.readFileSync(archivoTurno, 'utf8')).recursos === true; } catch {}
    if (recursos && (CONSULTAS.has(datos.tool_name)
      || datos.tool_name === 'Skill' && skillDeTexto(datos.tool_input?.skill, casa))) return permitir();
    if (!['Read', 'Grep', 'Glob'].includes(datos.tool_name)) {
      return recursos ? negar('solo consultas: archivos, skills, memoria, correo, documentos y agenda') : negar();
    }
    if (datos.cwd && !dentro(raiz, fs.realpathSync(datos.cwd))) return negar();
    const entrada = datos.tool_input;
    if (!entrada || typeof entrada !== 'object') return negar();
    const solicitada = datos.tool_name === 'Read' ? entrada.file_path : entrada.path ?? '.';
    if (!sinEscape(solicitada)) return negar();
    const pedida = path.resolve(raiz, solicitada);
    if (recursos && !dentro(raiz, pedida)) {
      // Se compara antes de tocar el disco: una ruta de red ya sería una salida de datos.
      const patrones = datos.tool_name === 'Read' ? [] : [entrada.glob, datos.tool_name === 'Glob' ? entrada.pattern : null];
      const real = fs.realpathSync.native, datosPropios = path.dirname(path.dirname(raiz));
      if (!consultable(pedida, casa, datosPropios) || !consultable(real(pedida), real(casa), real(datosPropios))
        || patrones.some(p => p != null && (!sinEscape(p) || path.isAbsolute(p)))
        || datos.tool_name === 'Read' && !fs.statSync(pedida).isFile()) return negar('solo una carpeta o un archivo de la carpeta personal del dueño, sin nada oculto ni del sistema');
      // Grep también recorre lo oculto: la exclusión va al final porque manda el último patrón.
      return datos.tool_name === 'Grep' ? permitir({ ...entrada, glob: `${entrada.glob ?? ''} !.*`.trim() }) : permitir();
    }
    const real = fs.realpathSync(pedida);
    if (!dentro(raiz, real)) return negar();
    if (datos.tool_name !== 'Read') {
      for (const patron of [entrada.glob, datos.tool_name === 'Glob' ? entrada.pattern : null]) {
        if (patron != null && (!sinEscape(patron) || path.isAbsolute(patron))) return negar();
      }
      // Las búsquedas pueden recorrer todo el subárbol. No se siguen enlaces.
      if (!sinEnlaces(real)) return negar();
    } else if (!fs.statSync(real).isFile()) return negar();
    return permitir();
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
