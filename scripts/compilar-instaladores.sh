#!/bin/sh
# Compila los instaladores visuales de BtoChasqui desde una Mac con Apple Silicon y arma dist/.
#
#   sh scripts/compilar-instaladores.sh [macos] [windows] [linux]     (sin argumentos: los tres)
#
# Requisitos de la Mac: Rust con los objetivos aarch64-apple-darwin, x86_64-apple-darwin y
# x86_64-pc-windows-msvc; cargo-xwin; llvm y lld de Homebrew; Docker (OrbStack) para Linux y NSIS.
# Windows: cargo-xwin descarga el kit de Microsoft (CRT y SDK); usarlo implica aceptar su licencia.
# Dos rodeos comprobados el 2026-11-28:
#  - el makensis 3.12 de Homebrew se cae en Apple Silicon (std::bad_alloc en StrFunc): el .exe se
#    genera con el NSIS 3.11 de Debian 13 en un contenedor, sobre el mismo installer.nsi;
#  - Linux se compila en un contenedor x64 sobre una copia del código (no comparte recursos/ con la
#    compilación de Mac) y se limpian las carpetas intermedias que Tauri no renueva.
set -eu
RAIZ=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$RAIZ"
OBJETIVOS=${*:-macos windows linux}
VERSION=$(node -p "require('./motor/package.json').version")
DOCKER="docker --context orbstack"

node scripts/empaquetar.mjs   # paquetes del motor (Node oficial verificado con SHA-256)

for objetivo in $OBJETIVOS; do
  case "$objetivo" in
    macos)
      for par in darwin-arm64:aarch64-apple-darwin darwin-x64:x86_64-apple-darwin; do
        node scripts/empaquetar.mjs --objetivo "${par%%:*}" --sin-descarga
        (cd app && npx --yes @tauri-apps/cli@2 build --target "${par#*:}" --bundles app,dmg)
      done
      ;;
    windows)
      node scripts/empaquetar.mjs --objetivo win-x64 --sin-descarga
      NSIS_DIR="$RAIZ/app/src-tauri/target/x86_64-pc-windows-msvc/release/nsis/x64"
      # Tauri compila y prepara installer.nsi; su paso de makensis falla en esta Mac (ver arriba).
      (cd app && PATH="$(brew --prefix llvm)/bin:$PATH" XWIN_ACCEPT_LICENSE=1 \
        npx --yes @tauri-apps/cli@2 build --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis) || true
      [ -f "$NSIS_DIR/installer.nsi" ] || { echo "No se generó installer.nsi" >&2; exit 1; }
      CACHE_TAURI="$HOME/Library/Caches/tauri"
      $DOCKER run --rm -v "$RAIZ":"$RAIZ" -v "$CACHE_TAURI":"$CACHE_TAURI":ro -w "$NSIS_DIR" debian:trixie-slim \
        sh -c 'apt-get update -qq >/dev/null && apt-get install -y -qq nsis >/dev/null && makensis -INPUTCHARSET UTF8 -V2 installer.nsi'
      SALIDA="$RAIZ/app/src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis"
      mkdir -p "$SALIDA"
      cp "$NSIS_DIR/nsis-output.exe" "$SALIDA/BtoChasqui_${VERSION}_x64-setup.exe"
      ;;
    linux)
      COPIA="${TMPDIR:-/tmp}/btochasqui-linux"
      mkdir -p "$COPIA"
      rsync -a --delete --exclude .git --exclude 'app/src-tauri/target*' --exclude node_modules \
        --exclude .tmp/empaque --exclude dist --exclude app/output --exclude app/src-tauri/binaries \
        --exclude app/src-tauri/recursos --exclude app/src-tauri/gen ./ "$COPIA/src/"
      $DOCKER build --platform linux/amd64 -t btochasqui-linux-build:22 scripts/linux
      # target/ vive fuera de la copia para conservar la caché de Rust entre corridas.
      mkdir -p "$COPIA/target"
      $DOCKER run --rm --platform linux/amd64 -v "$COPIA/src":/src -v "$COPIA/target":/src/app/src-tauri/target \
        -w /src -e APPIMAGE_EXTRACT_AND_RUN=1 -e NO_STRIP=true btochasqui-linux-build:22 bash -c '
          set -e
          node scripts/empaquetar.mjs --objetivo linux-x64 --sin-descarga
          B=app/src-tauri/target/release
          rm -rf "$B/motor" "$B/bundle/appimage_deb" "$B"/bundle/appimage/*.AppDir "$B"/bundle/deb/*/
          cd app && npx --yes @tauri-apps/cli@2 build --bundles deb,appimage'
      LINUX_BUNDLE="$COPIA/target/release/bundle"
      ;;
    *) echo "Objetivo desconocido: $objetivo (macos, windows, linux)" >&2; exit 2 ;;
  esac
done

node scripts/armar-dist.mjs --linux "${LINUX_BUNDLE:-${TMPDIR:-/tmp}/btochasqui-linux/target/release/bundle}"
