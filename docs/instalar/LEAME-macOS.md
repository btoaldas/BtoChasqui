# BtoChasqui en macOS — LÉAME

## Opción 1 · Visual (recomendada)

1. Abre `BtoChasqui_<versión>_aarch64.dmg` (Mac con Apple Silicon: M1, M2, M3, M4…)
   o `BtoChasqui_<versión>_x64.dmg` (Mac con Intel). Si no sabes cuál: menú  →
   Acerca de esta Mac → «Chip» (Apple) o «Procesador» (Intel).
2. Arrastra **BtoChasqui** a **Aplicaciones** y ábrela.
3. La primera vez macOS dirá que no puede verificar al desarrollador (BtoChasqui no
   está firmado por Apple). Ve a **Configuración del Sistema → Privacidad y
   seguridad**, baja hasta «BtoChasqui se bloqueó…» y pulsa **Abrir igualmente**.
4. Sigue el asistente: Bienvenida → Requisitos (todo incluido) → Carpeta de datos
   → Instalar → **escanea el QR** → Conectar con tu IA.

No pide contraseña de administrador: se instala en tu usuario y arranca solo al
iniciar sesión (LaunchAgent).

## Opción 2 · Por comandos (Terminal)

```sh
cd <carpeta del paquete>/macos
sh instalar.sh
```

- Si ya tienes Node 20 o posterior, lo usa. Si no, te ofrece descargar el Node
  oficial portátil a `~/.btochasqui/node` (sin administrador, verificado).
- **Con Homebrew:** `sh instalar.sh --con-brew` instala Node con `brew` (sin
  administrador si Homebrew ya está instalado).
- Al terminar muestra el QR en la Terminal. La orden `btochasqui` queda en
  `~/.local/bin`; si no la encuentra, añade a `~/.zshrc`:
  `export PATH="$HOME/.local/bin:$PATH"`.

## Opción 3 · Pídeselo a tu IA

Copia el contenido de `INSTALAR-CON-IA.md` y pégalo en tu agente con terminal.

## Contactos

En el panel → Contactos → «Importar de este Mac» trae tus Contactos (incluye lo
sincronizado de Google e iCloud). macOS puede pedir **Acceso total al disco** para
la app o la Terminal (Configuración del Sistema → Privacidad y seguridad).

## Problemas frecuentes

- **El QR no aparece:** `btochasqui estado`; si dice `qr_vencido`, pulsa «Generar
  nuevo QR» en el panel.
- **«servicio_ya_activo»:** ya hay un BtoChasqui corriendo; no abras otro.
- **Reiniciar:** `btochasqui instalar-servicio`.
- **Desinstalar:** `btochasqui desinstalar-servicio` (tus datos quedan en `~/.btochasqui`).
