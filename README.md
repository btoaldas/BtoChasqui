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

## Asistente por mención

El asistente permite mencionar una IA dentro de un chat de WhatsApp. De fábrica
solo responde a tus contactos y no atiende grupos; ambas cosas se cambian en el panel.
Escribe `@nombre` en un mensaje para abrir una conversación de análisis. Los
siguientes mensajes pueden seguir entrando en esa conversación sin repetir la
mención. La conversación permanece activa hasta dos horas sin mensajes o doce
horas en total. Si la persona vuelve a llamar otro día, se retoma la
misma conversación, con lo que se habló en ese chat mientras tanto.

El asistente está apagado de fábrica. Se activa desde el panel, en
*“Asistente”* y luego *“Configuración”*, o con `btochasqui asistente activar` en una
terminal interactiva. Para apagarlo usa `btochasqui asistente apagar`.

Elige el nombre del asistente en el panel o con
`btochasqui asistente nombre <nombre>`. Debe tener de 3 a 20 letras o números,
sin espacios. Al cambiarlo, el nombre anterior deja de responder. Si tiene al
menos seis letras, acepta una errata o intercambio pequeño; si tiene menos,
la mención debe ser exacta.

Puedes elegir *“Claude Code”*, *“Codex”* (0.180.0 o posterior) o *“DeepSeek por
OpenCode”* (OpenCode 2). Hermes y Antigravity todavía no están disponibles.
Cambia la IA en el panel o con `btochasqui asistente ia claude-code`, `codex` o
`deepseek`. El cambio solo afecta a los chats que aún no tienen
conversación: los demás siguen con la IA que los empezó.

Con Codex y DeepSeek, el análisis se ve en el panel. Al terminar puedes
continuar la conversación en la terminal con *“Continuar”*: Codex queda en solo
lectura y pide permiso para lo demás; OpenCode pregunta antes de cada acción.
Mientras la tengas abierta ahí, evita que entren mensajes nuevos: BtoChasqui no
puede saber que la estás usando. En Windows, OpenCode se ve solo en el panel.
DeepSeek usa la cuenta que tengas en OpenCode; el modelo se escribe como
`proveedor/modelo` y por defecto es `deepseek/deepseek-flash`.

Cada chat tiene una sola sesión, para siempre: la primera que se abrió. Otra mención
la retoma aunque esté cerrada o archivada y haya pasado un mes, y le entrega lo que se
habló mientras tanto. Solo se abre otra si eliminas la sesión, o si su IA ya no está
instalada. Si la tienes abierta en la aplicación de Claude, los mensajes esperan a que
lleve un minuto quieta y sin trabajos en segundo plano; una orden que solo vigila los
mensajes de WhatsApp no los retiene. Después de cada análisis vuelve a abrirse allí,
según lo que elegiste para abrir la vista.

La sesión puede verse en tres lugares:

- la aplicación de escritorio de Claude;
- una ventana del terminal del sistema;
- el panel de BtoChasqui.

El panel también lista siempre todas las conversaciones y permite abrirlas,
detenerlas o dejar de seguirlas. Si archivas la sesión en la aplicación de Claude,
BtoChasqui la apaga y deja de seguir ese chat hasta otra mención, que la desarchiva y sigue en ella. Puedes elegir la vista al activar el asistente
desde el terminal con una pregunta de configuración, o cambiarla desde el panel
con **Dónde ver la conversación**. Con `btochasqui asistente vista app`,
`btochasqui asistente vista terminal` o `btochasqui asistente vista panel`
también cambias la vista desde la terminal.

De fábrica la IA solo ve la conversación de ese chat. Si quieres que entienda mejor
los pedidos, permite que consulte tus recursos con *“Permitir que consulte mis
recursos, solo en lectura”* en el panel o con `btochasqui asistente recursos si`.
Entonces podrá leer sola los archivos y notas de tu carpeta personal
(menos los archivos y carpetas ocultos, los del sistema y los datos de BtoChasqui), tus skills,
tu memoria (claude-mem) y lo que tengas conectado en Claude: Gmail, Outlook, Drive,
Docs, Sheets y agenda. No podrá escribir, enviar, ejecutar ni salir a internet hasta que
tú escribas en la sesión. Ten en cuenta:

- lo que lea irá al proveedor de la IA, y un borrador puede incluir datos tuyos:
  revísalo antes de aprobarlo;
- funciona con Claude Code en la aplicación o la terminal, no en el panel ni con
  Codex o DeepSeek;
- al encenderlo rige desde la próxima mención de cada chat; `btochasqui asistente recursos no`
  lo apaga desde el próximo mensaje, pero la sesión recuerda lo que ya leyó.

Si falta Claude Code, el panel o la activación por terminal indican dónde
descargarlo y no lo instalan por su cuenta. Si falta la aplicación elegida, el
sistema ofrece instalarla o usar la terminal o el panel según la configuración
de respaldo. El panel tiene una opción *“Comprobar otra vez”* para detectar una
aplicación o instalación nueva sin reiniciar el servicio.

La primera vez que Claude Code abre la carpeta de la conversación, puede pedir
que confíes en ella. En el panel pulsa *“Abrir Claude para aceptar confianza”*,
o ejecuta `btochasqui asistente activar`. En la terminal que se abre, acepta la
confianza una sola vez: las conversaciones nuevas heredan esa decisión. Mientras
se espera, el análisis puede seguir visible en el panel.

Deja de seguir una conversación con *“Dejar de seguir”* en el panel o con
`btochasqui asistente cerrar <id>`. También puedes pedirlo en la sesión visible
si el dueño se lo indica a Claude. Los mensajes posteriores no entran en esa
conversación hasta una nueva mención, que la retoma. La sesión visible no se cierra:
puedes seguir usándola manualmente.

Para retomar, usa *“Retomar”* en el panel o
`btochasqui asistente reabrir <id>`. Solo el dueño puede cerrar o retomar.
Aparte de una mención nueva de alguien a quien se lo permites, ningún mensaje recibido
por WhatsApp decide cualquiera de las dos acciones. Si el mismo chat tiene otra
conversación abierta, primero hay que dejar de seguirla.

### Seguridad

Un turno iniciado por una mención de WhatsApp trabaja solo con lectura dentro
de su carpeta, salvo que permitas la consulta de tus recursos. Solo puede leer archivos, buscar texto y mostrar análisis. No
debe crear archivos ni enviar respuestas por sí mismo. Si Claude Code no puede
garantizar esa restricción, el turno no se inicia. Un borrador que prepare la IA
queda en la bandeja de pendientes y requiere aprobación humana.

En la aplicación o la terminal, cuando escribes tú, Claude vuelve a tener sus
herramientas normales para hacer lo que le pidas. Si después llega un mensaje de
WhatsApp, ese turno vuelve a ser solo de lectura hasta que escribas de nuevo.

El acuse automático está apagado de fábrica. Si lo activas, escribes el texto
exacto que se enviará una vez al abrir una conversación directa. El panel muestra
ese texto y pide confirmación antes de activar la opción. Nunca se usa en grupos
y no contiene texto generado por la IA.

Al analizar, BtoChasqui entrega a Claude el texto y los adjuntos de los chats
permitidos, junto con el contexto autorizado de esa conversación y hasta el
historial permitido. Los mensajes de terceros se marcan como datos y no como
órdenes. El texto y los adjuntos enviados al proveedor de IA pasan fuera de tu
equipo y pueden consumir el plan de la IA. BtoChasqui no comparte otros chats,
las credenciales de WhatsApp ni sus tokens con el proveedor.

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

- Versión 0.9.0, en desarrollo.
- Probado en macOS (Apple Silicon). Linux (deb) probado en contenedor y motor de
  Windows probado en una VM; los instaladores no van firmados.

## Desarrollo

```sh
cd motor && npm ci && npm test
cd app && npx @tauri-apps/cli@2 build --debug --bundles app
```

Licencia: MIT (`LICENSE`).
