import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const BIN_DEFECTO = fileURLToPath(new URL('../bin/btochasqui.mjs', import.meta.url));
const SKILL_FUENTE = fileURLToPath(new URL('../skill/btochasqui', import.meta.url));
const ARNESES = ['claude-code', 'codex', 'hermes', 'zcode', 'generico'];

function errorUso(mensaje) {
  const error = new Error(mensaje);
  error.exitCode = 2;
  return error;
}

function esObjeto(valor) {
  return valor !== null && typeof valor === 'object' && !Array.isArray(valor);
}

function rutaResuelta(valor) {
  return path.resolve(String(valor));
}

function opcionesNormalizadas(entrada = {}) {
  const homedir = rutaResuelta(entrada.homedir || os.homedir());
  return {
    node: entrada.node || process.execPath,
    bin: entrada.bin || BIN_DEFECTO,
    home: rutaResuelta(entrada.home || path.join(homedir, '.btochasqui')),
    homedir,
    env: entrada.env || process.env,
  };
}

function homePersonalizado({ home, homedir }) {
  return rutaResuelta(home) !== rutaResuelta(path.join(homedir, '.btochasqui'));
}

function extensionesEjecutable(env) {
  if (process.platform !== 'win32') return [''];
  return String(env.PATHEXT || '.COM;.EXE;.BAT;.CMD')
    .split(';')
    .filter(Boolean)
    .flatMap(extension => [extension.toLowerCase(), extension.toUpperCase()]);
}

function ordenEnPath(orden, env = process.env) {
  // Solo directorios absolutos: una entrada relativa («.» o vacía) buscaría en la carpeta actual.
  const directorios = String(env.PATH || '').split(path.delimiter).filter(d => d && path.isAbsolute(d));
  for (const directorio of directorios) {
    for (const extension of extensionesEjecutable(env)) {
      const candidato = path.join(directorio, `${orden}${extension}`);
      try {
        fs.accessSync(candidato, process.platform === 'win32' ? fs.constants.F_OK : fs.constants.X_OK);
        if (fs.statSync(candidato).isFile()) return candidato;
      } catch {
        // Continúa con el siguiente candidato del PATH.
      }
    }
  }
  return null;
}

export function arnesActual(env = process.env) {
  if (env.CLAUDECODE === '1') return 'claude-code';
  const nombres = Object.keys(env);
  if (nombres.some(nombre => nombre.startsWith('CODEX_'))) return 'codex';
  if (nombres.some(nombre => nombre.startsWith('HERMES_'))) return 'hermes';
  if (nombres.some(nombre => nombre.startsWith('ZCODE_'))) return 'zcode';
  return null;
}

export function detectarArneses({ homedir = os.homedir(), env = process.env } = {}) {
  const home = rutaResuelta(homedir);
  const detectar = (arnes, orden, indicio) => {
    const ejecutable = ordenEnPath(orden, env);
    if (ejecutable) return { arnes, detectado: true, motivo: `${orden} está en PATH (${ejecutable})` };
    if (fs.existsSync(indicio)) return { arnes, detectado: true, motivo: `existe ${indicio}` };
    return { arnes, detectado: false, motivo: `no se encontró ${orden} en PATH ni ${indicio}` };
  };

  const zcodeConfig = path.join(home, '.zcode', 'cli', 'config.json');
  const zcodeOrden = ordenEnPath('zcode', env);
  const zcode = fs.existsSync(zcodeConfig)
    ? { arnes: 'zcode', detectado: true, motivo: `existe ${zcodeConfig}` }
    : zcodeOrden
      ? { arnes: 'zcode', detectado: true, motivo: `zcode está en PATH (${zcodeOrden})` }
      : { arnes: 'zcode', detectado: false, motivo: `no se encontró ${zcodeConfig} ni zcode en PATH` };

  return [
    detectar('claude-code', 'claude', path.join(home, '.claude')),
    detectar('codex', 'codex', path.join(home, '.codex')),
    detectar('hermes', 'hermes', path.join(home, '.hermes')),
    zcode,
    { arnes: 'generico', detectado: true, motivo: 'integración manual disponible para cualquier arnés' },
  ];
}

function comillas(valor) {
  return JSON.stringify(String(valor));
}

function entradaMcp({ node, bin, home, homedir }) {
  return {
    command: node,
    args: [bin, 'mcp'],
    env: homePersonalizado({ home, homedir }) ? { BTOCHASQUI_HOME: home } : {},
  };
}

function destinoSkill(arnes, homedir) {
  const carpetas = {
    'claude-code': '.claude',
    codex: '.codex',
    hermes: '.hermes',
    zcode: '.zcode',
    generico: '.agents',
  };
  return path.join(homedir, carpetas[arnes], 'skills', 'btochasqui');
}

export function instruccionesIntegracion(arnes, entrada = {}) {
  if (!ARNESES.includes(arnes)) {
    throw errorUso('arnes_invalido: usa claude-code, codex, hermes, zcode o generico');
  }
  const opciones = opcionesNormalizadas(entrada);
  const { node, bin, home, homedir } = opciones;
  const personalizado = homePersonalizado(opciones);
  const skill = destinoSkill(arnes, homedir);

  if (arnes === 'claude-code') {
    const entorno = personalizado ? ` -e ${comillas(`BTOCHASQUI_HOME=${home}`)}` : '';
    return `Ejecuta:\nclaude mcp add --scope user btochasqui${entorno} -- ${comillas(node)} ${comillas(bin)} mcp\n\nCopia la skill:\n${SKILL_FUENTE} -> ${skill}`;
  }
  if (arnes === 'codex') {
    const entorno = personalizado ? ` --env ${comillas(`BTOCHASQUI_HOME=${home}`)}` : '';
    return `Ejecuta:\ncodex mcp add btochasqui${entorno} -- ${comillas(node)} ${comillas(bin)} mcp\n\nCopia la skill:\n${SKILL_FUENTE} -> ${skill}`;
  }
  if (arnes === 'hermes') {
    const entorno = personalizado ? `\n    env:\n      BTOCHASQUI_HOME: ${comillas(home)}` : '\n    env: {}';
    return `Añade bajo mcp_servers: en ${path.join(homedir, '.hermes', 'config.yaml')}:\n\nmcp_servers:\n  btochasqui:\n    command: ${comillas(node)}\n    args: [${comillas(bin)}, "mcp"]${entorno}\n\nCopia la skill:\n${SKILL_FUENTE} -> ${skill}`;
  }
  if (arnes === 'zcode') {
    const fragmento = { mcp: { servers: { btochasqui: entradaMcp(opciones) } } };
    return `Añade la entrada mcp.servers.btochasqui en ${path.join(homedir, '.zcode', 'cli', 'config.json')}:\n\n${JSON.stringify(fragmento, null, 2)}\n\nCopia la skill:\n${SKILL_FUENTE} -> ${skill}`;
  }

  const config = { mcpServers: { btochasqui: entradaMcp(opciones) } };
  return `${JSON.stringify(config, null, 2)}\n\nCopia la skill:\n${SKILL_FUENTE} -> ${skill}`;
}

// Línea para `cmd.exe /d /s /c` al lanzar un .cmd/.bat de Windows (las CLI de npm lo son):
// cada argumento entre comillas y sin caracteres que cmd interpreta.
export function lineaCmd(ruta, args) {
  for (const a of [ruta, ...args]) {
    if (/["%^&|<>!\r\n]/.test(String(a))) throw new Error(`argumento_no_admitido_en_cmd: ${a}`);
  }
  return `"${[ruta, ...args].map(a => `"${a}"`).join(' ')}"`;
}

// Nunca por nombre suelto: en Windows, execFile buscaría también en la carpeta actual.
function ejecutar(programa, args, env) {
  const ruta = ordenEnPath(programa, env);
  if (!ruta) return Promise.reject(new Error(`orden_no_encontrada: ${programa}`));
  let archivo = ruta, argumentos = args, verbatim = false;
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(ruta)) {
    archivo = env.ComSpec || process.env.ComSpec || 'cmd.exe';
    argumentos = ['/d', '/s', '/c', lineaCmd(ruta, args)];
    verbatim = true;
  }
  return new Promise((resolve, reject) => {
    execFile(archivo, argumentos, {
      env,
      encoding: 'utf8',
      timeout: 30000,
      windowsHide: true,
      windowsVerbatimArguments: verbatim,
    }, (error, stdout, stderr) => {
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

async function registrarClaude(opciones) {
  try {
    await ejecutar('claude', ['mcp', 'get', 'btochasqui'], opciones.env);
    return { estado: 'ya_estaba', detalle: 'Claude Code ya tenía registrada la MCP btochasqui.' };
  } catch {
    const args = ['mcp', 'add', '--scope', 'user', 'btochasqui'];
    if (homePersonalizado(opciones)) args.push('-e', `BTOCHASQUI_HOME=${opciones.home}`);
    args.push('--', opciones.node, opciones.bin, 'mcp');
    await ejecutar('claude', args, opciones.env);
    return { estado: 'registrado', detalle: 'MCP registrada en Claude Code.' };
  }
}

async function registrarCodex(opciones) {
  try {
    await ejecutar('codex', ['mcp', 'get', 'btochasqui'], opciones.env);
    return { estado: 'ya_estaba', detalle: 'Codex ya tenía registrada la MCP btochasqui.' };
  } catch {
    const args = ['mcp', 'add', 'btochasqui'];
    if (homePersonalizado(opciones)) args.push('--env', `BTOCHASQUI_HOME=${opciones.home}`);
    args.push('--', opciones.node, opciones.bin, 'mcp');
    await ejecutar('codex', args, opciones.env);
    return { estado: 'registrado', detalle: 'MCP registrada en Codex.' };
  }
}

async function registrarHermes(opciones) {
  const listado = await ejecutar('hermes', ['mcp', 'list'], opciones.env);
  const texto = `${listado.stdout}\n${listado.stderr}`;
  if (/(^|[^A-Za-z0-9_-])btochasqui([^A-Za-z0-9_-]|$)/i.test(texto)) {
    return { estado: 'ya_estaba', detalle: 'Hermes ya tenía registrada la MCP btochasqui.' };
  }
  const args = ['mcp', 'add', 'btochasqui', '--command', opciones.node];
  if (homePersonalizado(opciones)) args.push('--env', `BTOCHASQUI_HOME=${opciones.home}`);
  args.push('--args', opciones.bin, 'mcp');
  await ejecutar('hermes', args, opciones.env);
  return { estado: 'registrado', detalle: 'MCP registrada en Hermes.' };
}

function nombreRespaldo(ruta) {
  const fecha = new Date().toISOString().replaceAll(':', '-').replaceAll('.', '-');
  let candidato = `${ruta}.bak-btochasqui-${fecha}`;
  let numero = 1;
  while (fs.existsSync(candidato)) {
    candidato = `${ruta}.bak-btochasqui-${fecha}-${numero}`;
    numero += 1;
  }
  return candidato;
}

function escribirJsonAtomico(ruta, valor, modo = 0o600) {
  const temporal = `${ruta}.tmp-btochasqui-${process.pid}-${Date.now()}`;
  fs.writeFileSync(temporal, `${JSON.stringify(valor, null, 2)}\n`, { flag: 'wx', mode: modo });
  fs.renameSync(temporal, ruta);
}

function registrarZcode(opciones) {
  const ruta = path.join(opciones.homedir, '.zcode', 'cli', 'config.json');
  const existia = fs.existsSync(ruta);
  let config = {};
  let modo = 0o600;
  if (existia) {
    modo = fs.statSync(ruta).mode & 0o777;
    config = JSON.parse(fs.readFileSync(ruta, 'utf8'));
    if (!esObjeto(config)) throw new Error('config_zcode_invalida: la raíz debe ser un objeto JSON');
  }

  const esperada = entradaMcp(opciones);
  const actual = config?.mcp?.servers?.btochasqui;
  if (actual !== undefined) {
    if (isDeepStrictEqual(actual, esperada)) {
      return { estado: 'ya_estaba', detalle: 'ZCode ya tenía la misma entrada mcp.servers.btochasqui.' };
    }
    return {
      estado: 'error',
      detalle: `ZCode tiene una entrada btochasqui distinta en ${ruta}; se conservó intacta.`,
    };
  }

  if (config.mcp !== undefined && !esObjeto(config.mcp)) {
    return { estado: 'error', detalle: `ZCode tiene una clave mcp distinta de un objeto en ${ruta}; no se tocó.` };
  }
  config.mcp ||= {};
  if (config.mcp.servers !== undefined && !esObjeto(config.mcp.servers)) {
    return { estado: 'error', detalle: `ZCode tiene mcp.servers distinto de un objeto en ${ruta}; no se tocó.` };
  }
  config.mcp.servers ||= {};
  config.mcp.servers.btochasqui = esperada;

  fs.mkdirSync(path.dirname(ruta), { recursive: true, mode: 0o700 });
  let respaldo = null;
  if (existia) {
    respaldo = nombreRespaldo(ruta);
    fs.copyFileSync(ruta, respaldo, fs.constants.COPYFILE_EXCL);
  }
  escribirJsonAtomico(ruta, config, modo);
  return {
    estado: 'registrado',
    detalle: respaldo
      ? `MCP registrada en ZCode; respaldo previo: ${respaldo}.`
      : `MCP registrada en ZCode en ${ruta}.`,
  };
}

function frontmatterBtoChasqui(ruta) {
  try {
    const contenido = fs.readFileSync(path.join(ruta, 'SKILL.md'), 'utf8').replace(/^\uFEFF/, '');
    const coincidencia = contenido.match(/^---\s*\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    return Boolean(coincidencia && /^name:\s*btochasqui\s*$/m.test(coincidencia[1]));
  } catch {
    return false;
  }
}

function inventario(ruta, base = ruta, salida = []) {
  for (const nombre of fs.readdirSync(ruta).sort()) {
    const absoluta = path.join(ruta, nombre);
    const relativa = path.relative(base, absoluta);
    const estado = fs.lstatSync(absoluta);
    if (estado.isSymbolicLink()) {
      salida.push([relativa, 'enlace', fs.readlinkSync(absoluta)]);
    } else if (estado.isDirectory()) {
      salida.push([relativa, 'directorio']);
      inventario(absoluta, base, salida);
    } else if (estado.isFile()) {
      salida.push([relativa, 'archivo', fs.readFileSync(absoluta).toString('base64')]);
    } else {
      salida.push([relativa, 'otro']);
    }
  }
  return salida;
}

function destinosFuenteSeguros(origen, destino) {
  for (const [relativa] of inventario(origen)) {
    const objetivo = path.join(destino, relativa);
    try {
      if (fs.lstatSync(objetivo).isSymbolicLink()) return false;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return true;
}

function copiarSkill(arnes, opciones) {
  const destino = destinoSkill(arnes, opciones.homedir);
  if (!fs.existsSync(destino)) {
    fs.mkdirSync(path.dirname(destino), { recursive: true, mode: 0o700 });
    fs.cpSync(SKILL_FUENTE, destino, { recursive: true, force: false, errorOnExist: true });
    return { estado: 'copiada', detalle: `Skill copiada en ${destino}.` };
  }

  const estado = fs.lstatSync(destino);
  if (!estado.isDirectory() || estado.isSymbolicLink() || !frontmatterBtoChasqui(destino)) {
    return { estado: 'omitida', detalle: `La skill de ${destino} es ajena; se conservó intacta.` };
  }
  if (isDeepStrictEqual(inventario(SKILL_FUENTE), inventario(destino))) {
    return { estado: 'ya_estaba', detalle: `La skill btochasqui ya estaba actualizada en ${destino}.` };
  }
  if (!destinosFuenteSeguros(SKILL_FUENTE, destino)) {
    return { estado: 'omitida', detalle: `La skill de ${destino} contiene enlaces en rutas propias; se conservó intacta.` };
  }
  fs.cpSync(SKILL_FUENTE, destino, { recursive: true, force: true });
  return { estado: 'actualizada', detalle: `Skill btochasqui actualizada en ${destino}.` };
}

function detalleError(error) {
  const texto = String(error?.stderr || error?.message || error).trim();
  return texto || 'error_desconocido';
}

export async function aplicar(arnes, entrada = {}) {
  if (!ARNESES.includes(arnes)) {
    throw errorUso('arnes_invalido: usa claude-code, codex, hermes, zcode o generico');
  }
  const opciones = opcionesNormalizadas(entrada);
  if (arnes === 'generico') {
    return {
      arnes,
      mcp: 'omitido',
      skill: 'omitida',
      detalle: instruccionesIntegracion(arnes, opciones),
    };
  }

  let mcp;
  try {
    if (arnes === 'claude-code') mcp = await registrarClaude(opciones);
    else if (arnes === 'codex') mcp = await registrarCodex(opciones);
    else if (arnes === 'hermes') mcp = await registrarHermes(opciones);
    else mcp = registrarZcode(opciones);
  } catch (error) {
    mcp = { estado: 'error', detalle: `No se pudo registrar la MCP: ${detalleError(error)}` };
  }

  let skill;
  try {
    skill = copiarSkill(arnes, opciones);
  } catch (error) {
    skill = { estado: 'omitida', detalle: `No se pudo copiar la skill: ${detalleError(error)}` };
  }

  return {
    arnes,
    mcp: mcp.estado,
    skill: skill.estado,
    detalle: [mcp.detalle, skill.detalle].filter(Boolean).join(' '),
  };
}
