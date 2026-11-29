# BtoChasqui en Windows — LÉAME

## Opción 1 · Visual (recomendada)

1. Ejecuta `BtoChasqui_<versión>_x64-setup.exe` (Windows 10 u 11, 64 bits; también
   funciona en equipos ARM con Windows 11).
2. Windows SmartScreen puede decir «Windows protegió su PC» porque el instalador
   no está firmado: pulsa **Más información → Ejecutar de todas formas**.
3. El instalador es **para tu usuario**: no pide permisos de administrador. Si tu
   Windows no tiene WebView2 (Windows 10 antiguo), el instalador lo descarga.
4. Abre BtoChasqui y sigue el asistente: Bienvenida → Requisitos (todo incluido) →
   Carpeta de datos → Instalar → **escanea el QR** → Conectar con tu IA.

BtoChasqui arranca solo al iniciar sesión (entrada «BtoChasqui» en el inicio de tu
usuario).

## Opción 2 · Por comandos (PowerShell)

```powershell
cd <carpeta del paquete>\windows
powershell -ExecutionPolicy Bypass -File .\instalar.ps1
```

- Si ya tienes Node 20 o posterior, lo usa. Si no, te ofrece descargar el Node
  oficial portátil a `%USERPROFILE%\.btochasqui\node` (sin administrador, verificado).
  Alternativa: `winget install OpenJS.NodeJS.LTS` (puede pedir administrador).
- Al terminar muestra el QR en la consola. La orden `btochasqui` queda en
  `%USERPROFILE%\.btochasqui\bin` y se añade al PATH de tu usuario: abre una consola
  nueva para usarla.

## Opción 3 · Pídeselo a tu IA

Copia el contenido de `INSTALAR-CON-IA.md` y pégalo en tu agente con terminal.

## Contactos

En el panel → Contactos → importa un archivo **vCard** o **CSV**: desde Google
Contacts (Exportar → vCard), Outlook (Archivo → Abrir y exportar → Exportar a CSV)
o tu teléfono.

## Problemas frecuentes

- **La consola muestra el QR deformado:** usa `btochasqui panel` y escanéalo en el
  navegador.
- **«servicio_ya_activo»:** ya hay un BtoChasqui corriendo; no abras otro.
- **Desinstalar:** `btochasqui desinstalar-servicio` y luego «Agregar o quitar
  programas» → BtoChasqui. Tus datos quedan en `%USERPROFILE%\.btochasqui`.
