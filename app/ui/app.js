const tauri = window.__TAURI__;
const invoke = tauri?.core?.invoke;

const screens = [...document.querySelectorAll("[data-screen]")];
const indicators = [...document.querySelectorAll("[data-step-indicator]")];
const homeInput = document.querySelector("#home-input");
const nodeCard = document.querySelector("#node-card");
const nodeIcon = document.querySelector("#node-icon");
const nodeStatus = document.querySelector("#node-status");
const nodeSummary = document.querySelector("#node-summary");
const nodeDetails = document.querySelector("#node-details");
const requirementsNext = document.querySelector("#requirements-next");
const requirementsLead = document.querySelector("#requirements-lead");
const nodeTitle = document.querySelector("#node-title");
const npmRow = document.querySelector("#npm-row");
const nodeHelp = document.querySelector("#node-help");
const installOutput = document.querySelector("#install-output");
const installButton = document.querySelector("#install-button");
const installBack = document.querySelector("#install-back");
const installSpinner = document.querySelector("#install-spinner");
const serviceState = document.querySelector("#service-state");
const serviceTitle = document.querySelector("#service-title");
const serviceCopy = document.querySelector("#service-copy");
const stateJson = document.querySelector("#state-json");
const openPanelButton = document.querySelector("#open-panel");
const integrationNext = document.querySelector("#integration-next");
const integrationText = document.querySelector("#integration-text");
const integrationStatus = document.querySelector("#integration-status");
const integrationLabel = document.querySelector("#integration-label");
const copyIntegration = document.querySelector("#copy-integration");
const detectedStatus = document.querySelector("#detected-status");
const detectedList = document.querySelector("#detected-list");
const detectedEmpty = document.querySelector("#detected-empty");
const toast = document.querySelector("#toast");

let currentStep = 0;
let home = "";
let nodeInfo = null;
let servicePoll = null;
let toastTimer = null;
let currentIntegration = "";

const arnesLabels = {
  "claude-code": "Claude Code",
  codex: "Codex",
  hermes: "Hermes",
  zcode: "ZCode",
  generico: "Genérico"
};

// Resultado de conectar un arnés; un valor desconocido se muestra tal cual llegó.
const resultadoTexto = {
  mcp: { registrado: "MCP registrado", ya_estaba: "MCP ya estaba", omitido: "MCP omitido", error: "MCP con error" },
  skill: { copiada: "skill copiada", actualizada: "skill actualizada", ya_estaba: "skill ya estaba", omitida: "skill omitida" }
};

function errorText(error) {
  if (typeof error === "string") return error;
  if (error?.message) return error.message;
  try {
    return JSON.stringify(error);
  } catch {
    return "Ocurrió un error inesperado.";
  }
}

function showError(id, error) {
  const element = document.querySelector(`#${id}`);
  element.textContent = errorText(error);
  element.hidden = false;
}

function clearError(id) {
  const element = document.querySelector(`#${id}`);
  element.hidden = true;
  element.textContent = "";
}

function showToast(message) {
  toast.textContent = message;
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 2400);
}

function setStep(index) {
  currentStep = Math.max(0, Math.min(index, screens.length - 1));
  screens.forEach((screen, screenIndex) => {
    const active = screenIndex === currentStep;
    screen.classList.toggle("is-active", active);
    screen.hidden = !active;
  });
  indicators.forEach((indicator, indicatorIndex) => {
    indicator.classList.toggle("is-current", indicatorIndex === currentStep);
    indicator.classList.toggle("is-complete", indicatorIndex < currentStep);
    const marker = indicator.querySelector(":scope > span");
    marker.textContent = indicatorIndex < currentStep ? "✓" : String(indicatorIndex + 1);
  });

  if (currentStep !== 4 && servicePoll) {
    window.clearTimeout(servicePoll);
    servicePoll = null;
  }

  if (currentStep === 1 && !nodeInfo) checkNode();
  if (currentStep === 4) waitForService();
  if (currentStep === 5) {
    loadDetected();
    loadIntegration(document.querySelector(".tab.is-active")?.dataset.arnes || "claude-code");
  }
}

function operatingSystem() {
  const value = `${navigator.userAgentData?.platform || ""} ${navigator.platform || ""} ${navigator.userAgent || ""}`.toLowerCase();
  if (value.includes("win")) return "windows";
  if (value.includes("mac")) return "macos";
  return "linux";
}

// Muestra solo los textos propios del sistema en que corre el asistente.
function aplicarSistema() {
  const os = operatingSystem();
  document.querySelectorAll("[data-os]").forEach((block) => {
    block.hidden = block.dataset.os !== os;
  });
}

function showInstallInstructions() {
  nodeHelp.hidden = false;
}

function renderNode(info) {
  nodeInfo = info;
  const ready = Boolean(info?.encontrado && (info.incluido || info.npm));
  const incluido = Boolean(ready && info.incluido);
  nodeCard.classList.toggle("is-ready", ready);
  nodeCard.classList.toggle("is-missing", !ready);
  nodeIcon.textContent = ready ? "✓" : "!";
  nodeStatus.className = `status-pill ${ready ? "ready" : "missing"}`;
  nodeStatus.textContent = ready ? (incluido ? "Incluido" : "Compatible") : "Acción necesaria";
  nodeTitle.textContent = incluido ? `Node.js ${info.version}` : "Node.js 20+";
  nodeDetails.hidden = !(info?.ruta || info?.version || info?.npm);
  npmRow.hidden = incluido;
  document.querySelector("#node-version").textContent = info?.version || "No disponible";
  document.querySelector("#node-path").textContent = info?.ruta || "No encontrado";
  document.querySelector("#npm-path").textContent = info?.npm || "No encontrado junto a Node.js";

  if (ready) {
    nodeSummary.textContent = incluido
      ? `Todo incluido: Node ${info.version} viene con BtoChasqui; no necesitas instalar nada ni permisos de administrador.`
      : "Node.js y npm están listos para instalar BtoChasqui.";
    requirementsLead.textContent = incluido
      ? "BtoChasqui trae su propio Node.js y todas sus dependencias. Solo comprueba que todo está listo."
      : "BtoChasqui necesita Node.js 20 o posterior y npm para ejecutar el motor local.";
    nodeHelp.hidden = true;
    requirementsNext.disabled = false;
    clearError("requirements-error");
  } else {
    nodeSummary.textContent = info?.version
      ? `Encontramos ${info.version}, pero BtoChasqui necesita Node.js 20+ con npm.`
      : "No encontramos una instalación compatible de Node.js con npm.";
    requirementsNext.disabled = true;
    showInstallInstructions();
  }
}

async function checkNode() {
  if (!invoke) {
    showError("requirements-error", "La interfaz debe abrirse desde la aplicación BtoChasqui.");
    return;
  }
  nodeCard.classList.remove("is-ready", "is-missing");
  nodeIcon.textContent = "···";
  nodeStatus.className = "status-pill pending";
  nodeStatus.textContent = "Comprobando";
  nodeSummary.textContent = "Buscando Node.js en las ubicaciones habituales…";
  nodeDetails.hidden = true;
  nodeHelp.hidden = true;
  requirementsNext.disabled = true;
  clearError("requirements-error");
  try {
    renderNode(await invoke("detectar_node"));
  } catch (error) {
    nodeInfo = null;
    showError("requirements-error", error);
    nodeStatus.textContent = "No disponible";
    nodeStatus.className = "status-pill missing";
    nodeCard.classList.add("is-missing");
    showInstallInstructions();
  }
}

function absolutePath(value) {
  const path = value.trim();
  return path.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(path) || path.startsWith("\\\\");
}

function appendInstallLog(message) {
  const prefix = installOutput.textContent === "Listo para instalar." ? "" : `${installOutput.textContent}\n\n`;
  installOutput.textContent = `${prefix}${message}`;
  installOutput.scrollTop = installOutput.scrollHeight;
}

async function install() {
  clearError("install-error");
  installButton.disabled = true;
  installBack.disabled = true;
  installSpinner.hidden = false;
  installOutput.textContent = "Preparando la carpeta de datos…";
  try {
    const motorResult = await invoke("instalar_motor", { home });
    appendInstallLog(motorResult);
    appendInstallLog("Configurando el arranque automático del usuario…");
    const serviceResult = await invoke("instalar_servicio", { home });
    appendInstallLog(serviceResult);
    appendInstallLog("Instalación completada.");
    integrationNext.disabled = false;
    setStep(4);
  } catch (error) {
    appendInstallLog(`Error: ${errorText(error)}`);
    showError("install-error", error);
  } finally {
    installButton.disabled = false;
    installBack.disabled = false;
    installSpinner.hidden = true;
  }
}

function serviceIsLive(state) {
  if (!state || typeof state !== "object") return false;
  if (state.sano === true) return true;
  const activeStates = new Set(["iniciando", "esperando_qr", "conectando", "conectado", "reconectando"]);
  if (!activeStates.has(state.estado)) return false;
  const timestamp = Date.parse(state.ts || "");
  return Number.isFinite(timestamp) && Math.abs(Date.now() - timestamp) < 90_000;
}

async function checkService({ quiet = false } = {}) {
  clearError("link-error");
  try {
    const state = await invoke("estado", { home });
    stateJson.textContent = JSON.stringify(state);
    stateJson.hidden = false;
    if (serviceIsLive(state)) {
      serviceState.classList.add("is-ready");
      serviceTitle.textContent = state.estado === "conectado" ? "WhatsApp ya está conectado" : "El servicio está listo";
      serviceCopy.textContent = state.estado === "conectado"
        ? "Puedes abrir el panel para administrar BtoChasqui."
        : "Abre el panel para ver y escanear el QR.";
      openPanelButton.disabled = false;
      integrationNext.disabled = false;
      return true;
    }
    serviceTitle.textContent = "El servicio todavía está iniciando…";
    serviceCopy.textContent = "Seguiremos comprobando el estado automáticamente.";
  } catch (error) {
    if (!quiet) {
      serviceTitle.textContent = "Aún no responde";
      serviceCopy.textContent = "Puedes volver a comprobar en unos segundos.";
    }
  }
  return false;
}

async function waitForService() {
  if (servicePoll) window.clearTimeout(servicePoll);
  const ready = await checkService({ quiet: true });
  if (!ready && currentStep === 4) {
    servicePoll = window.setTimeout(waitForService, 1800);
  }
}

async function openPanel() {
  clearError(currentStep === 5 ? "integration-error" : "link-error");
  try {
    await invoke("abrir_panel", { home });
  } catch (error) {
    showError(currentStep === 5 ? "integration-error" : "link-error", error);
  }
}

async function loadIntegration(arnes) {
  const button = document.querySelector(`[data-arnes="${arnes}"]`);
  document.querySelectorAll(".tab").forEach((tab) => {
    const active = tab === button;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
  });
  integrationLabel.textContent = arnesLabels[arnes];
  integrationStatus.textContent = "Generando…";
  integrationText.textContent = "Preparando instrucciones…";
  copyIntegration.disabled = true;
  currentIntegration = "";
  clearError("integration-error");
  try {
    currentIntegration = await invoke("integracion", { home, arnes });
    integrationText.textContent = currentIntegration || "El motor no devolvió instrucciones.";
    integrationStatus.textContent = "Listo";
    copyIntegration.disabled = !currentIntegration;
  } catch (error) {
    integrationStatus.textContent = "No disponible";
    integrationText.textContent = "No se pudieron generar las instrucciones.";
    showError("integration-error", error);
  }
}

async function copyInstructions() {
  if (!currentIntegration) return;
  try {
    await navigator.clipboard.writeText(currentIntegration);
    showToast("Instrucciones copiadas");
  } catch {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(integrationText);
    selection.removeAllRanges();
    selection.addRange(range);
    const copied = document.execCommand("copy");
    selection.removeAllRanges();
    showToast(copied ? "Instrucciones copiadas" : "Selecciona el texto y cópialo manualmente");
  }
}

function textoEstado(grupo, valor) {
  const conocido = Object.hasOwn(resultadoTexto, grupo) && Object.hasOwn(resultadoTexto[grupo], valor);
  return conocido ? resultadoTexto[grupo][valor] : `${grupo}: ${valor}`;
}

function crearDetectado({ arnes, motivo }) {
  const item = document.createElement("li");
  const titulo = document.createElement("div");
  const nombre = document.createElement("strong");
  nombre.textContent = arnesLabels[arnes];
  titulo.append(nombre);
  if (motivo) {
    const razon = document.createElement("small");
    razon.textContent = motivo;
    titulo.append(razon);
  }
  const resultado = document.createElement("p");
  resultado.className = "detected-result";
  resultado.hidden = true;
  const boton = document.createElement("button");
  boton.type = "button";
  boton.className = "button secondary";
  boton.textContent = "Conectar";
  boton.addEventListener("click", () => conectar(arnes, boton, resultado));
  item.append(titulo, boton, resultado);
  return item;
}

async function loadDetected() {
  detectedStatus.textContent = "Buscando…";
  detectedList.replaceChildren();
  detectedEmpty.hidden = true;
  try {
    const resultado = await invoke("detectar_arneses", { home });
    // Solo se ofrecen los arneses de la lista cerrada; cualquier otro nombre se ignora.
    const detectados = (Array.isArray(resultado?.arneses) ? resultado.arneses : [])
      .filter((item) => item?.detectado === true && Object.hasOwn(arnesLabels, item.arnes));
    // El genérico no es un arnés detectado: se ofrece al final como vía manual.
    const propios = detectados.filter((item) => item.arnes !== "generico");
    const manuales = detectados.filter((item) => item.arnes === "generico");
    detectedStatus.textContent = propios.length
      ? `${propios.length} detectado${propios.length === 1 ? "" : "s"}`
      : "Ninguno detectado";
    if (propios.length || manuales.length) {
      [...propios, ...manuales].forEach((item) => detectedList.append(crearDetectado(item)));
      return;
    }
    detectedEmpty.textContent = "No detectamos ningún arnés en este equipo. Abajo tienes las instrucciones manuales.";
    detectedEmpty.hidden = false;
  } catch (error) {
    detectedStatus.textContent = "No disponible";
    detectedEmpty.textContent = "No pudimos detectar los arneses de este equipo. Abajo tienes las instrucciones manuales.";
    detectedEmpty.hidden = false;
    showError("integration-error", error);
  }
}

async function conectar(arnes, boton, resultado) {
  clearError("integration-error");
  boton.disabled = true;
  boton.textContent = "Conectando…";
  resultado.hidden = true;
  resultado.textContent = "";
  try {
    const conexion = await invoke("conectar_arnes", { home, arnes });
    const conectado = conexion?.mcp === "registrado" || conexion?.mcp === "ya_estaba";
    // Sin MCP que registrar (arnés genérico): lo que falta son las instrucciones manuales.
    const manual = conexion?.mcp === "omitido";
    const linea = [textoEstado("mcp", conexion?.mcp), textoEstado("skill", conexion?.skill)].join(" · ");
    resultado.textContent = manual
      ? `${linea}. Te mostramos las instrucciones para terminar.`
      : (conexion?.detalle ? `${linea}\n${conexion.detalle}` : linea);
    resultado.classList.toggle("is-error", conexion?.mcp === "error");
    resultado.hidden = false;
    boton.textContent = conectado ? "Conectado" : (manual ? "Hecho" : "Reintentar");
    boton.disabled = conectado || manual;
    if (manual) loadIntegration(arnes);
  } catch (error) {
    resultado.textContent = errorText(error);
    resultado.classList.add("is-error");
    resultado.hidden = false;
    boton.textContent = "Reintentar";
    boton.disabled = false;
  }
}

async function tryExistingInstallation() {
  if (!invoke || !home || !nodeInfo?.encontrado) return;
  try {
    const state = await invoke("estado", { home });
    if (serviceIsLive(state)) await invoke("abrir_panel", { home });
  } catch {
    // Una instalación inexistente es el estado normal de la primera ejecución.
  }
}

document.querySelectorAll("[data-next]").forEach((button) => {
  button.addEventListener("click", () => setStep(currentStep + 1));
});

document.querySelectorAll("[data-back]").forEach((button) => {
  button.addEventListener("click", () => setStep(currentStep - 1));
});

document.querySelector("#recheck-node").addEventListener("click", checkNode);
requirementsNext.addEventListener("click", () => setStep(2));

document.querySelector("#folder-next").addEventListener("click", () => {
  clearError("folder-error");
  const candidate = homeInput.value.trim();
  if (!absolutePath(candidate)) {
    showError("folder-error", "Escribe una ruta absoluta; no uses una ruta relativa ni el símbolo ~.");
    return;
  }
  home = candidate;
  setStep(3);
});

installButton.addEventListener("click", install);
document.querySelector("#retry-service").addEventListener("click", () => checkService());
openPanelButton.addEventListener("click", openPanel);
integrationNext.addEventListener("click", () => setStep(5));
document.querySelector("#open-panel-final").addEventListener("click", openPanel);
copyIntegration.addEventListener("click", copyInstructions);

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => loadIntegration(tab.dataset.arnes));
});

async function initialize() {
  if (!invoke) {
    nodeInfo = null;
    return;
  }
  aplicarSistema();
  try {
    home = await invoke("home_defecto");
    homeInput.value = home;
  } catch (error) {
    showError("folder-error", error);
  }
  await checkNode();
  await tryExistingInstallation();
}

initialize();
