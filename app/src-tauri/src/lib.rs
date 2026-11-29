use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashSet,
    env, fs, io,
    path::{Path, PathBuf},
    process::{Command, Output},
    sync::atomic::{AtomicU16, Ordering},
};
use tauri::{Manager, WebviewWindow};

const ARNESES: [&str; 5] = ["claude-code", "codex", "hermes", "zcode", "generico"];
const VERSION_NODE_MINIMA: u32 = 20;
// Puerto del panel ya verificado por la CLI; 0 = ninguno todavía.
static PUERTO_PANEL: AtomicU16 = AtomicU16::new(0);

#[derive(Clone, Debug, Serialize)]
struct DeteccionNode {
    encontrado: bool,
    // true cuando el Node viaja con la propia aplicación y no hace falta instalar nada.
    incluido: bool,
    ruta: Option<String>,
    version: Option<String>,
    npm: Option<String>,
}

fn texto_ruta(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn version_mayor_node(version: &str) -> Option<u32> {
    version
        .trim()
        .strip_prefix('v')
        .unwrap_or(version.trim())
        .split('.')
        .next()?
        .parse()
        .ok()
}

fn version_node_compatible(version: &str) -> bool {
    version_mayor_node(version).is_some_and(|major| major >= VERSION_NODE_MINIMA)
}

fn home_usuario() -> Option<PathBuf> {
    env::var_os("HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            env::var_os("USERPROFILE")
                .filter(|value| !value.is_empty())
                .map(PathBuf::from)
        })
        .or_else(|| {
            let drive = env::var_os("HOMEDRIVE")?;
            let path = env::var_os("HOMEPATH")?;
            let mut home = PathBuf::from(drive);
            home.push(path);
            Some(home)
        })
}

fn insertar_candidato(candidatos: &mut Vec<PathBuf>, vistos: &mut HashSet<PathBuf>, path: PathBuf) {
    if vistos.insert(path.clone()) {
        candidatos.push(path);
    }
}

fn carpeta_ejecutable() -> Option<PathBuf> {
    env::current_exe()
        .ok()?
        .parent()
        .map(Path::to_path_buf)
}

fn candidatos_node_desde(carpeta_exe: Option<&Path>) -> Vec<PathBuf> {
    let mut candidatos = Vec::new();
    let mut vistos = HashSet::new();

    // El Node incluido en la aplicación va antes que cualquier instalación del sistema.
    if let Some(carpeta) = carpeta_exe {
        insertar_candidato(&mut candidatos, &mut vistos, carpeta.join(nombre_sidecar()));
    }

    if let Some(path) = env::var_os("PATH") {
        for directorio in env::split_paths(&path) {
            insertar_candidato(&mut candidatos, &mut vistos, directorio.join(nombre_node()));
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(output) = Command::new("where").arg("node").output() {
            if output.status.success() {
                for line in String::from_utf8_lossy(&output.stdout).lines() {
                    let path = PathBuf::from(line.trim());
                    if !path.as_os_str().is_empty() {
                        insertar_candidato(&mut candidatos, &mut vistos, path);
                    }
                }
            }
        }
        if let Some(program_files) = env::var_os("ProgramFiles") {
            insertar_candidato(
                &mut candidatos,
                &mut vistos,
                PathBuf::from(program_files).join("nodejs").join("node.exe"),
            );
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        for directorio in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
            insertar_candidato(
                &mut candidatos,
                &mut vistos,
                PathBuf::from(directorio).join("node"),
            );
        }

        if let Some(home) = home_usuario() {
            for directorio in [home.join(".local/bin"), home.join(".volta/bin")] {
                insertar_candidato(&mut candidatos, &mut vistos, directorio.join("node"));
            }

            let versiones_nvm = home.join(".nvm/versions/node");
            if let Ok(entradas) = fs::read_dir(versiones_nvm) {
                let mut directorios: Vec<PathBuf> = entradas
                    .filter_map(Result::ok)
                    .map(|entrada| entrada.path())
                    .filter(|path| path.is_dir())
                    .collect();
                directorios.sort_by(|a, b| b.file_name().cmp(&a.file_name()));
                for directorio in directorios {
                    insertar_candidato(&mut candidatos, &mut vistos, directorio.join("bin/node"));
                }
            }
        }
    }

    candidatos
}

fn nombre_node() -> &'static str {
    if cfg!(windows) { "node.exe" } else { "node" }
}

fn nombre_sidecar() -> &'static str {
    if cfg!(windows) { "btochasqui-node.exe" } else { "btochasqui-node" }
}

/// Node que viaja con la aplicación: el sidecar junto al ejecutable actual.
fn sidecar_actual() -> Option<PathBuf> {
    let sidecar = carpeta_ejecutable()?.join(nombre_sidecar());
    sidecar.is_file().then_some(sidecar)
}

/// Node con el que se ejecuta la CLI. El instalado en la carpeta de datos deja el
/// servicio apuntando a una ruta estable del usuario; si no, el incluido o el del sistema.
fn node_para_cli(home: &Path) -> Result<PathBuf, String> {
    let instalado = home.join("node").join(nombre_node());
    if instalado.is_file() {
        return Ok(instalado);
    }
    let deteccion = detectar_node_impl();
    if !deteccion.encontrado {
        return Err(format!(
            "BtoChasqui necesita Node.js {VERSION_NODE_MINIMA} o posterior."
        ));
    }
    deteccion
        .ruta
        .map(PathBuf::from)
        .ok_or_else(|| "No se pudo obtener la ruta de Node.js.".to_owned())
}

/// Instalación de Node.js del sistema con npm al lado, para cuando el paquete
/// no trae las dependencias resueltas.
fn node_del_sistema() -> Option<(PathBuf, PathBuf)> {
    for candidato in candidatos_node_desde(None) {
        if let Some((version, Some(npm))) = inspeccionar_node(&candidato) {
            if version_node_compatible(&version) {
                return Some((candidato, npm));
            }
        }
    }
    None
}

fn copiar_node_incluido(sidecar: &Path, home: &Path) -> Result<PathBuf, String> {
    let carpeta = home.join("node");
    fs::create_dir_all(&carpeta).map_err(|error| {
        format!("No se pudo crear {}: {error}", texto_ruta(&carpeta))
    })?;
    let destino = carpeta.join(nombre_node());
    // Se escribe aparte y se renombra: así no se trunca un Node que esté en uso al reinstalar.
    let temporal = carpeta.join(format!(".{}.nuevo", nombre_node()));
    fs::copy(sidecar, &temporal).map_err(|error| {
        format!(
            "No se pudo copiar el Node incluido a {}: {error}",
            texto_ruta(&destino)
        )
    })?;
    marcar_ejecutable(&temporal)?;
    fs::rename(&temporal, &destino).map_err(|error| {
        format!(
            "No se pudo instalar el Node incluido en {}: {error}",
            texto_ruta(&destino)
        )
    })?;
    Ok(destino)
}

#[cfg(unix)]
fn marcar_ejecutable(archivo: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(archivo, fs::Permissions::from_mode(0o755)).map_err(|error| {
        format!(
            "No se pudo dar permiso de ejecución a {}: {error}",
            texto_ruta(archivo)
        )
    })
}

#[cfg(not(unix))]
fn marcar_ejecutable(_archivo: &Path) -> Result<(), String> {
    Ok(())
}

fn npm_junto_a_node(node: &Path) -> Option<PathBuf> {
    let nombre = if cfg!(windows) { "npm.cmd" } else { "npm" };
    let npm = node.parent()?.join(nombre);
    npm.is_file().then_some(npm)
}

fn inspeccionar_node(path: &Path) -> Option<(String, Option<PathBuf>)> {
    let output = Command::new(path).arg("--version").output().ok()?;
    if !output.status.success() {
        return None;
    }
    let version = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    if version.is_empty() {
        return None;
    }
    Some((version, npm_junto_a_node(path)))
}

fn detectar_node_desde(carpeta_exe: Option<&Path>) -> DeteccionNode {
    let sidecar = carpeta_exe.map(|carpeta| carpeta.join(nombre_sidecar()));
    let mut incompatible = None;

    for candidato in candidatos_node_desde(carpeta_exe) {
        let Some((version, npm)) = inspeccionar_node(&candidato) else {
            continue;
        };
        let deteccion = DeteccionNode {
            encontrado: version_node_compatible(&version),
            incluido: sidecar.as_ref() == Some(&candidato),
            ruta: Some(texto_ruta(&candidato)),
            version: Some(version),
            npm: npm.as_deref().map(texto_ruta),
        };
        if deteccion.encontrado {
            return deteccion;
        }
        incompatible.get_or_insert(deteccion);
    }

    incompatible.unwrap_or(DeteccionNode {
        encontrado: false,
        incluido: false,
        ruta: None,
        version: None,
        npm: None,
    })
}

fn detectar_node_impl() -> DeteccionNode {
    detectar_node_desde(carpeta_ejecutable().as_deref())
}

fn home_defecto_impl() -> Result<PathBuf, String> {
    if let Some(value) = env::var_os("BTOCHASQUI_HOME").filter(|value| !value.is_empty()) {
        return validar_home(&value.to_string_lossy());
    }
    let home =
        home_usuario().ok_or_else(|| "No se pudo determinar la carpeta del usuario.".to_owned())?;
    Ok(home.join(".btochasqui"))
}

fn validar_home(home: &str) -> Result<PathBuf, String> {
    let home = home.trim();
    if home.is_empty() {
        return Err("La carpeta de datos no puede estar vacía.".to_owned());
    }
    let path = PathBuf::from(home);
    if !path.is_absolute() {
        return Err("La carpeta de datos debe ser una ruta absoluta.".to_owned());
    }
    if path.parent().is_none() {
        return Err("La raíz del sistema no puede usarse como carpeta de datos.".to_owned());
    }
    Ok(path)
}

fn validar_arnes(arnes: &str) -> Result<(), String> {
    if ARNESES.contains(&arnes) {
        Ok(())
    } else {
        Err(format!(
            "Arnés no permitido. Usa uno de: {}.",
            ARNESES.join(", ")
        ))
    }
}

fn origen_asistente(url: &tauri::Url) -> bool {
    (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
        || ((url.scheme() == "http" || url.scheme() == "https")
            && url.host_str() == Some("tauri.localhost"))
}

fn navegacion_permitida(url: &tauri::Url) -> bool {
    let puerto = PUERTO_PANEL.load(Ordering::SeqCst);
    origen_asistente(url)
        || (puerto != 0
            && url.scheme() == "http"
            && url.host_str() == Some("127.0.0.1")
            && url.port() == Some(puerto))
}

// Enlace del chat que sale del panel: solo http(s) y fuera del panel local.
fn enlace_externo(url: &tauri::Url) -> bool {
    (url.scheme() == "http" || url.scheme() == "https") && !navegacion_permitida(url)
}

// Se abre en el navegador del sistema; la URL va como un único argumento, sin shell.
fn abrir_en_sistema(url: &tauri::Url) {
    if !enlace_externo(url) {
        return;
    }
    #[cfg(target_os = "macos")]
    let _ = Command::new("open").arg(url.as_str()).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let _ = Command::new("xdg-open").arg(url.as_str()).spawn();
    // Explorer parte su línea de órdenes por `,` y `=` fuera de comillas: la URL va
    // siempre entre comillas (una URL ya analizada nunca contiene `"`).
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let _ = Command::new("explorer.exe")
            .raw_arg(format!("\"{}\"", url.as_str()))
            .spawn();
    }
}

// Descargas que el panel genera (exportar la libreta, adjuntos del chat): sin un
// manejador, WebKit las cancela. Solo blob: o el propio panel; van a Descargas con
// un nombre que no pisa archivos (lo propone wry).
fn descarga_permitida(url: &tauri::Url) -> bool {
    url.scheme() == "blob" || navegacion_permitida(url)
}

fn exigir_origen_asistente(window: &WebviewWindow) -> Result<(), String> {
    let url = window
        .url()
        .map_err(|error| format!("No se pudo verificar el origen de la ventana: {error}"))?;
    if origen_asistente(&url) {
        Ok(())
    } else {
        Err("El panel web no puede ejecutar comandos nativos del instalador.".to_owned())
    }
}

fn configurar_path_node(command: &mut Command, node: &Path) -> Result<(), String> {
    let mut rutas = Vec::new();
    let mut vistas = HashSet::new();
    if let Some(parent) = node.parent() {
        rutas.push(parent.to_path_buf());
        vistas.insert(parent.to_path_buf());
    }
    if let Some(path) = env::var_os("PATH") {
        for entrada in env::split_paths(&path) {
            if vistas.insert(entrada.clone()) {
                rutas.push(entrada);
            }
        }
    }
    let path = env::join_paths(rutas)
        .map_err(|error| format!("No se pudo preparar PATH para Node.js: {error}"))?;
    command.env("PATH", path);
    Ok(())
}

fn acortar(texto: &str, maximo: usize) -> String {
    let total = texto.chars().count();
    if total <= maximo {
        return texto.to_owned();
    }
    let cola: String = texto.chars().skip(total - maximo).collect();
    format!("… salida anterior omitida …\n{cola}")
}

fn salida_resumida(output: &Output) -> String {
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
    let combinado = match (stdout.is_empty(), stderr.is_empty()) {
        (false, false) => format!("{stdout}\n{stderr}"),
        (false, true) => stdout,
        (true, false) => stderr,
        (true, true) => "Comando completado sin salida.".to_owned(),
    };
    acortar(&combinado, 6_000)
}

fn verificar_salida(output: Output, contexto: &str) -> Result<String, String> {
    let resumen = salida_resumida(&output);
    if output.status.success() {
        Ok(resumen)
    } else {
        Err(format!(
            "{contexto} falló con estado {}.\n{resumen}",
            output.status
        ))
    }
}

fn origen_motor(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let recurso = app
        .path()
        .resource_dir()
        .map_err(|error| {
            format!("No se encontró la carpeta de recursos de la aplicación: {error}")
        })?
        .join("motor");
    if recurso.join("package.json").is_file() {
        return Ok(recurso);
    }

    #[cfg(debug_assertions)]
    {
        let desarrollo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../motor");
        if desarrollo.join("package.json").is_file() {
            return Ok(desarrollo);
        }
    }

    Err("El paquete de la aplicación no contiene los recursos del motor.".to_owned())
}

fn copiar_directorio(origen: &Path, destino: &Path) -> Result<(), String> {
    fs::create_dir_all(destino)
        .map_err(|error| format!("No se pudo crear {}: {error}", destino.to_string_lossy()))?;

    for entrada in fs::read_dir(origen)
        .map_err(|error| format!("No se pudo leer {}: {error}", origen.to_string_lossy()))?
    {
        let entrada = entrada.map_err(|error| format!("No se pudo leer un recurso: {error}"))?;
        let tipo = entrada
            .file_type()
            .map_err(|error| format!("No se pudo inspeccionar un recurso: {error}"))?;
        // npm deja enlaces simbólicos en node_modules/.bin: se copia el archivo al que apuntan.
        let es_archivo = if tipo.is_symlink() {
            fs::metadata(entrada.path()).is_ok_and(|metadatos| metadatos.is_file())
        } else {
            tipo.is_file()
        };
        if tipo.is_symlink() && !es_archivo {
            return Err(format!(
                "El recurso {} es un enlace simbólico y no se copiará.",
                entrada.path().to_string_lossy()
            ));
        }
        let destino_entrada = destino.join(entrada.file_name());
        if tipo.is_dir() {
            copiar_directorio(&entrada.path(), &destino_entrada)?;
        } else if es_archivo {
            fs::copy(entrada.path(), &destino_entrada).map_err(|error| {
                format!(
                    "No se pudo copiar {}: {error}",
                    entrada.path().to_string_lossy()
                )
            })?;
        }
    }
    Ok(())
}

fn copiar_motor(origen: &Path, destino: &Path, con_dependencias: bool) -> Result<(), String> {
    fs::create_dir_all(destino).map_err(|error| {
        format!(
            "No se pudo crear la carpeta del motor {}: {error}",
            destino.to_string_lossy()
        )
    })?;

    // nativos/: whisper-cli y, en macOS, btochasqui-voz (transcripción local).
    for directorio in ["bin", "src", "panel", "skill", "nativos"] {
        let origen_directorio = origen.join(directorio);
        let destino_directorio = destino.join(directorio);
        fs::create_dir_all(&destino_directorio).map_err(|error| {
            format!(
                "No se pudo crear {}: {error}",
                destino_directorio.to_string_lossy()
            )
        })?;
        if origen_directorio.is_dir() {
            copiar_directorio(&origen_directorio, &destino_directorio)?;
        } else if directorio == "bin" || directorio == "src" {
            return Err(format!(
                "Falta el recurso obligatorio motor/{directorio} en la aplicación."
            ));
        }
    }

    if con_dependencias {
        copiar_directorio(&origen.join("node_modules"), &destino.join("node_modules"))?;
    }


    for archivo in ["package.json", "package-lock.json"] {
        let origen_archivo = origen.join(archivo);
        if !origen_archivo.is_file() {
            return Err(format!("Falta el recurso obligatorio motor/{archivo}."));
        }
        fs::copy(&origen_archivo, destino.join(archivo)).map_err(|error| {
            format!(
                "No se pudo copiar {}: {error}",
                origen_archivo.to_string_lossy()
            )
        })?;
    }
    Ok(())
}

fn ejecutar_cli(home: &Path, argumentos: &[&str]) -> Result<String, String> {
    let node = node_para_cli(home)?;
    let motor = home.join("motor");
    let cli = motor.join("bin/btochasqui.mjs");
    if !cli.is_file() {
        return Err(format!(
            "No se encontró el motor instalado en {}.",
            cli.to_string_lossy()
        ));
    }

    let mut command = Command::new(&node);
    command
        .arg(&cli)
        .args(argumentos)
        .current_dir(&motor)
        .env("BTOCHASQUI_HOME", home);
    configurar_path_node(&mut command, &node)?;
    let output = command
        .output()
        .map_err(|error| format!("No se pudo ejecutar BtoChasqui: {error}"))?;
    verificar_salida(output, "El comando de BtoChasqui")
}

/// Salida `--json` de un subcomando de la CLI; debe ser un objeto.
fn ejecutar_cli_json(home: &Path, argumentos: &[&str]) -> Result<Value, String> {
    let salida = ejecutar_cli(home, argumentos)?;
    let valor: Value = serde_json::from_str(salida.trim())
        .map_err(|error| format!("BtoChasqui devolvió un JSON inválido: {error}"))?;
    if !valor.is_object() {
        return Err("BtoChasqui devolvió un JSON que no es un objeto.".to_owned());
    }
    Ok(valor)
}

#[tauri::command(async)]
fn detectar_node(window: WebviewWindow) -> Result<DeteccionNode, String> {
    exigir_origen_asistente(&window)?;
    Ok(detectar_node_impl())
}

#[tauri::command(async)]
fn home_defecto(window: WebviewWindow) -> Result<String, String> {
    exigir_origen_asistente(&window)?;
    home_defecto_impl().map(|path| texto_ruta(&path))
}

#[tauri::command(async)]
fn instalar_motor(
    app: tauri::AppHandle,
    window: WebviewWindow,
    home: String,
) -> Result<String, String> {
    exigir_origen_asistente(&window)?;
    let home = validar_home(&home)?;
    let origen = origen_motor(&app)?;
    let destino = home.join("motor");
    // Un paquete con node_modules ya trae las dependencias resueltas: no hace falta npm ni red.
    let dependencias_incluidas = origen.join("node_modules").is_dir();
    copiar_motor(&origen, &destino, dependencias_incluidas)?;

    if !destino.join("bin/btochasqui.mjs").is_file() {
        return Err("La copia del motor no contiene bin/btochasqui.mjs.".to_owned());
    }

    let mut resumen = vec![format!("Motor copiado en {}.", destino.to_string_lossy())];
    if let Some(sidecar) = sidecar_actual() {
        let node = copiar_node_incluido(&sidecar, &home)?;
        resumen.push(format!(
            "Node.js incluido instalado en {}.",
            node.to_string_lossy()
        ));
    }

    if dependencias_incluidas {
        resumen.push("Las dependencias vienen incluidas en la aplicación.".to_owned());
        return Ok(resumen.join("\n"));
    }

    let (node, npm) = node_del_sistema().ok_or_else(|| {
        format!(
            "BtoChasqui necesita Node.js {VERSION_NODE_MINIMA} o posterior con npm."
        )
    })?;
    let mut command = Command::new(npm);
    command.args(["ci", "--omit=dev"]).current_dir(&destino);
    configurar_path_node(&mut command, &node)?;
    let output = command
        .output()
        .map_err(|error| format!("No se pudo ejecutar npm ci: {error}"))?;
    let salida = verificar_salida(output, "npm ci --omit=dev")?;
    resumen.push(salida);
    Ok(resumen.join("\n"))
}

#[tauri::command(async)]
fn instalar_servicio(window: WebviewWindow, home: String) -> Result<String, String> {
    exigir_origen_asistente(&window)?;
    let home = validar_home(&home)?;
    ejecutar_cli(&home, &["instalar-servicio"])
}

#[tauri::command(async)]
fn estado(window: WebviewWindow, home: String) -> Result<Value, String> {
    exigir_origen_asistente(&window)?;
    let home = validar_home(&home)?;
    ejecutar_cli_json(&home, &["estado", "--json"])
}

#[tauri::command(async)]
fn integracion(window: WebviewWindow, home: String, arnes: String) -> Result<String, String> {
    exigir_origen_asistente(&window)?;
    validar_arnes(&arnes)?;
    let home = validar_home(&home)?;
    ejecutar_cli(&home, &["integrar", &arnes])
}

#[tauri::command(async)]
fn detectar_arneses(window: WebviewWindow, home: String) -> Result<Value, String> {
    exigir_origen_asistente(&window)?;
    let home = validar_home(&home)?;
    ejecutar_cli_json(&home, &["integrar", "auto", "--json"])
}

#[tauri::command(async)]
fn conectar_arnes(window: WebviewWindow, home: String, arnes: String) -> Result<Value, String> {
    exigir_origen_asistente(&window)?;
    validar_arnes(&arnes)?;
    let home = validar_home(&home)?;
    ejecutar_cli_json(&home, &["integrar", &arnes, "--aplicar", "--json"])
}

#[tauri::command(async)]
fn abrir_panel(window: WebviewWindow, home: String) -> Result<(), String> {
    exigir_origen_asistente(&window)?;
    let home = validar_home(&home)?;
    // `btochasqui panel --url` solo entrega la dirección con el token después de que el
    // servicio de ese puerto demuestre su identidad con un reto (HMAC con el token).
    let salida = ejecutar_cli(&home, &["panel", "--url"])?;
    let linea = salida
        .lines()
        .rev()
        .find(|l| l.trim().starts_with("http://127.0.0.1:"))
        .ok_or_else(|| "BtoChasqui no devolvió la dirección del panel.".to_owned())?;
    let url = tauri::Url::parse(linea.trim())
        .map_err(|error| format!("Dirección del panel no válida: {error}"))?;
    let puerto = match (url.scheme(), url.host_str(), url.port()) {
        ("http", Some("127.0.0.1"), Some(puerto)) => puerto,
        _ => return Err("La dirección del panel no es local.".to_owned()),
    };
    PUERTO_PANEL.store(puerto, Ordering::SeqCst);
    window
        .navigate(url)
        .map_err(|error| format!("No se pudo abrir el panel: {error}"))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let config = app.config().app.windows.first().cloned().ok_or_else(|| {
                io::Error::other("Falta la configuración de la ventana principal")
            })?;
            tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?
                .on_navigation(|url| {
                    if navegacion_permitida(url) {
                        return true;
                    }
                    abrir_en_sistema(url);
                    false
                })
                .on_new_window(|url, _| {
                    abrir_en_sistema(&url);
                    tauri::webview::NewWindowResponse::Deny
                })
                .on_download(|_, evento| match evento {
                    tauri::webview::DownloadEvent::Requested { url, .. } => descarga_permitida(&url),
                    _ => true,
                })
                .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            detectar_node,
            home_defecto,
            instalar_motor,
            instalar_servicio,
            estado,
            integracion,
            detectar_arneses,
            conectar_arnes,
            abrir_panel
        ])
        .run(tauri::generate_context!())
        .expect("no se pudo iniciar la aplicación BtoChasqui");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detectar_node_exige_version_minima_20() {
        assert!(!version_node_compatible("v19.9.0"));
        assert!(version_node_compatible("v20.0.0"));
        assert!(version_node_compatible("22.12.0"));
        assert!(!version_node_compatible("versión desconocida"));
    }

    #[test]
    fn validar_home_exige_ruta_absoluta_y_no_raiz() {
        let absoluta = env::temp_dir().join("btochasqui-prueba-home");
        assert!(validar_home(&texto_ruta(&absoluta)).is_ok());
        assert!(validar_home("carpeta/relativa").is_err());
        assert!(validar_home("").is_err());
        assert!(validar_home(&texto_ruta(Path::new(std::path::MAIN_SEPARATOR_STR))).is_err());
    }

    #[test]
    fn arneses_permitidos_forman_una_lista_cerrada() {
        for arnes in ARNESES {
            assert!(validar_arnes(arnes).is_ok());
        }
        assert!(validar_arnes("claude").is_err());
        assert!(validar_arnes("codex; rm -rf").is_err());
        assert!(validar_arnes("Codex").is_err());
        assert!(validar_arnes("zcode").is_ok());
        assert!(validar_arnes("z-code").is_err());
    }

    fn carpeta_temporal(nombre: &str) -> PathBuf {
        let carpeta = env::temp_dir().join(format!("btochasqui-{nombre}-{}", std::process::id()));
        fs::create_dir_all(&carpeta).unwrap();
        carpeta
    }

    fn quitar_carpeta(carpeta: &Path) {
        fs::remove_dir_all(carpeta).unwrap();
    }

    #[test]
    fn node_incluido_tiene_preferencia_sobre_el_sistema() {
        let carpeta = carpeta_temporal("prueba-sidecar");
        let esperado = carpeta.join(nombre_sidecar());
        assert_eq!(
            candidatos_node_desde(Some(&carpeta)).first(),
            Some(&esperado),
            "el Node incluido junto al ejecutable va antes que cualquier instalación"
        );
        quitar_carpeta(&carpeta);
    }

    #[test]
    fn la_cli_prefiere_el_node_instalado_en_la_carpeta_de_datos() {
        let home = carpeta_temporal("prueba-node-cli");
        let instalado = home.join("node").join(nombre_node());
        fs::create_dir_all(instalado.parent().unwrap()).unwrap();
        fs::write(&instalado, "binario").unwrap();
        assert_eq!(
            node_para_cli(&home).unwrap(),
            instalado,
            "la CLI se ejecuta con el Node estable de la carpeta de datos"
        );
        quitar_carpeta(&home);
    }

    #[cfg(unix)]
    #[test]
    fn copiar_node_incluido_lo_deja_ejecutable() {
        use std::os::unix::fs::PermissionsExt;
        let carpeta = carpeta_temporal("prueba-node-incluido");
        let sidecar = carpeta.join("sidecar");
        let home = carpeta.join("home");
        fs::write(&sidecar, "binario").unwrap();
        fs::set_permissions(&sidecar, fs::Permissions::from_mode(0o644)).unwrap();

        let destino = copiar_node_incluido(&sidecar, &home).unwrap();

        assert_eq!(destino, home.join("node").join(nombre_node()));
        assert_eq!(
            fs::metadata(&destino).unwrap().permissions().mode() & 0o777,
            0o755
        );
        quitar_carpeta(&carpeta);
    }

    #[test]
    fn copiar_directorio_incluye_node_modules_y_enlaces_a_archivos() {
        let carpeta = carpeta_temporal("prueba-copia");
        let origen = carpeta.join("origen");
        let destino = carpeta.join("destino");
        let interno = Path::new("node_modules/paquete/node_modules/interno");
        fs::create_dir_all(origen.join(interno)).unwrap();
        fs::write(origen.join(interno).join("indice.js"), "export default 1;\n").unwrap();
        fs::create_dir_all(origen.join("node_modules/.bin")).unwrap();
        fs::write(origen.join("node_modules/paquete/cli.js"), "#!/usr/bin/env node\n").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(
            "../paquete/cli.js",
            origen.join("node_modules/.bin/paquete"),
        )
        .unwrap();

        copiar_directorio(&origen, &destino).unwrap();

        assert_eq!(
            fs::read_to_string(destino.join(interno).join("indice.js")).unwrap(),
            "export default 1;\n",
            "los node_modules anidados también se copian"
        );
        #[cfg(unix)]
        {
            let enlace = destino.join("node_modules/.bin/paquete");
            assert!(
                !enlace.symlink_metadata().unwrap().file_type().is_symlink(),
                "el enlace de .bin se copia como archivo"
            );
            assert_eq!(fs::read_to_string(&enlace).unwrap(), "#!/usr/bin/env node\n");
        }
        quitar_carpeta(&carpeta);
    }

    #[test]
    fn copiar_motor_incluye_nativos_de_transcripcion() {
        let carpeta = carpeta_temporal("prueba-nativos");
        let origen = carpeta.join("motor");
        for d in ["bin", "src", "nativos"] {
            fs::create_dir_all(origen.join(d)).unwrap();
        }
        fs::write(origen.join("bin/btochasqui.mjs"), "").unwrap();
        fs::write(origen.join("package.json"), "{}").unwrap();
        fs::write(origen.join("package-lock.json"), "{}").unwrap();
        fs::write(origen.join("nativos/whisper-cli"), "binario").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(origen.join("nativos/whisper-cli"), fs::Permissions::from_mode(0o755)).unwrap();
        }

        let destino = carpeta.join("instalado");
        copiar_motor(&origen, &destino, false).unwrap();

        let copiado = destino.join("nativos/whisper-cli");
        assert_eq!(fs::read_to_string(&copiado).unwrap(), "binario");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&copiado).unwrap().permissions().mode() & 0o111, 0o111, "sigue siendo ejecutable");
        }
        quitar_carpeta(&carpeta);
    }

    #[cfg(unix)]
    #[test]
    fn copiar_directorio_rechaza_enlaces_a_carpetas() {
        let carpeta = carpeta_temporal("prueba-enlace-carpeta");
        let origen = carpeta.join("origen");
        fs::create_dir_all(origen.join("real")).unwrap();
        std::os::unix::fs::symlink("real", origen.join("enlace")).unwrap();

        assert!(copiar_directorio(&origen, &carpeta.join("destino")).is_err());

        quitar_carpeta(&carpeta);
    }

    #[test]
    fn solo_enlaces_http_externos_van_al_navegador_del_sistema() {
        // El caso del panel local depende de PUERTO_PANEL y lo cubre la prueba de navegación.
        let u = |t: &str| tauri::Url::parse(t).unwrap();
        assert!(enlace_externo(&u("https://github.com/btoaldas/BtoChasqui")));
        assert!(enlace_externo(&u("http://ejemplo.invalid/a?b=1&c=2")));
        assert!(!enlace_externo(&u("file:///etc/passwd")));
        assert!(!enlace_externo(&u("javascript:alert(1)")));
        assert!(!enlace_externo(&u("smb://servidor/recurso")));
        assert!(descarga_permitida(&u("blob:http://127.0.0.1:7979/3f1c2b7e-0000-4000-8000-000000000000")));
        assert!(!descarga_permitida(&u("https://ejemplo.invalid/malware.exe")));
        // Las comillas no sobreviven al análisis: no pueden romper el entrecomillado de Windows.
        assert!(!u("https://x.invalid/a\"b,c=d").as_str().contains('"'));
    }

    #[test]
    fn navegacion_remota_se_limita_al_panel_local() {
        PUERTO_PANEL.store(0, Ordering::SeqCst);
        assert!(!navegacion_permitida(
            &tauri::Url::parse("http://127.0.0.1:7979/#token=prueba").unwrap()
        ), "sin panel verificado no se navega a ningún puerto");
        PUERTO_PANEL.store(7979, Ordering::SeqCst);
        assert!(navegacion_permitida(
            &tauri::Url::parse("http://127.0.0.1:7979/#token=prueba").unwrap()
        ));
        assert!(!navegacion_permitida(
            &tauri::Url::parse("http://127.0.0.1:8080/").unwrap()
        ), "otro puerto local no");
        assert!(!navegacion_permitida(
            &tauri::Url::parse("http://localhost:7979/").unwrap()
        ));
        assert!(!navegacion_permitida(
            &tauri::Url::parse("https://ejemplo.invalid/").unwrap()
        ));
    }
}
