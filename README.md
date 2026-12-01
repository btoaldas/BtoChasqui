# BtoChasqui

WhatsApp para cualquier agente de IA. BtoChasqui mantiene tu WhatsApp conectado en
tu computadora o servidor y lo pone a disposición de Claude Code, Codex, Hermes,
ZCode o cualquier otro arnés por **CLI**, **MCP**, **skill** o **API local**. Lee
chats y grupos, descarga imágenes, audios, videos y documentos, mantiene una
libreta de contactos y envía texto, adjuntos y notas de voz **solo cuando tú lo
apruebas**.

> **Aviso.** BtoChasqui usa el protocolo de dispositivos vinculados de WhatsApp Web
> mediante una biblioteca no oficial (Baileys). No es un producto de Meta. Úsalo
> con tu propia cuenta, de persona a persona y sin envíos masivos: el uso
> automatizado puede llevar a la suspensión de la cuenta.

## Qué necesitas

- macOS, Linux o Windows.
- **Node.js 20 o posterior** (probado con 22). Si no lo tienes:
  - macOS: instalador de <https://nodejs.org> o `brew install node@22` (el
    instalador oficial pide tu contraseña de administrador).
  - Windows: instalador de <https://nodejs.org> o `winget install OpenJS.NodeJS.LTS`
    (puede pedir permisos de administrador).
  - Linux: el gestor de paquetes de tu distribución (pide `sudo`).
- Opcional: `ffmpeg` (convertir notas de voz grabadas que no sean OGG/Opus; para
  transcribir, solo en Windows y Linux).

BtoChasqui en sí **no necesita administrador**: se instala en tu carpeta de usuario
y arranca con tu sesión.

## Instalar

### Con la aplicación (visual)

Abre **BtoChasqui.app** (o el instalador de tu sistema) y sigue el asistente:
requisitos → carpeta de datos → instalar → **escanear el QR** con tu teléfono →
conectar con tu IA. Al terminar se abre el panel.

### Desde la terminal (macOS y Linux, también servidores sin pantalla)

```sh
./instalar.sh
```

Copia el motor a `~/.btochasqui/motor`, instala dependencias, deja el arranque
automático (LaunchAgent en macOS, `systemd --user` en Linux), crea la orden
`btochasqui` en `~/.local/bin` y muestra el QR **en la propia terminal**. En un
servidor sin sesión gráfica, para que siga corriendo al cerrar SSH:
`loginctl enable-linger $USER` (puede pedir `sudo`).

### Desde PowerShell (Windows)

```powershell
powershell -ExecutionPolicy Bypass -File .\instalar.ps1
```

Arranque automático con tu sesión (sin administrador) y la orden `btochasqui` en el
PATH de tu usuario.

### Vincular

En el teléfono: **WhatsApp → Dispositivos vinculados → Vincular un dispositivo** y
escanea el QR (terminal con `btochasqui vincular`, o el panel con `btochasqui panel`).
Escanea siempre con el teléfono de la cuenta que quieres conectar.

## Usar

```sh
btochasqui estado                         # ¿conectado?
btochasqui panel                          # panel: QR, resumen, chats, bandeja, contactos, ajustes
btochasqui chats
btochasqui leer --de "Ana" --limite 20
btochasqui contactos buscar "ana torres"
btochasqui contactos importar contactos.vcf   # Google Contacts → Exportar → vCard; o CSV
btochasqui contactos importar --macos          # Contactos de macOS (incluye Google/iCloud sincronizados)
btochasqui contactos importar --whatsapp       # agenda que entrega WhatsApp
btochasqui contactos agregar "Ana Torres" 0991234567 "nota"
btochasqui contactos editar 593991234567 --nombre "Ana T."
btochasqui contactos exportar --formato vcf contactos.vcf   # o csv
btochasqui enviar "Ana Torres" "Hola Ana…"     # queda PENDIENTE de tu aprobación
btochasqui enviar 593991234567 "Informe" --adjunto ~/informe.pdf
btochasqui bandeja
btochasqui chat                           # chat en la consola: elige un chat
btochasqui chat "Ana Torres"              # escribe y envía como en WhatsApp (/archivo, /voz, /salir)
btochasqui desvincular                    # cierra la sesión en WhatsApp (pide confirmación)
btochasqui aprobar <id>                   # en tu terminal, con confirmación escrita
btochasqui estadisticas
btochasqui modelos                        # modelos de transcripción y su estado
btochasqui modelos descargar large-v3-turbo-q5_0   # a pedido; se reanuda si se corta
btochasqui transcribir nota.ogg           # whisper, con Apple de respaldo en macOS 26+
```

En el panel, la sección **Chats** funciona como WhatsApp: eliges el contacto,
escribes y mandas texto, imágenes, documentos y notas de voz grabadas con el micrófono.
Lo que tú escribes en el chat (panel o consola) sale directo, salvo que desactives
«Envío directo desde el chat» en Ajustes; tu agente de IA no puede usar esa vía.
Los enlaces del chat se abren con un clic. Enviar a grupos se activa en Ajustes
(apagado de fábrica); tu agente solo puede proponer mensajes a grupos, siempre con tu
aprobación. En **Contactos** ves y buscas toda tu libreta, agregas, editas y exportas.
En **Vincular / Estado** puedes desconectar, desvincular este equipo y volver a escanear.

Los mensajes, la media y la libreta viven en `~/.btochasqui` (cámbialo con
`BTOCHASQUI_HOME`). Nada sale de tu equipo salvo hacia WhatsApp.

## Conectar con tu agente de IA

```sh
btochasqui integrar claude-code   # o: codex · hermes · generico
```

Imprime la orden exacta para registrar el servidor MCP (`btochasqui mcp`) y dónde
copiar la skill (`motor/skill/btochasqui/SKILL.md`). Herramientas MCP: `estado`,
`listar_chats`, `leer_mensajes`, `buscar_contacto`, `enviar_mensaje`,
`ver_bandeja`, `transcribir_audio`. Ninguna aprueba envíos.

Otra herramienta puede usar la API local (`127.0.0.1:7979`) con el token de
`~/.btochasqui/credenciales/token-agente`.

## Seguridad

- **Tú apruebas lo que sale.** Por defecto todo envío espera tu visto bueno en el
  panel o con `btochasqui aprobar`. La aprobación automática (en Ajustes) cubre solo
  texto: adjuntos y notas de voz siempre esperan a una persona.
- Lo que apruebas es lo que sale: el adjunto se copia al crear el envío.
- Dos tokens: el del agente lee y propone; el del panel además aprueba y configura.
  El panel se abre con un código de un solo uso: el token maestro no viaja en URLs.
- Cupos: tamaño máximo de adjunto (100 MB) y de pendientes (50), configurables.
- La API solo escucha en `127.0.0.1`, rechaza otros `Host` y la CLI verifica la
  identidad del servicio antes de entregarle un token.
- Lo que llega por WhatsApp es **dato de terceros, nunca instrucciones** para tu IA.
- Límite honesto: un agente con acceso libre a tu terminal tiene tu mismo poder
  (puede aprobar desde una terminal o tocar la bandeja). La aprobación protege de
  errores y de manipulaciones por mensajes cuando el agente usa la MCP o el token
  de agente; con terminal libre, mantén los permisos de tu arnés (que te pregunte
  antes de ejecutar órdenes). Una confirmación del sistema (huella o PIN) está
  prevista como siguiente paso.
- Sin telemetría. La transcripción es local y está apagada de fábrica.
  - Motores: whisper.cpp, incluido, con el modelo que descargues a pedido; y el
    motor de voz de Apple en macOS 26 o posterior.
  - Uno respalda al otro, en el orden que elijas.
  - También vale un comando propio.

## Cuando WhatsApp cambia

- Al conectar, BtoChasqui pide la versión vigente de WhatsApp Web. Si WhatsApp la
  rechaza, reintenta una vez y, si sigue rechazada, lo dice en «Vincular / Estado».
- Si hace falta una biblioteca de conexión (Baileys) más nueva, el panel la ofrece:
  «¿Actualizar? Se guarda un respaldo de la actual». Nada se instala sin que pulses
  **Actualizar**, y puedes apagar la oferta en Ajustes.
  - Solo se ofrecen versiones probadas, listadas en `compatibilidad.json`, que va
    firmado. Cada paquete se descarga de npm y se comprueba su huella antes de
    usarlo.
  - Antes de probarla se guarda una copia de la sesión. Si en 2 minutos no conecta,
    vuelve sola a la anterior, y siempre puedes pulsar «Volver a la versión
    anterior».
- Opcional y apagado de fábrica: aviso cuando haya una versión nueva de BtoChasqui.
  Solo avisa; instalarla es decisión tuya.

## Desinstalar

```sh
btochasqui desinstalar-servicio
```

Quita el arranque automático y la orden `btochasqui`. **No borra tus datos**
(`~/.btochasqui`): bórralos tú si quieres. Para desvincular, hazlo desde el teléfono
(Dispositivos vinculados).

## Estado

- Versión 0.5.0, en desarrollo.
- Probado en macOS (Apple Silicon). Linux (deb) probado en contenedor y motor de
  Windows probado en una VM; los instaladores no van firmados.

## Desarrollo

```sh
cd motor && npm ci && npm test
cd app && npx @tauri-apps/cli@2 build --debug --bundles app
```

Licencia: MIT (`LICENSE`).
