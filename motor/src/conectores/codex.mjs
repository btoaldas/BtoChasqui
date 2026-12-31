// Codex sin herramientas. El hilo real llega por JSONL; el contexto, por stdin.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { buscarBinario, leerVersion, ejecutarJsonl, entorno, entradaCli } from './claude-code.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idValido = id => typeof id === 'string' && UUID.test(id) && !/[\r\n]/.test(id);
// Lista cerrada: una herramienta nueva de Codex corta el turno hasta comprobarla. "tool_call exec" a secas
// aparece aunque todo esté bloqueado; si algo llega a ejecutarse, Codex lo anuncia con otro tipo.
const permitido = item => ['agent_message', 'reasoning', 'error', 'todo_list'].includes(item?.type)
  || item?.type === 'tool_call' && item.tool === 'exec';
const CONFIG = ['project_doc_max_bytes=0', 'features.hooks=false', 'features.plugins=false',
  'features.apps=false', 'mcp_servers={}', 'approval_policy="never"', 'suppress_unstable_features_warning=true',
  'features.shell_tool=false', 'features.unified_exec=false', 'features.multi_agent=false', 'features.memories=false',
  'features.skip_host_skill_discovery=true', 'default_permissions="solo"',
  'permissions.solo.filesystem={":minimal"="read",":project_roots"={"."="read"}}', 'web_search=disabled'];
const sinCuenta = texto => /not logged in|unauthorized|authentication required|please run \/login|\b401\b/i.test(texto);

export function detectar({ binario = buscarBinario('codex') } = {}) {
  const version = binario ? leerVersion(binario) : '';
  const v = /^(?:codex-cli\s+)?(\d+)\.(\d+)\.(\d+)$/.exec(version);
  const disponible = Boolean(v && +v[1] === 0 && +v[2] >= 180);
  return { id: 'codex', nombre: 'Codex', instalada: Boolean(binario), disponible, version,
    estado: !binario ? 'falta' : disponible ? 'instalada' : 'version_no_probada',
    motivo: !binario ? 'Codex no está instalado en PATH' : disponible ? ''
      : 'Versión no probada de Codex. Se necesita 0.180.0 o posterior de la serie 0.x.' };
}

function imagenValidada(carpeta, nombre) {
  try {
    if (typeof nombre !== 'string' || !nombre || /[\0\r\n]/.test(nombre)) throw new Error();
    const adjuntos = path.join(carpeta, 'adjuntos') + path.sep;
    const archivo = path.resolve(carpeta, nombre), real = fs.realpathSync(archivo);
    if (!archivo.startsWith(adjuntos) || !real.startsWith(adjuntos) || !fs.statSync(real).isFile()) throw new Error();
    return real;
  } catch { throw new Error('adjunto_invalido'); }
}

// Dónde está guardado el hilo: null si no se puede saber.
function estadoHilo(sesion, raiz) {
  const tiene = d => fs.readdirSync(path.join(raiz, d), { recursive: true }).some(n => String(n).includes(sesion));
  try { if (tiene('sessions')) return 'activo'; } catch { return null; }
  try { if (tiene('archived_sessions')) return 'archivado'; } catch (e) { if (e.code !== 'ENOENT') return null; }
  return 'eliminado';
}
// Un hilo archivado se desarchiva y continúa. Solo si ya no existe se avisa para empezar otro.
export async function turno(entrada) {
  try { return await turnoUnico(entrada); }
  catch (error) {
    if (entrada.nueva || !['turno_fallido', 'sesion_invalida'].includes(error.message)) throw error;
    const estado = estadoHilo(entrada.sesion, entrada.raizCodex || path.join(os.homedir(), '.codex'));
    if (estado === 'eliminado') throw new Error('sesion_eliminada');
    if (estado !== 'archivado') throw error;
    const orden = entradaCli(entrada.binario || buscarBinario('codex'), ['unarchive', entrada.sesion]);
    try {
      await promisify(execFile)(orden.archivo, orden.args, { cwd: entrada.carpeta, env: entorno(), shell: false,
        windowsHide: true, timeout: 30000, signal: entrada.señal });
    } catch { throw new Error(entrada.señal?.aborted ? 'turno_cancelado' : 'sesion_archivada'); }
    return turnoUnico(entrada);
  }
}
async function turnoUnico({ carpeta, sesion, nueva, texto, modelo = '', imagenes = [], señal,
  binario = buscarBinario('codex'), tiempoMaximoMs = 600000, alSesion }) {
  if (!binario) throw new Error('ia_no_disponible');
  if (señal?.aborted) throw new Error('turno_cancelado');
  if (typeof carpeta !== 'string' || !path.isAbsolute(carpeta) || typeof texto !== 'string'
    || !nueva && !idValido(sesion) || typeof modelo !== 'string' || /[\r\n]/.test(modelo)
    || !/^(?!-)[A-Za-z0-9._:/-]{0,80}$/.test(modelo) || !Array.isArray(imagenes)) throw new Error('turno_invalido');
  if (!detectar({ binario }).disponible) throw new Error('ia_version_no_probada');
  carpeta = fs.realpathSync(carpeta);
  const args = ['-a', 'never', 'exec', ...(!nueva ? ['resume', sesion] : []), '--ignore-user-config', '--ignore-rules',
    '--skip-git-repo-check', '--json'];
  for (const imagen of imagenes) args.push('--image', imagenValidada(carpeta, imagen));
  // --image admite varios valores: si fuera lo último, tomaría "-" como otra imagen.
  args.push(...CONFIG.flatMap(c => ['-c', c]));
  if (modelo) args.push('--model', modelo);
  args.push('-');
  let recibida = null, respuesta = null, completado = false;
  await ejecutarJsonl({ binario, args, carpeta, texto, señal, tiempoMaximoMs,
    alEvento(e) {
      if (e.type === 'thread.started') {
        if (!idValido(e.thread_id) || recibida && recibida !== e.thread_id
          || !nueva && sesion !== e.thread_id) throw new Error('sesion_invalida');
        if (!recibida) { recibida = e.thread_id; alSesion?.(recibida); }
      }
      if (String(e.type).startsWith('item.') && !permitido(e.item)) throw new Error('aislamiento_no_garantizado');
      if (e.type === 'error' || e.type === 'turn.failed') {
        throw new Error(sinCuenta(JSON.stringify(e)) ? 'ia_sin_sesion' : 'turno_fallido');
      }
      if (e.type === 'item.completed' && e.item?.type === 'agent_message'
        && e.item.phase !== 'commentary' && typeof e.item.text === 'string') respuesta = e.item.text;
      if (e.type === 'turn.completed') completado = true;
    },
    alCerrar(code, errores) {
      if (code !== 0 || !recibida || !completado || respuesta === null) {
        throw new Error(sinCuenta(errores) ? 'ia_sin_sesion' : 'turno_fallido');
      }
    } });
  return { texto: respuesta, sesion: recibida };
}
