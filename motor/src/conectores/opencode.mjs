// DeepSeek por OpenCode aislado de cualquier servicio y configuración de proyecto.
import fs from 'node:fs';
import path from 'node:path';
import { buscarBinario, leerVersion, ejecutarJsonl, entorno } from './claude-code.mjs';

const SESION = /^ses_[A-Za-z0-9]+$/;
const idValido = id => typeof id === 'string' && SESION.test(id) && !/[\r\n]/.test(id);
const SIN_SESION = /\bsession not found\b/i;
const RECHAZOS = ['Permission denied', 'Unknown tool', 'Tool is not available for this request'];
const CONFIG = { permissions: [
  { action: '*', resource: '*', effect: 'deny' },
  { action: 'read', resource: 'conversacion.jsonl', effect: 'allow' },
  { action: 'read', resource: 'adjuntos/*', effect: 'allow' },
], instructions: [], plugins: [], mcp: {}, skills: { paths: [] }, snapshots: false };

export function detectar({ binario = buscarBinario('opencode') } = {}) {
  const version = binario ? leerVersion(binario) : '';
  const disponible = /^(?:opencode\s+)?v?2\.\d+\.\d+$/.test(version);
  return { id: 'deepseek', nombre: 'DeepSeek por OpenCode', instalada: Boolean(binario), disponible, version,
    estado: !binario ? 'falta' : disponible ? 'instalada' : 'version_no_probada',
    motivo: !binario ? 'OpenCode no está instalado en PATH' : disponible ? ''
      : 'Versión no probada de OpenCode. Se necesita una versión 2.x.' };
}

function configuracionVacia(carpeta) {
  const configHome = path.join(path.dirname(carpeta), '.opencode-config');
  try {
    try { fs.mkdirSync(configHome, { mode: 0o700 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
    if (!fs.lstatSync(configHome).isDirectory()) throw new Error();
    // OpenCode crea aquí su carpeta "opencode" vacía al arrancar. Cualquier otra cosa podría cambiar los permisos.
    for (const nombre of fs.readdirSync(configHome)) {
      const ruta = path.join(configHome, nombre);
      if (nombre !== 'opencode' || !fs.lstatSync(ruta).isDirectory() || fs.readdirSync(ruta).length) throw new Error();
    }
    return configHome;
  } catch { throw new Error('aislamiento_no_garantizado'); }
}
function comprobarLectura(carpeta, nombre) {
  try {
    if (typeof nombre !== 'string' || !nombre || /[\0\r\n]/.test(nombre)) throw new Error();
    const real = fs.realpathSync(path.resolve(carpeta, nombre));
    if (!real.startsWith(carpeta + path.sep)) throw new Error();
  } catch { throw new Error('aislamiento_no_garantizado'); }
}

export async function turno({ carpeta, sesion, nueva, texto, modelo = '', señal,
  binario = buscarBinario('opencode'), tiempoMaximoMs = 600000, alSesion }) {
  if (!binario) throw new Error('ia_no_disponible');
  if (señal?.aborted) throw new Error('turno_cancelado');
  if (typeof carpeta !== 'string' || !path.isAbsolute(carpeta) || typeof texto !== 'string'
    || !nueva && !idValido(sesion) || typeof modelo !== 'string' || /[\r\n]/.test(modelo)
    || modelo && !/^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(modelo)
    || modelo.length > 80) throw new Error('turno_invalido');
  if (!detectar({ binario }).disponible) throw new Error('ia_version_no_probada');
  carpeta = fs.realpathSync(carpeta);
  const env = { ...entorno(), OPENCODE_CONFIG_CONTENT: JSON.stringify(CONFIG),
    OPENCODE_CONFIG_PROJECT_DISABLE: 'true', OPENCODE_DISABLE_AUTOUPDATE: 'true',
    XDG_CONFIG_HOME: configuracionVacia(carpeta) };
  const args = ['run', '--standalone', '--format', 'json', '--model', modelo || 'deepseek/deepseek-flash'];
  if (!nueva) args.push('--session', sesion);
  let recibida = null;
  const textos = [];
  await ejecutarJsonl({ binario, args, carpeta, texto, señal, tiempoMaximoMs, env,
    alEvento(e) {
      if (e.sessionID !== undefined) {
        if (!idValido(e.sessionID) || recibida && recibida !== e.sessionID
          || !nueva && sesion !== e.sessionID) throw new Error('sesion_invalida');
        if (!recibida) { recibida = e.sessionID; alSesion?.(recibida); }
      }
      if (e.type === 'tool_use') {
        // Un intento que OpenCode rechazó antes de ejecutarlo confirma el aislamiento; no corta el análisis.
        const { tool, state } = e.part || {};
        if (state?.status === 'error' && typeof tool === 'string'
          && RECHAZOS.some(r => state.error === `${r}: ${tool}`)) return;
        if (tool !== 'read') throw new Error('aislamiento_no_garantizado');
        if (state?.status === 'completed') comprobarLectura(carpeta, e.part.state.input?.path);
      }
      if (e.type === 'error' && !nueva && SIN_SESION.test(JSON.stringify(e.error))) throw new Error('sesion_eliminada');
      if (e.type === 'error') throw new Error(e.error?.type === 'provider.auth' ? 'ia_sin_sesion' : 'turno_fallido');
      if (e.type === 'text' && typeof e.part?.text === 'string') textos.push(e.part.text);
    },
    alCerrar(code, errores) {
      if (code !== 0 || !recibida || !textos.length) {
        if (!nueva && SIN_SESION.test(errores)) throw new Error('sesion_eliminada');
        throw new Error(/provider\.auth|not logged in|unauthorized|\b401\b/i.test(errores) ? 'ia_sin_sesion' : 'turno_fallido');
      }
    } });
  return { texto: textos.join('\n'), sesion: recibida };
}
