#!/bin/sh
set -eu

VERSION_NODE=22.23.0
AYUDA=0
CON_BREW=0
SIN_SERVICIO=0
SIN_VINCULAR=0
SI=0

mostrar_ayuda() {
  cat <<'EOF'
Instala BtoChasqui en macOS o Linux.

Uso: ./instalar.sh [opciones]

  --con-brew       En macOS, instala Node con Homebrew si falta Node 20.
  --sin-servicio   No configura el arranque automático.
  --sin-vincular   No inicia la vinculación por QR.
  --si              Acepta la descarga de Node portátil sin preguntar.
  --ayuda, -h       Muestra esta ayuda sin instalar nada.
EOF
}

# Se validan todos los argumentos antes de consultar o modificar la instalación.
for opcion in "$@"; do
  case "$opcion" in
    --con-brew) CON_BREW=1 ;;
    --sin-servicio) SIN_SERVICIO=1 ;;
    --sin-vincular) SIN_VINCULAR=1 ;;
    --si) SI=1 ;;
    --ayuda|-h) AYUDA=1 ;;
    *)
      echo "Opción desconocida: $opcion" >&2
      echo "Usa ./instalar.sh --ayuda para ver las opciones." >&2
      exit 2
      ;;
  esac
done

if [ "$AYUDA" -eq 1 ]; then
  mostrar_ayuda
  exit 0
fi

RAIZ=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
BTOCHASQUI_HOME=${BTOCHASQUI_HOME:-${HOME:?HOME no está definido}/.btochasqui}
DESTINO_MOTOR="$BTOCHASQUI_HOME/motor"
SISTEMA=$(uname -s)
ARQUITECTURA=$(uname -m)

case "$SISTEMA:$ARQUITECTURA" in
  Darwin:arm64|Darwin:aarch64)
    DESTINO_PAQUETE=darwin-arm64
    ARCHIVO_NODE="node-v$VERSION_NODE-darwin-arm64.tar.gz"
    SHA_NODE=e0f383a215dd3093de6d2c74f87056dc2306a2e09ad494cbffdba28f89046f56
    ;;
  Darwin:x86_64|Darwin:amd64)
    DESTINO_PAQUETE=darwin-x64
    ARCHIVO_NODE="node-v$VERSION_NODE-darwin-x64.tar.gz"
    SHA_NODE=dc2ccab261fd70c347e4cc52085d8d226f471ccba1fc2a7252283949b31ca9f9
    ;;
  Linux:x86_64|Linux:amd64)
    DESTINO_PAQUETE=linux-x64
    ARCHIVO_NODE="node-v$VERSION_NODE-linux-x64.tar.gz"
    SHA_NODE=535eeb608ca1e0b71d49a0e36991d449d5f935fbb04eca61677519b010cd673a
    ;;
  Linux:aarch64|Linux:arm64)
    DESTINO_PAQUETE=linux-arm64
    ARCHIVO_NODE="node-v$VERSION_NODE-linux-arm64.tar.gz"
    SHA_NODE=0c96aa074abd109e0b5da8d10202a9bbcea9bcf9ddb587b20944f71b8f21f8c8
    ;;
  *)
    echo "Sistema o arquitectura no compatible: $SISTEMA $ARQUITECTURA" >&2
    exit 1
    ;;
esac

if [ "$CON_BREW" -eq 1 ] && [ "$SISTEMA" != Darwin ]; then
  echo "--con-brew solo está disponible en macOS." >&2
  exit 2
fi

PAQUETE_MOTOR=
CANTIDAD_PAQUETES=0
for candidato in "$RAIZ"/btochasqui-motor-*-"$DESTINO_PAQUETE".tar.gz; do
  [ -f "$candidato" ] || continue
  PAQUETE_MOTOR=$candidato
  CANTIDAD_PAQUETES=$((CANTIDAD_PAQUETES + 1))
done

if [ "$CANTIDAD_PAQUETES" -gt 1 ]; then
  echo "Hay más de un paquete del motor para $DESTINO_PAQUETE junto al instalador." >&2
  echo "Conserva solo el paquete de la versión que quieras instalar." >&2
  exit 1
fi

FUENTE="$RAIZ/motor"
if [ -z "$PAQUETE_MOTOR" ] && [ ! -d "$FUENTE" ]; then
  echo "No se encontró btochasqui-motor-*-$DESTINO_PAQUETE.tar.gz ni la carpeta $FUENTE" >&2
  exit 1
fi
if [ -e "$DESTINO_MOTOR" ]; then
  echo "Ya existe $DESTINO_MOTOR; no se reemplazó ni modificó." >&2
  exit 1
fi

mayor_node() {
  "$1" -p "Number(process.versions.node.split('.')[0])" 2>/dev/null || echo 0
}

node_valido() {
  mayor=$(mayor_node "$1")
  case "$mayor" in
    ''|*[!0-9]*) return 1 ;;
    *) [ "$mayor" -ge 20 ] ;;
  esac
}

sha256_archivo() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  elif command -v openssl >/dev/null 2>&1; then
    openssl dgst -sha256 "$1" | awk '{print $NF}'
  else
    echo "No se encontró sha256sum, shasum ni openssl para verificar Node." >&2
    return 1
  fi
}

confirmar_node_portatil() {
  [ "$SI" -eq 1 ] && return 0
  printf 'No hay Node.js 20 o posterior. ¿Descargar Node.js %s portátil desde nodejs.org? [s/N] ' "$VERSION_NODE"
  respuesta=
  IFS= read -r respuesta || true
  case "$respuesta" in
    s|S|si|Si|SI|sí|Sí|SÍ) return 0 ;;
    *)
      echo "Instalación cancelada. Instala Node.js 20 o posterior o repite con --si." >&2
      return 1
      ;;
  esac
}

descargar_node_portatil() {
  NODE_RAIZ="$BTOCHASQUI_HOME/node"
  NODE_ARCHIVO="$NODE_RAIZ/$ARCHIVO_NODE"
  NODE_CARPETA="$NODE_RAIZ/${ARCHIVO_NODE%.tar.gz}"
  NODE_PORTATIL="$NODE_RAIZ/node"

  if ! command -v tar >/dev/null 2>&1; then
    echo "Se necesita tar para extraer Node portátil." >&2
    return 1
  fi
  if ! command -v sha256sum >/dev/null 2>&1 &&
     ! command -v shasum >/dev/null 2>&1 &&
     ! command -v openssl >/dev/null 2>&1; then
    echo "No se encontró una herramienta SHA-256 para verificar Node." >&2
    return 1
  fi

  mkdir -p "$NODE_RAIZ"
  if [ ! -f "$NODE_ARCHIVO" ]; then
    parcial="$NODE_ARCHIVO.parcial.$$"
    url="https://nodejs.org/dist/v$VERSION_NODE/$ARCHIVO_NODE"
    echo "Descargando $url"
    if command -v curl >/dev/null 2>&1; then
      curl --fail --location --proto '=https' --tlsv1.2 --output "$parcial" "$url"
    elif command -v wget >/dev/null 2>&1; then
      wget --https-only --output-document="$parcial" "$url"
    else
      echo "No se encontró curl ni wget para descargar Node." >&2
      return 1
    fi
    real=$(sha256_archivo "$parcial")
    if [ "$real" != "$SHA_NODE" ]; then
      echo "El SHA-256 de Node no coincide; se conservó $parcial para revisión." >&2
      echo "Esperado: $SHA_NODE" >&2
      echo "Obtenido: $real" >&2
      return 1
    fi
    mv "$parcial" "$NODE_ARCHIVO"
  fi

  real=$(sha256_archivo "$NODE_ARCHIVO")
  if [ "$real" != "$SHA_NODE" ]; then
    echo "El SHA-256 de $NODE_ARCHIVO no coincide; no se usó." >&2
    echo "Esperado: $SHA_NODE" >&2
    echo "Obtenido: $real" >&2
    return 1
  fi

  if [ -e "$NODE_CARPETA" ]; then
    if [ ! -x "$NODE_CARPETA/bin/node" ]; then
      echo "Ya existe una extracción incompleta en $NODE_CARPETA; no se reemplazó." >&2
      return 1
    fi
  else
    tar -xzf "$NODE_ARCHIVO" -C "$NODE_RAIZ"
  fi

  if [ -e "$NODE_PORTATIL" ]; then
    if ! node_valido "$NODE_PORTATIL"; then
      echo "Ya existe $NODE_PORTATIL, pero no es Node 20 o posterior; no se reemplazó." >&2
      return 1
    fi
  else
    parcial_node="$NODE_RAIZ/.node.parcial.$$"
    cp "$NODE_CARPETA/bin/node" "$parcial_node"
    chmod 755 "$parcial_node"
    if [ "$("$parcial_node" --version)" != "v$VERSION_NODE" ]; then
      echo "El Node extraído no informa la versión v$VERSION_NODE." >&2
      return 1
    fi
    mv "$parcial_node" "$NODE_PORTATIL"
  fi

  NODE_BIN=$NODE_PORTATIL
  NODE_RUNTIME_BIN="$NODE_CARPETA/bin"
}

NODE_BIN=$(command -v node 2>/dev/null || true)
NODE_RUNTIME_BIN=
if [ -n "$NODE_BIN" ] && node_valido "$NODE_BIN"; then
  NODE_RUNTIME_BIN=$(dirname -- "$NODE_BIN")
else
  NODE_BIN=
fi

if [ -z "$NODE_BIN" ] && [ "$CON_BREW" -eq 1 ]; then
  BREW_BIN=$(command -v brew 2>/dev/null || true)
  if [ -z "$BREW_BIN" ]; then
    echo "No se encontró Homebrew. Instálalo o repite sin --con-brew para usar Node portátil." >&2
    exit 1
  fi
  "$BREW_BIN" install node
  NODE_RUNTIME_BIN=$("$BREW_BIN" --prefix node)/bin
  NODE_BIN="$NODE_RUNTIME_BIN/node"
  if ! node_valido "$NODE_BIN"; then
    echo "Homebrew no dejó disponible Node.js 20 o posterior en $NODE_BIN" >&2
    exit 1
  fi
fi

NODE_RAIZ="$BTOCHASQUI_HOME/node"
NODE_PORTATIL="$NODE_RAIZ/node"
NODE_CARPETA="$NODE_RAIZ/${ARCHIVO_NODE%.tar.gz}"
if [ -z "$NODE_BIN" ] && [ -x "$NODE_PORTATIL" ] && node_valido "$NODE_PORTATIL"; then
  NODE_BIN=$NODE_PORTATIL
  if [ -d "$NODE_CARPETA/bin" ]; then
    NODE_RUNTIME_BIN="$NODE_CARPETA/bin"
  else
    NODE_RUNTIME_BIN=$NODE_RAIZ
  fi
fi

if [ -z "$NODE_BIN" ]; then
  confirmar_node_portatil || exit 1
  descargar_node_portatil
fi

PATH="$NODE_RUNTIME_BIN:$(dirname -- "$NODE_BIN"):$PATH"
export PATH BTOCHASQUI_HOME

validar_paquete() {
  if ! tar -tzf "$1" | while IFS= read -r miembro; do
    case "$miembro" in
      motor|motor/|motor/*) ;;
      *) exit 1 ;;
    esac
    case "/$miembro/" in
      */../*) exit 1 ;;
    esac
  done; then
    echo "El paquete del motor no tiene la estructura segura esperada motor/." >&2
    return 1
  fi
}

mkdir -p "$BTOCHASQUI_HOME"
if [ -n "$PAQUETE_MOTOR" ]; then
  validar_paquete "$PAQUETE_MOTOR"
  tar -xzf "$PAQUETE_MOTOR" -C "$BTOCHASQUI_HOME"
else
  mkdir -p "$DESTINO_MOTOR"
  for elemento in "$FUENTE"/* "$FUENTE"/.[!.]* "$FUENTE"/..?*; do
    [ -e "$elemento" ] || continue
    [ "$(basename -- "$elemento")" = node_modules ] && continue
    cp -R "$elemento" "$DESTINO_MOTOR/"
  done

  NPM_BIN="$NODE_RUNTIME_BIN/npm"
  if [ -x "$NPM_BIN" ]; then
    (
      cd "$DESTINO_MOTOR"
      "$NPM_BIN" ci --omit=dev --ignore-scripts --no-audit --no-fund
    )
  elif command -v npm >/dev/null 2>&1; then
    (
      cd "$DESTINO_MOTOR"
      npm ci --omit=dev --ignore-scripts --no-audit --no-fund
    )
  else
    echo "No se encontró npm para preparar el motor desde $FUENTE" >&2
    exit 1
  fi
fi

BTOCHASQUI_BIN="$DESTINO_MOTOR/bin/btochasqui.mjs"
if [ ! -f "$BTOCHASQUI_BIN" ]; then
  echo "La instalación no contiene $BTOCHASQUI_BIN" >&2
  exit 1
fi

# instalar-servicio deja la orden btochasqui en el PATH y, en Linux sin systemd de
# usuario (contenedores, WSL), arranca el servicio con su supervisor y lo avisa.
if [ "$SIN_SERVICIO" -eq 0 ]; then
  "$NODE_BIN" "$BTOCHASQUI_BIN" instalar-servicio
fi

if [ "$SIN_VINCULAR" -eq 0 ]; then
  "$NODE_BIN" "$BTOCHASQUI_BIN" vincular
fi

echo
echo "BtoChasqui quedó instalado en $DESTINO_MOTOR"
echo "Integración genérica:"
"$NODE_BIN" "$BTOCHASQUI_BIN" integrar generico
