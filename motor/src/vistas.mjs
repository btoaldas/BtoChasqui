// Superficies locales. Ninguna orden contiene nombres ni texto de un chat.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { buscarBinario } from './conectores/claude-code.mjs';

const ejecutarArchivo = promisify(execFile);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const JOB = /^[0-9a-f]{8}$/i;
const PUENTE = /^session_[A-Za-z0-9]+$/;
const SESION_OPENCODE = /^ses_[A-Za-z0-9]+$/;
const CATALOGO = {
  'claude-code': { nombre: 'Claude Code', cli: 'claude', app: 'Claude', descarga: 'https://code.claude.com/docs/en/setup', web: 'https://claude.com/download' },
  codex: { nombre: 'Codex', cli: 'codex', app: 'Codex', descarga: 'https://learn.chatgpt.com/docs/app', web: 'https://learn.chatgpt.com/docs/app' },
  hermes: { nombre: 'Hermes', cli: 'hermes', app: 'Hermes', descarga: 'https://github.com/NousResearch/hermes-agent', web: 'https://github.com/NousResearch/hermes-agent' },
  deepseek: { nombre: 'DeepSeek por OpenCode', cli: 'opencode', app: 'OpenCode', descarga: 'https://opencode.ai/download', web: 'https://opencode.ai/download' },
  antigravity: { nombre: 'Antigravity', cli: 'agy', app: 'Antigravity', descarga: 'https://antigravity.google/download', web: 'https://antigravity.google/download' },
};
const catalogo = ia => { if (!Object.hasOwn(CATALOGO, ia)) throw new Error('ia_no_disponible'); return CATALOGO[ia]; };
const validar = (id, re = UUID) => { if (typeof id !== 'string' || !re.test(id) || /[\r\n]/.test(id)) throw new Error('id_invalido'); return id; };
export const citarPosix = s => `'${String(s).replace(/'/g, "'\\''")}'`;

export function detectarIA(ia, { plataforma = process.platform, homedir = os.homedir(), env = process.env,
  existe = fs.existsSync, buscar = n => buscarBinario(n, env, plataforma) } = {}) {
  const c = catalogo(ia), p = plataforma === 'win32' ? path.win32 : path.posix;
  let candidatos;
  if (plataforma === 'darwin') candidatos = [p.join('/Applications', `${c.app}.app`), p.join(homedir, 'Applications', `${c.app}.app`)];
  else if (plataforma === 'win32') candidatos = [
    p.join(env.LOCALAPPDATA || p.join(homedir, 'AppData', 'Local'), c.app, `${c.app}.exe`),
    p.join(env.LOCALAPPDATA || p.join(homedir, 'AppData', 'Local'), 'Programs', c.app, `${c.app}.exe`),
    p.join(env.ProgramFiles || 'C:\\Program Files', c.app, `${c.app}.exe`),
  ];
  else candidatos = [p.join(homedir, '.local/share/applications', `${c.app.toLowerCase()}.desktop`),
    `/usr/share/applications/${c.app.toLowerCase()}.desktop`, `/opt/${c.app.toLowerCase()}/${c.app.toLowerCase()}`];
  const disponible = Boolean(buscar(c.cli));
  return { id: ia, nombre: c.nombre, disponible, motivo: disponible ? '' : `${c.nombre} no está instalado en PATH`,
    descarga: c.descarga, app: { nombre: c.app, instalada: candidatos.some(existe), descarga: c.web } };
}

export function enlaceApp(ia, id) {
  catalogo(ia);
  if (ia === 'claude-code') return `claude://claude.ai/code/${validar(id, PUENTE)}`;
  validar(id, ia === 'deepseek' ? SESION_OPENCODE : UUID);
  if (ia === 'codex') return `codex://threads/${id}`;
  // OpenCode no tiene un enlace de app probado para las sesiones de run.
  throw new Error('app_sin_enlace_de_sesion');
}
// La sesión contiene texto de terceros: al continuarla, cada acción se le pregunta al dueño.
const PREGUNTAR = JSON.stringify({ permissions: [{ action: '*', resource: '*', effect: 'ask' }] });
export const entornoSesion = ia => ia === 'deepseek' ? [`OPENCODE_CONFIG_CONTENT=${PREGUNTAR}`] : [];
export function ordenSesion(ia, sesion) {
  const c = catalogo(ia); validar(sesion, ia === 'claude-code' ? JOB : ia === 'deepseek' ? SESION_OPENCODE : UUID);
  if (ia === 'codex') return [c.cli, 'resume', '--sandbox', 'read-only', '--ask-for-approval', 'on-request', sesion];
  // Sin --standalone usaría el servicio ya abierto, que ignora estos permisos.
  if (ia === 'deepseek') return [c.cli, '--standalone', '--session', sesion];
  return [c.cli, ia === 'claude-code' ? 'attach'
    : ia === 'hermes' ? '--resume' : '--conversation', sesion];
}

// Los scripts son fijos. Las órdenes y el aviso se pasan como argumentos a osascript.
const TERMINAL_MAC = 'on run argv\n tell application "Terminal"\n activate\n do script (item 1 of argv)\n end tell\nend run';
const AVISO_MAC = 'on run argv\n display notification (item 1 of argv) with title "BtoChasqui"\nend run';
export function crearVistas({ plataforma = process.platform, env = process.env, homedir = os.homedir(),
  existe = fs.existsSync, buscar = n => buscarBinario(n, env, plataforma), ejecutar = ejecutarArchivo } = {}) {
  const correr = (bin, args, extra = {}) => ejecutar(bin, args, { shell: false, windowsHide: true,
    timeout: 15000, maxBuffer: 1024 * 1024, ...extra });
  const detectar = ia => detectarIA(ia, { plataforma, homedir, env, existe, buscar });
  async function abrirEnlace(url) {
    if (plataforma === 'darwin') await correr('/usr/bin/open', [url]);
    else if (plataforma === 'win32') {
      // ShellExecute recibe únicamente un enlace generado y validado por este módulo.
      await correr(path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe'), ['url.dll,FileProtocolHandler', url]);
    } else { const bin = buscar('xdg-open'); if (!bin) throw new Error('vista_no_disponible'); await correr(bin, [url]); }
  }
  async function abrirTerminal(ia, carpeta, args = []) {
    if (typeof carpeta !== 'string' || !path.isAbsolute(carpeta) || /[\0\r\n]/.test(carpeta)) throw new Error('ruta_invalida');
    const bin = buscar(catalogo(ia).cli);
    if (!bin || /[\0\r\n]/.test(bin)) throw new Error('ia_no_disponible');
    const extra = args.length ? entornoSesion(ia) : [];
    // Windows Terminal no recibe variables de entorno por argumento.
    if (extra.length && plataforma === 'win32') throw new Error('terminal_no_disponible');
    const orden = extra.length ? ['/usr/bin/env', ...extra, bin, ...args] : [bin, ...args];
    if (plataforma === 'darwin') {
      const comando = `cd ${citarPosix(carpeta)} && ${orden.map(citarPosix).join(' ')}`;
      await correr('/usr/bin/osascript', ['-e', TERMINAL_MAC, '--', comando]);
    } else if (plataforma === 'win32') {
      const terminal = buscar('wt'); if (!terminal) throw new Error('terminal_no_disponible');
      await correr(terminal, ['new-tab', '--startingDirectory', carpeta, bin, ...args]);
    } else {
      const gnome = buscar('gnome-terminal'), konsole = buscar('konsole'), xterm = buscar('xterm');
      if (gnome) await correr(gnome, ['--working-directory', carpeta, '--', ...orden]);
      else if (konsole) await correr(konsole, ['--workdir', carpeta, '-e', ...orden]);
      else if (xterm) await correr(xterm, ['-e', ...orden], { cwd: carpeta });
      else throw new Error('terminal_no_disponible');
    }
    return { vista: 'terminal' };
  }
  async function abrir({ vista, ia, sesion, jobId, puente, app, carpeta }) {
    if (vista === 'panel') return { vista };
    validar(sesion, ia === 'deepseek' ? SESION_OPENCODE : UUID);
    if (vista === 'app') {
      if (!detectar(ia).app.instalada) throw new Error('app_no_instalada');
      // Una sesión que ya está en la aplicación se abre allí por su id; si estaba archivada, este enlace la desarchiva.
      await abrirEnlace(ia === 'claude-code' && app ? `claude://resume?session=${validar(app)}` : enlaceApp(ia, ia === 'claude-code' ? puente : sesion));
    } else if (vista === 'terminal') {
      const [, ...args] = ordenSesion(ia, ia === 'claude-code' ? jobId : sesion);
      await abrirTerminal(ia, carpeta, args);
    } else throw new Error('vista_invalida');
    return { vista };
  }
  async function segundosSinTeclear() {
    if (plataforma !== 'darwin') return null;
    try {
      const r = await correr('/usr/bin/osascript', ['-l', 'JavaScript', '-e',
        'ObjC.import("CoreGraphics"); $.CGEventSourceSecondsSinceLastEventType(0, 10)']);
      const n = Number(String(r.stdout).trim()); return Number.isFinite(n) && n >= 0 && String(r.stdout).trim() ? n : null;
    } catch { return null; }
  }
  async function notificar(texto) {
    if (plataforma === 'darwin') await correr('/usr/bin/osascript', ['-e', AVISO_MAC, '--', String(texto)]);
    else if (plataforma === 'linux') {
      const bin = buscar('notify-send'); if (!bin) return false;
      await correr(bin, ['--', 'BtoChasqui', String(texto)]);
    } else if (plataforma === 'win32') {
      const bin = buscar('powershell'); if (!bin) return false;
      const dato = Buffer.from(String(texto), 'utf8').toString('base64');
      const script = `Add-Type -AssemblyName System.Windows.Forms; $n=New-Object System.Windows.Forms.NotifyIcon; ` +
        `$n.Icon=[System.Drawing.SystemIcons]::Information; $n.Visible=$true; ` +
        `$n.ShowBalloonTip(5000,'BtoChasqui',[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${dato}')),0); ` +
        `Start-Sleep -Seconds 5; $n.Dispose()`;
      await correr(bin, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]);
    } else return false;
    return true;
  }
  return { detectar, abrir, segundosSinTeclear, notificar,
    confianza: ({ ia, carpeta }) => abrirTerminal(ia, carpeta),
    descargar: (ia, app = true) => abrirEnlace(app ? catalogo(ia).web : catalogo(ia).descarga) };
}
