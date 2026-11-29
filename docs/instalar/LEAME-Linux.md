# BtoChasqui en Linux — LÉAME

## Opción 1 · Visual (escritorio)

**Paquete `.deb`** (Ubuntu, Debian, Linux Mint, Pop!_OS…):

```sh
sudo apt install ./BtoChasqui_<versión>_amd64.deb
```

Pide tu contraseña (`sudo`) porque instala el programa para el sistema; BtoChasqui
en sí corre con tu usuario. Ábrelo desde el menú de aplicaciones.

**AppImage** (cualquier distribución, sin administrador):

```sh
chmod +x BtoChasqui_<versión>_amd64.AppImage
./BtoChasqui_<versión>_amd64.AppImage
```

Algunas distribuciones necesitan `libfuse2` para AppImage
(`sudo apt install libfuse2`).

Luego sigue el asistente: Bienvenida → Requisitos (todo incluido) → Carpeta de
datos → Instalar → **escanea el QR** → Conectar con tu IA.

## Opción 2 · Por comandos (también servidores y la nube)

```sh
cd <carpeta del paquete>/linux
sh instalar.sh
```

- Funciona en x64 y ARM64 (`uname -m`: `x86_64` o `aarch64`).
- Si ya tienes Node 20 o posterior, lo usa. Si no, te ofrece descargar el Node
  oficial portátil a `~/.btochasqui/node` (sin `sudo`, verificado). Ojo: el Node de
  los repositorios de Debian 12 y Ubuntu 24.04 es 18, demasiado viejo.
- Arranque automático con `systemd --user`. **En un servidor**, para que siga
  corriendo al cerrar la sesión SSH: `sudo loginctl enable-linger $USER`.
- Sin `systemd` (contenedores, WSL): ejecuta `btochasqui servicio` en una sesión
  persistente (`tmux`, `screen`) o como servicio de tu sistema.
- El QR sale en ASCII en la terminal. Si prefieres el panel desde tu computadora:
  `ssh -L 7979:127.0.0.1:7979 usuario@servidor`, luego en el servidor
  `btochasqui panel --url` y abre esa dirección en tu navegador local.

## Opción 3 · Pídeselo a tu IA

Copia el contenido de `INSTALAR-CON-IA.md` y pégalo en tu agente con terminal.

## Contactos

En el panel → Contactos → importa un archivo **vCard** o **CSV** (Google Contacts →
Exportar → vCard; Thunderbird o Evolution → Exportar libreta).

## Problemas frecuentes

- **La orden `btochasqui` no existe:** añade `export PATH="$HOME/.local/bin:$PATH"` a
  `~/.bashrc` o `~/.profile`.
- **«servicio_ya_activo»:** ya hay un BtoChasqui corriendo; no abras otro.
- **Desinstalar:** `btochasqui desinstalar-servicio`; el `.deb` con
  `sudo apt remove bto-chasqui`. Tus datos quedan en `~/.btochasqui`.
