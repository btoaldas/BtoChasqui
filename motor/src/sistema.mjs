// Archivos y operaciones de arranque automático por usuario, sin administrador.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { homeDefecto, prepararHome, rutas } from './datos.mjs';

const SCRIPT_DEFECTO = fileURLToPath(new URL('../bin/btochasqui.mjs', import.meta.url));
const ETIQUETA_DEFECTO = 'btochasqui.servicio';
const MARCA_LANZADOR = 'btochasqui-lanzador';

const comillasSh = v => `'${String(v).replace(/'/g, `'\\''`)}'`;

// Orden `btochasqui` en el PATH del usuario. Unix: ~/.local/bin/btochasqui; Windows:
// <home>\bin\btochasqui.cmd. Respeta un BTOCHASQUI_HOME ya definido.
export function lanzador(plataforma, { node, script, home, dirUsuario = os.homedir() }) {
  if (plataforma === 'win32') {
    for (const v of [node, script, home]) if (/["%\r\n]/.test(v)) throw new Error('ruta_no_admitida_en_lanzador');
    const dir = path.win32.join(home, 'bin');
    return { dir, ruta: path.win32.join(dir, 'btochasqui.cmd'), contenido:
      `@echo off\r\nrem ${MARCA_LANZADOR}\r\nif not defined BTOCHASQUI_HOME set "BTOCHASQUI_HOME=${home}"\r\n"${node}" "${script}" %*\r\n` };
  }
  const dir = path.join(dirUsuario, '.local', 'bin');
  return { dir, ruta: path.join(dir, 'btochasqui'), contenido:
    `#!/bin/sh\n# ${MARCA_LANZADOR}\nif [ -z "\${BTOCHASQUI_HOME:-}" ]; then BTOCHASQUI_HOME=${comillasSh(home)}; export BTOCHASQUI_HOME; fi\n` +
    `exec ${comillasSh(node)} ${comillasSh(script)} "$@"\n` };
}

function esLanzadorPropio(ruta) {
  try { return fs.readFileSync(ruta, 'utf8').includes(MARCA_LANZADOR); } catch { return false; }
}

async function instalarLanzador(plataforma, home) {
  const l = lanzador(plataforma, { node: process.execPath, script: SCRIPT_DEFECTO, home });
  if (fs.existsSync(l.ruta) && !esLanzadorPropio(l.ruta)) {
    return `Ya existe otro «btochasqui» en ${l.ruta}; no se reemplazó. Usa: "${process.execPath}" "${SCRIPT_DEFECTO}"`;
  }
  fs.mkdirSync(l.dir, { recursive: true });
  fs.writeFileSync(l.ruta, l.contenido, { mode: 0o755 });
  const enPath = (process.env.PATH || '').split(path.delimiter).some(d => path.resolve(d) === path.resolve(l.dir));
  if (enPath) return '';
  if (plataforma === 'win32') {
    const ps = `$d=${comillasPs(l.dir)}; $p=[Environment]::GetEnvironmentVariable('Path','User'); ` +
      `if (-not (($p -split ';') -contains $d)) { [Environment]::SetEnvironmentVariable('Path', (($p.TrimEnd(';')) + ';' + $d).TrimStart(';'), 'User') }`;
    await ejecutar('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps]);
    return `Se añadió ${l.dir} al PATH del usuario; abre una terminal nueva para usar «btochasqui».`;
  }
  return `Añade ${l.dir} a tu PATH para usar «btochasqui» (por ejemplo, en ~/.profile: export PATH="$HOME/.local/bin:$PATH").`;
}

const comillasPs = v => `'${String(v).replace(/'/g, "''")}'`;

function xml(valor) {
  return String(valor)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function systemd(valor) {
  return String(valor).replaceAll('\\', '\\\\').replaceAll('"', '\\"');
}

function vbs(valor) {
  return String(valor).replaceAll('"', '""');
}

function opciones(plataforma, entrada = {}) {
  const etiqueta = entrada.etiqueta || process.env.BTOCHASQUI_ETIQUETA || ETIQUETA_DEFECTO;
  if (!/^[A-Za-z0-9._-]+$/.test(etiqueta)) throw new Error('etiqueta_invalida');
  const moduloRuta = plataforma === 'win32' ? path.win32 : path;
  const home = entrada.home
    ? moduloRuta.resolve(entrada.home)
    : moduloRuta.resolve(homeDefecto());
  return {
    node: entrada.node || process.execPath,
    script: entrada.script || SCRIPT_DEFECTO,
    home,
    etiqueta,
  };
}

/**
 * Genera, sin escribir ni ejecutar nada, el archivo de arranque de una plataforma.
 */
export function generarArchivos(plataforma, entrada = {}) {
  const { node, script, home, etiqueta } = opciones(plataforma, entrada);

  if (plataforma === 'darwin') {
    const ruta = path.join(os.homedir(), 'Library', 'LaunchAgents', `${etiqueta}.plist`);
    const pathServicio = [path.dirname(node), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin']
      .filter((valor, indice, todos) => todos.indexOf(valor) === indice)
      .join(':');
    const contenido = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xml(etiqueta)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(node)}</string>
    <string>${xml(script)}</string>
    <string>servicio</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>BTOCHASQUI_HOME</key>
    <string>${xml(home)}</string>
    <key>PATH</key>
    <string>${xml(pathServicio)}</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xml(path.join(home, 'servicio.out.log'))}</string>
  <key>StandardErrorPath</key>
  <string>${xml(path.join(home, 'servicio.err.log'))}</string>
</dict>
</plist>
`;
    return [{ ruta, contenido }];
  }

  if (plataforma === 'linux') {
    const ruta = path.join(os.homedir(), '.config', 'systemd', 'user', `${etiqueta}.service`);
    const contenido = `[Unit]
Description=BtoChasqui - WhatsApp local para agentes de IA
After=network-online.target

[Service]
Type=simple
ExecStart="${systemd(node)}" "${systemd(script)}" servicio
Environment="BTOCHASQUI_HOME=${systemd(home)}"
Restart=always
RestartSec=5
StandardOutput=append:${systemd(path.join(home, 'servicio.out.log'))}
StandardError=append:${systemd(path.join(home, 'servicio.err.log'))}

[Install]
WantedBy=default.target
`;
    return [{ ruta, contenido }];
  }

  if (plataforma === 'win32') {
    const ruta = path.win32.join(home, 'btochasqui-servicio.vbs');
    const comando = `"${node}" "${script}" servicio --supervisar`;
    const contenido = `Set shell = CreateObject("WScript.Shell")
shell.Environment("Process")("BTOCHASQUI_HOME") = "${vbs(home)}"
shell.Run "${vbs(comando)}", 0, False
`;
    return [{ ruta, contenido }];
  }

  throw new Error(`plataforma_no_compatible: ${plataforma}`);
}

function ejecutar(programa, args, opcionesExec = {}) {
  return new Promise((resolve, reject) => {
    execFile(programa, args, { windowsHide: true, ...opcionesExec }, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

async function existeLaunchAgent(uid, etiqueta) {
  try {
    await ejecutar('launchctl', ['print', `gui/${uid}/${etiqueta}`]);
    return true;
  } catch {
    return false;
  }
}

async function ignorarAusente(promesa) {
  try { return await promesa; } catch { return null; }
}

export async function instalarServicio({ home = homeDefecto(), etiqueta } = {}) {
  const realHome = prepararHome(home).home;
  // launchd y systemd crean los registros legibles por todos; si ya existen, los respetan.
  for (const nombre of ['servicio.out.log', 'servicio.err.log']) {
    const ruta = path.join(realHome, nombre);
    fs.closeSync(fs.openSync(ruta, 'a', 0o600));
    try { fs.chmodSync(ruta, 0o600); } catch {}
  }
  const plataforma = process.platform;
  const archivos = generarArchivos(plataforma, {
    node: process.execPath,
    script: SCRIPT_DEFECTO,
    home: realHome,
    etiqueta,
  });
  for (const archivo of archivos) {
    fs.mkdirSync(path.dirname(archivo.ruta), { recursive: true, mode: 0o700 });
    fs.writeFileSync(archivo.ruta, archivo.contenido, { mode: 0o600 });
  }

  const etiquetaReal = etiqueta || process.env.BTOCHASQUI_ETIQUETA || ETIQUETA_DEFECTO;
  let aviso = '';
  if (plataforma === 'darwin') {
    const uid = process.getuid?.();
    if (!Number.isInteger(uid)) throw new Error('uid_no_disponible');
    if (await existeLaunchAgent(uid, etiquetaReal)) {
      await ejecutar('launchctl', ['bootout', `gui/${uid}/${etiquetaReal}`]);
    }
    await ejecutar('launchctl', ['bootstrap', `gui/${uid}`, archivos[0].ruta]);
  } else if (plataforma === 'linux') {
    try {
      await ejecutar('systemctl', ['--user', 'daemon-reload']);
      await ejecutar('systemctl', ['--user', 'enable', '--now', `${etiquetaReal}.service`]);
      aviso = 'En un servidor sin sesión gráfica puede hacer falta: loginctl enable-linger $USER (puede pedir sudo).';
    } catch {
      // Sin systemd de usuario (WSL, contenedores, distribuciones mínimas): el servicio
      // arranca ahora con su supervisor; la unidad queda escrita para cuando exista systemd.
      const r = rutas(realHome);
      const salida = fs.openSync(path.join(r.home, 'servicio.out.log'), 'a', 0o600);
      const errores = fs.openSync(path.join(r.home, 'servicio.err.log'), 'a', 0o600);
      const hijo = spawn(process.execPath, [SCRIPT_DEFECTO, 'servicio', '--supervisar'], {
        detached: true, stdio: ['ignore', salida, errores],
        env: { ...process.env, BTOCHASQUI_HOME: realHome },
      });
      hijo.unref();
      aviso = 'Este sistema no tiene systemd de usuario: el servicio quedó corriendo ahora, pero no arrancará solo al reiniciar. ' +
        'Para eso, ejecútalo en tmux/screen o como servicio del sistema (ver LÉAME de Linux).';
    }
  } else if (plataforma === 'win32') {
    const clave = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
    const valor = `wscript.exe "${archivos[0].ruta}"`;
    await ejecutar('reg', ['add', clave, '/v', 'BtoChasqui', '/t', 'REG_SZ', '/d', valor, '/f']);
    await ejecutar('wscript.exe', [archivos[0].ruta]);
  }

  const avisoLanzador = await instalarLanzador(plataforma, realHome);
  return { plataforma, archivos: archivos.map(a => a.ruta), aviso: [aviso, avisoLanzador].filter(Boolean).join('\n') };
}

async function detenerSupervisorWindows(home) {
  let pid;
  try {
    pid = JSON.parse(fs.readFileSync(rutas(home).lock, 'utf8')).pid;
  } catch {
    return;
  }
  if (!Number.isInteger(pid) || pid <= 0) return;

  let pidObjetivo = pid;
  try {
    const { stdout } = await ejecutar('wmic', [
      'process', 'where', `processid=${pid}`, 'get', 'parentprocessid', '/value',
    ]);
    const padre = Number(stdout.match(/ParentProcessId=(\d+)/i)?.[1]);
    if (Number.isInteger(padre) && padre > 0) pidObjetivo = padre;
  } catch {
    // WMIC no está en todas las versiones; taskkill al hijo sigue siendo el cierre mínimo seguro.
  }
  await ignorarAusente(ejecutar('taskkill', ['/PID', String(pidObjetivo), '/T', '/F']));
}

export async function desinstalarServicio({ home = homeDefecto(), etiqueta } = {}) {
  const plataforma = process.platform;
  const realHome = path.resolve(home);
  const etiquetaReal = etiqueta || process.env.BTOCHASQUI_ETIQUETA || ETIQUETA_DEFECTO;
  const archivos = generarArchivos(plataforma, {
    node: process.execPath,
    script: SCRIPT_DEFECTO,
    home: realHome,
    etiqueta: etiquetaReal,
  });

  if (plataforma === 'darwin') {
    const uid = process.getuid?.();
    if (!Number.isInteger(uid)) throw new Error('uid_no_disponible');
    if (await existeLaunchAgent(uid, etiquetaReal)) {
      await ejecutar('launchctl', ['bootout', `gui/${uid}/${etiquetaReal}`]);
    }
  } else if (plataforma === 'linux') {
    await ignorarAusente(ejecutar('systemctl', ['--user', 'disable', '--now', `${etiquetaReal}.service`]));
  } else if (plataforma === 'win32') {
    await detenerSupervisorWindows(realHome);
    const clave = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
    await ignorarAusente(ejecutar('reg', ['delete', clave, '/v', 'BtoChasqui', '/f']));
  }

  for (const archivo of archivos) fs.rmSync(archivo.ruta, { force: true });
  const l = lanzador(plataforma, { node: process.execPath, script: SCRIPT_DEFECTO, home: realHome });
  if (esLanzadorPropio(l.ruta)) fs.rmSync(l.ruta, { force: true });
  if (plataforma === 'linux') await ejecutar('systemctl', ['--user', 'daemon-reload']);
  return { plataforma, archivos: archivos.map(a => a.ruta), datosConservados: realHome };
}
