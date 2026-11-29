#!/usr/bin/env node
// Empaqueta BtoChasqui: Node oficial verificado y motor con las dependencias resueltas por sistema.
//
//   node scripts/empaquetar.mjs                          los cinco paquetes de motor
//   node scripts/empaquetar.mjs --objetivo darwin-arm64  uno solo, y deja listo el build de Tauri
//   node scripts/empaquetar.mjs --sin-descarga           Node solo desde la caché local
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const VERSION_NODE = '22.23.0';
const DIST_NODE = `https://nodejs.org/dist/v${VERSION_NODE}`;
const PAQUETES_MOTOR = ['bin', 'src', 'panel', 'skill', 'package.json', 'package-lock.json'];

// whisper.cpp fijado a la compilación oficial b5907 (commit 5eaee0c, versión 1.9.6). Windows y
// Linux usan sus binarios oficiales; macOS se compila de la misma fuente (no hay binario de CLI).
const WHISPER_REV = '5eaee0cc9024eb9e9a99469199920c8b7f5cb9ec';
const WHISPER_GH = 'https://github.com/ggml-org/whisper.cpp';
const WHISPER = {
  fuente: { nombre: 'whisper-src-5eaee0c.tar.gz', url: `${WHISPER_GH}/archive/${WHISPER_REV}.tar.gz`,
    sha: '2779bca626cadd18674fdd41ffa73e4fbf2dd90df5977d96fd36c97c1c9b68c9' },
  'win-x64': { nombre: 'whisper-b5907-whisper-bin-x64.zip', url: `${WHISPER_GH}/releases/download/b5907/whisper-bin-x64.zip`,
    sha: 'ecca07b277d943e9b9f4712856a144b857271a6b333104e511e1988e80db582b' },
  'linux-x64': { nombre: 'whisper-b5907-whisper-bin-ubuntu-x64.tar.gz', url: `${WHISPER_GH}/releases/download/b5907/whisper-bin-ubuntu-x64.tar.gz`,
    sha: 'a6199027fe5b4239c84171d2bca4c0ff44ec86a515494d5a39b237b212d429bd' },
  'linux-arm64': { nombre: 'whisper-b5907-whisper-bin-ubuntu-arm64.tar.gz', url: `${WHISPER_GH}/releases/download/b5907/whisper-bin-ubuntu-arm64.tar.gz`,
    sha: 'da2e86ac058e1db0281167355428665b82c0d92e4506d186a3894bec55ceefef' }
};
// Del paquete oficial solo se lleva la CLI y las bibliotecas que carga (ggml y whisper).
const WHISPER_NECESARIO = /^(whisper-cli(\.exe)?|(lib)?whisper\.(dll|so.*)|(lib)?ggml[^/]*\.(dll|so.*))$/;

const AYUDA = `Empaqueta BtoChasqui ${VERSION_NODE} para macOS, Windows y Linux.

  node scripts/empaquetar.mjs                          los cinco paquetes de motor
  node scripts/empaquetar.mjs --objetivo <destino>     uno solo, y deja listo el build de Tauri
  node scripts/empaquetar.mjs --sin-descarga           Node solo desde la caché local

Destinos: darwin-arm64, darwin-x64, win-x64, linux-x64, linux-arm64 (solo paquete de motor).
Sale a dist/BtoChasqui-<versión del motor>/.`;

// destino → triple de Tauri, plataforma que entiende npm y carpeta de dist/
const DESTINOS = {
  'darwin-arm64': { triple: 'aarch64-apple-darwin', os: 'darwin', cpu: 'arm64', sistema: 'macos' },
  'darwin-x64': { triple: 'x86_64-apple-darwin', os: 'darwin', cpu: 'x64', sistema: 'macos' },
  'win-x64': { triple: 'x86_64-pc-windows-msvc', os: 'win32', cpu: 'x64', sistema: 'windows', zip: true },
  'linux-x64': { triple: 'x86_64-unknown-linux-gnu', os: 'linux', cpu: 'x64', sistema: 'linux' },
  'linux-arm64': {
    triple: 'aarch64-unknown-linux-gnu',
    os: 'linux',
    cpu: 'arm64',
    sistema: 'linux',
    visual: false
  }
};

const RAIZ = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const CACHE = path.join(RAIZ, '.tmp', 'descargas');
const EMPAQUE = path.join(RAIZ, '.tmp', 'empaque');
const TAURI = path.join(RAIZ, 'app', 'src-tauri');
const WINDOWS = process.platform === 'win32';

function leerArgumentos(argumentos) {
  const opciones = { objetivo: null, sinDescarga: false };
  for (let i = 0; i < argumentos.length; i += 1) {
    const argumento = argumentos[i];
    if (argumento === '--objetivo') {
      opciones.objetivo = argumentos[i + 1] ?? '';
      i += 1;
    } else if (argumento === '--sin-descarga') {
      opciones.sinDescarga = true;
    } else if (argumento === '--ayuda' || argumento === '-h') {
      console.log(AYUDA);
      process.exit(0);
    } else {
      throw new Error(`Opción no reconocida: ${argumento}. Usa --ayuda.`);
    }
  }
  if (opciones.objetivo !== null && !Object.hasOwn(DESTINOS, opciones.objetivo)) {
    throw new Error(
      `Destino desconocido: «${opciones.objetivo}». Usa uno de: ${Object.keys(DESTINOS).join(', ')}.`
    );
  }
  return opciones;
}

async function sha256(archivo) {
  const hash = createHash('sha256');
  for await (const trozo of createReadStream(archivo)) hash.update(trozo);
  return hash.digest('hex');
}

function tamano(archivo) {
  return `${(fs.statSync(archivo).size / 1_048_576).toFixed(1)} MB`;
}

function ejecutar(comando, argumentos, { cwd, env } = {}) {
  const resultado = spawnSync(comando, argumentos, {
    cwd,
    env,
    stdio: 'inherit',
    shell: WINDOWS && comando === 'npm'
  });
  if (resultado.error) throw new Error(`No se pudo ejecutar ${comando}: ${resultado.error.message}`);
  if (resultado.status !== 0) {
    throw new Error(`${comando} ${argumentos.join(' ')} terminó con estado ${resultado.status}.`);
  }
}

function archivoNode(destino) {
  return `node-v${VERSION_NODE}-${destino}.${DESTINOS[destino].zip ? 'zip' : 'tar.gz'}`;
}

// Único miembro que interesa del archivo oficial: el binario, no npm ni el resto.
function binarioNode(destino) {
  const carpeta = `node-v${VERSION_NODE}-${destino}`;
  return DESTINOS[destino].zip ? `${carpeta}/node.exe` : `${carpeta}/bin/node`;
}

async function descargar(url, destino) {
  console.log(`Descargando ${url}`);
  const respuesta = await fetch(url);
  if (!respuesta.ok) throw new Error(`No se pudo descargar ${url}: HTTP ${respuesta.status}.`);
  await pipeline(Readable.fromWeb(respuesta.body), fs.createWriteStream(destino));
}

function sumaEsperada(sumas, nombre) {
  const linea = fs
    .readFileSync(sumas, 'utf8')
    .split('\n')
    .find((renglon) => renglon.trim().split(/\s+/).slice(1).join(' ') === nombre);
  return linea?.trim().split(/\s+/)[0];
}

async function comprobarSuma(archivo, nombre, sumas) {
  const esperada = sumaEsperada(sumas, nombre);
  if (!esperada) throw new Error(`SHASUMS256.txt oficial no incluye ${nombre}.`);
  const real = await sha256(archivo);
  if (real !== esperada) {
    throw new Error(
      `El SHA-256 de ${nombre} no coincide con SHASUMS256.txt.\n` +
        `  Esperado: ${esperada}\n  Obtenido: ${real}\n` +
        `Se conservó ${archivo} para revisarlo; no se sigue empaquetando.`
    );
  }
}

// Deja el archivo de Node en la caché. Con `sumas` lo verifica siempre, venga de la red o de la caché.
async function traer(nombre, { sinDescarga, sumas } = {}) {
  const archivo = path.join(CACHE, nombre);
  if (!fs.existsSync(archivo)) {
    if (sinDescarga) {
      throw new Error(
        `Falta ${nombre} en la caché ${CACHE}. ` +
          `Ejecuta de nuevo sin --sin-descarga para descargarlo de ${DIST_NODE}.`
      );
    }
    fs.mkdirSync(CACHE, { recursive: true });
    // Se descarga aparte y solo entra en la caché si verifica.
    const parcial = `${archivo}.parcial`;
    await descargar(`${DIST_NODE}/${nombre}`, parcial);
    if (sumas) await comprobarSuma(parcial, nombre, sumas);
    fs.renameSync(parcial, archivo);
  }
  if (sumas) await comprobarSuma(archivo, nombre, sumas);
  return archivo;
}

// Deja en la caché un archivo de whisper.cpp verificado contra su SHA-256 fijado.
async function traerWhisper({ nombre, url, sha }, sinDescarga) {
  const archivo = path.join(CACHE, nombre);
  const comprobar = async (ruta) => {
    const real = await sha256(ruta);
    if (real !== sha) throw new Error(`El SHA-256 de ${nombre} no coincide.\n  Esperado: ${sha}\n  Obtenido: ${real}`);
  };
  if (!fs.existsSync(archivo)) {
    if (sinDescarga) throw new Error(`Falta ${nombre} en la caché ${CACHE}. Ejecuta de nuevo sin --sin-descarga.`);
    fs.mkdirSync(CACHE, { recursive: true });
    // Solo entra en la caché si verifica.
    await descargar(url, `${archivo}.parcial`);
    await comprobar(`${archivo}.parcial`);
    fs.renameSync(`${archivo}.parcial`, archivo);
  }
  await comprobar(archivo);
  return archivo;
}

// Binarios nativos de transcripción en motor/nativos/: whisper-cli con sus
// bibliotecas y, en macOS, el ayudante btochasqui-voz (motor de Apple y conversión a WAV).
async function prepararNativos(destino, motor, sinDescarga) {
  const nativos = path.join(motor, 'nativos');
  fs.mkdirSync(nativos, { recursive: true });
  const { os, cpu } = DESTINOS[destino];
  if (os === 'darwin') {
    if (process.platform !== 'darwin') throw new Error(`Los nativos de ${destino} se compilan en una Mac.`);
    const arq = cpu === 'arm64' ? 'arm64' : 'x86_64';
    // La fuente se extrae limpia en cada corrida desde el archivo verificado: así un cambio de
    // WHISPER_REV nunca reutiliza la anterior.
    const fuente = path.join(EMPAQUE, 'whisper-fuente');
    fs.rmSync(fuente, { recursive: true, force: true });
    fs.mkdirSync(fuente, { recursive: true });
    ejecutar('tar', ['-xzf', await traerWhisper(WHISPER.fuente, sinDescarga), '-C', fuente, '--strip-components', '1']);
    const build = path.join(EMPAQUE, `whisper-build-${arq}`);
    // Estático y con Metal embebido: un solo ejecutable que solo depende del sistema.
    ejecutar('cmake', ['-S', fuente, '-B', build, '-DCMAKE_BUILD_TYPE=Release', '-DBUILD_SHARED_LIBS=OFF',
      '-DGGML_METAL=ON', '-DGGML_METAL_EMBED_LIBRARY=ON', '-DGGML_NATIVE=OFF', '-DWHISPER_BUILD_TESTS=OFF',
      '-DWHISPER_BUILD_SERVER=OFF', '-DWHISPER_SDL2=OFF', `-DCMAKE_OSX_ARCHITECTURES=${arq}`,
      '-DCMAKE_OSX_DEPLOYMENT_TARGET=12.0']);
    ejecutar('cmake', ['--build', build, '--config', 'Release', '-j', '8', '--target', 'whisper-cli']);
    fs.copyFileSync(path.join(build, 'bin', 'whisper-cli'), path.join(nativos, 'whisper-cli'));
    ejecutar('xcrun', ['swiftc', '-O', '-target', `${arq}-apple-macos12.0`,
      path.join(RAIZ, 'voz', 'btochasqui-voz.swift'), '-o', path.join(nativos, 'btochasqui-voz')]);
  } else {
    const extraido = path.join(EMPAQUE, `whisper-${destino}`);
    fs.rmSync(extraido, { recursive: true, force: true });
    fs.mkdirSync(extraido, { recursive: true });
    ejecutar('tar', ['-xf', await traerWhisper(WHISPER[destino], sinDescarga), '-C', extraido]);
    const carpeta = path.dirname(path.join(extraido, listar(extraido).find((r) => /(^|\/)whisper-cli(\.exe)?$/.test(r))));
    for (const entrada of fs.readdirSync(carpeta)) {
      if (!WHISPER_NECESARIO.test(entrada)) continue;
      const desde = path.join(carpeta, entrada);
      const hasta = path.join(nativos, entrada);
      if (fs.lstatSync(desde).isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(desde), hasta);
      else fs.copyFileSync(desde, hasta);
    }
    // whisper-cli de Linux necesita libgomp (OpenMP), que no viene en todas las
    // instalaciones mínimas. Se lleva la del sistema de compilación si es Linux y la misma
    // arquitectura; si no, el LÉAME la pide como requisito (paquete libgomp1).
    const gomp = `/usr/lib/${cpu === 'x64' ? 'x86_64' : 'aarch64'}-linux-gnu/libgomp.so.1`;
    if (os === 'linux' && process.platform === 'linux' && process.arch === cpu && fs.existsSync(gomp)) {
      fs.copyFileSync(fs.realpathSync(gomp), path.join(nativos, 'libgomp.so.1'));
    } else if (os === 'linux') {
      console.warn(`Aviso: ${destino} sin libgomp.so.1 incluido; requisito del sistema (libgomp1).`);
    }
  }
  for (const entrada of fs.readdirSync(nativos)) {
    if (!fs.lstatSync(path.join(nativos, entrada)).isSymbolicLink()) fs.chmodSync(path.join(nativos, entrada), 0o755);
  }
  console.log(`Nativos de ${destino}: ${fs.readdirSync(nativos).sort().join(', ')}`);
}

// Extrae solo el binario de Node del archivo oficial ya verificado.
function extraerNode(archivo, destino, miembro) {
  fs.rmSync(destino, { recursive: true, force: true });
  fs.mkdirSync(destino, { recursive: true });
  ejecutar('tar', ['-xf', archivo, '-C', destino, miembro]);
  return path.join(destino, ...miembro.split('/'));
}

// Copia un archivo o un árbol. Los enlaces simbólicos se recrean tal cual (npm los deja
// en node_modules/.bin); fs.cp no lo garantiza en todas las versiones de Node 20.
function copiar(origen, destino) {
  if (!fs.statSync(origen).isDirectory()) {
    fs.copyFileSync(origen, destino);
    return;
  }
  fs.mkdirSync(destino, { recursive: true });
  for (const entrada of fs.readdirSync(origen, { withFileTypes: true })) {
    const desde = path.join(origen, entrada.name);
    const hasta = path.join(destino, entrada.name);
    if (entrada.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(desde), hasta);
    else copiar(desde, hasta);
  }
}

// Copia del motor sin pruebas ni node_modules de esta máquina, con las dependencias
// resueltas para el destino. Devuelve la carpeta motor/ ya completa.
function prepararMotor(destino, { os, cpu }) {
  const motor = path.join(EMPAQUE, `motor-${destino}`, 'motor');
  fs.rmSync(path.dirname(motor), { recursive: true, force: true });
  fs.mkdirSync(motor, { recursive: true });
  for (const elemento of PAQUETES_MOTOR) {
    copiar(path.join(RAIZ, 'motor', elemento), path.join(motor, elemento));
  }

  // --os/--cpu hace que sharp traiga su binario precompilado para ese sistema;
  // --ignore-scripts evita ejecutar código de instalación ajeno.
  const argumentos = [
    'ci',
    '--omit=dev',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    `--os=${os}`,
    `--cpu=${cpu}`
  ];
  // Para Windows desde otro sistema, npm crearía enlaces de Unix que el tar de
  // Windows no puede extraer sin privilegios. El motor no usa node_modules/.bin.
  if (os === 'win32' && process.platform !== 'win32') argumentos.push('--bin-links=false');
  ejecutar('npm', argumentos, { cwd: motor });

  const modulos = path.join(motor, 'node_modules');
  if (!fs.existsSync(path.join(modulos, '@whiskeysockets', 'baileys'))) {
    throw new Error(`npm ci no instaló @whiskeysockets/baileys para ${destino}.`);
  }
  const carpetaImg = path.join(modulos, '@img');
  // npm ignora --libc y en Linux trae también las variantes musl (Alpine): sobran en
  // glibc y rompen el AppImage (linuxdeploy exige libc.musl). Se quitan del armado.
  if (os === 'linux' && fs.existsSync(carpetaImg)) {
    for (const nombre of fs.readdirSync(carpetaImg)) {
      if (nombre.includes('linuxmusl')) fs.rmSync(path.join(carpetaImg, nombre), { recursive: true, force: true });
    }
  }
  const variantes = fs.existsSync(carpetaImg)
    ? fs
        .readdirSync(carpetaImg)
        .filter((nombre) => nombre.startsWith('sharp-') && !nombre.startsWith('sharp-libvips'))
    : [];
  const sharp = `sharp-${os}-${cpu}`;
  if (!variantes.includes(sharp)) {
    const traidos = variantes.length ? ` (trajo ${variantes.map((v) => `@img/${v}`).join(', ')})` : '';
    console.warn(
      `Aviso: npm no trajo @img/${sharp} para ${destino}${traidos}. ` +
        'Baileys funciona sin sharp, solo sin miniaturas.'
    );
  }
  return motor;
}

function empaquetarMotor(destino, motor, version) {
  const carpeta = path.join(RAIZ, 'dist', `BtoChasqui-${version}`, DESTINOS[destino].sistema);
  const paquete = path.join(carpeta, `btochasqui-motor-${version}-${destino}.tar.gz`);
  fs.mkdirSync(carpeta, { recursive: true });
  // El archivo contiene una única carpeta motor/. En macOS se omiten los atributos
  // extendidos (COPYFILE_DISABLE y las opciones de tar): el tar de Linux no los restaura.
  const sinMetadatosMac = process.platform === 'darwin' ? ['--no-xattrs', '--no-mac-metadata'] : [];
  ejecutar(
    'tar',
    ['-czf', paquete, ...sinMetadatosMac, '-C', path.dirname(motor), 'motor'],
    { env: { ...process.env, COPYFILE_DISABLE: '1' } }
  );
  return paquete;
}

// Deja listo `tauri build` para el destino: los recursos del motor y el Node como sidecar.
function prepararTauri(destino, motor, node) {
  const recursos = path.join(TAURI, 'recursos');
  fs.rmSync(recursos, { recursive: true, force: true });
  copiar(motor, path.join(recursos, 'motor'));

  const sidecar = path.join(
    TAURI,
    'binaries',
    `btochasqui-node-${DESTINOS[destino].triple}${DESTINOS[destino].zip ? '.exe' : ''}`
  );
  fs.mkdirSync(path.dirname(sidecar), { recursive: true });
  fs.copyFileSync(node, sidecar);
  fs.chmodSync(sidecar, 0o755);
  return sidecar;
}

function listar(carpeta, prefijo = '') {
  return fs.readdirSync(carpeta, { withFileTypes: true }).flatMap((entrada) => {
    const relativo = `${prefijo}${entrada.name}`;
    return entrada.isDirectory()
      ? listar(path.join(carpeta, entrada.name), `${relativo}/`)
      : [relativo];
  });
}

async function escribirSumas(dist) {
  const archivos = listar(dist)
    .filter((relativo) => relativo !== 'SHA256SUMS.txt')
    .sort();
  const lineas = [];
  for (const relativo of archivos) {
    lineas.push(`${await sha256(path.join(dist, relativo))}  ${relativo}`);
  }
  fs.writeFileSync(path.join(dist, 'SHA256SUMS.txt'), `${lineas.join('\n')}\n`);
  return archivos.length;
}

async function main() {
  const { objetivo, sinDescarga } = leerArgumentos(process.argv.slice(2));
  const { version } = JSON.parse(fs.readFileSync(path.join(RAIZ, 'motor', 'package.json'), 'utf8'));
  const dist = path.join(RAIZ, 'dist', `BtoChasqui-${version}`);
  const destinos = objetivo ? [objetivo] : Object.keys(DESTINOS);
  const sumas = await traer('SHASUMS256.txt', { sinDescarga });

  for (const destino of destinos) {
    const datos = DESTINOS[destino];
    console.log(`\n== ${destino} (${datos.triple})`);
    const oficial = await traer(archivoNode(destino), { sinDescarga, sumas });
    const motor = prepararMotor(destino, datos);
    await prepararNativos(destino, motor, sinDescarga);
    const paquete = empaquetarMotor(destino, motor, version);
    console.log(
      `Paquete ${path.relative(RAIZ, paquete)}: ${tamano(paquete)}. Node ${archivoNode(destino)} verificado.`
    );

    if (objetivo && datos.visual !== false) {
      const node = extraerNode(oficial, path.join(EMPAQUE, `node-${destino}`), binarioNode(destino));
      const sidecar = prepararTauri(destino, motor, node);
      console.log(`Tauri listo para ${destino}: ${path.relative(RAIZ, sidecar)} y app/src-tauri/recursos/motor/`);
    } else if (objetivo) {
      console.log(`${destino} solo tiene paquete de motor: no hay instalador visual.`);
    }
  }

  const total = await escribirSumas(dist);
  console.log(
    `\nSHA256SUMS.txt: ${total} ${total === 1 ? 'archivo' : 'archivos'} en ${path.relative(RAIZ, dist)}`
  );
}

main().catch((error) => {
  console.error(`Empaquetado cancelado: ${error.message}`);
  console.error(
    'Si ya se habían escrito paquetes, dist/ quedó a medias y SHA256SUMS.txt no se actualizó: ' +
      'compruébalo con "shasum -a 256 -c" antes de usarlo.'
  );
  process.exitCode = 1;
});
