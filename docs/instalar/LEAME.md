# BtoChasqui — LÉAME

BtoChasqui conecta tu WhatsApp con tu agente de IA (Claude Code, Codex, Hermes, ZCode
u otro). Lee tus chats y grupos, entiende imágenes, audios y documentos, mantiene
tu libreta de contactos y envía mensajes **solo cuando tú los apruebas**. Todo se
queda en tu equipo.

> BtoChasqui usa la vinculación de dispositivos de WhatsApp Web mediante una
> biblioteca no oficial. No es un producto de Meta. Úsalo con tu propia cuenta,
> de persona a persona y sin envíos masivos.

## Elige cómo instalarlo

Hay seis caminos; todos dejan lo mismo instalado. Elige el de tu sistema:

| Sistema | Visual (recomendado) | Por comandos |
|---|---|---|
| **macOS** | `macos/BtoChasqui_*.dmg` (Apple Silicon o Intel) | `sh macos/instalar.sh` · con Homebrew: `sh macos/instalar.sh --con-brew` |
| **Windows** | `windows/BtoChasqui_*_x64-setup.exe` | `powershell -ExecutionPolicy Bypass -File windows\instalar.ps1` |
| **Linux** | `linux/BtoChasqui_*_amd64.deb` o `linux/BtoChasqui_*_amd64.AppImage` | `sh linux/instalar.sh` (también en servidores sin pantalla) |

Cada carpeta trae su propio LÉAME con el paso a paso: `macos/LEAME-macOS.md`,
`windows/LEAME-Windows.md`, `linux/LEAME-Linux.md`.

**Séptimo camino: pídeselo a tu IA.** Abre `INSTALAR-CON-IA.md`, copia el texto y
pégalo en tu agente (Claude Code, Codex, Hermes, ZCode, DeepSeek…). El agente
detecta tu sistema y su propio arnés, instala, te muestra el QR y se conecta a
BtoChasqui.

## Qué necesitas

- El instalador visual **trae todo** (incluido Node): no necesitas instalar nada
  más ni permisos de administrador.
- Los de comandos usan tu Node 20 o posterior; si no lo tienes, te ofrecen
  descargar el Node oficial portátil en tu carpeta de usuario (sin administrador).
- Un teléfono con WhatsApp para escanear el QR.

## Después de instalar

1. **Vincular:** en el teléfono, WhatsApp → Dispositivos vinculados → Vincular un
   dispositivo, y escanea el QR (el asistente lo muestra; por comandos:
   `btochasqui vincular`).
2. **Conectar tu IA:** en el asistente, paso «Conectar con tu IA» → «Conectar»; o
   `btochasqui integrar auto --aplicar` desde la terminal de tu agente. Reinicia el
   agente para que cargue BtoChasqui.
3. **Usar:** pídele a tu agente «revisa mis WhatsApp», «¿respondió Ana?»,
   «prepárale una respuesta a Luis». Lo que salga lo apruebas tú en el panel
   (`btochasqui panel`).

## Usarlo sin IA, como un WhatsApp

- **Visual:** en la app o el panel (`btochasqui panel`), sección **Chats**: eliges el
  contacto (o «Nuevo chat»), ves la conversación y escribes. Mandas texto, imágenes,
  documentos y notas de voz (botón del micrófono); ves lo que te llega, con fotos,
  audios y anexos.
- **Consola:** `btochasqui chat` lista tus chats; `btochasqui chat "Ana"` abre la
  conversación. Cada línea que escribes es un mensaje; `/archivo <ruta> [pie]`,
  `/voz <ruta>`, `/salir`.
- Lo que tú escribes en el chat sale directo: escribirlo y pulsar Enviar es tu visto
  bueno. Si prefieres revisarlo en la bandeja antes, desactiva «Envío directo desde
  el chat» en Ajustes. Tu agente de IA no puede usar esta vía.
- Las notas de voz grabadas se convierten al formato de WhatsApp con `ffmpeg`;
  instálalo si el panel avisa `audio_no_convertido`. No se envía a grupos (solo
  lectura).

## Transcribir notas de voz (en tu equipo)

- Apagada de fábrica. Actívala en **Ajustes › Transcripción**.
- **whisper.cpp** viene incluido. Solo falta el modelo, que se descarga cuando tú lo
  pides desde Ajustes o con `btochasqui modelos descargar large-v3-turbo-q5_0`.
  Se puede pausar y, si la descarga se corta, sigue desde donde quedó. Antes de
  usarlo se comprueba su huella SHA-256.

  | Modelo | Tamaño |
  |---|---|
  | `large-v3-turbo-q5_0` (recomendado) | 574 MB |
  | `large-v3-turbo` | 1,6 GB |
  | `small` | 488 MB |
  | `base` | 148 MB |

- **Mac con macOS 26 o posterior:** también está el motor de voz de Apple, sin
  descargas.
- **Respaldo entre motores:** por defecto se prueba primero whisper y, si no hay
  modelo o falla, Apple. El orden se cambia en Ajustes.
- En el chat, cada nota de voz tiene el botón **Transcribir**; también funciona
  con `btochasqui transcribir <archivo>`.
- Todo corre en tu equipo. Nada sale, salvo la descarga del modelo.
- Cada transcripción carga el modelo, termina y libera la memoria; se hace una a la
  vez.
- Requisitos por sistema:
  - **Windows y Linux:** hace falta `ffmpeg` para leer las notas de voz de
    WhatsApp.
  - **Linux con los paquetes por comandos:** también `libgomp1`, que el instalador
    visual ya trae.

## Desinstalar

`btochasqui desinstalar-servicio` quita el arranque automático y la orden `btochasqui`.
Tus datos quedan en `~/.btochasqui` (Windows: `%USERPROFILE%\.btochasqui`); bórralos tú
si quieres. Para desvincular, hazlo desde el teléfono.

## Seguridad en una línea

Tu agente propone, tú apruebas; los adjuntos y las notas de voz siempre esperan tu
visto bueno; lo que llega por WhatsApp es dato de terceros, nunca órdenes para tu IA.
