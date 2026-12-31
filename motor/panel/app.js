'use strict';

(() => {
  const CLAVE_TOKEN = 'btochasqui_token';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const ETIQUETAS_TIPO = {
    conversation: 'Texto',
    extendedTextMessage: 'Texto',
    text: 'Texto',
    texto: 'Texto',
    imageMessage: 'Imágenes',
    image: 'Imágenes',
    imagen: 'Imágenes',
    audioMessage: 'Audios',
    audio: 'Audios',
    videoMessage: 'Videos',
    video: 'Videos',
    documentMessage: 'Documentos',
    document: 'Documentos',
    documento: 'Documentos',
    stickerMessage: 'Stickers',
    sticker: 'Stickers',
    locationMessage: 'Ubicación',
    contactMessage: 'Contactos',
    contactsArrayMessage: 'Contactos',
    reactionMessage: 'Reacciones',
  };

  const ETIQUETAS_ORIGEN = {
    manual: 'Manual',
    sistema: 'Sistema',
    macos: 'Mac',
    archivo: 'Archivo',
    vcf: 'vCard',
    csv: 'CSV',
    whatsapp: 'WhatsApp',
    agenda: 'WhatsApp',
    pushName: 'PushName',
    pushname: 'PushName',
  };

  const EXT_IMAGEN = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp']);
  const EXT_AUDIO = new Set(['ogg', 'opus', 'mp3', 'm4a', 'wav', 'aac', 'oga']);
  const EXT_VIDEO = new Set(['mp4', 'webm', 'mov', 'mkv']);
  const LIMITE_CONTACTOS = 100;
  const PUNTUACION_FINAL_ENLACE = new Set(['.', ',', ';', ':', '!', '?', '»', '”', '’', ']']);
  const RE_VERSION_WA = /^\d+\.\d+\.\d+$/;
  const PREFIJO_RELEASE = 'https://github.com/btoaldas/BtoChasqui/';

  const estadoApp = {
    token: '',
    vista: 'estado',
    ultimoEstado: null,
    ultimoQrClave: '',
    blobUrlQr: null,
    timerEstado: null,
    timerVista: null,
    timerTranscripcion: null,
    timerToast: null,
    timerBuscarContactos: null,
    chats: [],
    filtroChats: '',
    firmaListaChats: '',
    chatActivo: null,
    firmaMensajesChat: '',
    seqHilo: 0,
    enviosChat: [],
    enviosLocales: new Map(),
    borradoresChat: new Map(),
    adjuntoPendiente: null,
    grabacion: null,
    microfonoBloqueado: false,
    enviandoChat: false,
    timerNuevoChat: null,
    cacheMediaChat: new Map(),
    cacheMediaEnvios: new Map(),
    cacheMediaBandeja: new Map(),
    descargasEnCurso: new Map(),
    transcripcionesChat: new Map(),
    bandeja: { pendientes: [], salida: [], enviados: [], rechazados: [] },
    tabBandeja: 'pendientes',
    trabajoPorConfirmar: null,
    contactosResumen: null,
    contactosLista: [],
    contactosTotal: null,
    contactosDesde: 0,
    contactosConsulta: '',
    contactosCargando: false,
    seqContactos: 0,
    contactoEditando: null,
    configActual: null,
    transcripcionEstado: null,
    transcripcionOrden: [],
    soportaBaileys: null,
    cargandoBaileys: false,
    baileysInfo: null,
    buscandoBaileys: false,
    busquedaBaileysRealizada: false,
    actualizacionDisponible: undefined,
    actualizacionDescartada: false,
    errorBaileys: '',
    progresoBaileysLocal: null,
    soportaNovedades: null,
    asistenteEstado: null,
    asistenteCargando: false,
    asistenteError: '',
    asistenteConvId: '',
    asistenteDetalle: null,
    asistenteDetalleCargando: false,
    asistenteSeqDetalle: 0,
    asistenteFirmaDisponibles: '',
    asistenteFirmaAlertas: '',
    asistenteConfigCargada: false,
    asistenteConfigEditada: false,
    asistenteIaSeleccionada: 'claude-code',
    asistenteActivoConfirmado: false,
    asistenteAcuseConfirmadoTexto: null,
    asistentePendienteGuardarTrasAcuse: false,
    asistenteConvPorCerrar: null,
    borradoresAsistente: new Map(),
    borradoresEnviadosAsistente: new Set(),
  };

  /* ------------------------------------------------------------------ *
   * Utilidades DOM seguras (solo nodos y textContent, sin estilos en línea)
   * ------------------------------------------------------------------ */

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, props, ...hijos) {
    const nodo = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') {
          nodo.className = v;
        } else if (k === 'text') {
          nodo.textContent = String(v);
        } else if (k === 'hidden') {
          nodo.hidden = Boolean(v);
        } else if (k.startsWith('on') && typeof v === 'function') {
          nodo.addEventListener(k.slice(2).toLowerCase(), v);
        } else {
          nodo.setAttribute(k, v === true ? '' : String(v));
        }
      }
    }
    for (const hijo of hijos) {
      if (hijo === undefined || hijo === null || hijo === false) continue;
      if (typeof hijo === 'string' || typeof hijo === 'number') {
        nodo.appendChild(document.createTextNode(String(hijo)));
      } else {
        nodo.appendChild(hijo);
      }
    }
    return nodo;
  }

  function svgEl(tag, attrs, ...hijos) {
    const nodo = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === undefined || v === null) continue;
        nodo.setAttribute(k, String(v));
      }
    }
    for (const hijo of hijos) {
      if (hijo === undefined || hijo === null || hijo === false) continue;
      if (typeof hijo === 'string' || typeof hijo === 'number') {
        nodo.appendChild(document.createTextNode(String(hijo)));
      } else {
        nodo.appendChild(hijo);
      }
    }
    return nodo;
  }

  function mostrarToast(mensaje) {
    const toast = $('toast');
    toast.textContent = mensaje;
    toast.hidden = false;
    if (estadoApp.timerToast) window.clearTimeout(estadoApp.timerToast);
    estadoApp.timerToast = window.setTimeout(() => {
      toast.hidden = true;
    }, 3200);
  }

  function mostrarAviso(idContenedor, texto, tipo) {
    const caja = $(idContenedor);
    if (!caja) return;
    if (!texto) {
      caja.hidden = true;
      caja.textContent = '';
      caja.className = 'aviso';
      return;
    }
    caja.className = 'aviso' + (tipo ? ' aviso-' + tipo : '');
    caja.textContent = texto;
    caja.hidden = false;
  }

  /* ------------------------------------------------------------------ *
   * Formato de fechas, números, bytes y rutas de media
   * ------------------------------------------------------------------ */

  const fmtFechaHora = new Intl.DateTimeFormat('es', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const fmtHora = new Intl.DateTimeFormat('es', {
    hour: '2-digit',
    minute: '2-digit',
  });
  const fmtFechaCorta = new Intl.DateTimeFormat('es', {
    day: '2-digit',
    month: 'short',
  });
  const fmtFechaLarga = new Intl.DateTimeFormat('es', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  const fmtNumero = new Intl.NumberFormat('es');

  function parsearFecha(valor) {
    if (!valor) return null;
    if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : valor;
    if (typeof valor === 'number') {
      const ms = valor < 1e12 ? valor * 1000 : valor;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(valor);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function formatearFechaHora(valor) {
    const d = parsearFecha(valor);
    return d ? fmtFechaHora.format(d) : '—';
  }

  function formatearHora(valor) {
    const d = parsearFecha(valor);
    return d ? fmtHora.format(d) : '';
  }

  function claveDiaLocal(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function etiquetaDia(valor) {
    const d = parsearFecha(valor);
    if (!d) return '';
    const hoy = new Date();
    const ayer = new Date();
    ayer.setDate(hoy.getDate() - 1);
    const clave = claveDiaLocal(d);
    if (clave === claveDiaLocal(hoy)) return 'Hoy';
    if (clave === claveDiaLocal(ayer)) return 'Ayer';
    return fmtFechaLarga.format(d);
  }

  function formatearTiempoRelativo(valor) {
    const d = parsearFecha(valor);
    if (!d) return '';
    const seg = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
    if (seg < 60) return `hace ${seg} s`;
    const min = Math.round(seg / 60);
    if (min < 60) return `hace ${min} min`;
    const hrs = Math.round(min / 60);
    if (hrs < 48) return `hace ${hrs} h`;
    return `hace ${Math.round(hrs / 24)} días`;
  }

  function formatearBytes(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n < 0) return '—';
    if (n === 0) return '0 B';
    const unidades = ['B', 'KB', 'MB', 'GB', 'TB'];
    // Unidades decimales, como el Finder, la consola y el LÉAME (574 MB, 1,6 GB).
    const i = Math.min(unidades.length - 1, Math.floor(Math.log(n) / Math.log(1000)));
    const val = n / Math.pow(1000, i);
    return `${val >= 10 || i === 0 ? val.toFixed(0) : val.toFixed(1)} ${unidades[i]}`;
  }

  function formatearCuenta(cuenta) {
    if (!cuenta) return 'Sin cuenta';
    const texto = String(cuenta);
    if (texto.endsWith('@g.us')) return texto;
    const limpio = texto.replace(/@.*$/, '');
    if (/^\d{7,16}$/.test(limpio)) return '+' + limpio;
    return limpio;
  }

  function separarPuntuacionFinalUrl(candidato) {
    let url = candidato;
    let cola = '';
    while (url.length > 0) {
      const ultimo = url[url.length - 1];
      if (PUNTUACION_FINAL_ENLACE.has(ultimo)) {
        cola = ultimo + cola;
        url = url.slice(0, -1);
        continue;
      }
      if (ultimo === ')') {
        let abiertos = 0;
        let cerrados = 0;
        for (let i = 0; i < url.length; i++) {
          if (url[i] === '(') abiertos++;
          else if (url[i] === ')') cerrados++;
        }
        if (cerrados > abiertos) {
          cola = ultimo + cola;
          url = url.slice(0, -1);
          continue;
        }
      }
      break;
    }
    return { url, cola };
  }

  function validarHrefSeguro(urlTexto) {
    try {
      const parsed = new URL(urlTexto);
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname) {
        return urlTexto;
      }
    } catch (_) {
      return null;
    }
    return null;
  }

  function poblarTextoConEnlaces(contenedor, texto) {
    const valor = String(texto == null ? '' : texto);
    const regex = /https?:\/\/[^\s<>"'`⟦⟧]+/gi;
    let indice = 0;
    let coincidencia;
    while ((coincidencia = regex.exec(valor)) !== null) {
      const inicio = coincidencia.index;
      if (inicio > indice) {
        contenedor.appendChild(document.createTextNode(valor.slice(indice, inicio)));
      }
      const bruto = coincidencia[0];
      const { url, cola } = separarPuntuacionFinalUrl(bruto);
      const hrefSeguro = url ? validarHrefSeguro(url) : null;
      if (hrefSeguro) {
        contenedor.appendChild(el('a', {
          class: 'burbuja-enlace',
          href: hrefSeguro,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: url,
        }));
        if (cola) contenedor.appendChild(document.createTextNode(cola));
      } else {
        contenedor.appendChild(document.createTextNode(bruto));
      }
      indice = inicio + bruto.length;
    }
    if (indice < valor.length) {
      contenedor.appendChild(document.createTextNode(valor.slice(indice)));
    }
    return contenedor;
  }

  function nombreArchivoMedia(ruta) {
    if (!ruta || typeof ruta !== 'string') return '';
    const partes = ruta.split(/[/\\]/);
    const base = partes[partes.length - 1] || '';
    if (!base || base === '.' || base === '..') return '';
    return base;
  }

  function extensionArchivo(nombre) {
    const idx = nombre.lastIndexOf('.');
    if (idx < 0) return '';
    return nombre.slice(idx + 1).toLowerCase();
  }

  function clasificarMedia(tipo, nombreBase) {
    const t = String(tipo || '');
    const ext = extensionArchivo(nombreBase);
    if (t === 'documentMessage' || t === 'document' || t === 'documento') {
      return 'documento';
    }
    if (t === 'stickerMessage' || t === 'sticker') {
      return 'sticker';
    }
    if (t === 'imageMessage' || t === 'image' || t === 'imagen' || EXT_IMAGEN.has(ext)) {
      return 'imagen';
    }
    if (t === 'audioMessage' || t === 'audio' || t === 'ptt' || EXT_AUDIO.has(ext)) {
      return 'audio';
    }
    if (t === 'videoMessage' || t === 'video' || EXT_VIDEO.has(ext)) {
      return 'video';
    }
    return 'documento';
  }

  /* ------------------------------------------------------------------ *
   * Token y cliente API local
   * ------------------------------------------------------------------ */

  // El enlace trae un código de un solo uso (#codigo=…), nunca el token maestro:
  // se canjea por una sesión efímera del servicio y el fragmento se borra en el acto.
  // Caracteres de control, de dirección (bidi) e invisibles se muestran como ⟦U+XXXX⟧:
  // un nombre o archivo de terceros no puede reordenar ni ocultar lo que se aprueba.
  function visibleTexto(valor, conSaltos) {
    let salida = '';
    for (const c of String(valor == null ? '' : valor)) {
      const n = c.codePointAt(0);
      const permitido = conSaltos && (n === 10 || n === 9);
      const oculto = !permitido && (n <= 0x1f || (n >= 0x7f && n <= 0x9f) || n === 0x061c || n === 0xfeff ||
        n === 0x2028 || n === 0x2029 || (n >= 0x200b && n <= 0x200f) || (n >= 0x202a && n <= 0x202e) ||
        (n >= 0x2066 && n <= 0x2069));
      salida += oculto ? '⟦U+' + n.toString(16).toUpperCase().padStart(4, '0') + '⟧' : c;
    }
    return salida;
  }

  async function canjearCodigo() {
    const hash = window.location.hash || '';
    if (hash.length <= 1) return;
    const codigo = new URLSearchParams(hash.slice(1)).get('codigo');
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    if (!codigo) return;
    try {
      const resp = await window.fetch('/api/sesion', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ codigo }),
      });
      if (!resp.ok) return;
      const datos = await resp.json();
      if (datos && datos.sesion) {
        estadoApp.token = datos.sesion;
        try {
          window.sessionStorage.setItem(CLAVE_TOKEN, estadoApp.token);
        } catch (_) {
          // Modo privado estricto: conservar solo en memoria
        }
      }
    } catch (_) {
      // Sin red local: se muestra la pantalla de acceso.
    }
  }

  function extraerToken() {
    if (!estadoApp.token) {
      try {
        estadoApp.token = window.sessionStorage.getItem(CLAVE_TOKEN) || '';
      } catch (_) {
        estadoApp.token = '';
      }
    }
    return estadoApp.token;
  }

  function detenerTemporizadores() {
    if (estadoApp.timerEstado) {
      window.clearTimeout(estadoApp.timerEstado);
      estadoApp.timerEstado = null;
    }
    if (estadoApp.timerVista) {
      window.clearInterval(estadoApp.timerVista);
      estadoApp.timerVista = null;
    }
    if (estadoApp.timerTranscripcion) {
      window.clearTimeout(estadoApp.timerTranscripcion);
      estadoApp.timerTranscripcion = null;
    }
  }

  function revocarCacheMedia(mapa) {
    for (const url of mapa.values()) {
      URL.revokeObjectURL(url);
    }
    mapa.clear();
  }

  function revocarQr() {
    if (estadoApp.blobUrlQr) {
      URL.revokeObjectURL(estadoApp.blobUrlQr);
      estadoApp.blobUrlQr = null;
    }
    estadoApp.ultimoQrClave = '';
  }

  function revocarTodosLosBlobs() {
    cancelarGrabacionVoz();
    limpiarAdjuntoPendiente();
    revocarQr();
    revocarCacheMedia(estadoApp.cacheMediaChat);
    revocarCacheMedia(estadoApp.cacheMediaEnvios);
    revocarCacheMedia(estadoApp.cacheMediaBandeja);
  }

  function mostrarPantallaAcceso(mensaje) {
    detenerTemporizadores();
    revocarTodosLosBlobs();
    $('app').hidden = true;
    $('pantalla-acceso').hidden = false;
    const msgEl = $('acceso-mensaje');
    msgEl.replaceChildren();
    if (mensaje) {
      msgEl.appendChild(document.createTextNode(mensaje + ' '));
    }
    msgEl.appendChild(document.createTextNode('Abre el panel con '));
    msgEl.appendChild(el('code', { text: 'btochasqui panel' }));
    msgEl.appendChild(document.createTextNode(' o desde la aplicación.'));
  }

  function mostrarBannerRed(visible, mensaje) {
    const banner = $('banner-red');
    banner.hidden = !visible;
    if (mensaje) $('banner-red-texto').textContent = mensaje;
  }

  async function api(ruta, opciones) {
    const opts = opciones || {};
    const cabeceras = new Headers(opts.headers || {});
    cabeceras.set('Authorization', 'Bearer ' + estadoApp.token);
    let cuerpoPeticion;
    if (opts.rawBody !== undefined) {
      if (!cabeceras.has('Content-Type')) {
        cabeceras.set('Content-Type', opts.contentType || 'application/octet-stream');
      }
      cuerpoPeticion = opts.rawBody;
    } else if (opts.body !== undefined) {
      if (!cabeceras.has('Content-Type')) {
        cabeceras.set('Content-Type', 'application/json');
      }
      cuerpoPeticion = JSON.stringify(opts.body);
    }

    let resp;
    try {
      resp = await window.fetch(ruta, {
        method: opts.method || 'GET',
        headers: cabeceras,
        body: cuerpoPeticion,
      });
    } catch (_) {
      mostrarBannerRed(true, 'Sin conexión con el servicio local de BtoChasqui.');
      const err = new Error('Sin conexión con el servicio local.');
      err.tipo = 'red';
      throw err;
    }

    mostrarBannerRed(false);

    if (resp.status === 401) {
      estadoApp.token = '';
      try {
        window.sessionStorage.removeItem(CLAVE_TOKEN);
      } catch (_) {}
      mostrarPantallaAcceso('La sesión de acceso no es válida o expiró.');
      const err = new Error('No autorizado');
      err.status = 401;
      err.tipo = 'auth';
      throw err;
    }

    let datos = null;
    const ct = resp.headers.get('content-type') || '';
    if (ct.includes('application/json')) {
      try {
        datos = await resp.json();
      } catch (_) {
        datos = null;
      }
    } else {
      try {
        const texto = await resp.text();
        if (texto) datos = { mensaje: texto };
      } catch (_) {
        datos = null;
      }
    }

    if (resp.status === 503) {
      const codigo = datos && datos.error ? datos.error : 'modulo_no_disponible';
      const err = new Error(
        codigo === 'modulo_no_disponible'
          ? 'Esta sección aún no está disponible en el servicio.'
          : (datos && (datos.mensaje || datos.error)) || 'Módulo no disponible temporalmente.'
      );
      err.status = 503;
      err.codigo = codigo;
      err.tipo = 'no_disponible';
      throw err;
    }

    if (!resp.ok) {
      const msg = (datos && (datos.mensaje || datos.error || datos.detalle)) || `Error HTTP ${resp.status}`;
      const err = new Error(msg);
      err.status = resp.status;
      err.datos = datos;
      err.tipo = resp.status === 403 ? 'permisos' : 'http';
      throw err;
    }

    return datos;
  }

  // rutaApi: para la bandeja se pide el archivo exacto del trabajo, no un nombre en media/.
  async function obtenerBlobMedia(nombreBase, cacheMap, rutaApi) {
    if (!nombreBase) return null;
    if (cacheMap.has(nombreBase)) return cacheMap.get(nombreBase);
    const prefijo =
      cacheMap === estadoApp.cacheMediaChat
        ? 'chat:'
        : cacheMap === estadoApp.cacheMediaEnvios
          ? 'envio:'
          : 'bandeja:';
    const clave = prefijo + nombreBase;
    if (estadoApp.descargasEnCurso.has(clave)) {
      return estadoApp.descargasEnCurso.get(clave);
    }

    const promesa = (async () => {
      try {
        const resp = await window.fetch(rutaApi || ('/api/media/' + encodeURIComponent(nombreBase)), {
          headers: { Authorization: 'Bearer ' + estadoApp.token },
        });
        if (resp.status === 401) {
          estadoApp.token = '';
          try {
            window.sessionStorage.removeItem(CLAVE_TOKEN);
          } catch (_) {}
          mostrarPantallaAcceso('La sesión de acceso no es válida o expiró.');
          return null;
        }
        if (!resp.ok) return null;
        const blob = await resp.blob();
        const url = URL.createObjectURL(blob);
        cacheMap.set(nombreBase, url);
        return url;
      } catch (_) {
        return null;
      } finally {
        estadoApp.descargasEnCurso.delete(clave);
      }
    })();

    estadoApp.descargasEnCurso.set(clave, promesa);
    return promesa;
  }

  /* ------------------------------------------------------------------ *
   * Navegación entre vistas
   * ------------------------------------------------------------------ */

  const VISTAS = ['estado', 'resumen', 'chats', 'bandeja', 'asistente', 'contactos', 'ajustes', 'ia'];

  function hayDialogoAsistenteAbierto() {
    for (const id of ['dialogo-activar-asistente', 'dialogo-acuse-asistente', 'dialogo-cerrar-asistente']) {
      const dlg = $(id);
      if (dlg && dlg.open) return true;
    }
    return false;
  }

  function cambiarVista(nombre) {
    if (!VISTAS.includes(nombre)) return;
    const anterior = estadoApp.vista;
    if (anterior === 'chats' && nombre !== 'chats') {
      cancelarGrabacionVoz();
      revocarCacheMedia(estadoApp.cacheMediaChat);
      revocarCacheMedia(estadoApp.cacheMediaEnvios);
      estadoApp.firmaMensajesChat = '';
    }
    if (anterior === 'bandeja' && nombre !== 'bandeja') {
      revocarCacheMedia(estadoApp.cacheMediaBandeja);
    }
    if (anterior === 'ajustes' && nombre !== 'ajustes' && estadoApp.timerTranscripcion) {
      window.clearTimeout(estadoApp.timerTranscripcion);
      estadoApp.timerTranscripcion = null;
    }

    estadoApp.vista = nombre;

    for (const v of VISTAS) {
      const sec = $('vista-' + v);
      if (sec) sec.hidden = v !== nombre;
    }

    const botones = document.querySelectorAll('.nav-item[data-vista]');
    for (const btn of botones) {
      if (btn.getAttribute('data-vista') === nombre) {
        btn.setAttribute('aria-current', 'page');
      } else {
        btn.removeAttribute('aria-current');
      }
    }

    if (estadoApp.timerVista) {
      window.clearInterval(estadoApp.timerVista);
      estadoApp.timerVista = null;
    }

    if (nombre === 'estado') {
      cargarEstado();
    } else if (nombre === 'resumen') {
      cargarResumen();
    } else if (nombre === 'chats') {
      cargarChats(true);
      if (estadoApp.chatActivo) {
        cargarConversacionActiva(estadoApp.chatActivo, false);
      }
      cargarEstadoTranscripcion(false).then(() => {
        if (estadoApp.vista === 'chats' && estadoApp.chatActivo) {
          estadoApp.firmaMensajesChat = '';
          cargarConversacionActiva(estadoApp.chatActivo, false);
        }
      });
      estadoApp.timerVista = window.setInterval(() => {
        if (estadoApp.vista === 'chats' && !document.hidden) {
          cargarChats(false);
          if (estadoApp.chatActivo) cargarConversacionActiva(estadoApp.chatActivo, false);
        }
      }, 3000);
    } else if (nombre === 'bandeja') {
      cargarBandeja();
      estadoApp.timerVista = window.setInterval(() => {
        if (estadoApp.vista === 'bandeja' && !document.hidden) {
          const dlg = $('dialogo-confirmar');
          if (!dlg || !dlg.open) cargarBandeja();
        }
      }, 10000);
    } else if (nombre === 'asistente') {
      if (!estadoApp.asistenteConfigCargada || !estadoApp.asistenteConfigEditada) {
        cargarConfigAsistente();
      }
      cargarAsistente(true);
      if (estadoApp.asistenteConvId) {
        cargarDetalleAsistente(estadoApp.asistenteConvId, false);
      }
      estadoApp.timerVista = window.setInterval(() => {
        if (estadoApp.vista === 'asistente' && !document.hidden && !hayDialogoAsistenteAbierto()) {
          cargarAsistente(false);
          if (estadoApp.asistenteConvId) {
            cargarDetalleAsistente(estadoApp.asistenteConvId, false);
          }
        }
      }, 3000);
    } else if (nombre === 'contactos') {
      cargarResumenContactos();
      cargarContactos($('input-buscar-contactos').value.trim());
    } else if (nombre === 'ajustes') {
      cargarEstadoBaileys(false);
      cargarConfig().then(() => {
        if (estadoApp.vista === 'ajustes') {
          cargarEstadoTranscripcion(true);
          cargarNovedades();
        }
      });
    }
  }

  /* ------------------------------------------------------------------ *
   * 1. Vincular / Estado
   * ------------------------------------------------------------------ */

  function etiquetaOrigenVersionWa(origen) {
    return ({
      vigente: 'vigente',
      guardada: 'guardada',
      fabrica: 'de fábrica',
      fija: 'fija',
    })[origen] || '';
  }

  function etiquetaOrigenBaileys(origen) {
    return origen === 'actualizada' ? 'actualizada' : origen === 'fabrica' ? 'de fábrica' : '';
  }

  function codigoErrorApi(err) {
    if (!err) return '';
    if (typeof err.codigo === 'string') return err.codigo;
    if (err.datos && typeof err.datos.error === 'string') return err.datos.error;
    return typeof err.message === 'string' ? err.message : String(err);
  }

  function errorBaileysLegible(error) {
    const codigo = visibleTexto(error || '');
    const mensajes = {
      manifiesto_invalido: 'El manifiesto de compatibilidad no es válido.',
      manifiesto_no_disponible: 'No se pudo consultar el manifiesto de compatibilidad.',
      novedades_no_disponibles: 'No se pudo consultar la versión más reciente de BtoChasqui.',
      actualizacion_desactivada: 'Las actualizaciones de Baileys están desactivadas en Ajustes.',
      actualizacion_en_curso: 'Ya hay una actualización de Baileys en curso.',
      no_hay_anterior: 'No hay una versión anterior disponible.',
      servicio_no_disponible: 'El servicio de conexión no está disponible.',
      actualizacion_requiere_conexion: 'Conecta WhatsApp antes de cambiar la versión de Baileys.',
      oferta_cambiada: 'La actualización publicada cambió desde que la buscaste. Vuelve a buscarla.',
      oferta_invalida: 'Vuelve a buscar la actualización antes de aceptarla.',
      version_no_ofrecida: 'Esa versión ya no se ofrece. Vuelve a buscar la actualización.',
      huella_invalida: 'Un paquete descargado no coincide con su huella: no se instaló nada.',
      paquete_invalido: 'Un paquete descargado tiene un contenido no admitido: no se instaló nada.',
      prueba_humo_fallida: 'La versión nueva no pasó la prueba previa: no se activó.',
      descarga_fallida: 'No se pudieron descargar los paquetes. Revisa tu conexión a internet.',
    };
    if (mensajes[codigo]) return mensajes[codigo];
    if (!codigo) return 'No se recibió un detalle del error.';
    const legible = codigo.replace(/_/g, ' ');
    return legible.charAt(0).toUpperCase() + legible.slice(1) + (/[.!?]$/.test(legible) ? '' : '.');
  }

  function normalizarNotasBaileys(notas) {
    if (typeof notas === 'string') return visibleTexto(notas, true).trim();
    if (Array.isArray(notas)) {
      return notas.filter(n => typeof n === 'string').map(n => visibleTexto(n, true).trim()).filter(Boolean).join('\n');
    }
    return '';
  }

  function actualizarVisibilidadConexionConfig() {
    const seccion = $('cfg-conexion-whatsapp');
    if (seccion) seccion.hidden = estadoApp.soportaBaileys !== true;
  }

  function estadoIncluyeContratoBaileys(est) {
    return Boolean(est && typeof est === 'object' && est.baileys && typeof est.baileys === 'object');
  }

  function renderizarProgresoBaileys(progreso) {
    const caja = $('progreso-actualizacion-baileys');
    const texto = $('progreso-actualizacion-baileys-texto');
    if (!progreso || typeof progreso !== 'object' || !progreso.fase) {
      caja.hidden = true;
      texto.textContent = '';
      caja.className = 'compatibilidad-progreso';
      return;
    }

    const fase = String(progreso.fase);
    const version = progreso.version ? visibleTexto(progreso.version) : '';
    const conVersion = version ? ' ' + version : '';
    const mensajes = {
      descargando: `Descargando Baileys${conVersion}…`,
      verificando: `Verificando la integridad de Baileys${conVersion}…`,
      probando: `Probando Baileys${conVersion} antes de activarla…`,
      conectando: `Conectando WhatsApp con Baileys${conVersion}…`,
      lista: `Baileys${conVersion} está activa y conectada.`,
      revertida: 'Se volvió a la versión anterior de Baileys.',
      fallida: 'No se pudo completar la actualización de Baileys.',
    };
    let mensaje = mensajes[fase] || ('Estado de actualización: ' + visibleTexto(fase) + '.');
    if ((fase === 'revertida' || fase === 'fallida') && progreso.error) {
      mensaje += ' ' + errorBaileysLegible(progreso.error);
    }
    texto.textContent = mensaje;
    caja.className = 'compatibilidad-progreso' +
      (fase === 'fallida' ? ' compatibilidad-progreso-error' :
        fase === 'lista' ? ' compatibilidad-progreso-sano' : '');
    caja.hidden = false;
  }

  function renderizarAvisoBaileys(est, progreso) {
    const caja = $('aviso-actualizacion-baileys');
    const titulo = $('aviso-actualizacion-baileys-titulo');
    const texto = $('aviso-actualizacion-baileys-texto');
    const notas = $('aviso-actualizacion-baileys-notas');
    const accionesBuscar = $('acciones-buscar-baileys');
    const accionesActualizar = $('acciones-actualizar-baileys');

    caja.hidden = true;
    caja.className = 'aviso aviso-info aviso-actualizacion-baileys';
    titulo.textContent = '';
    texto.textContent = '';
    notas.textContent = '';
    notas.hidden = true;
    accionesBuscar.hidden = true;
    accionesActualizar.hidden = true;

    if (progreso || estadoApp.actualizacionDescartada) return;

    if (estadoApp.buscandoBaileys) {
      titulo.textContent = 'Buscando actualización';
      texto.textContent = 'Consultando las versiones de Baileys probadas para este motor…';
      caja.hidden = false;
      return;
    }

    if (estadoApp.errorBaileys) {
      titulo.textContent = 'No se pudo buscar una actualización';
      texto.textContent = errorBaileysLegible(estadoApp.errorBaileys);
      caja.className = 'aviso aviso-error aviso-actualizacion-baileys';
      caja.hidden = false;
      return;
    }

    const disponible = estadoApp.actualizacionDisponible;
    if (disponible && typeof disponible.version === 'string') {
      const version = visibleTexto(disponible.version);
      titulo.textContent = est && est.ofrecerActualizacion
        ? 'WhatsApp cambió y esta versión no puede conectarse.'
        : 'Hay una actualización probada de Baileys.';
      texto.textContent = `Hay una actualización probada de Baileys (${version}). ¿Actualizar? Se guarda un respaldo de la actual.`;
      const contenidoNotas = normalizarNotasBaileys(disponible.notas);
      if (contenidoNotas) {
        notas.textContent = 'Notas: ' + contenidoNotas;
        notas.hidden = false;
      }
      accionesActualizar.hidden = false;
      caja.className = 'aviso aviso-alerta aviso-actualizacion-baileys';
      caja.hidden = false;
      return;
    }

    if (estadoApp.busquedaBaileysRealizada) {
      titulo.textContent = 'Sin actualización disponible';
      texto.textContent = 'No hay una actualización probada todavía.';
      caja.hidden = false;
      return;
    }

    if (est && est.ofrecerActualizacion) {
      titulo.textContent = 'WhatsApp cambió y esta versión no puede conectarse.';
      texto.textContent = 'Busca si hay una actualización probada de Baileys para este motor.';
      accionesBuscar.hidden = false;
      caja.className = 'aviso aviso-alerta aviso-actualizacion-baileys';
      caja.hidden = false;
    }
  }

  function renderizarCompatibilidad(est) {
    const seccion = $('compatibilidad-whatsapp');
    actualizarVisibilidadConexionConfig();
    if (estadoApp.soportaBaileys !== true) {
      seccion.hidden = true;
      return;
    }

    const info = estadoApp.baileysInfo || {};
    const baileysEstado = est && est.baileys && typeof est.baileys === 'object' ? est.baileys : {};
    const versionWa = est && est.versionWa ? visibleTexto(est.versionWa) : '—';
    const origenWa = etiquetaOrigenVersionWa(est && est.origenVersionWa);
    const versionBaileys = baileysEstado.version || info.actual;
    const origenBaileys = baileysEstado.origen || info.origen;

    $('version-whatsapp-web').textContent = 'WhatsApp Web ' + versionWa + (origenWa ? ` (${origenWa})` : '');
    $('version-baileys').textContent = 'Baileys ' + (versionBaileys ? visibleTexto(versionBaileys) : '—') +
      (etiquetaOrigenBaileys(origenBaileys) ? ` (${etiquetaOrigenBaileys(origenBaileys)})` : '');

    const progreso = (est && est.actualizacionBaileys) || info.actualizacionBaileys || estadoApp.progresoBaileysLocal;
    renderizarProgresoBaileys(progreso);
    renderizarAvisoBaileys(est, progreso);

    const puedeRevertir = info.origen === 'actualizada' || Boolean(info.anterior);
    $('btn-revertir-baileys').hidden = !puedeRevertir;
    seccion.hidden = false;
  }

  async function cargarEstadoBaileys(mostrarError) {
    if (estadoApp.soportaBaileys === false || estadoApp.cargandoBaileys) return;
    estadoApp.cargandoBaileys = true;
    try {
      const info = await api('/api/baileys');
      if (!info || typeof info !== 'object') throw new Error('respuesta_invalida');
      estadoApp.soportaBaileys = true;
      estadoApp.baileysInfo = info;
      renderizarCompatibilidad(estadoApp.ultimoEstado);
    } catch (err) {
      if (err.tipo === 'auth') return;
      if (err.status === 404) {
        estadoApp.soportaBaileys = false;
        $('compatibilidad-whatsapp').hidden = true;
        actualizarVisibilidadConexionConfig();
      } else if (mostrarError && estadoApp.soportaBaileys === true) {
        estadoApp.errorBaileys = codigoErrorApi(err);
        renderizarCompatibilidad(estadoApp.ultimoEstado);
      }
    } finally {
      estadoApp.cargandoBaileys = false;
    }
  }

  async function buscarActualizacionBaileys() {
    if (estadoApp.soportaBaileys !== true || estadoApp.buscandoBaileys) return;
    estadoApp.actualizacionDescartada = false;
    estadoApp.buscandoBaileys = true;
    estadoApp.busquedaBaileysRealizada = false;
    estadoApp.actualizacionDisponible = undefined;
    estadoApp.errorBaileys = '';
    $('btn-buscar-baileys').disabled = true;
    $('btn-buscar-baileys-aviso').disabled = true;
    renderizarCompatibilidad(estadoApp.ultimoEstado);
    try {
      const resultado = await api('/api/baileys/buscar', { method: 'POST', body: {} });
      estadoApp.actualizacionDisponible = resultado && resultado.disponible &&
        typeof resultado.disponible.version === 'string' ? resultado.disponible : null;
      estadoApp.busquedaBaileysRealizada = true;
    } catch (err) {
      if (err.tipo === 'auth') return;
      if (err.status === 404) {
        estadoApp.soportaBaileys = false;
        $('compatibilidad-whatsapp').hidden = true;
        actualizarVisibilidadConexionConfig();
      } else {
        estadoApp.errorBaileys = codigoErrorApi(err);
      }
    } finally {
      estadoApp.buscandoBaileys = false;
      $('btn-buscar-baileys').disabled = false;
      $('btn-buscar-baileys-aviso').disabled = false;
      renderizarCompatibilidad(estadoApp.ultimoEstado);
    }
  }

  async function actualizarBaileysDesdePanel() {
    const disponible = estadoApp.actualizacionDisponible;
    if (!disponible || typeof disponible.version !== 'string') return;
    const btn = $('btn-actualizar-baileys');
    btn.disabled = true;
    estadoApp.errorBaileys = '';
    try {
      await api('/api/baileys/actualizar', { method: 'POST', body: { version: disponible.version, oferta: disponible.oferta } });
      estadoApp.actualizacionDescartada = true;
      estadoApp.actualizacionDisponible = undefined;
      estadoApp.busquedaBaileysRealizada = false;
      estadoApp.progresoBaileysLocal = { fase: 'descargando', version: disponible.version, error: null };
      mostrarToast('Actualización de Baileys iniciada.');
      renderizarCompatibilidad(estadoApp.ultimoEstado);
      await cargarEstado();
      await cargarEstadoBaileys(false);
    } catch (err) {
      if (err.tipo === 'auth') return;
      estadoApp.errorBaileys = codigoErrorApi(err);
      estadoApp.actualizacionDescartada = false;
      renderizarCompatibilidad(estadoApp.ultimoEstado);
    } finally {
      btn.disabled = false;
    }
  }

  function descartarActualizacionBaileys() {
    estadoApp.actualizacionDescartada = true;
    estadoApp.errorBaileys = '';
    renderizarCompatibilidad(estadoApp.ultimoEstado);
  }

  async function revertirBaileysDesdePanel() {
    const info = estadoApp.baileysInfo || {};
    const anterior = info.anterior && info.anterior.version ? ` ${visibleTexto(info.anterior.version)}` : '';
    const confirmado = window.confirm(`¿Volver a la versión anterior de Baileys${anterior}? La sesión de WhatsApp se conserva.`);
    if (!confirmado) return;

    const btn = $('btn-revertir-baileys');
    btn.disabled = true;
    estadoApp.errorBaileys = '';
    try {
      await api('/api/baileys/revertir', { method: 'POST', body: {} });
      estadoApp.progresoBaileysLocal = { fase: 'conectando', version: info.anterior && info.anterior.version, error: null };
      mostrarToast('Volviendo a la versión anterior de Baileys…');
      await cargarEstado();
      await cargarEstadoBaileys(false);
    } catch (err) {
      if (err.tipo === 'auth') return;
      estadoApp.errorBaileys = codigoErrorApi(err);
      estadoApp.actualizacionDescartada = false;
      renderizarCompatibilidad(estadoApp.ultimoEstado);
    } finally {
      btn.disabled = false;
    }
  }

  function actualizarPildoraEstado(est) {
    const pildora = $('estado-pildora');
    const texto = $('estado-pildora-texto');
    const version = $('info-version');
    const estado = est && est.estado ? est.estado : 'desconocido';

    if (est && est.version) {
      version.textContent = 'BtoChasqui v' + est.version;
    }

    let clase = 'estado-pildora-neutro';
    let etiqueta = 'Sin estado';

    if (estado === 'conectado') {
      if (est.sano === false) {
        clase = 'estado-pildora-alerta';
        etiqueta = 'Conectado (latido atrasado)';
      } else {
        clase = 'estado-pildora-sano';
        etiqueta = 'Conectado';
      }
    } else if (estado === 'esperando_qr') {
      clase = 'estado-pildora-alerta';
      etiqueta = 'Esperando QR';
    } else if (estado === 'iniciando' || estado === 'conectando' || estado === 'reconectando') {
      clase = 'estado-pildora-alerta';
      etiqueta = estado === 'reconectando' ? 'Reconectando…' : 'Conectando…';
    } else if (estado === 'pausado') {
      clase = 'estado-pildora-neutro';
      etiqueta = 'Pausado';
    } else if (estado === 'qr_vencido') {
      clase = 'estado-pildora-error';
      etiqueta = 'QR vencido';
    } else if (estado === 'sesion_cerrada') {
      clase = 'estado-pildora-error';
      etiqueta = 'Sesión cerrada';
    } else if (estado === 'version_rechazada') {
      clase = 'estado-pildora-error';
      etiqueta = 'Versión rechazada';
    } else {
      etiqueta = estado;
    }

    pildora.className = 'estado-pildora ' + clase;
    texto.textContent = etiqueta;
  }

  function renderizarEstado(est) {
    estadoApp.ultimoEstado = est;
    actualizarPildoraEstado(est);
    renderizarCompatibilidad(est);

    const bloqueQr = $('bloque-qr');
    const bloqueRevincular = $('bloque-revincular');
    const bloquePausado = $('bloque-pausado');
    const bloqueTransicion = $('bloque-transicion');
    const bloqueConectado = $('bloque-conectado');

    bloqueQr.hidden = true;
    bloqueRevincular.hidden = true;
    bloquePausado.hidden = true;
    bloqueTransicion.hidden = true;
    bloqueConectado.hidden = true;

    const estado = est && est.estado ? est.estado : '';

    if (estado === 'esperando_qr') {
      bloqueQr.hidden = false;
      cargarQr();
      return;
    }

    revocarQr();

    if (estado === 'qr_vencido' || estado === 'sesion_cerrada') {
      bloqueRevincular.hidden = false;
      $('revincular-titulo').textContent =
        estado === 'qr_vencido' ? 'El código QR venció' : 'Sesión cerrada';
      $('revincular-texto').textContent =
        estado === 'qr_vencido'
          ? 'El tiempo para escanear el código terminó. Pulsa «Volver a escanear» para generar uno nuevo.'
          : 'No hay una sesión activa en este equipo. Tus mensajes y contactos guardados se conservan intactos.';
      const errEl = $('revincular-error');
      if (est.ultimoError) {
        errEl.textContent = 'Detalle: ' + visibleTexto(est.ultimoError);
        errEl.hidden = false;
      } else {
        errEl.hidden = true;
      }
      return;
    }

    if (estado === 'pausado') {
      bloquePausado.hidden = false;
      const cuentaEl = $('pausado-cuenta');
      if (est.cuenta) {
        cuentaEl.textContent = 'Cuenta vinculada: ' + formatearCuenta(est.cuenta);
        cuentaEl.hidden = false;
      } else {
        cuentaEl.hidden = true;
      }
      return;
    }

    if (estado === 'conectado') {
      bloqueConectado.hidden = false;
      const sano = est.sano !== false;
      const punto = $('salud-punto');
      const etq = $('salud-etiqueta');
      punto.className = 'punto-grande' + (sano ? '' : ' punto-grande-alerta');
      etq.className = 'etiqueta ' + (sano ? 'etiqueta-sano' : 'etiqueta-alerta');
      etq.textContent = sano ? 'Saludable' : 'Latido atrasado';
      $('salud-titulo').textContent = 'WhatsApp conectado';
      $('salud-subtitulo').textContent = sano
        ? 'El servicio local está conectado y funcionando normalmente.'
        : 'El último latido tiene más de 90 segundos. Comprueba si el servicio sigue activo.';

      $('estado-cuenta').textContent = formatearCuenta(est.cuenta);
      $('estado-desde').textContent = est.conectadoDesde
        ? `${formatearFechaHora(est.conectadoDesde)} (${formatearTiempoRelativo(est.conectadoDesde)})`
        : '—';
      $('estado-latido').textContent = est.ts
        ? `${formatearHora(est.ts)} (${formatearTiempoRelativo(est.ts)})`
        : '—';
      const metaPartes = [];
      if (est.pid) metaPartes.push('PID ' + est.pid);
      if (est.version) metaPartes.push('v' + est.version);
      $('estado-meta').textContent = metaPartes.length ? metaPartes.join(' · ') : '—';
      return;
    }

    if (estado === 'version_rechazada') {
      bloqueTransicion.hidden = false;
      $('transicion-titulo').textContent = 'Versión de WhatsApp rechazada';
      $('transicion-texto').textContent = 'WhatsApp rechazó esta versión. Ya se probó con la versión vigente.';
      const errEl = $('transicion-error');
      if (est && est.ultimoError) {
        errEl.textContent = 'Detalle: ' + visibleTexto(est.ultimoError);
        errEl.hidden = false;
      } else {
        errEl.hidden = true;
      }
      return;
    }

    // iniciando | conectando | reconectando | otro
    bloqueTransicion.hidden = false;
    const titulos = {
      iniciando: 'Iniciando servicio…',
      conectando: 'Conectando con WhatsApp…',
      reconectando: 'Reconectando con WhatsApp…',
    };
    $('transicion-titulo').textContent = titulos[estado] || ('Estado: ' + (estado || 'desconocido'));
    $('transicion-texto').textContent =
      estado === 'reconectando'
        ? 'El servicio perdió conexión temporalmente y está reintentando de forma segura.'
        : 'Espera unos segundos. Esta pantalla se actualiza automáticamente.';
    const errEl = $('transicion-error');
    if (est && est.ultimoError) {
      errEl.textContent = 'Último aviso: ' + visibleTexto(est.ultimoError);
      errEl.hidden = false;
    } else {
      errEl.hidden = true;
    }
  }

  async function cargarQr() {
    const img = $('qr-imagen');
    const cargando = $('qr-cargando');
    try {
      const datos = await api('/api/qr');
      const svg = datos && typeof datos.svg === 'string' ? datos.svg.trim() : '';
      const qrTxt = datos && typeof datos.qr === 'string' ? datos.qr : '';

      if (!svg && !qrTxt) {
        revocarQr();
        img.hidden = true;
        cargando.textContent = 'Generando código QR…';
        cargando.hidden = false;
        return;
      }

      const clave = qrTxt || svg;
      if (clave === estadoApp.ultimoQrClave && !img.hidden) {
        return;
      }

      if (svg.startsWith('data:image/')) {
        revocarQr();
        estadoApp.ultimoQrClave = clave;
        img.src = svg;
        img.hidden = false;
        cargando.hidden = true;
      } else if (svg.includes('<svg')) {
        revocarQr();
        const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        estadoApp.blobUrlQr = url;
        estadoApp.ultimoQrClave = clave;
        img.src = url;
        img.hidden = false;
        cargando.hidden = true;
      } else {
        revocarQr();
        img.hidden = true;
        cargando.textContent = 'QR disponible solo en texto. Usa btochasqui vincular en la terminal.';
        cargando.hidden = false;
      }
    } catch (err) {
      if (err.tipo === 'auth') return;
      if (err.tipo === 'no_disponible') {
        mostrarAviso('aviso-estado', err.message, 'info');
      }
    }
  }

  function programarSiguienteEstado(est) {
    if (estadoApp.timerEstado) {
      window.clearTimeout(estadoApp.timerEstado);
      estadoApp.timerEstado = null;
    }
    const estado = est && est.estado ? est.estado : '';
    const faseActualizacion = est && est.actualizacionBaileys && est.actualizacionBaileys.fase;
    const actualizando = faseActualizacion && !['lista', 'revertida', 'fallida'].includes(faseActualizacion);
    const rapido =
      estado === 'esperando_qr' ||
      estado === 'iniciando' ||
      estado === 'conectando' ||
      estado === 'reconectando' ||
      actualizando;
    const intervalo = rapido ? 3000 : 15000;
    estadoApp.timerEstado = window.setTimeout(() => {
      if (estadoApp.token) cargarEstado();
    }, intervalo);
  }

  async function cargarEstado() {
    try {
      const est = await api('/api/estado');
      mostrarAviso('aviso-estado', '');
      renderizarEstado(est);
      if (estadoIncluyeContratoBaileys(est)) {
        cargarEstadoBaileys(false);
      } else if (estadoApp.soportaBaileys === null) {
        estadoApp.soportaBaileys = false;
        renderizarCompatibilidad(est);
      }
      programarSiguienteEstado(est);
    } catch (err) {
      if (err.tipo === 'auth') return;
      if (err.tipo === 'no_disponible') {
        mostrarAviso('aviso-estado', err.message, 'info');
      } else if (err.tipo !== 'red') {
        mostrarAviso('aviso-estado', 'No se pudo consultar el estado: ' + err.message, 'error');
      }
      programarSiguienteEstado(null);
    }
  }

  async function solicitarNuevoQr() {
    const btn = $('btn-generar-qr');
    btn.disabled = true;
    try {
      await api('/api/vincular', { method: 'POST', body: {} });
      mostrarToast('Generando nuevo código QR…');
      await cargarEstado();
    } catch (err) {
      if (err.tipo === 'auth') return;
      if (err.status === 409) {
        mostrarAviso('aviso-estado', 'Ya existe una sesión activa. Actualizando estado…', 'info');
        await cargarEstado();
      } else if (err.tipo === 'permisos') {
        mostrarAviso('aviso-estado', 'Esta acción requiere el acceso de panel (abre con btochasqui panel).', 'alerta');
      } else {
        mostrarAviso('aviso-estado', 'No se pudo iniciar la vinculación: ' + visibleTexto(err.message), 'error');
      }
    } finally {
      btn.disabled = false;
    }
  }

  async function pausarConexion() {
    const btn = $('btn-desconectar');
    btn.disabled = true;
    try {
      await api('/api/conexion/pausar', { method: 'POST', body: {} });
      mostrarToast('Conexión pausada.');
      await cargarEstado();
    } catch (err) {
      if (err.tipo === 'auth') return;
      mostrarAviso('aviso-estado', 'No se pudo desconectar: ' + visibleTexto(err.message), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function reanudarConexion() {
    const btn = $('btn-conectar');
    btn.disabled = true;
    try {
      await api('/api/conexion/reanudar', { method: 'POST', body: {} });
      mostrarToast('Reconectando con WhatsApp…');
      await cargarEstado();
    } catch (err) {
      if (err.tipo === 'auth') return;
      mostrarAviso('aviso-estado', 'No se pudo reconectar: ' + visibleTexto(err.message), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  function abrirDialogoDesvincular() {
    const dlg = $('dialogo-desvincular');
    const input = $('input-confirmar-desvincular');
    const btnConfirmar = $('btn-confirmar-desvincular');
    mostrarAviso('aviso-dialogo-desvincular', '');
    input.value = '';
    btnConfirmar.disabled = true;
    dlg.showModal();
    input.focus();
  }

  async function confirmarDesvincular(ev) {
    ev.preventDefault();
    const input = $('input-confirmar-desvincular');
    if ((input.value || '').trim() !== 'DESVINCULAR') return;

    const btn = $('btn-confirmar-desvincular');
    btn.disabled = true;
    mostrarAviso('aviso-dialogo-desvincular', '');
    try {
      await api('/api/desvincular', { method: 'POST', body: {} });
      $('dialogo-desvincular').close();
      input.value = '';
      mostrarToast('Equipo desvinculado. Tus mensajes y contactos se conservan.');
      await cargarEstado();
    } catch (err) {
      if (err.tipo === 'auth') return;
      const m = String(err.message || '');
      const texto = m.includes('desvincular_requiere_conexion')
        ? 'Conecta el servicio antes de desvincular: WhatsApp tiene que confirmarlo. No se cambió nada.'
        : m.includes('desvincular_fallido')
          ? 'WhatsApp no confirmó la desvinculación. No se cambió nada; prueba de nuevo.'
          : 'No se pudo desvincular el equipo: ' + visibleTexto(m);
      mostrarAviso('aviso-dialogo-desvincular', texto, 'error');
      btn.disabled = (input.value || '').trim() !== 'DESVINCULAR';
    }
  }

  /* ------------------------------------------------------------------ *
   * 2. Resumen (estadísticas + SVG propios)
   * ------------------------------------------------------------------ */

  function normalizarEstadisticas(raw) {
    const d = raw && typeof raw === 'object' ? raw : {};

    // Serie diaria (30 días)
    const fuenteDias = d.porDia || d.dias || d.diario || d.ultimos30Dias || [];
    let porDia = [];
    if (Array.isArray(fuenteDias)) {
      porDia = fuenteDias.map((item) => ({
        fecha: String(item.fecha || item.dia || item.date || ''),
        recibidos: Number(item.recibidos ?? item.entrantes ?? 0) || 0,
        enviados: Number(item.enviados ?? item.salientes ?? 0) || 0,
      }));
    } else if (fuenteDias && typeof fuenteDias === 'object') {
      porDia = Object.entries(fuenteDias).map(([fecha, val]) => ({
        fecha,
        recibidos: Number(val && (val.recibidos ?? val.entrantes) || 0) || 0,
        enviados: Number(val && (val.enviados ?? val.salientes) || 0) || 0,
      }));
    }
    porDia.sort((a, b) => a.fecha.localeCompare(b.fecha));
    if (porDia.length > 30) porDia = porDia.slice(-30);

    const sumaRec = porDia.reduce((acc, x) => acc + x.recibidos, 0);
    const sumaEnv = porDia.reduce((acc, x) => acc + x.enviados, 0);

    const total = Number(d.total ?? d.totalMensajes ?? d.mensajesTotal ?? (sumaRec + sumaEnv)) || 0;

    // Hoy
    let hoyRec = null;
    let hoyEnv = null;
    if (d.hoy && typeof d.hoy === 'object') {
      hoyRec = Number(d.hoy.recibidos ?? d.hoy.entrantes ?? 0) || 0;
      hoyEnv = Number(d.hoy.enviados ?? d.hoy.salientes ?? 0) || 0;
    } else if (d.hoyRecibidos !== undefined || d.hoyEnviados !== undefined) {
      hoyRec = Number(d.hoyRecibidos || 0) || 0;
      hoyEnv = Number(d.hoyEnviados || 0) || 0;
    } else {
      const hoyLocal = claveDiaLocal(new Date());
      const hoyUtc = new Date().toISOString().slice(0, 10);
      const filaHoy = porDia.find((x) => x.fecha === hoyLocal || x.fecha === hoyUtc);
      hoyRec = filaHoy ? filaHoy.recibidos : 0;
      hoyEnv = filaHoy ? filaHoy.enviados : 0;
    }

    // Media
    let mediaBytes = null;
    let mediaArchivos = null;
    if (typeof d.media === 'number') {
      mediaBytes = d.media;
    } else if (d.media && typeof d.media === 'object') {
      mediaBytes = d.media.bytes ?? d.media.tamanoBytes ?? d.media.tamano ?? d.media.size ?? null;
      mediaArchivos = d.media.archivos ?? d.media.cantidad ?? d.media.total ?? null;
    } else {
      mediaBytes = d.mediaBytes ?? d.tamanoMedia ?? d.tamanoMediaBytes ?? null;
      mediaArchivos = d.mediaArchivos ?? d.cantidadMedia ?? null;
    }

    // Chats más activos
    const fuenteChats = d.chatsActivos || d.chatsMasActivos || d.topChats || d.chats || [];
    const chatsActivos = Array.isArray(fuenteChats)
      ? fuenteChats.map((c) => ({
          nombre: c.nombre || c.chatNombre || formatearCuenta(c.chat || c.jid || 'Chat'),
          total: Number(c.total ?? c.mensajes ?? ((c.recibidos || 0) + (c.enviados || 0))) || 0,
        }))
      : [];

    // Tipos de mensaje
    const fuenteTipos = d.porTipo || d.tipos || d.tiposMensaje || {};
    let porTipo = [];
    if (Array.isArray(fuenteTipos)) {
      porTipo = fuenteTipos.map((t) => ({
        tipo: String(t.tipo || t.type || 'otro'),
        total: Number(t.total ?? t.cantidad ?? t.count ?? 0) || 0,
      }));
    } else if (fuenteTipos && typeof fuenteTipos === 'object') {
      porTipo = Object.entries(fuenteTipos).map(([tipo, cant]) => ({
        tipo,
        total: Number(cant) || 0,
      }));
    }
    porTipo.sort((a, b) => b.total - a.total);

    return {
      total,
      hoyRec,
      hoyEnv,
      totalRec: Number(d.recibidos ?? d.totalRecibidos ?? sumaRec) || 0,
      totalEnv: Number(d.enviados ?? d.totalEnviados ?? sumaEnv) || 0,
      mediaBytes,
      mediaArchivos,
      porDia,
      chatsActivos,
      porTipo,
    };
  }

  function renderizarGraficoDias(porDia) {
    const cont = $('grafico-dias');
    const detalle = $('grafico-detalle');
    cont.replaceChildren();

    if (!porDia.length) {
      cont.appendChild(el('p', { class: 'estado-vacio-linea', text: 'Todavía no hay mensajes registrados en los últimos 30 días.' }));
      return;
    }

    const ancho = 760;
    const alto = 224;
    const mIzq = 44;
    const mDer = 14;
    const mArr = 14;
    const mAbj = 30;
    const anchoUtil = ancho - mIzq - mDer;
    const altoUtil = alto - mArr - mAbj;

    const maxCrudo = Math.max(1, ...porDia.map((d) => Math.max(d.recibidos, d.enviados)));
    const pasos = 4;
    const escala = Math.ceil(maxCrudo / pasos) * pasos;

    const svg = svgEl('svg', {
      class: 'svg-grafico',
      viewBox: `0 0 ${ancho} ${alto}`,
      role: 'img',
      'aria-label': 'Gráfico de barras de mensajes recibidos y enviados en los últimos 30 días',
    });

    // Guías horizontales y eje Y
    for (let i = 0; i <= pasos; i++) {
      const val = Math.round((escala / pasos) * i);
      const y = mArr + altoUtil - (altoUtil * i) / pasos;
      svg.appendChild(svgEl('line', {
        x1: mIzq,
        y1: y.toFixed(1),
        x2: ancho - mDer,
        y2: y.toFixed(1),
        class: i === 0 ? 'svg-eje' : 'svg-guia',
      }));
      svg.appendChild(svgEl('text', {
        x: mIzq - 8,
        y: (y + 4).toFixed(1),
        'text-anchor': 'end',
        class: 'svg-etiqueta',
      }, fmtNumero.format(val)));
    }

    const pasoX = anchoUtil / porDia.length;
    const anchoPar = Math.max(4, Math.min(18, pasoX * 0.72));
    const anchoBarra = Math.max(2, (anchoPar - 1.5) / 2);
    const cadaCuanto = porDia.length > 18 ? 5 : porDia.length > 10 ? 3 : 1;

    porDia.forEach((dia, idx) => {
      const cx = mIzq + pasoX * idx + pasoX / 2;
      const xRec = cx - anchoPar / 2;
      const xEnv = xRec + anchoBarra + 1.5;

      const hRec = (dia.recibidos / escala) * altoUtil;
      const hEnv = (dia.enviados / escala) * altoUtil;
      const yRec = mArr + altoUtil - hRec;
      const yEnv = mArr + altoUtil - hEnv;

      const fechaCorta = formatearFechaDia(dia.fecha);
      const resumen = `${fechaCorta}: ${fmtNumero.format(dia.recibidos)} recibidos, ${fmtNumero.format(dia.enviados)} enviados`;

      const grupo = svgEl('g', {
        class: 'svg-grupo-dia',
        tabindex: '0',
        role: 'button',
        'aria-label': resumen,
      });

      grupo.appendChild(svgEl('title', {}, resumen));

      if (hRec > 0) {
        grupo.appendChild(svgEl('rect', {
          x: xRec.toFixed(1),
          y: yRec.toFixed(1),
          width: anchoBarra.toFixed(1),
          height: Math.max(1.5, hRec).toFixed(1),
          rx: '1.5',
          class: 'svg-barra-recibidos',
        }));
      }
      if (hEnv > 0) {
        grupo.appendChild(svgEl('rect', {
          x: xEnv.toFixed(1),
          y: yEnv.toFixed(1),
          width: anchoBarra.toFixed(1),
          height: Math.max(1.5, hEnv).toFixed(1),
          rx: '1.5',
          class: 'svg-barra-enviados',
        }));
      }

      // Área interactiva transparente por columna para facilitar hover/foco incluso en días con 0
      grupo.appendChild(svgEl('rect', {
        x: (mIzq + pasoX * idx).toFixed(1),
        y: mArr,
        width: pasoX.toFixed(1),
        height: altoUtil,
        fill: 'transparent',
      }));

      const mostrarDetalle = () => {
        detalle.textContent = resumen;
      };
      grupo.addEventListener('mouseenter', mostrarDetalle);
      grupo.addEventListener('focus', mostrarDetalle);
      grupo.addEventListener('click', mostrarDetalle);

      svg.appendChild(grupo);

      if (idx === 0 || idx === porDia.length - 1 || idx % cadaCuanto === 0) {
        svg.appendChild(svgEl('text', {
          x: cx.toFixed(1),
          y: alto - 8,
          'text-anchor': 'middle',
          class: 'svg-etiqueta',
        }, fechaCorta));
      }
    });

    cont.appendChild(svg);
  }

  function formatearFechaDia(isoDia) {
    if (!isoDia) return '';
    const partes = isoDia.slice(0, 10).split('-');
    if (partes.length === 3) {
      const d = new Date(Number(partes[0]), Number(partes[1]) - 1, Number(partes[2]));
      if (!Number.isNaN(d.getTime())) return fmtFechaCorta.format(d);
    }
    return isoDia;
  }

  function renderizarListaBarras(idContenedor, filas, claseRelleno, textoVacio) {
    const cont = $(idContenedor);
    cont.replaceChildren();
    if (!filas.length) {
      cont.appendChild(el('p', { class: 'estado-vacio-linea', text: textoVacio }));
      return;
    }

    const maximo = Math.max(1, ...filas.map((f) => f.valor));
    for (const fila of filas.slice(0, 10)) {
      const pct = Math.max(2, Math.round((fila.valor / maximo) * 100));
      const barraSvg = svgEl('svg', {
        class: 'svg-barra-horiz',
        viewBox: '0 0 100 8',
        preserveAspectRatio: 'none',
        'aria-hidden': 'true',
      },
        svgEl('rect', { x: 0, y: 0, width: 100, height: 8, rx: 4, class: 'svg-barra-pista' }),
        svgEl('rect', { x: 0, y: 0, width: pct, height: 8, rx: 4, class: claseRelleno })
      );

      cont.appendChild(el('div', { class: 'barra-fila' },
        el('div', { class: 'barra-fila-texto' },
          el('span', { class: 'barra-nombre', text: fila.etiqueta, title: fila.etiqueta }),
          el('span', { class: 'barra-valor', text: fila.valorTexto })
        ),
        barraSvg
      ));
    }
  }

  async function cargarResumen() {
    try {
      const raw = await api('/api/estadisticas');
      mostrarAviso('aviso-resumen', '');
      const stats = normalizarEstadisticas(raw);

      $('kpi-total').textContent = fmtNumero.format(stats.total);
      $('kpi-hoy-recibidos').textContent = fmtNumero.format(stats.hoyRec);
      $('kpi-recibidos-sub').textContent = `${fmtNumero.format(stats.totalRec)} en los últimos 30 días`;
      $('kpi-hoy-enviados').textContent = fmtNumero.format(stats.hoyEnv);
      $('kpi-enviados-sub').textContent = `${fmtNumero.format(stats.totalEnv)} en los últimos 30 días`;

      $('kpi-media').textContent = stats.mediaBytes !== null ? formatearBytes(stats.mediaBytes) : '—';
      $('kpi-media-sub').textContent =
        stats.mediaArchivos !== null
          ? `${fmtNumero.format(stats.mediaArchivos)} archivos guardados`
          : 'Espacio en carpeta local';

      renderizarGraficoDias(stats.porDia);

      renderizarListaBarras(
        'lista-chats-activos',
        stats.chatsActivos.map((c) => ({
          etiqueta: c.nombre,
          valor: c.total,
          valorTexto: fmtNumero.format(c.total),
        })),
        'svg-barra-relleno',
        'Aún no hay chats registrados.'
      );

      const totalTipos = stats.porTipo.reduce((acc, t) => acc + t.total, 0) || 1;
      renderizarListaBarras(
        'lista-tipos-mensaje',
        stats.porTipo.map((t) => {
          const pct = Math.round((t.total / totalTipos) * 100);
          return {
            etiqueta: ETIQUETAS_TIPO[t.tipo] || t.tipo,
            valor: t.total,
            valorTexto: `${fmtNumero.format(t.total)} (${pct} %)`,
          };
        }),
        'svg-barra-relleno-sec',
        'Aún no hay tipos de mensaje registrados.'
      );
    } catch (err) {
      if (err.tipo === 'auth') return;
      if (err.tipo === 'no_disponible') {
        mostrarAviso('aviso-resumen', err.message, 'info');
      } else if (err.tipo !== 'red') {
        mostrarAviso('aviso-resumen', 'No se pudieron cargar las estadísticas: ' + err.message, 'error');
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * 3. Chats tipo WhatsApp, media por blob: y compositor
   * ------------------------------------------------------------------ */

  function soloDigitos(valor) {
    return String(valor || '').replace(/\D/g, '');
  }

  function obtenerNumeroChat(chatObj) {
    if (!chatObj) return '';
    const directo = soloDigitos(chatObj.numero);
    if (directo.length >= 6) return directo;
    const m = /^(\d+)@s\.whatsapp\.net$/.exec(String(chatObj.chat || ''));
    return m ? m[1] : '';
  }

  function esChatGrupo(chatObj) {
    return Boolean(chatObj && String(chatObj.chat || '').endsWith('@g.us'));
  }

  function normalizarDestinoEnvio(valor) {
    const s = String(valor || '').trim();
    if (s.endsWith('@g.us')) return s;
    return soloDigitos(s);
  }

  function obtenerDestinoEnvio(chatObj) {
    if (!chatObj) return '';
    if (esChatGrupo(chatObj)) return String(chatObj.chat || '').trim();
    return obtenerNumeroChat(chatObj);
  }

  function esChatEnviable(chatObj) {
    if (!chatObj) return false;
    if (esChatGrupo(chatObj)) {
      return chatObj.enviable === true && Boolean(obtenerDestinoEnvio(chatObj));
    }
    if (typeof chatObj.enviable === 'boolean') {
      return chatObj.enviable && Boolean(obtenerNumeroChat(chatObj));
    }
    return Boolean(obtenerNumeroChat(chatObj));
  }

  function motivoNoEnviable(chatObj) {
    if (esChatGrupo(chatObj)) {
      return 'Solo lectura: el envío a grupos está desactivado.';
    }
    if (!obtenerNumeroChat(chatObj)) {
      return 'Solo lectura: este chat no tiene un número de teléfono asociado para enviar mensajes.';
    }
    return 'Solo lectura: no es posible enviar mensajes a este chat.';
  }

  function inicialesChat(nombre, chatId) {
    const limpio = visibleTexto(nombre || '').trim();
    if (!limpio) return String(chatId || '').endsWith('@g.us') ? 'G' : '#';
    const palabras = limpio.split(/\s+/).filter((p) => /[A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ]/.test(p));
    if (palabras.length >= 2) {
      return (palabras[0][0] + palabras[1][0]).toUpperCase();
    }
    const soloTexto = limpio.replace(/[^A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ]/g, '');
    return (soloTexto.slice(0, 2) || limpio[0] || '#').toUpperCase();
  }

  function formatearDuracion(segundos) {
    const total = Math.max(0, Math.floor(Number(segundos) || 0));
    const min = Math.floor(total / 60);
    const seg = total % 60;
    return `${min}:${String(seg).padStart(2, '0')}`;
  }

  function normalizarTextoUltimo(ultimo) {
    if (!ultimo) return { hora: '', texto: '' };
    if (typeof ultimo === 'string') {
      const d = parsearFecha(ultimo);
      return d ? { hora: formatearFechaCortaOHora(d), texto: '' } : { hora: '', texto: ultimo };
    }
    if (typeof ultimo === 'object') {
      const d = parsearFecha(ultimo.ts || ultimo.fecha);
      const texto = ultimo.text || ultimo.texto || (ultimo.media ? 'Adjunto' : '');
      return { hora: d ? formatearFechaCortaOHora(d) : '', texto };
    }
    return { hora: '', texto: '' };
  }

  function formatearFechaCortaOHora(d) {
    if (!d) return '';
    return claveDiaLocal(d) === claveDiaLocal(new Date()) ? fmtHora.format(d) : fmtFechaCorta.format(d);
  }

  function mensajeErrorEnvio(err) {
    const codigo = String((err && err.datos && err.datos.error) || '');
    const raw = String((err && err.message) || '');
    if (codigo === 'envio_a_grupos_desactivado' || raw.includes('envio_a_grupos_desactivado')) {
      return 'El envío a grupos está desactivado. Actívalo en Ajustes.';
    }
    if (codigo === 'grupo_desconocido' || raw.includes('grupo_desconocido')) {
      return 'No se puede enviar a este grupo porque no figura entre los grupos conocidos.';
    }
    if ((err && err.status === 413) || raw.includes('adjunto_demasiado_grande')) {
      return 'El archivo supera el tamaño máximo permitido.';
    }
    if (raw.includes('demasiados_pendientes')) {
      return 'Hay demasiados envíos pendientes en la Bandeja. Revísala antes de enviar más.';
    }
    if (raw.includes('audio_no_convertido')) {
      return 'No se pudo convertir la nota de voz (se requiere ffmpeg para este formato).';
    }
    if ((err && err.status === 403) || raw.includes('requiere_token_panel')) {
      return 'Esta acción requiere sesión válida del panel.';
    }
    if (raw) return 'No se pudo enviar: ' + visibleTexto(raw);
    return 'No se pudo enviar el mensaje.';
  }

  function normalizarEnvio(raw, estadoForzado) {
    const { trabajo: t, resultado: res } = normalizarTrabajo(raw);
    const estadoBruto = String(estadoForzado || (raw && raw.estado) || t.estado || '').toLowerCase();
    const errorTexto = (raw && raw.error) || t.error || (res && res.error) || '';
    const fallo = Boolean(errorTexto) || (res && res.success === false) || estadoBruto === 'error' || estadoBruto === 'fallido';

    let estado = 'en_cola';
    if (fallo) {
      estado = 'error';
    } else if (estadoBruto === 'pendiente' || estadoBruto === 'pendientes') {
      estado = 'pendiente';
    } else if (estadoBruto === 'en_cola' || estadoBruto === 'salida' || estadoBruto === 'cola') {
      estado = 'en_cola';
    } else if (estadoBruto === 'enviado' || estadoBruto === 'enviados') {
      estado = 'enviado';
    } else if (estadoBruto === 'rechazado' || estadoBruto === 'rechazados') {
      estado = 'rechazado';
    } else if (res && res.success === true) {
      estado = 'enviado';
    }

    return {
      id: t.id || (raw && raw.id) || '',
      to: normalizarDestinoEnvio(t.to || (raw && raw.to) || ''),
      text: typeof t.text === 'string' ? t.text : '',
      // /api/chat/envios no expone rutas del disco: el tipo dice si lleva archivo o voz.
      media: t.media || (t.tipo === 'archivo' ? 'archivo' : ''),
      audio: t.audio || (t.tipo === 'voz' ? 'voz' : ''),
      ptt: Boolean(t.ptt || (raw && raw.ptt)),
      fileName: t.fileName || (raw && raw.fileName) || nombreArchivoMedia(t.media || t.audio) || '',
      seconds: Number(t.seconds || (raw && raw.seconds) || 0) || 0,
      creado: t.creado || (raw && raw.creado) || (res && res.ts) || '',
      estado,
      error: errorTexto ? String(errorTexto) : '',
      resultado: res || null,
      messageId: String(t.messageId || (res && (res.message_id || res.messageId)) || ''),
      enviadoTs: t.enviadoTs || (res && res.ts) || '',
    };
  }

  function normalizarListaEnvios(datos) {
    if (!datos) return [];
    if (Array.isArray(datos)) {
      return datos.map((item) => normalizarEnvio(item));
    }
    if (Array.isArray(datos.envios)) {
      return datos.envios.map((item) => normalizarEnvio(item));
    }
    if (Array.isArray(datos.trabajos)) {
      return datos.trabajos.map((item) => normalizarEnvio(item));
    }
    if (typeof datos === 'object') {
      const lista = [];
      const carpetas = [
        ['pendientes', 'pendiente'],
        ['salida', 'en_cola'],
        ['enviados', 'enviado'],
        ['rechazados', 'rechazado'],
      ];
      for (const [k, est] of carpetas) {
        if (Array.isArray(datos[k])) {
          for (const item of datos[k]) lista.push(normalizarEnvio(item, est));
        }
      }
      return lista;
    }
    return [];
  }

  function envioTieneEco(envio, ordenados, usados) {
    if (envio.estado !== 'enviado') return false;
    const res = envio.resultado || {};
    const idsEco = [envio.messageId, res.message_id, res.messageId, res.waId, res.msgId].filter(Boolean).map(String);
    const tEnvio = parsearFecha(envio.enviadoTs || envio.creado);
    const msEnvio = tEnvio ? tEnvio.getTime() : 0;

    for (let i = 0; i < ordenados.length; i++) {
      if (usados.has(i)) continue;
      const m = ordenados[i];
      if (!m.fromMe) continue;

      const mId = String(m.id || m._id || m.waId || '');
      if (mId && idsEco.includes(mId)) {
        usados.add(i);
        return true;
      }

      // Con ID conocido solo vale la coincidencia exacta; la heurística es para envíos sin ID.
      if (idsEco.length || !msEnvio) continue;
      const tm = parsearFecha(m.ts);
      if (!tm) continue;
      const diff = tm.getTime() - msEnvio;
      if (diff < -15000 || diff > 180000) continue;

      if (envio.audio) {
        const clase = clasificarMedia(m.type, nombreArchivoMedia(m.media));
        if (clase === 'audio') {
          usados.add(i);
          return true;
        }
      } else if (envio.media) {
        if (m.media && (!envio.text || String(m.text || '').trim() === envio.text.trim())) {
          usados.add(i);
          return true;
        }
      } else if (envio.text && String(m.text || '').trim() === envio.text.trim()) {
        usados.add(i);
        return true;
      }
    }
    return false;
  }

  function actualizarCabeceraHilo(chatObj) {
    if (!chatObj) return;
    const esGrupo = esChatGrupo(chatObj);
    const nombreVisible = visibleTexto(chatObj.nombre || formatearCuenta(chatObj.numero || chatObj.chat));
    const avatar = $('hilo-avatar');
    avatar.textContent = inicialesChat(chatObj.nombre || chatObj.numero || chatObj.chat, chatObj.chat);
    avatar.className = 'chat-avatar' + (esGrupo ? ' chat-avatar-grupo' : '');

    $('hilo-titulo').textContent = nombreVisible;
    const meta = [];
    if (esGrupo) {
      meta.push('Grupo');
    } else {
      const num = obtenerNumeroChat(chatObj);
      meta.push(num ? '+' + num : visibleTexto(formatearCuenta(chatObj.chat)));
    }
    if (chatObj.total) meta.push(`${fmtNumero.format(chatObj.total)} mensajes`);
    if (!esChatEnviable(chatObj)) meta.push('Solo lectura');
    $('hilo-subtitulo').textContent = meta.join(' · ');
  }

  function renderizarListaChats() {
    const lista = $('lista-chats');
    const scrollPrevio = lista.scrollTop;
    lista.replaceChildren();
    const q = estadoApp.filtroChats.trim().toLowerCase();

    const filtrados = estadoApp.chats.filter((c) => {
      if (!q) return true;
      const texto = `${c.nombre || ''} ${c.numero || ''} ${c.chat || ''}`.toLowerCase();
      return texto.includes(q);
    });

    if (!filtrados.length) {
      lista.appendChild(el('p', {
        class: 'estado-vacio-linea',
        text: estadoApp.chats.length ? 'Ningún chat coincide con la búsqueda.' : 'Aún no hay conversaciones registradas.',
      }));
      return;
    }

    for (const c of filtrados) {
      const activo = estadoApp.chatActivo && estadoApp.chatActivo.chat === c.chat;
      const esGrupo = esChatGrupo(c);
      const enviable = esChatEnviable(c);
      const nombre = visibleTexto(c.nombre || formatearCuenta(c.numero || c.chat));
      const ult = normalizarTextoUltimo(c.ultimo);
      const sublinea = visibleTexto(
        ult.texto || (c.total ? `${fmtNumero.format(c.total)} mensajes` : formatearCuenta(c.numero || c.chat))
      );
      const noLeidos = Number(c.noLeidosAprox || 0);

      const item = el('button', {
        type: 'button',
        class: 'chat-item',
        role: 'listitem',
        'data-chat': c.chat || '',
        'aria-current': activo ? 'true' : null,
        onClick: () => abrirChat(c),
      },
        el('span', {
          class: 'chat-avatar' + (esGrupo ? ' chat-avatar-grupo' : ''),
          'aria-hidden': 'true',
          text: inicialesChat(c.nombre || c.numero || c.chat, c.chat),
        }),
        el('div', { class: 'chat-item-cuerpo' },
          el('div', { class: 'chat-item-linea1' },
            el('span', { class: 'chat-item-nombre-wrap' },
              el('span', { class: 'chat-item-nombre', text: nombre }),
              esGrupo ? el('span', { class: 'chat-etiqueta-mini', text: 'Grupo' })
                : (!enviable ? el('span', { class: 'chat-etiqueta-mini', text: 'Solo lectura' }) : null)
            ),
            el('span', { class: 'chat-item-hora', text: ult.hora })
          ),
          el('div', { class: 'chat-item-linea2' },
            el('span', { class: 'chat-item-extracto', text: sublinea }),
            noLeidos > 0 ? el('span', { class: 'chat-badge', text: noLeidos, 'aria-label': `${noLeidos} sin leer aproximados` }) : null
          )
        )
      );
      lista.appendChild(item);
    }

    lista.scrollTop = scrollPrevio;
  }

  async function cargarChats(mostrarErrores) {
    try {
      const datos = await api('/api/chats');
      mostrarAviso('aviso-chats', '');
      const lista = Array.isArray(datos) ? datos : (datos && Array.isArray(datos.chats) ? datos.chats : []);
      estadoApp.chats = lista;

      if (estadoApp.chatActivo) {
        const numActivo = obtenerNumeroChat(estadoApp.chatActivo);
        const actualizado = lista.find((c) =>
          c.chat === estadoApp.chatActivo.chat || (numActivo && obtenerNumeroChat(c) === numActivo && !esChatGrupo(c))
        );
        if (actualizado) {
          const cambioEnviable = esChatEnviable(actualizado) !== esChatEnviable(estadoApp.chatActivo);
          estadoApp.chatActivo = actualizado;
          actualizarCabeceraHilo(actualizado);
          if (cambioEnviable) actualizarEstadoCompositor();
        }
      }

      const firma = JSON.stringify([
        estadoApp.filtroChats,
        estadoApp.chatActivo ? estadoApp.chatActivo.chat : '',
        lista.map((c) => [c.chat, c.nombre, c.ultimo, c.total, c.noLeidosAprox, c.numero, c.enviable]),
      ]);
      if (firma !== estadoApp.firmaListaChats) {
        estadoApp.firmaListaChats = firma;
        renderizarListaChats();
      }
    } catch (err) {
      if (err.tipo === 'auth') return;
      if (err.tipo === 'no_disponible') {
        mostrarAviso('aviso-chats', err.message, 'info');
      } else if (mostrarErrores && err.tipo !== 'red') {
        mostrarAviso('aviso-chats', 'No se pudieron cargar los chats: ' + visibleTexto(err.message), 'error');
      }
    }
  }

  function soportaGrabacionVoz() {
    return Boolean(
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function' &&
      typeof window.MediaRecorder === 'function'
    );
  }

  function ajustarFilasCompositor() {
    const ta = $('compositor-texto');
    if (!ta) return;
    const lineas = (ta.value || '').split('\n').length;
    ta.rows = Math.min(5, Math.max(1, lineas));
  }

  function actualizarEstadoCompositor() {
    const chatObj = estadoApp.chatActivo;
    const compositor = $('compositor-chat');
    const soloLectura = $('chat-solo-lectura');
    const barra = $('compositor-barra');
    const grabacionBar = $('compositor-grabacion');
    const btnEnviar = $('btn-enviar-chat');
    const btnAdjuntar = $('btn-adjuntar');
    const btnVoz = $('btn-grabar-voz');
    const ta = $('compositor-texto');

    if (!chatObj) {
      compositor.hidden = true;
      soloLectura.hidden = true;
      return;
    }

    const enviable = esChatEnviable(chatObj);
    if (!enviable) {
      cancelarGrabacionVoz();
      compositor.hidden = true;
      $('chat-solo-lectura-texto').textContent = motivoNoEnviable(chatObj);
      const btnAjustesGrupos = $('btn-ir-ajustes-grupos');
      if (btnAjustesGrupos) btnAjustesGrupos.hidden = !esChatGrupo(chatObj);
      soloLectura.hidden = false;
      return;
    }

    soloLectura.hidden = true;
    compositor.hidden = false;

    const grabando = Boolean(estadoApp.grabacion);
    grabacionBar.hidden = !grabando;
    barra.hidden = grabando;

    const tieneTexto = Boolean(ta && ta.value.trim().length > 0);
    const tieneAdjunto = Boolean(estadoApp.adjuntoPendiente);
    const ocupado = estadoApp.enviandoChat || grabando;

    ta.disabled = ocupado;
    ta.placeholder = tieneAdjunto ? 'Añade un pie opcional…' : 'Escribe un mensaje…';
    btnAdjuntar.disabled = ocupado;
    btnEnviar.disabled = ocupado || (!tieneTexto && !tieneAdjunto);

    const sinMic = estadoApp.microfonoBloqueado || !soportaGrabacionVoz();
    btnVoz.disabled = ocupado || sinMic;
    if (sinMic && !soportaGrabacionVoz()) {
      btnVoz.title = 'Este navegador no soporta grabación de audio.';
    } else if (estadoApp.microfonoBloqueado) {
      btnVoz.title = 'Micrófono no disponible o sin permiso.';
    } else {
      btnVoz.title = 'Grabar nota de voz';
    }
  }

  function limpiarAdjuntoPendiente() {
    if (estadoApp.adjuntoPendiente && estadoApp.adjuntoPendiente.blobUrl) {
      URL.revokeObjectURL(estadoApp.adjuntoPendiente.blobUrl);
    }
    estadoApp.adjuntoPendiente = null;
    const previa = $('compositor-adjunto-previa');
    const img = $('adjunto-previa-img');
    const input = $('input-adjunto-chat');
    if (previa) previa.hidden = true;
    if (img) {
      img.hidden = true;
      img.removeAttribute('src');
    }
    if (input) input.value = '';
    actualizarEstadoCompositor();
  }

  function seleccionarAdjuntoChat(file) {
    if (!file) return;
    limpiarAdjuntoPendiente();
    mostrarAviso('compositor-aviso', '');

    const ext = extensionArchivo(file.name || '');
    const esImagen = (file.type && file.type.startsWith('image/')) || EXT_IMAGEN.has(ext);
    const blobUrl = esImagen ? URL.createObjectURL(file) : null;
    estadoApp.adjuntoPendiente = { file, blobUrl, esImagen };

    const img = $('adjunto-previa-img');
    if (esImagen && blobUrl) {
      img.src = blobUrl;
      img.hidden = false;
    } else {
      img.hidden = true;
      img.removeAttribute('src');
    }
    $('adjunto-previa-nombre').textContent = visibleTexto(file.name || 'archivo');
    $('adjunto-previa-tamano').textContent = formatearBytes(file.size);
    $('compositor-adjunto-previa').hidden = false;

    actualizarEstadoCompositor();
    $('compositor-texto').focus();
  }

  async function abrirChat(chatObj) {
    const anterior = estadoApp.chatActivo;
    const cambio = !anterior || anterior.chat !== chatObj.chat;

    if (anterior && cambio) {
      const ta = $('compositor-texto');
      if (ta) estadoApp.borradoresChat.set(anterior.chat, ta.value);
    }

    if (cambio) {
      cancelarGrabacionVoz();
      limpiarAdjuntoPendiente();
      mostrarAviso('compositor-aviso', '');
      revocarCacheMedia(estadoApp.cacheMediaChat);
      revocarCacheMedia(estadoApp.cacheMediaEnvios);
      estadoApp.firmaMensajesChat = '';
      estadoApp.enviosChat = [];
    }

    estadoApp.chatActivo = chatObj;
    $('chats-layout').classList.add('mostrando-hilo');
    $('hilo-vacio').hidden = true;
    $('hilo-activo').hidden = false;

    if (cambio) {
      const ta = $('compositor-texto');
      if (ta) {
        ta.value = estadoApp.borradoresChat.get(chatObj.chat) || '';
        ajustarFilasCompositor();
      }
    }

    actualizarCabeceraHilo(chatObj);
    actualizarEstadoCompositor();
    estadoApp.firmaListaChats = '';
    renderizarListaChats();
    await cargarConversacionActiva(chatObj, true);
  }

  async function abrirChatDesdeContacto(numero, nombre) {
    const digitos = soloDigitos(numero);
    if (digitos.length < 6) {
      mostrarAviso('aviso-nuevo-chat', 'El número no es válido para abrir un chat.', 'alerta');
      return;
    }
    const existente = estadoApp.chats.find((c) => !esChatGrupo(c) && obtenerNumeroChat(c) === digitos);
    const destino = existente || {
      chat: `${digitos}@s.whatsapp.net`,
      nombre: nombre || null,
      numero: digitos,
      enviable: true,
      total: 0,
      ultimo: null,
      noLeidosAprox: 0,
    };
    const dlg = $('dialogo-nuevo-chat');
    if (dlg && dlg.open) dlg.close();
    await abrirChat(destino);
    const ta = $('compositor-texto');
    if (ta && !ta.disabled) ta.focus();
  }

  function renderizarMediaContenido(cont, clase, blobUrl, etiquetaVisible, nombreDescarga, opciones) {
    cont.replaceChildren();
    if (!blobUrl) {
      cont.appendChild(el('span', {
        class: 'texto-tenue',
        text: `Adjunto no disponible (${etiquetaVisible})`,
      }));
      return;
    }

    const opts = opciones || {};
    if (clase === 'sticker') {
      const img = el('img', {
        class: 'media-sticker',
        src: blobUrl,
        alt: 'Sticker',
        loading: 'lazy',
      });
      cont.appendChild(el('button', {
        type: 'button',
        class: 'media-sticker-btn',
        'aria-label': 'Ampliar sticker',
        onClick: () => abrirVisorImagen(blobUrl, 'Sticker'),
      }, img));
    } else if (clase === 'imagen') {
      const img = el('img', {
        class: 'media-miniatura',
        src: blobUrl,
        alt: etiquetaVisible,
        loading: 'lazy',
      });
      cont.appendChild(el('button', {
        type: 'button',
        class: 'media-miniatura-btn',
        'aria-label': 'Ampliar imagen ' + etiquetaVisible,
        onClick: () => abrirVisorImagen(blobUrl, etiquetaVisible),
      }, img));
    } else if (clase === 'video') {
      cont.appendChild(el('video', {
        class: 'media-video',
        controls: true,
        preload: 'metadata',
        src: blobUrl,
      }));
      cont.appendChild(el('a', {
        class: 'media-doc media-doc-secundario',
        href: blobUrl,
        download: nombreDescarga,
        text: 'Descargar: ' + etiquetaVisible,
      }));
    } else if (clase === 'audio') {
      if (opts.esVoz || opts.segundos) {
        const partes = [opts.esVoz ? 'Nota de voz' : 'Audio'];
        if (opts.segundos) partes.push(formatearDuracion(opts.segundos));
        cont.appendChild(el('span', { class: 'media-audio-etiqueta', text: partes.join(' · ') }));
      }
      cont.appendChild(el('audio', {
        class: 'media-audio',
        controls: true,
        preload: 'metadata',
        src: blobUrl,
      }));
    } else {
      cont.appendChild(el('a', {
        class: 'media-doc',
        href: blobUrl,
        download: nombreDescarga,
        text: 'Descargar: ' + etiquetaVisible,
      }));
    }
  }

  function crearBloqueMediaMensaje(m, cacheMap) {
    const cont = el('div', { class: 'media-bloque' });
    const base = nombreArchivoMedia(m.media);
    if (!base) return cont;

    const clase = clasificarMedia(m.type, base);
    const nombreDescarga = m.mediaNombre || base;
    const etiquetaVisible = visibleTexto(nombreDescarga);
    const opciones = {
      esVoz: Boolean(m.ptt || m.type === 'ptt'),
      segundos: Number(m.seconds || m.duracion || 0) || 0,
    };

    if (cacheMap.has(base)) {
      renderizarMediaContenido(cont, clase, cacheMap.get(base), etiquetaVisible, nombreDescarga, opciones);
      return cont;
    }

    cont.appendChild(el('span', { class: 'texto-tenue', text: 'Cargando adjunto…' }));
    obtenerBlobMedia(base, cacheMap).then((blobUrl) => {
      if (!cont.isConnected) return;
      renderizarMediaContenido(cont, clase, blobUrl, etiquetaVisible, nombreDescarga, opciones);
    });
    return cont;
  }

  function crearBloqueMediaEnvio(envio) {
    const cont = el('div', { class: 'media-bloque' });
    const esAudio = Boolean(envio.audio);
    const nombreDescarga = envio.fileName || (esAudio ? 'nota-voz.ogg' : 'adjunto');
    const etiquetaVisible = visibleTexto(nombreDescarga);
    const clase = esAudio ? 'audio' : clasificarMedia('', nombreDescarga);
    const opciones = { esVoz: esAudio && envio.ptt, segundos: envio.seconds };

    if (!envio.id) {
      cont.appendChild(el('span', {
        class: 'burbuja-etiqueta-tipo',
        text: esAudio ? `Nota de voz${envio.seconds ? ' · ' + formatearDuracion(envio.seconds) : ''}` : `Adjunto: ${etiquetaVisible}`,
      }));
      return cont;
    }

    const clave = 'envio:' + envio.id;
    const rutaAdjunto = '/api/bandeja/' + encodeURIComponent(envio.id) + '/adjunto';

    if (estadoApp.cacheMediaEnvios.has(clave)) {
      renderizarMediaContenido(cont, clase, estadoApp.cacheMediaEnvios.get(clave), etiquetaVisible, nombreDescarga, opciones);
      return cont;
    }

    cont.appendChild(el('span', {
      class: 'texto-tenue',
      text: esAudio
        ? `Nota de voz${envio.seconds ? ' · ' + formatearDuracion(envio.seconds) : ''}`
        : `Adjunto: ${etiquetaVisible}`,
    }));

    obtenerBlobMedia(clave, estadoApp.cacheMediaEnvios, rutaAdjunto).then((blobUrl) => {
      if (!cont.isConnected || !blobUrl) return;
      renderizarMediaContenido(cont, clase, blobUrl, etiquetaVisible, nombreDescarga, opciones);
    });
    return cont;
  }

  function crearEstadoEnvioNodo(envio) {
    const est = envio.estado;
    if (est === 'pendiente') {
      return el('span', {
        class: 'burbuja-estado burbuja-estado-pendiente',
        'data-estado-envio': 'pendiente',
        text: 'Pendiente de aprobación',
      });
    }
    if (est === 'en_cola') {
      return el('span', {
        class: 'burbuja-estado burbuja-estado-en_cola',
        'data-estado-envio': 'en_cola',
        text: 'En cola',
      });
    }
    if (est === 'error') {
      return el('span', {
        class: 'burbuja-estado burbuja-estado-error',
        'data-estado-envio': 'error',
        text: 'Error al enviar',
      });
    }
    if (est === 'rechazado') {
      return el('span', {
        class: 'burbuja-estado burbuja-estado-rechazado',
        'data-estado-envio': 'rechazado',
        text: 'Rechazado',
      });
    }
    const cod = Number(envio.resultado && envio.resultado.estado);
    if (cod === 4) {
      return el('span', {
        class: 'burbuja-estado burbuja-estado-leido',
        'data-estado-envio': 'enviado',
        text: '✓✓ Leído',
      });
    }
    if (cod === 3) {
      return el('span', {
        class: 'burbuja-estado burbuja-estado-enviado',
        'data-estado-envio': 'enviado',
        text: '✓✓ Entregado',
      });
    }
    return el('span', {
      class: 'burbuja-estado burbuja-estado-enviado',
      'data-estado-envio': 'enviado',
      text: '✓ Enviado',
    });
  }

  function etiquetaMotorTranscripcion(motor) {
    const id = String(motor || '').toLowerCase();
    if (id === 'apple') return 'Apple';
    if (id === 'whisper') return 'whisper';
    if (id === 'comando') return 'comando';
    return visibleTexto(motor || 'motor local');
  }

  function mensajeErrorTranscripcion(err) {
    const datos = err && err.datos;
    const codigo = String((datos && datos.error) || (err && err.codigo) || (err && err.message) || '');
    if (codigo === 'transcripcion_sin_motor') {
      return 'No hay motor disponible: descarga un modelo en Ajustes.';
    }
    if (codigo === 'ffmpeg_no_disponible') {
      return 'Falta ffmpeg para convertir el audio.';
    }
    if (codigo === 'transcripcion_apagada') {
      return 'La transcripción está desactivada. Actívala en Ajustes.';
    }
    if (codigo === 'archivo_no_existe') {
      return 'No se encontró el archivo de audio local.';
    }
    if (codigo === 'cola_llena') {
      return 'Hay demasiadas transcripciones en espera. Prueba en un momento.';
    }
    return codigo
      ? 'No se pudo transcribir: ' + visibleTexto(codigo)
      : 'No se pudo transcribir el audio.';
  }

  function estaActivaTranscripcion() {
    if (estadoApp.transcripcionEstado) {
      return Boolean(estadoApp.transcripcionEstado.activa);
    }
    const cfg = estadoApp.configActual && estadoApp.configActual.transcripcion;
    return Boolean(cfg && cfg.activa);
  }

  function renderizarBloqueTranscripcion(cont, base, datos) {
    cont.replaceChildren();

    if (datos && datos.estado === 'transcribiendo') {
      cont.appendChild(el('span', {
        class: 'transcripcion-procesando',
        role: 'status',
        text: 'Transcribiendo…',
      }));
      return;
    }

    if (datos && datos.estado === 'error') {
      cont.appendChild(el('p', {
        class: 'transcripcion-error',
        role: 'alert',
        text: datos.mensaje,
      }));
      return;
    }

    if (datos && Object.prototype.hasOwnProperty.call(datos, 'texto')) {
      const pTrans = el('p', { class: 'transcripcion-texto' });
      poblarTextoConEnlaces(pTrans, visibleTexto(datos.texto, true));
      cont.appendChild(pTrans);
      cont.appendChild(el('span', {
        class: 'transcripcion-motor',
        text: etiquetaMotorTranscripcion(datos.motor),
      }));
      return;
    }

    if (!estaActivaTranscripcion()) return;

    cont.appendChild(el('button', {
      type: 'button',
      class: 'btn btn-peq btn-secundario btn-transcribir',
      onClick: async () => {
        const cargando = { estado: 'transcribiendo' };
        estadoApp.transcripcionesChat.set(base, cargando);
        renderizarBloqueTranscripcion(cont, base, cargando);
        try {
          const respuesta = await api('/api/transcribir', {
            method: 'POST',
            body: { media: base },
          });
          const resultado = {
            texto: respuesta && respuesta.texto != null ? String(respuesta.texto) : '',
            motor: respuesta && respuesta.motor ? String(respuesta.motor) : '',
          };
          estadoApp.transcripcionesChat.set(base, resultado);
          if (cont.isConnected) renderizarBloqueTranscripcion(cont, base, resultado);
        } catch (err) {
          if (err.tipo === 'auth') return;
          const fallo = { estado: 'error', mensaje: mensajeErrorTranscripcion(err) };
          estadoApp.transcripcionesChat.set(base, fallo);
          if (cont.isConnected) renderizarBloqueTranscripcion(cont, base, fallo);
        }
      },
      text: 'Transcribir',
    }));
  }

  function crearBloqueTranscripcionMensaje(m) {
    const base = nombreArchivoMedia(m.media);
    if (!base || clasificarMedia(m.type, base) !== 'audio') return null;

    let datos = null;
    if (m.transcripcion && typeof m.transcripcion === 'object') {
      datos = {
        texto: m.transcripcion.texto != null ? String(m.transcripcion.texto) : '',
        motor: m.transcripcion.motor ? String(m.transcripcion.motor) : '',
      };
      estadoApp.transcripcionesChat.delete(base);
    } else if (estadoApp.transcripcionesChat.has(base)) {
      datos = estadoApp.transcripcionesChat.get(base);
    }
    if (!datos && !estaActivaTranscripcion()) return null;

    const cont = el('div', { class: 'transcripcion-bloque' });
    renderizarBloqueTranscripcion(cont, base, datos);
    return cont;
  }

  function crearBurbujaMensaje(m, esGrupo) {
    const propia = Boolean(m.fromMe);
    const burbuja = el('article', {
      class: 'burbuja' + (propia ? ' burbuja-propia' : ''),
      'data-tipo': m.type || '',
    });

    if (esGrupo && !propia) {
      const autor = m.pushName || (m.numero ? '+' + m.numero : '') || formatearCuenta(m.from);
      if (autor) {
        burbuja.appendChild(el('span', { class: 'burbuja-remitente', text: visibleTexto(autor) }));
      }
    }

    if (m.media) {
      burbuja.appendChild(crearBloqueMediaMensaje(m, estadoApp.cacheMediaChat));
    }

    if (m.mediaError) {
      burbuja.appendChild(el('p', {
        class: 'texto-tenue',
        text: 'No se pudo descargar el adjunto: ' + visibleTexto(m.mediaError),
      }));
    }

    if (m.text) {
      const pTexto = el('p', { class: 'burbuja-texto' });
      poblarTextoConEnlaces(pTexto, visibleTexto(m.text, true));
      burbuja.appendChild(pTexto);
    } else if (!m.media && !m.mediaError) {
      const tipoLegible = ETIQUETAS_TIPO[m.type] || visibleTexto(m.type || 'Mensaje');
      burbuja.appendChild(el('span', { class: 'burbuja-etiqueta-tipo', text: `[${tipoLegible}]` }));
    }

    const bloqueTranscripcion = crearBloqueTranscripcionMensaje(m);
    if (bloqueTranscripcion) burbuja.appendChild(bloqueTranscripcion);

    burbuja.appendChild(el('div', { class: 'burbuja-pie' },
      el('time', {
        class: 'burbuja-hora',
        datetime: m.ts || '',
        text: formatearHora(m.ts),
      })
    ));

    return burbuja;
  }

  function crearBurbujaEnvio(envio) {
    const esError = envio.estado === 'error';
    const burbuja = el('article', {
      class: 'burbuja burbuja-propia burbuja-envio' + (esError ? ' burbuja-envio-error' : ''),
      'data-envio-id': envio.id || '',
    });

    if (envio.media || envio.audio) {
      burbuja.appendChild(crearBloqueMediaEnvio(envio));
    }

    if (envio.text) {
      const pEnvio = el('p', { class: 'burbuja-texto' });
      poblarTextoConEnlaces(pEnvio, visibleTexto(envio.text, true));
      burbuja.appendChild(pEnvio);
    } else if (!envio.media && !envio.audio) {
      burbuja.appendChild(el('span', { class: 'burbuja-etiqueta-tipo', text: '[Mensaje]' }));
    }

    if (esError && envio.error) {
      const detalle = envio.error === 'audio_no_convertido'
        ? 'No se pudo convertir el audio (requiere ffmpeg).'
        : visibleTexto(envio.error);
      burbuja.appendChild(el('div', { class: 'burbuja-error-detalle', text: detalle }));
    }

    burbuja.appendChild(el('div', { class: 'burbuja-pie' },
      crearEstadoEnvioNodo(envio),
      el('time', {
        class: 'burbuja-hora',
        datetime: envio.creado || '',
        text: formatearHora(envio.creado),
      })
    ));

    return burbuja;
  }

  async function cargarConversacionActiva(chatObj, forzarScroll) {
    if (!chatObj || !chatObj.chat) return;
    const seq = ++estadoApp.seqHilo;
    const destino = obtenerDestinoEnvio(chatObj);
    const consultarEnvios = esChatEnviable(chatObj) && Boolean(destino);

    try {
      const promMensajes = api(`/api/mensajes?chat=${encodeURIComponent(chatObj.chat)}&limite=200`);
      const promEnvios = consultarEnvios
        ? api(`/api/chat/envios?to=${encodeURIComponent(destino)}`).catch((err) => {
            if (err.tipo === 'auth') throw err;
            return null;
          })
        : Promise.resolve([]);

      const [datosMensajes, datosEnvios] = await Promise.all([promMensajes, promEnvios]);
      if (seq !== estadoApp.seqHilo || !estadoApp.chatActivo || estadoApp.chatActivo.chat !== chatObj.chat) {
        return;
      }

      const lista = Array.isArray(datosMensajes)
        ? datosMensajes
        : (datosMensajes && Array.isArray(datosMensajes.mensajes) ? datosMensajes.mensajes : []);

      const ordenados = lista.slice().sort((a, b) => {
        const ta = parsearFecha(a.ts);
        const tb = parsearFecha(b.ts);
        return (ta ? ta.getTime() : 0) - (tb ? tb.getTime() : 0);
      });

      const enviosServidor = datosEnvios !== null ? normalizarListaEnvios(datosEnvios) : null;
      const porId = new Map();
      if (enviosServidor) {
        for (const e of enviosServidor) {
          if (e.id) {
            porId.set(e.id, e);
            estadoApp.enviosLocales.delete(e.id);
          }
        }
      }
      const ahora = Date.now();
      for (const [id, local] of estadoApp.enviosLocales.entries()) {
        if (local.to !== destino) continue;
        if (porId.has(id)) {
          estadoApp.enviosLocales.delete(id);
          continue;
        }
        const edad = ahora - (local._creadoMs || 0);
        if (enviosServidor && edad > 12000) {
          estadoApp.enviosLocales.delete(id);
          continue;
        }
        porId.set(id, local);
      }

      const usadosEco = new Set();
      const enviosVisibles = [...porId.values()].filter((e) => !envioTieneEco(e, ordenados, usadosEco));
      estadoApp.enviosChat = enviosVisibles;

      const ultimo = ordenados[ordenados.length - 1];
      const firmaEnvios = enviosVisibles
        .map((e) => `${e.id}:${e.estado}:${e.error}:${e.resultado && e.resultado.estado || ''}`)
        .sort()
        .join(',');
      const firma = `${chatObj.chat}|${ordenados.length}|${ultimo ? (ultimo.id || ultimo._id || ultimo.ts || '') : ''}|${firmaEnvios}`;
      if (!forzarScroll && firma === estadoApp.firmaMensajesChat) {
        return;
      }
      estadoApp.firmaMensajesChat = firma;

      const cont = $('hilo-mensajes');
      const estabaAlFinal = forzarScroll || (cont.scrollHeight - cont.scrollTop - cont.clientHeight < 80);
      const scrollPrevio = cont.scrollTop;

      cont.replaceChildren();

      const elementos = [];
      for (const m of ordenados) {
        const d = parsearFecha(m.ts);
        elementos.push({ tipo: 'mensaje', ts: d ? d.getTime() : 0, valor: m });
      }
      for (const e of enviosVisibles) {
        const d = parsearFecha(e.creado);
        elementos.push({ tipo: 'envio', ts: d ? d.getTime() : Date.now(), valor: e });
      }
      elementos.sort((a, b) => a.ts - b.ts);

      if (!elementos.length) {
        cont.appendChild(el('p', { class: 'estado-vacio-linea', text: 'No hay mensajes en este chat todavía.' }));
        return;
      }

      const esGrupo = esChatGrupo(chatObj);
      let diaAnterior = '';

      for (const item of elementos) {
        const fechaRaw = item.tipo === 'mensaje' ? item.valor.ts : item.valor.creado;
        const dia = etiquetaDia(fechaRaw);
        if (dia && dia !== diaAnterior) {
          diaAnterior = dia;
          cont.appendChild(el('div', { class: 'separador-fecha', text: dia }));
        }
        if (item.tipo === 'mensaje') {
          cont.appendChild(crearBurbujaMensaje(item.valor, esGrupo));
        } else {
          cont.appendChild(crearBurbujaEnvio(item.valor));
        }
      }

      if (estabaAlFinal) {
        cont.scrollTop = cont.scrollHeight;
      } else {
        cont.scrollTop = scrollPrevio;
      }
    } catch (err) {
      if (err.tipo === 'auth') return;
      if (forzarScroll && err.tipo !== 'red') {
        mostrarAviso('aviso-chats', 'No se pudieron cargar los mensajes: ' + visibleTexto(err.message), 'error');
      }
    }
  }

  function registrarEnvioOptimista(chatObj, respuesta, datos) {
    if (!respuesta || !respuesta.id) return;
    const destino = obtenerDestinoEnvio(chatObj);
    const local = normalizarEnvio({
      id: respuesta.id,
      to: destino,
      text: datos.text || '',
      media: datos.tipo === 'archivo' ? (datos.fileName || 'adjunto') : '',
      audio: datos.tipo === 'voz' ? (datos.fileName || 'nota-voz.ogg') : '',
      ptt: datos.tipo === 'voz',
      fileName: datos.fileName || '',
      seconds: datos.seconds || 0,
      creado: new Date().toISOString(),
      estado: respuesta.estado || 'en_cola',
    });
    local._creadoMs = Date.now();
    estadoApp.enviosLocales.set(local.id, local);
  }

  async function enviarDesdeCompositor() {
    const chatObj = estadoApp.chatActivo;
    if (!chatObj || !esChatEnviable(chatObj) || estadoApp.enviandoChat || estadoApp.grabacion) return;
    const destino = obtenerDestinoEnvio(chatObj);
    if (!destino) return;

    const ta = $('compositor-texto');
    const texto = (ta.value || '').trim();
    const adj = estadoApp.adjuntoPendiente;
    if (!texto && !adj) return;

    mostrarAviso('compositor-aviso', '');
    estadoApp.enviandoChat = true;
    actualizarEstadoCompositor();

    try {
      let resp;
      if (adj) {
        const params = new URLSearchParams({
          to: destino,
          tipo: 'archivo',
          nombre: adj.file.name || 'archivo',
        });
        if (texto) params.set('texto', texto);
        resp = await api('/api/chat/enviar?' + params.toString(), {
          method: 'POST',
          rawBody: adj.file,
          contentType: 'application/octet-stream',
        });
        registrarEnvioOptimista(chatObj, resp, {
          tipo: 'archivo',
          text: texto,
          fileName: adj.file.name || 'archivo',
        });
      } else {
        resp = await api('/api/chat/enviar', {
          method: 'POST',
          body: { to: destino, text: texto },
        });
        registrarEnvioOptimista(chatObj, resp, { tipo: 'texto', text: texto });
      }

      ta.value = '';
      ajustarFilasCompositor();
      estadoApp.borradoresChat.delete(chatObj.chat);
      limpiarAdjuntoPendiente();

      if (resp && resp.estado === 'pendiente') {
        mostrarToast('Mensaje guardado en la Bandeja (pendiente de aprobación).');
        cargarBandeja(true);
      }

      estadoApp.firmaMensajesChat = '';
      await cargarConversacionActiva(chatObj, true);
      cargarChats(false);
    } catch (err) {
      if (err.tipo === 'auth') return;
      mostrarAviso('compositor-aviso', mensajeErrorEnvio(err), 'error');
    } finally {
      estadoApp.enviandoChat = false;
      actualizarEstadoCompositor();
      if (estadoApp.chatActivo && esChatEnviable(estadoApp.chatActivo)) {
        $('compositor-texto').focus();
      }
    }
  }

  function elegirMimeGrabacion() {
    if (typeof window.MediaRecorder !== 'function' || typeof window.MediaRecorder.isTypeSupported !== 'function') {
      return '';
    }
    const candidatos = [
      'audio/ogg;codecs=opus',
      'audio/ogg',
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
    ];
    for (const mime of candidatos) {
      if (window.MediaRecorder.isTypeSupported(mime)) return mime;
    }
    return '';
  }

  function nombreArchivoVoz(mime) {
    const m = String(mime || '').toLowerCase();
    if (m.includes('ogg')) return 'nota-voz.ogg';
    if (m.includes('mp4') || m.includes('m4a')) return 'nota-voz.m4a';
    if (m.includes('wav')) return 'nota-voz.wav';
    if (m.includes('mpeg') || m.includes('mp3')) return 'nota-voz.mp3';
    return 'nota-voz.webm';
  }

  function liberarRecursosGrabacion(grab) {
    if (!grab) return;
    if (grab.timerId) {
      window.clearInterval(grab.timerId);
      grab.timerId = null;
    }
    if (grab.stream) {
      for (const pista of grab.stream.getTracks()) {
        try { pista.stop(); } catch (_) {}
      }
      grab.stream = null;
    }
  }

  function cancelarGrabacionVoz() {
    const grab = estadoApp.grabacion;
    if (!grab) return;
    grab.envioSolicitado = false;
    estadoApp.grabacion = null;
    try {
      if (grab.recorder && grab.recorder.state !== 'inactive') {
        grab.recorder.stop();
      }
    } catch (_) {}
    liberarRecursosGrabacion(grab);
    actualizarEstadoCompositor();
  }

  async function enviarVozChat(chatObj, blob, nombreArchivo, segundos) {
    const destino = obtenerDestinoEnvio(chatObj);
    if (!destino) return;
    mostrarAviso('compositor-aviso', '');
    estadoApp.enviandoChat = true;
    actualizarEstadoCompositor();

    try {
      const params = new URLSearchParams({
        to: destino,
        tipo: 'voz',
        nombre: nombreArchivo,
        segundos: String(segundos),
      });
      const resp = await api('/api/chat/enviar?' + params.toString(), {
        method: 'POST',
        rawBody: blob,
        contentType: 'application/octet-stream',
      });
      registrarEnvioOptimista(chatObj, resp, {
        tipo: 'voz',
        fileName: nombreArchivo,
        seconds: segundos,
      });
      if (resp && resp.estado === 'pendiente') {
        mostrarToast('Nota de voz guardada en la Bandeja (pendiente de aprobación).');
        cargarBandeja(true);
      }
      estadoApp.firmaMensajesChat = '';
      if (estadoApp.chatActivo && estadoApp.chatActivo.chat === chatObj.chat) {
        await cargarConversacionActiva(chatObj, true);
      }
      cargarChats(false);
    } catch (err) {
      if (err.tipo === 'auth') return;
      mostrarAviso('compositor-aviso', mensajeErrorEnvio(err), 'error');
    } finally {
      estadoApp.enviandoChat = false;
      actualizarEstadoCompositor();
    }
  }

  function enviarGrabacionVoz() {
    const grab = estadoApp.grabacion;
    if (!grab) return;
    grab.envioSolicitado = true;
    $('btn-enviar-voz').disabled = true;
    $('btn-cancelar-voz').disabled = true;
    try {
      if (grab.recorder && grab.recorder.state !== 'inactive') {
        grab.recorder.stop();
      } else {
        cancelarGrabacionVoz();
      }
    } catch (_) {
      cancelarGrabacionVoz();
      mostrarAviso('compositor-aviso', 'No se pudo finalizar la grabación de voz.', 'error');
    }
  }

  async function iniciarGrabacionVoz() {
    const chatObj = estadoApp.chatActivo;
    if (!chatObj || !esChatEnviable(chatObj) || estadoApp.grabacion || estadoApp.enviandoChat) return;

    if (!soportaGrabacionVoz()) {
      estadoApp.microfonoBloqueado = true;
      mostrarAviso('compositor-aviso', 'Este navegador no soporta la grabación de notas de voz.', 'alerta');
      actualizarEstadoCompositor();
      return;
    }

    mostrarAviso('compositor-aviso', '');
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      estadoApp.microfonoBloqueado = true;
      const nombreErr = err && err.name ? String(err.name) : '';
      let aviso = 'No hay micrófono disponible o se denegó el permiso para grabar.';
      if (nombreErr === 'NotAllowedError' || nombreErr === 'PermissionDeniedError') {
        aviso = 'Permiso de micrófono denegado. No se pueden grabar notas de voz.';
      } else if (nombreErr === 'NotFoundError' || nombreErr === 'DevicesNotFoundError') {
        aviso = 'No se detectó ningún micrófono disponible en este equipo.';
      }
      mostrarAviso('compositor-aviso', aviso, 'alerta');
      actualizarEstadoCompositor();
      return;
    }

    const mimeElegido = elegirMimeGrabacion();
    let recorder;
    try {
      recorder = mimeElegido ? new window.MediaRecorder(stream, { mimeType: mimeElegido }) : new window.MediaRecorder(stream);
    } catch (_) {
      for (const pista of stream.getTracks()) {
        try { pista.stop(); } catch (_) {}
      }
      estadoApp.microfonoBloqueado = true;
      mostrarAviso('compositor-aviso', 'No se pudo iniciar la grabadora de audio en este navegador.', 'alerta');
      actualizarEstadoCompositor();
      return;
    }

    const grab = {
      recorder,
      stream,
      chunks: [],
      inicioMs: Date.now(),
      timerId: null,
      mimeType: recorder.mimeType || mimeElegido || 'audio/webm',
      chatObjetivo: chatObj,
      // Solo el clic en «Enviar voz» envía: un stop por error, fin de pista o
      // cancelación descarta la grabación.
      envioSolicitado: false,
      fallo: false,
    };

    recorder.addEventListener('dataavailable', (ev) => {
      if (ev.data && ev.data.size > 0) {
        grab.chunks.push(ev.data);
      }
    });

    recorder.addEventListener('error', () => {
      grab.fallo = true;
      liberarRecursosGrabacion(grab);
      if (estadoApp.grabacion === grab) estadoApp.grabacion = null;
      mostrarAviso('compositor-aviso', 'Ocurrió un error al grabar la nota de voz.', 'error');
      actualizarEstadoCompositor();
    });

    recorder.addEventListener('stop', () => {
      liberarRecursosGrabacion(grab);
      if (estadoApp.grabacion === grab) estadoApp.grabacion = null;
      $('btn-enviar-voz').disabled = false;
      $('btn-cancelar-voz').disabled = false;
      actualizarEstadoCompositor();

      if (!grab.envioSolicitado || grab.fallo) return;
      const mimeReal = (grab.chunks[0] && grab.chunks[0].type) || grab.mimeType || 'audio/webm';
      const blob = new Blob(grab.chunks, { type: mimeReal });
      if (!blob.size) {
        mostrarAviso('compositor-aviso', 'La grabación de voz está vacía.', 'alerta');
        return;
      }
      const segundos = Math.max(1, Math.round((Date.now() - grab.inicioMs) / 1000));
      enviarVozChat(grab.chatObjetivo, blob, nombreArchivoVoz(mimeReal), segundos);
    });

    estadoApp.grabacion = grab;
    $('grabacion-tiempo').textContent = '0:00';
    $('btn-enviar-voz').disabled = false;
    $('btn-cancelar-voz').disabled = false;
    grab.timerId = window.setInterval(() => {
      const segs = Math.floor((Date.now() - grab.inicioMs) / 1000);
      $('grabacion-tiempo').textContent = formatearDuracion(segs);
    }, 500);

    recorder.start(250);
    actualizarEstadoCompositor();
  }

  function renderizarListaNuevoChat(lista, consulta) {
    const cont = $('lista-nuevo-chat');
    cont.replaceChildren();

    const digitosConsulta = soloDigitos(consulta);
    let hayCoincidenciaExacta = false;

    for (const c of lista) {
      const num = soloDigitos(c.numero);
      if (num.length < 6) continue;
      if (digitosConsulta && num === digitosConsulta) hayCoincidenciaExacta = true;
      const nombreVisible = visibleTexto(c.nombre || formatearCuenta(num));
      const subPartes = ['+' + num];
      if (c.nota) subPartes.push(visibleTexto(c.nota));

      cont.appendChild(el('button', {
        type: 'button',
        class: 'nuevo-chat-item',
        role: 'listitem',
        'data-numero': num,
        onClick: () => abrirChatDesdeContacto(num, c.nombre || null),
      },
        el('div', { class: 'nuevo-chat-item-datos' },
          el('span', { class: 'nuevo-chat-item-nombre', text: nombreVisible }),
          el('span', { class: 'nuevo-chat-item-sub', text: subPartes.join(' · ') })
        ),
        el('span', { class: 'texto-tenue', text: 'Abrir →' })
      ));
    }

    if (digitosConsulta.length >= 6 && digitosConsulta.length <= 20 && !hayCoincidenciaExacta) {
      cont.appendChild(el('button', {
        type: 'button',
        class: 'nuevo-chat-item',
        role: 'listitem',
        'data-numero': digitosConsulta,
        onClick: () => abrirChatDesdeContacto(digitosConsulta, null),
      },
        el('div', { class: 'nuevo-chat-item-datos' },
          el('span', { class: 'nuevo-chat-item-nombre', text: 'Abrir chat con +' + digitosConsulta }),
          el('span', { class: 'nuevo-chat-item-sub', text: 'Número ingresado manualmente' })
        ),
        el('span', { class: 'texto-tenue', text: 'Abrir →' })
      ));
    }

    if (!cont.childElementCount) {
      cont.appendChild(el('p', {
        class: 'estado-vacio-linea',
        text: consulta ? 'No se encontraron contactos. También puedes escribir un número completo con código de país.' : 'No hay contactos en la libreta todavía.',
      }));
    }
  }

  async function buscarContactosNuevoChat(consulta) {
    try {
      const q = String(consulta || '').trim();
      const ruta = q
        ? '/api/contactos?q=' + encodeURIComponent(q)
        : '/api/contactos?limite=' + LIMITE_CONTACTOS + '&desde=0';
      const datos = await api(ruta);
      mostrarAviso('aviso-nuevo-chat', '');
      const lista = Array.isArray(datos)
        ? datos
        : (datos && (datos.contactos || datos.resultados || datos.items)) || [];
      renderizarListaNuevoChat(Array.isArray(lista) ? lista : [], consulta);
    } catch (err) {
      if (err.tipo === 'auth') return;
      mostrarAviso('aviso-nuevo-chat', 'No se pudieron consultar los contactos: ' + visibleTexto(err.message), 'error');
      renderizarListaNuevoChat([], consulta);
    }
  }

  function abrirDialogoNuevoChat() {
    const dlg = $('dialogo-nuevo-chat');
    const input = $('input-nuevo-chat');
    mostrarAviso('aviso-nuevo-chat', '');
    input.value = '';
    $('lista-nuevo-chat').replaceChildren(el('p', { class: 'estado-vacio-linea', text: 'Cargando contactos…' }));
    dlg.showModal();
    input.focus();
    buscarContactosNuevoChat('');
  }

  function abrirVisorImagen(blobUrl, nombre) {
    const dlg = $('dialogo-imagen');
    $('dialogo-imagen-nombre').textContent = visibleTexto(nombre || 'Imagen');
    $('dialogo-imagen-el').src = blobUrl;
    dlg.showModal();
  }

  /* ------------------------------------------------------------------ *
   * 4. Bandeja (pendientes, salida, enviados, rechazados)
   * ------------------------------------------------------------------ */

  function normalizarTrabajo(item) {
    if (!item || typeof item !== 'object') return { trabajo: {}, resultado: null };
    if (item.trabajo && typeof item.trabajo === 'object') {
      return { trabajo: item.trabajo, resultado: item.resultado || null };
    }
    const resultado =
      item.resultado && typeof item.resultado === 'object'
        ? item.resultado
        : (item.success !== undefined || item.estado !== undefined || item.error !== undefined
            ? { success: item.success, estado: item.estado, error: item.error, ts: item.ts }
            : null);
    return { trabajo: item, resultado };
  }

  function actualizarBadgePendientes(cantidad) {
    const badge = $('badge-pendientes');
    if (cantidad > 0) {
      badge.textContent = String(cantidad);
      badge.hidden = false;
    } else {
      badge.textContent = '0';
      badge.hidden = true;
    }
  }

  function crearVistaPreviaAdjuntoBandeja(t) {
    const cont = el('div', { class: 'media-bloque' });
    const rutaMedia = t.media || '';
    const rutaAudio = t.audio || '';
    const rutaAdjunto = '/api/bandeja/' + encodeURIComponent(t.id) + '/adjunto';
    const origen = t.archivoOriginal || rutaMedia || rutaAudio;
    if (origen) cont.appendChild(el('span', { class: 'texto-tenue', text: 'Archivo de origen: ' + visibleTexto(origen) }));

    if (rutaAudio) {
      const baseAudio = t.fileName || nombreArchivoMedia(rutaAudio);
      const etiqueta = (t.ptt ? 'Nota de voz' : 'Audio') + (t.seconds ? ` (${t.seconds} s)` : '') + (baseAudio ? `: ${baseAudio}` : '');
      cont.appendChild(el('span', { class: 'texto-secundario', text: etiqueta }));
      if (baseAudio) {
        const slot = el('div', { class: 'texto-tenue', text: 'Cargando audio…' });
        cont.appendChild(slot);
        obtenerBlobMedia('trabajo:' + t.id, estadoApp.cacheMediaBandeja, rutaAdjunto).then((blobUrl) => {
          if (!slot.isConnected) return;
          slot.replaceChildren();
          if (blobUrl) {
            slot.appendChild(el('audio', {
              class: 'media-audio',
              controls: true,
              preload: 'metadata',
              src: blobUrl,
            }));
          } else {
            slot.textContent = 'Archivo de audio local (sin vista previa web): ' + rutaAudio;
          }
        });
      }
    }

    if (rutaMedia) {
      const baseMedia = t.fileName || nombreArchivoMedia(rutaMedia);
      const clase = clasificarMedia('', baseMedia);
      cont.appendChild(el('span', { class: 'texto-secundario', text: 'Adjunto: ' + (baseMedia || rutaMedia) }));
      if (baseMedia) {
        const slot = el('div', { class: 'texto-tenue', text: 'Cargando vista previa…' });
        cont.appendChild(slot);
        obtenerBlobMedia('trabajo:' + t.id, estadoApp.cacheMediaBandeja, rutaAdjunto).then((blobUrl) => {
          if (!slot.isConnected) return;
          slot.replaceChildren();
          if (!blobUrl) {
            slot.textContent = 'Archivo local (sin vista previa web): ' + rutaMedia;
            return;
          }
          if (clase === 'imagen') {
            const img = el('img', { class: 'media-miniatura', src: blobUrl, alt: baseMedia });
            slot.appendChild(el('button', {
              type: 'button',
              class: 'media-miniatura-btn',
              'aria-label': 'Ampliar imagen adjunta ' + baseMedia,
              onClick: () => abrirVisorImagen(blobUrl, baseMedia),
            }, img));
          } else if (clase === 'audio') {
            slot.appendChild(el('audio', { class: 'media-audio', controls: true, src: blobUrl }));
          } else {
            slot.appendChild(el('a', {
              class: 'media-doc',
              href: blobUrl,
              download: baseMedia,
              text: 'Descargar adjunto: ' + baseMedia,
            }));
          }
        });
      }
    }

    return cont;
  }

  function crearIndicadorEntrega(res) {
    if (!res) {
      return el('span', { class: 'marca-entrega', text: 'Enviado' });
    }
    if (res.success === false || res.error) {
      return el('span', { class: 'etiqueta etiqueta-error', text: 'Error en envío' });
    }
    const estado = Number(res.estado);
    if (estado === 4) {
      return el('span', { class: 'marca-entrega marca-leido', title: 'Leído por el destinatario' },
        el('span', { 'aria-hidden': 'true', text: '✓✓' }),
        el('span', { text: 'Leído' })
      );
    }
    if (estado === 3) {
      return el('span', { class: 'marca-entrega', title: 'Entregado al dispositivo' },
        el('span', { 'aria-hidden': 'true', text: '✓✓' }),
        el('span', { text: 'Entregado' })
      );
    }
    if (estado === 2) {
      return el('span', { class: 'marca-entrega', title: 'Recibido por el servidor de WhatsApp' },
        el('span', { 'aria-hidden': 'true', text: '✓' }),
        el('span', { text: 'Enviado' })
      );
    }
    return el('span', { class: 'marca-entrega', text: 'Procesado' });
  }

  function renderizarBandeja() {
    const b = estadoApp.bandeja;
    $('cnt-pendientes').textContent = String(b.pendientes.length);
    $('cnt-salida').textContent = String(b.salida.length);
    $('cnt-enviados').textContent = String(b.enviados.length);
    $('cnt-rechazados').textContent = String(b.rechazados.length);
    actualizarBadgePendientes(b.pendientes.length);

    for (const tab of document.querySelectorAll('.pestana[data-tab-bandeja]')) {
      const activa = tab.getAttribute('data-tab-bandeja') === estadoApp.tabBandeja;
      tab.setAttribute('aria-selected', activa ? 'true' : 'false');
    }

    const cont = $('lista-bandeja');
    cont.replaceChildren();

    const lista = b[estadoApp.tabBandeja] || [];
    if (!lista.length) {
      const mensajesVacios = {
        pendientes: 'No hay mensajes pendientes de aprobación.',
        salida: 'No hay mensajes en cola de salida.',
        enviados: 'Aún no hay mensajes enviados desde la bandeja.',
        rechazados: 'No hay mensajes rechazados.',
      };
      cont.appendChild(el('div', { class: 'tarjeta' },
        el('p', { class: 'estado-vacio-linea', text: mensajesVacios[estadoApp.tabBandeja] || 'Sin elementos.' })
      ));
      return;
    }

    for (const rawItem of lista) {
      const { trabajo: t, resultado: res } = normalizarTrabajo(rawItem);
      const numero = formatearCuenta(t.to || (res && res.to) || '');
      const nombre = visibleTexto(t.nombre || '');
      const esGrupoT = String(t.to || '').endsWith('@g.us');
      const tituloDest = (esGrupoT ? 'GRUPO: ' : '') + (nombre ? `${nombre} (${numero})` : numero);

      const meta = [];
      if (t.creado) meta.push(formatearFechaHora(t.creado));
      if (t.origen) meta.push('Origen: ' + t.origen);
      if (t.id) meta.push('ID: ' + t.id);

      const tarjeta = el('article', { class: 'tarjeta tarjeta-trabajo' },
        el('div', { class: 'trabajo-cabecera' },
          el('div', { class: 'trabajo-destinatario' },
            el('strong', { text: tituloDest }),
            el('div', { class: 'trabajo-meta', text: meta.join(' · ') })
          ),
          estadoApp.tabBandeja === 'enviados' ? crearIndicadorEntrega(res) : null,
          estadoApp.tabBandeja === 'salida' ? el('span', { class: 'etiqueta etiqueta-alerta', text: 'Esperando envío…' }) : null,
          estadoApp.tabBandeja === 'rechazados' ? el('span', { class: 'etiqueta', text: 'Rechazado' }) : null
        )
      );

      if (t.text) {
        tarjeta.appendChild(el('div', { class: 'trabajo-texto-caja', text: t.text }));
      }

      if (t.media || t.audio) {
        tarjeta.appendChild(crearVistaPreviaAdjuntoBandeja(t));
      }

      if (estadoApp.tabBandeja === 'enviados' && res && (res.success === false || res.error)) {
        tarjeta.appendChild(el('div', {
          class: 'aviso aviso-error',
          text: 'Error al enviar: ' + (res.error || 'Fallo desconocido'),
        }));
      }

      if (estadoApp.tabBandeja === 'pendientes') {
        tarjeta.appendChild(el('div', { class: 'trabajo-pie' },
          el('span', { class: 'texto-tenue', text: 'Este mensaje no saldrá hasta que lo apruebes.' }),
          el('div', { class: 'acciones-fila' },
            el('button', {
              type: 'button',
              class: 'btn btn-peligro',
              text: 'Rechazar',
              onClick: () => rechazarTrabajo(t.id),
            }),
            el('button', {
              type: 'button',
              class: 'btn btn-primario',
              text: 'Aprobar y enviar',
              onClick: () => abrirConfirmacionAprobar(t),
            })
          )
        ));
      }

      cont.appendChild(tarjeta);
    }
  }

  function abrirConfirmacionAprobar(trabajo) {
    estadoApp.trabajoPorConfirmar = trabajo;
    const numero = formatearCuenta(trabajo.to);
    const dest = $('confirmar-destinatario');
    dest.replaceChildren();
    // Un grupo se rotula siempre: lo verán todos sus miembros.
    if (String(trabajo.to || '').endsWith('@g.us')) dest.append(el('strong', { text: 'GRUPO: ' }));
    if (trabajo.nombre) dest.append(el('bdi', { text: visibleTexto(trabajo.nombre) }), ' (');
    dest.append(el('bdi', { dir: 'ltr', text: numero }));
    if (trabajo.nombre) dest.append(')');

    const textoWrap = $('confirmar-texto-wrap');
    if (trabajo.text) {
      $('confirmar-texto').textContent = visibleTexto(trabajo.text, true);
      textoWrap.hidden = false;
    } else {
      textoWrap.hidden = true;
    }

    const adjWrap = $('confirmar-adjunto-wrap');
    const adjPartes = [];
    const origenAdj = visibleTexto(trabajo.archivoOriginal || trabajo.media || trabajo.audio);
    const nombreAdj = visibleTexto(trabajo.fileName || nombreArchivoMedia(trabajo.media || trabajo.audio));
    if (trabajo.media) adjPartes.push('Archivo: ' + nombreAdj + ' (origen: ' + origenAdj + ')');
    if (trabajo.audio) adjPartes.push((trabajo.ptt ? 'Nota de voz: ' : 'Audio: ') + nombreAdj + ' (origen: ' + origenAdj + ')');
    if (adjPartes.length) {
      $('confirmar-adjunto').textContent = adjPartes.join(' · ');
      adjWrap.hidden = false;
    } else {
      adjWrap.hidden = true;
    }

    $('dialogo-confirmar').showModal();
  }

  async function confirmarAprobarTrabajo() {
    const t = estadoApp.trabajoPorConfirmar;
    if (!t || !t.id) return;
    const btn = $('btn-aceptar-confirmar');
    btn.disabled = true;
    try {
      await api(`/api/bandeja/${encodeURIComponent(t.id)}/aprobar`, { method: 'POST', body: {} });
      $('dialogo-confirmar').close();
      estadoApp.trabajoPorConfirmar = null;
      mostrarToast('Mensaje aprobado y pasado a la cola de envío.');
      await cargarBandeja();
    } catch (err) {
      if (err.tipo === 'auth') return;
      $('dialogo-confirmar').close();
      mostrarAviso('aviso-bandeja', 'No se pudo aprobar el mensaje: ' + err.message, 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function rechazarTrabajo(id) {
    if (!id) return;
    try {
      await api(`/api/bandeja/${encodeURIComponent(id)}/rechazar`, { method: 'POST', body: {} });
      mostrarToast('Mensaje rechazado.');
      await cargarBandeja();
    } catch (err) {
      if (err.tipo === 'auth') return;
      mostrarAviso('aviso-bandeja', 'No se pudo rechazar el mensaje: ' + err.message, 'error');
    }
  }

  async function cargarBandeja(silencioso) {
    try {
      const datos = await api('/api/bandeja');
      if (!silencioso) mostrarAviso('aviso-bandeja', '');
      estadoApp.bandeja = {
        pendientes: Array.isArray(datos && datos.pendientes) ? datos.pendientes : [],
        salida: Array.isArray(datos && datos.salida) ? datos.salida : [],
        enviados: Array.isArray(datos && datos.enviados) ? datos.enviados : [],
        rechazados: Array.isArray(datos && datos.rechazados) ? datos.rechazados : [],
      };
      actualizarBadgePendientes(estadoApp.bandeja.pendientes.length);
      if (estadoApp.vista === 'bandeja') {
        renderizarBandeja();
      }
    } catch (err) {
      if (err.tipo === 'auth' || silencioso) return;
      if (err.tipo === 'no_disponible') {
        mostrarAviso('aviso-bandeja', err.message, 'info');
      } else if (err.tipo !== 'red') {
        mostrarAviso('aviso-bandeja', 'No se pudo cargar la bandeja: ' + err.message, 'error');
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * 5. Contactos
   * ------------------------------------------------------------------ */

  function renderizarEncabezadoContactos() {
    const totalEl = $('total-contactos');
    const desgloseEl = $('desglose-origenes-contactos');
    const resumen = estadoApp.contactosResumen;
    const total = resumen && Number.isFinite(Number(resumen.total))
      ? Number(resumen.total)
      : estadoApp.contactosTotal;

    if (total === null || total === undefined) {
      totalEl.textContent = 'Libreta local unificada para que tu agente identifique a tus contactos por nombre.';
    } else if (total === 1) {
      totalEl.textContent = '1 contacto en la libreta';
    } else {
      totalEl.textContent = `${fmtNumero.format(total)} contactos en la libreta`;
    }

    const porOrigen = resumen && resumen.porOrigen && typeof resumen.porOrigen === 'object'
      ? resumen.porOrigen
      : null;
    if (porOrigen) {
      const entradas = Object.entries(porOrigen)
        .map(([k, v]) => [k, Number(v) || 0])
        .filter(([, cant]) => cant > 0)
        .sort((a, b) => b[1] - a[1]);
      if (entradas.length) {
        desgloseEl.textContent = entradas
          .map(([k, cant]) => `${ETIQUETAS_ORIGEN[k] || visibleTexto(k)}: ${fmtNumero.format(cant)}`)
          .join(' · ');
        desgloseEl.hidden = false;
        return;
      }
    }
    desgloseEl.textContent = '';
    desgloseEl.hidden = true;
  }

  async function cargarResumenContactos() {
    try {
      const datos = await api('/api/contactos/resumen');
      if (datos && typeof datos === 'object') {
        estadoApp.contactosResumen = {
          total: Number(datos.total) || 0,
          porOrigen: datos.porOrigen && typeof datos.porOrigen === 'object' ? datos.porOrigen : {},
        };
        estadoApp.contactosTotal = estadoApp.contactosResumen.total;
        renderizarEncabezadoContactos();
      }
    } catch (err) {
      if (err.tipo === 'auth') return;
      // Si el resumen no responde, la carga paginada mantiene el total.
    }
  }

  function renderizarContactos(lista, opciones) {
    const opts = opciones || {};
    const consulta = String(opts.consulta || '');
    const hayMas = Boolean(opts.hayMas);
    const cuerpo = $('tabla-contactos-cuerpo');
    const vacio = $('contactos-vacio');
    const contador = $('contador-contactos');
    const paginacion = $('contactos-paginacion');
    const pagInfo = $('contactos-paginacion-info');
    const btnMas = $('btn-cargar-mas-contactos');
    cuerpo.replaceChildren();

    const totalLibreta = estadoApp.contactosTotal !== null ? estadoApp.contactosTotal : lista.length;

    if (consulta) {
      contador.textContent = `${fmtNumero.format(lista.length)} ${lista.length === 1 ? 'resultado' : 'resultados'}`;
    } else if (totalLibreta > 0) {
      contador.textContent = `Mostrando ${fmtNumero.format(lista.length)} de ${fmtNumero.format(totalLibreta)}`;
    } else {
      contador.textContent = '0 contactos';
    }

    if (!lista.length) {
      if (consulta) {
        vacio.textContent = 'No se encontraron contactos con ese criterio.';
        vacio.hidden = false;
      } else if (totalLibreta === 0) {
        vacio.textContent = 'No hay contactos en la libreta todavía.';
        vacio.hidden = false;
      } else {
        vacio.hidden = true;
      }
      paginacion.hidden = true;
      return;
    }
    vacio.hidden = true;

    for (const c of lista) {
      const nombreVisible = visibleTexto(c.nombre || '—');
      const numeroVisible = c.numero ? formatearCuenta(c.numero) : '—';
      const fila = el('tr', {},
        el('td', { class: 'dato-fuerte', text: nombreVisible }),
        el('td', { class: 'celda-numero', text: numeroVisible }),
        el('td', { text: visibleTexto(c.nota || '') }),
        el('td', { text: ETIQUETAS_ORIGEN[c.origen] || visibleTexto(c.origen || '—') }),
        el('td', { class: 'celda-acciones' },
          el('button', {
            type: 'button',
            class: 'btn btn-peq btn-secundario btn-editar-contacto',
            'aria-label': 'Editar contacto ' + nombreVisible,
            onClick: () => abrirDialogoContacto(c),
            text: 'Editar',
          })
        )
      );
      cuerpo.appendChild(fila);
    }

    if (!consulta && hayMas) {
      pagInfo.textContent = `Mostrando ${fmtNumero.format(lista.length)} de ${fmtNumero.format(totalLibreta)} contactos`;
      btnMas.disabled = estadoApp.contactosCargando;
      btnMas.textContent = estadoApp.contactosCargando ? 'Cargando…' : 'Cargar más';
      paginacion.hidden = false;
    } else {
      paginacion.hidden = true;
    }
  }

  async function cargarContactos(consulta, opciones) {
    const q = String(consulta || '').trim();
    const agregarPagina = Boolean(opciones && opciones.cargarMas && !q);
    if (agregarPagina && estadoApp.contactosCargando) return;

    const seq = ++estadoApp.seqContactos;
    estadoApp.contactosConsulta = q;
    estadoApp.contactosCargando = true;
    if (agregarPagina) {
      const btnMas = $('btn-cargar-mas-contactos');
      if (btnMas) {
        btnMas.disabled = true;
        btnMas.textContent = 'Cargando…';
      }
    }

    try {
      if (q) {
        const datos = await api('/api/contactos?q=' + encodeURIComponent(q));
        if (seq !== estadoApp.seqContactos) return;
        mostrarAviso('aviso-contactos', '');
        const lista = Array.isArray(datos)
          ? datos
          : (datos && (datos.contactos || datos.resultados || datos.items)) || [];
        renderizarContactos(Array.isArray(lista) ? lista : [], { consulta: q, hayMas: false });
      } else {
        const desdeSolicitado = agregarPagina ? estadoApp.contactosDesde : 0;
        const datos = await api(`/api/contactos?limite=${LIMITE_CONTACTOS}&desde=${desdeSolicitado}`);
        if (seq !== estadoApp.seqContactos) return;
        mostrarAviso('aviso-contactos', '');

        let pagina;
        let total;
        let desdeBase;
        if (Array.isArray(datos)) {
          pagina = datos;
          total = datos.length;
          desdeBase = 0;
        } else {
          pagina = datos && Array.isArray(datos.contactos)
            ? datos.contactos
            : (datos && Array.isArray(datos.resultados) ? datos.resultados : []);
          total = datos && Number.isFinite(Number(datos.total))
            ? Number(datos.total)
            : pagina.length;
          desdeBase = datos && Number.isFinite(Number(datos.desde))
            ? Number(datos.desde)
            : desdeSolicitado;
        }

        if (agregarPagina) {
          const vistos = new Set(estadoApp.contactosLista.map((c) => String(c.numero || '')));
          for (const item of pagina) {
            const clave = String(item.numero || '');
            if (clave && vistos.has(clave)) continue;
            if (clave) vistos.add(clave);
            estadoApp.contactosLista.push(item);
          }
        } else {
          estadoApp.contactosLista = pagina.slice();
        }

        estadoApp.contactosTotal = total;
        estadoApp.contactosDesde = desdeBase + pagina.length;
        renderizarEncabezadoContactos();

        const hayMas = pagina.length > 0 && estadoApp.contactosLista.length < total;
        renderizarContactos(estadoApp.contactosLista, { consulta: '', hayMas });
      }
    } catch (err) {
      if (err.tipo === 'auth') return;
      if (err.tipo === 'no_disponible') {
        mostrarAviso('aviso-contactos', err.message, 'info');
      } else if (err.tipo !== 'red') {
        mostrarAviso('aviso-contactos', 'No se pudieron consultar los contactos: ' + visibleTexto(err.message), 'error');
      }
    } finally {
      if (seq === estadoApp.seqContactos) {
        estadoApp.contactosCargando = false;
        const btnMas = $('btn-cargar-mas-contactos');
        if (btnMas && !$('contactos-paginacion').hidden) {
          btnMas.disabled = false;
          btnMas.textContent = 'Cargar más';
        }
      }
    }
  }

  function mensajeErrorContacto(err) {
    const codigo = String((err && err.datos && err.datos.error) || '');
    const raw = String((err && err.message) || '');
    if (codigo === 'nombre_contacto_invalido' || raw.includes('nombre_contacto_invalido')) {
      return 'Escribe un nombre válido para el contacto.';
    }
    if (codigo === 'numero_contacto_invalido' || raw.includes('numero_contacto_invalido')) {
      return 'El número no es válido. Incluye el código de país (por ejemplo +593991234567).';
    }
    if (codigo === 'contacto_no_existe' || raw.includes('contacto_no_existe') || (err && err.status === 404)) {
      return 'Este contacto ya no existe en la libreta.';
    }
    return raw ? 'No se pudo guardar el contacto: ' + visibleTexto(raw) : 'No se pudo guardar el contacto.';
  }

  function abrirDialogoContacto(contacto) {
    const dlg = $('dialogo-contacto');
    const esEdicion = Boolean(contacto && contacto.numero);
    estadoApp.contactoEditando = esEdicion ? contacto : null;

    mostrarAviso('aviso-dialogo-contacto', '');
    $('dialogo-contacto-titulo').textContent = esEdicion ? 'Editar contacto' : 'Agregar contacto';
    $('btn-guardar-contacto').textContent = esEdicion ? 'Guardar cambios' : 'Guardar contacto';

    const inputNombre = $('input-contacto-nombre');
    const inputNumero = $('input-contacto-numero');
    const ayudaNumero = $('ayuda-contacto-numero');
    const inputNota = $('input-contacto-nota');

    inputNombre.value = esEdicion ? String(contacto.nombre || '') : '';
    inputNumero.value = esEdicion ? formatearCuenta(contacto.numero) : '';
    inputNumero.readOnly = esEdicion;
    if (esEdicion) {
      inputNumero.setAttribute('aria-readonly', 'true');
      inputNumero.classList.add('campo-solo-lectura');
      ayudaNumero.textContent = 'El número no se puede cambiar al editar.';
    } else {
      inputNumero.removeAttribute('aria-readonly');
      inputNumero.classList.remove('campo-solo-lectura');
      ayudaNumero.textContent = 'Incluye el código de país, por ejemplo +593991234567.';
    }
    inputNota.value = esEdicion ? String(contacto.nota || '') : '';

    dlg.showModal();
    inputNombre.focus();
  }

  async function guardarContacto(ev) {
    ev.preventDefault();
    const btn = $('btn-guardar-contacto');
    const nombre = ($('input-contacto-nombre').value || '').trim();
    const numero = ($('input-contacto-numero').value || '').trim();
    const nota = ($('input-contacto-nota').value || '').trim();

    if (!nombre) {
      mostrarAviso('aviso-dialogo-contacto', 'Escribe un nombre válido para el contacto.', 'error');
      $('input-contacto-nombre').focus();
      return;
    }

    const editando = estadoApp.contactoEditando;
    if (!editando && !numero) {
      mostrarAviso('aviso-dialogo-contacto', 'Escribe un número con código de país.', 'error');
      $('input-contacto-numero').focus();
      return;
    }

    btn.disabled = true;
    mostrarAviso('aviso-dialogo-contacto', '');
    try {
      if (editando) {
        const claveNumero = String(editando.numero || '');
        await api('/api/contactos/' + encodeURIComponent(claveNumero), {
          method: 'PUT',
          body: { nombre, nota },
        });
        mostrarToast('Contacto actualizado.');
      } else {
        await api('/api/contactos', {
          method: 'POST',
          body: { nombre, numero, nota },
        });
        mostrarToast('Contacto agregado.');
      }
      $('dialogo-contacto').close();
      estadoApp.contactoEditando = null;
      await Promise.all([
        cargarResumenContactos(),
        cargarContactos($('input-buscar-contactos').value.trim()),
      ]);
    } catch (err) {
      if (err.tipo === 'auth') return;
      mostrarAviso('aviso-dialogo-contacto', mensajeErrorContacto(err), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  function nombreDesdeContentDisposition(headerVal, respaldo) {
    if (!headerVal) return respaldo;
    const utf8Match = /filename\*=UTF-8''([^;\s]+)/i.exec(headerVal);
    if (utf8Match && utf8Match[1]) {
      try {
        return decodeURIComponent(utf8Match[1]).replace(/[/\\]/g, '_');
      } catch (_) {}
    }
    const simpleMatch = /filename="?([^";\r\n]+)"?/i.exec(headerVal);
    if (simpleMatch && simpleMatch[1]) {
      return simpleMatch[1].trim().replace(/[/\\]/g, '_');
    }
    return respaldo;
  }

  async function exportarContactos(formato) {
    const menu = $('menu-exportar-contactos');
    if (menu) menu.open = false;

    const fmt = formato === 'csv' ? 'csv' : 'vcf';
    mostrarAviso('aviso-contactos', '');

    let resp;
    try {
      resp = await window.fetch('/api/contactos/exportar?formato=' + encodeURIComponent(fmt), {
        headers: { Authorization: 'Bearer ' + estadoApp.token },
      });
    } catch (_) {
      mostrarBannerRed(true, 'Sin conexión con el servicio local de BtoChasqui.');
      return;
    }

    mostrarBannerRed(false);

    if (resp.status === 401) {
      estadoApp.token = '';
      try {
        window.sessionStorage.removeItem(CLAVE_TOKEN);
      } catch (_) {}
      mostrarPantallaAcceso('La sesión de acceso no es válida o expiró.');
      return;
    }

    if (!resp.ok) {
      let detalle = `Error HTTP ${resp.status}`;
      try {
        const ct = resp.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const datos = await resp.json();
          if (datos && (datos.mensaje || datos.error)) detalle = datos.mensaje || datos.error;
        } else {
          const txt = await resp.text();
          if (txt) detalle = txt;
        }
      } catch (_) {}
      mostrarAviso('aviso-contactos', 'No se pudo exportar la libreta: ' + visibleTexto(detalle), 'error');
      return;
    }

    const blob = await resp.blob();
    const nombreDefecto = fmt === 'csv' ? 'contactos-btochasqui.csv' : 'contactos-btochasqui.vcf';
    const nombreArchivo = nombreDesdeContentDisposition(resp.headers.get('content-disposition'), nombreDefecto);
    const url = URL.createObjectURL(blob);
    const enlace = el('a', {
      href: url,
      download: nombreArchivo,
      class: 'sr-only',
    });
    document.body.appendChild(enlace);
    enlace.click();
    enlace.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    mostrarToast(fmt === 'csv' ? 'Contactos exportados en CSV.' : 'Contactos exportados en vCard.');
  }

  function formatearResumenImportacion(res) {
    if (!res) return 'Importación completada.';
    if (typeof res === 'string') return res;
    if (typeof res.mensaje === 'string' && res.mensaje) return res.mensaje;
    const partes = [];
    const campos = [
      ['agregados', 'agregados'],
      ['nuevos', 'nuevos'],
      ['actualizados', 'actualizados'],
      ['sinCambios', 'sin cambios'],
      ['omitidos', 'omitidos'],
      ['total', 'total en libreta'],
    ];
    for (const [k, etq] of campos) {
      if (res[k] !== undefined && res[k] !== null) {
        partes.push(`${fmtNumero.format(Number(res[k]) || 0)} ${etq}`);
      }
    }
    return partes.length ? 'Importación completada: ' + partes.join(', ') + '.' : 'Importación completada.';
  }

  async function ejecutarImportacionContactos(cuerpo) {
    const caja = $('resultado-importacion');
    caja.className = 'aviso aviso-info';
    caja.textContent = 'Importando contactos…';
    caja.hidden = false;

    try {
      const res = await api('/api/contactos/importar', { method: 'POST', body: cuerpo });
      caja.className = 'aviso aviso-sano';
      caja.textContent = formatearResumenImportacion(res);
      await Promise.all([
        cargarResumenContactos(),
        cargarContactos($('input-buscar-contactos').value.trim()),
      ]);
    } catch (err) {
      if (err.tipo === 'auth') return;
      caja.className = 'aviso ' + (err.tipo === 'no_disponible' ? 'aviso-info' : 'aviso-error');
      caja.textContent = 'No se pudo importar: ' + err.message;
    }
  }

  function manejarArchivoContactos(ev) {
    const input = ev.target;
    const archivo = input.files && input.files[0];
    if (!archivo) return;

    const nombre = (archivo.name || '').toLowerCase();
    const formato = nombre.endsWith('.csv') ? 'csv' : 'vcf';

    const lector = new window.FileReader();
    lector.onload = () => {
      const contenido = typeof lector.result === 'string' ? lector.result : '';
      input.value = '';
      if (!contenido.trim()) {
        mostrarAviso('resultado-importacion', 'El archivo seleccionado está vacío.', 'alerta');
        return;
      }
      ejecutarImportacionContactos({ formato, contenido });
    };
    lector.onerror = () => {
      input.value = '';
      mostrarAviso('resultado-importacion', 'No se pudo leer el archivo seleccionado.', 'error');
    };
    lector.readAsText(archivo, 'utf-8');
  }

  /* ------------------------------------------------------------------ *
   * 6. Ajustes
   * ------------------------------------------------------------------ */

  function nombreMotorTranscripcion(id) {
    if (id === 'whisper') return 'Whisper';
    if (id === 'apple') return 'Apple';
    if (id === 'comando') return 'Comando personalizado';
    return visibleTexto(id || 'Motor');
  }

  function nombreModeloTranscripcion(clave) {
    const nombres = {
      'large-v3-turbo-q5_0': 'Large v3 Turbo Q5_0',
      'large-v3-turbo': 'Large v3 Turbo',
      small: 'Small',
      base: 'Base',
    };
    return nombres[clave] || visibleTexto(clave || 'Modelo');
  }

  function normalizarOrdenMotores(valor) {
    if (!Array.isArray(valor)) return [];
    const vistos = new Set();
    const orden = [];
    for (const item of valor) {
      const id = typeof item === 'string' ? item.trim() : '';
      if (!id || vistos.has(id)) continue;
      vistos.add(id);
      orden.push(id);
    }
    return orden;
  }

  function formatearTiempoRestante(segundos) {
    const total = Math.max(0, Math.ceil(Number(segundos) || 0));
    if (total < 60) return `${total} s restantes`;
    const minutos = Math.ceil(total / 60);
    if (minutos < 60) return `${minutos} min restantes`;
    const horas = Math.floor(minutos / 60);
    const resto = minutos % 60;
    return resto ? `${horas} h ${resto} min restantes` : `${horas} h restantes`;
  }

  function renderizarMotoresTranscripcion() {
    const lista = $('cfg-trans-motores');
    const estado = estadoApp.transcripcionEstado;
    const motores = estado && Array.isArray(estado.motores) ? estado.motores : [];
    const porId = new Map(motores.map((motor) => [String(motor.id || ''), motor]));
    lista.replaceChildren();

    if (!estadoApp.transcripcionOrden.length) {
      lista.appendChild(el('p', { class: 'texto-tenue', text: 'No hay motores configurados.' }));
      return;
    }

    estadoApp.transcripcionOrden.forEach((id, indice) => {
      const motor = porId.get(id);
      const disponible = Boolean(motor && motor.disponible);
      const estadoTexto = !motor
        ? 'Comprobando disponibilidad…'
        : (disponible ? 'Disponible ✓' : visibleTexto(motor.motivo || 'No disponible'));
      const info = el('div', { class: 'trans-motor-info' },
        el('strong', { class: 'trans-motor-nombre', text: nombreMotorTranscripcion(id) }),
        el('span', {
          class: 'trans-motor-estado' + (disponible ? ' trans-motor-disponible' : ' trans-motor-no-disponible'),
          text: estadoTexto,
        })
      );
      const acciones = el('div', { class: 'trans-motor-acciones' },
        el('button', {
          type: 'button',
          class: 'btn btn-peq btn-secundario trans-motor-mover',
          disabled: indice === 0,
          'aria-label': 'Subir ' + nombreMotorTranscripcion(id),
          title: 'Subir',
          onClick: () => moverMotorTranscripcion(indice, -1),
          text: '↑',
        }),
        el('button', {
          type: 'button',
          class: 'btn btn-peq btn-secundario trans-motor-mover',
          disabled: indice === estadoApp.transcripcionOrden.length - 1,
          'aria-label': 'Bajar ' + nombreMotorTranscripcion(id),
          title: 'Bajar',
          onClick: () => moverMotorTranscripcion(indice, 1),
          text: '↓',
        })
      );
      lista.appendChild(el('div', { class: 'trans-motor-fila', role: 'listitem' }, info, acciones));
    });
  }

  function moverMotorTranscripcion(indice, desplazamiento) {
    const destino = indice + desplazamiento;
    if (indice < 0 || destino < 0 || destino >= estadoApp.transcripcionOrden.length) return;
    const orden = estadoApp.transcripcionOrden.slice();
    [orden[indice], orden[destino]] = [orden[destino], orden[indice]];
    estadoApp.transcripcionOrden = orden;
    renderizarMotoresTranscripcion();
  }

  async function ejecutarAccionModeloTranscripcion(modelo, accion, boton) {
    const clave = String(modelo && modelo.clave || '');
    if (!clave) return;

    if (accion === 'usar') {
      $('cfg-trans-modelo').value = clave;
      renderizarModelosTranscripcion();
      mostrarToast('Modelo seleccionado. Guarda los ajustes para aplicarlo.');
      return;
    }

    if (accion === 'quitar') {
      const nombre = nombreModeloTranscripcion(clave);
      const tamano = formatearBytes(modelo.tamano);
      const confirmado = window.confirm(`¿Quitar el modelo ${nombre} (${tamano})? Podrás descargarlo de nuevo cuando lo necesites.`);
      if (!confirmado) return;
    }

    if (boton) boton.disabled = true;
    mostrarAviso('cfg-trans-estado', 'Actualizando el modelo…', 'info');
    try {
      if (accion === 'quitar') {
        await api('/api/transcripcion/modelos/' + encodeURIComponent(clave), { method: 'DELETE' });
        mostrarToast('Modelo quitado.');
      } else {
        await api('/api/transcripcion/modelos/' + encodeURIComponent(clave) + '/' + accion, { method: 'POST' });
        mostrarToast(accion === 'pausar' ? 'Descarga pausada.' : 'Descarga iniciada.');
      }
      await cargarEstadoTranscripcion(true);
    } catch (err) {
      if (err.tipo === 'auth') return;
      mostrarAviso('cfg-trans-estado', 'No se pudo actualizar el modelo: ' + visibleTexto(err.message), 'error');
    } finally {
      if (boton && boton.isConnected) boton.disabled = false;
    }
  }

  function renderizarModelosTranscripcion() {
    const lista = $('cfg-trans-modelos');
    const estado = estadoApp.transcripcionEstado;
    const modelos = estado && Array.isArray(estado.modelos) ? estado.modelos : [];
    const seleccionado = $('cfg-trans-modelo').value;
    lista.replaceChildren();

    if (!estado) {
      lista.appendChild(el('p', { class: 'texto-tenue', text: 'Cargando modelos…' }));
      return;
    }
    if (!modelos.length) {
      lista.appendChild(el('p', { class: 'texto-tenue', text: 'No hay modelos disponibles en el catálogo.' }));
      return;
    }

    for (const modelo of modelos) {
      const clave = String(modelo.clave || '');
      const tamano = Math.max(0, Number(modelo.tamano) || 0);
      const parcial = Math.max(0, Number(modelo.parcial) || 0);
      const bytes = Math.max(0, Number(modelo.bytes) || 0);
      const descargados = tamano ? Math.min(tamano, Math.max(parcial, bytes)) : Math.max(parcial, bytes);
      const velocidad = Math.max(0, Number(modelo.velocidad) || 0);
      const porcentaje = tamano ? Math.min(100, descargados * 100 / tamano) : 0;
      const descargando = Boolean(modelo.descargando);
      const descargado = Boolean(modelo.descargado);
      const esSeleccionado = clave === seleccionado;
      const titulo = el('div', { class: 'trans-modelo-titulo' },
        el('strong', { text: nombreModeloTranscripcion(clave) })
      );
      if (clave === 'large-v3-turbo-q5_0') {
        titulo.appendChild(el('span', { class: 'trans-recomendado', text: 'Recomendado' }));
      }
      if (esSeleccionado) {
        titulo.appendChild(el('span', { class: 'trans-en-uso', text: 'Seleccionado' }));
      }

      const cabecera = el('div', { class: 'trans-modelo-cabecera' },
        titulo,
        el('span', { class: 'trans-modelo-tamano', text: formatearBytes(tamano) })
      );
      const tarjeta = el('article', {
        class: 'trans-modelo-tarjeta' + (esSeleccionado ? ' trans-modelo-seleccionado' : ''),
      }, cabecera);

      if (descargando || (!descargado && parcial > 0)) {
        const porcentajeTexto = `${Math.round(porcentaje)} %`;
        tarjeta.appendChild(el('progress', {
          class: 'trans-progreso',
          max: '100',
          value: String(porcentaje),
          'aria-label': 'Descarga de ' + nombreModeloTranscripcion(clave),
          'aria-valuetext': porcentajeTexto,
        }));
        const detalle = [porcentajeTexto, `${formatearBytes(descargados)} de ${formatearBytes(tamano)}`];
        if (descargando && velocidad > 0) {
          detalle.push(formatearBytes(velocidad) + '/s');
          detalle.push(formatearTiempoRestante((tamano - descargados) / velocidad));
        } else if (!descargando) {
          detalle.unshift('Pausada');
        }
        tarjeta.appendChild(el('p', { class: 'trans-progreso-info', text: detalle.join(' · ') }));
      } else if (descargado) {
        tarjeta.appendChild(el('p', { class: 'trans-modelo-meta', text: 'Descargado y listo para usar.' }));
      } else {
        tarjeta.appendChild(el('p', { class: 'trans-modelo-meta', text: 'No descargado.' }));
      }

      if (modelo.error) {
        tarjeta.appendChild(el('p', {
          class: 'trans-modelo-error',
          text: visibleTexto(modelo.error),
        }));
      }

      const acciones = el('div', { class: 'trans-modelo-acciones' });
      if (descargando) {
        const boton = el('button', {
          type: 'button',
          class: 'btn btn-peq btn-secundario',
          text: 'Pausar',
        });
        boton.addEventListener('click', () => ejecutarAccionModeloTranscripcion(modelo, 'pausar', boton));
        acciones.appendChild(boton);
      } else if (descargado) {
        if (esSeleccionado) {
          acciones.appendChild(el('button', {
            type: 'button',
            class: 'btn btn-peq btn-secundario',
            disabled: true,
            text: 'En uso',
          }));
        } else {
          const usar = el('button', {
            type: 'button',
            class: 'btn btn-peq btn-secundario',
            text: 'Usar este',
          });
          usar.addEventListener('click', () => ejecutarAccionModeloTranscripcion(modelo, 'usar', usar));
          acciones.appendChild(usar);
        }
        const quitar = el('button', {
          type: 'button',
          class: 'btn btn-peq btn-peligro',
          text: 'Quitar',
        });
        quitar.addEventListener('click', () => ejecutarAccionModeloTranscripcion(modelo, 'quitar', quitar));
        acciones.appendChild(quitar);
      } else {
        const descargar = el('button', {
          type: 'button',
          class: 'btn btn-peq btn-primario',
          text: parcial > 0 ? 'Reanudar' : 'Descargar',
        });
        descargar.addEventListener('click', () => ejecutarAccionModeloTranscripcion(modelo, 'descargar', descargar));
        acciones.appendChild(descargar);
      }
      tarjeta.appendChild(acciones);
      lista.appendChild(tarjeta);
    }
  }

  function programarRefrescoTranscripcion() {
    if (estadoApp.timerTranscripcion) {
      window.clearTimeout(estadoApp.timerTranscripcion);
      estadoApp.timerTranscripcion = null;
    }
    const modelos = estadoApp.transcripcionEstado && estadoApp.transcripcionEstado.modelos;
    const descargando = Array.isArray(modelos) && modelos.some((modelo) => modelo && modelo.descargando);
    if (estadoApp.vista !== 'ajustes' || !descargando) return;
    estadoApp.timerTranscripcion = window.setTimeout(() => {
      estadoApp.timerTranscripcion = null;
      cargarEstadoTranscripcion(true);
    }, 1000);
  }

  async function cargarEstadoTranscripcion(mostrarError) {
    try {
      const estado = await api('/api/transcripcion/estado');
      if (!estado || typeof estado !== 'object') throw new Error('Estado de transcripción no válido');
      estadoApp.transcripcionEstado = estado;

      if (!estadoApp.transcripcionOrden.length) {
        estadoApp.transcripcionOrden = normalizarOrdenMotores(estado.orden);
      }
      if (!estadoApp.configActual) {
        $('cfg-trans-activa').checked = Boolean(estado.activa);
        $('cfg-trans-idioma').value = ['es', 'en', 'pt', 'auto'].includes(estado.idioma) ? estado.idioma : 'es';
        $('cfg-trans-modelo').value = typeof estado.modelo === 'string' && estado.modelo
          ? estado.modelo
          : 'large-v3-turbo-q5_0';
      }

      renderizarMotoresTranscripcion();
      renderizarModelosTranscripcion();
      if (mostrarError) mostrarAviso('cfg-trans-estado', '');
      programarRefrescoTranscripcion();
      return estado;
    } catch (err) {
      if (err.tipo === 'auth') return null;
      if (mostrarError) {
        mostrarAviso('cfg-trans-estado', 'No se pudo cargar el estado de transcripción: ' + visibleTexto(err.message), 'error');
      }
      programarRefrescoTranscripcion();
      return null;
    }
  }

  function actualizarCampoVersionWa() {
    const fija = $('cfg-version-wa-modo').value === 'fija';
    const campo = $('cfg-version-wa-fija');
    campo.disabled = !fija;
    campo.required = fija;
    if (!fija) campo.setCustomValidity('');
  }

  function validarVersionWaFija() {
    const campo = $('cfg-version-wa-fija');
    if ($('cfg-version-wa-modo').value !== 'fija') {
      campo.setCustomValidity('');
      return true;
    }
    const valida = RE_VERSION_WA.test(campo.value.trim());
    campo.setCustomValidity(valida ? '' : 'Escribe una versión con formato a.b.c, usando solo números.');
    return valida;
  }

  function urlNovedadSegura(valor) {
    if (typeof valor !== 'string' || !valor.startsWith(PREFIJO_RELEASE)) return null;
    try {
      const url = new URL(valor);
      if (url.protocol !== 'https:' || url.hostname !== 'github.com' ||
          !url.pathname.startsWith('/btoaldas/BtoChasqui/')) return null;
      return url.href;
    } catch (_) {
      return null;
    }
  }

  function ocultarNovedades() {
    const caja = $('aviso-novedades');
    caja.hidden = true;
    caja.replaceChildren();
  }

  async function cargarNovedades() {
    ocultarNovedades();
    if (estadoApp.soportaNovedades === false || !$('cfg-avisar-novedades').checked) return;
    try {
      const novedades = await api('/api/novedades');
      estadoApp.soportaNovedades = true;
      if (!novedades || novedades.avisar === false || !novedades.hayNueva) return;
      const href = urlNovedadSegura(novedades.url);
      if (!href) return;
      const actual = novedades.actual ? visibleTexto(novedades.actual) : '';
      const ultima = novedades.ultima ? visibleTexto(novedades.ultima) : '';
      const caja = $('aviso-novedades');
      const texto = ultima
        ? `Hay una versión nueva de BtoChasqui (${ultima})${actual ? `; tienes la ${actual}` : ''}. `
        : 'Hay una versión nueva de BtoChasqui. ';
      caja.replaceChildren(
        document.createTextNode(texto),
        el('a', {
          class: 'burbuja-enlace',
          href,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: 'Ver la versión en GitHub',
        })
      );
      caja.hidden = false;
    } catch (err) {
      if (err.tipo === 'auth') return;
      if (err.status === 404) estadoApp.soportaNovedades = false;
    }
  }

  function actualizarAlertaAutomatica() {
    const seleccionada = document.querySelector('input[name="aprobacion"]:checked');
    const esAuto = seleccionada && seleccionada.value === 'automatica';
    $('alerta-automatica').hidden = !esAuto;
  }

  function rellenarFormularioConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    estadoApp.configActual = cfg;

    const aprob = cfg.aprobacion === 'automatica' ? 'automatica' : 'manual';
    const radio = document.querySelector(`input[name="aprobacion"][value="${aprob}"]`);
    if (radio) radio.checked = true;
    actualizarAlertaAutomatica();

    $('cfg-pais').value = typeof cfg.pais === 'string' ? cfg.pais : '';
    $('cfg-pausa').value = Number.isFinite(Number(cfg.pausaEnvioMs)) ? String(cfg.pausaEnvioMs) : '1600';
    const chatCfg = cfg.chat && typeof cfg.chat === 'object' ? cfg.chat : {};
    $('cfg-chat-envio-directo').checked = chatCfg.envioDirecto !== false;
    $('cfg-media').checked = cfg.descargarMedia !== false;
    const gruposCfg = cfg.grupos && typeof cfg.grupos === 'object' ? cfg.grupos : {};
    $('cfg-grupos-permitir-envio').checked = Boolean(gruposCfg.permitirEnvio);

    const whatsapp = cfg.whatsapp && typeof cfg.whatsapp === 'object' ? cfg.whatsapp : {};
    const versionWa = typeof whatsapp.versionWa === 'string' ? whatsapp.versionWa : 'auto';
    const versionFija = versionWa !== 'auto' && RE_VERSION_WA.test(versionWa);
    $('cfg-version-wa-modo').value = versionFija ? 'fija' : 'auto';
    $('cfg-version-wa-fija').value = versionFija ? versionWa : '';
    $('cfg-actualizar-baileys').value = whatsapp.actualizarBaileys === 'nunca' ? 'nunca' : 'preguntar';
    const actualizaciones = cfg.actualizaciones && typeof cfg.actualizaciones === 'object' ? cfg.actualizaciones : {};
    $('cfg-avisar-novedades').checked = actualizaciones.avisar === true;
    actualizarCampoVersionWa();
    validarVersionWaFija();
    actualizarVisibilidadConexionConfig();

    const trans = cfg.transcripcion && typeof cfg.transcripcion === 'object' ? cfg.transcripcion : {};
    $('cfg-trans-activa').checked = Boolean(trans.activa);
    // Un idioma válido que no está en la lista (p. ej. «fr», puesto a mano) se añade y se conserva.
    const selIdioma = $('cfg-trans-idioma');
    const idioma = typeof trans.idioma === 'string' && trans.idioma ? trans.idioma : 'es';
    if (![...selIdioma.options].some(o => o.value === idioma)) {
      selIdioma.appendChild(el('option', { value: idioma, text: idioma }));
    }
    selIdioma.value = idioma;
    $('cfg-trans-modelo').value = typeof trans.modelo === 'string' && trans.modelo
      ? trans.modelo
      : 'large-v3-turbo-q5_0';
    $('cfg-trans-comando').value = typeof trans.comando === 'string' ? trans.comando : '';
    const ordenConfig = normalizarOrdenMotores(trans.orden);
    const ordenEstado = normalizarOrdenMotores(estadoApp.transcripcionEstado && estadoApp.transcripcionEstado.orden);
    estadoApp.transcripcionOrden = ordenConfig.length ? ordenConfig : ordenEstado;
    renderizarMotoresTranscripcion();
    renderizarModelosTranscripcion();

    $('cfg-puerto-info').textContent = cfg.puerto ? `Puerto local: 127.0.0.1:${cfg.puerto}` : '';
    if (!estadoApp.asistenteConfigEditada) {
      rellenarConfigAsistente(cfg);
    }
  }

  async function cargarConfig() {
    try {
      const cfg = await api('/api/config');
      mostrarAviso('aviso-ajustes', '');
      rellenarFormularioConfig(cfg);
    } catch (err) {
      if (err.tipo === 'auth') return;
      if (err.tipo === 'no_disponible') {
        mostrarAviso('aviso-ajustes', err.message, 'info');
      } else if (err.tipo !== 'red') {
        mostrarAviso('aviso-ajustes', 'No se pudo cargar la configuración: ' + err.message, 'error');
      }
    }
  }

  async function guardarConfig(ev) {
    ev.preventDefault();
    if (!validarVersionWaFija()) {
      $('cfg-version-wa-fija').reportValidity();
      return;
    }
    const btn = $('btn-guardar-ajustes');
    btn.disabled = true;

    const aprobEl = document.querySelector('input[name="aprobacion"]:checked');
    const pausaNum = Number($('cfg-pausa').value);
    const cambios = {
      aprobacion: aprobEl && aprobEl.value === 'automatica' ? 'automatica' : 'manual',
      pais: $('cfg-pais').value.trim(),
      pausaEnvioMs: Number.isFinite(pausaNum) && pausaNum >= 0 ? Math.round(pausaNum) : 1600,
      descargarMedia: $('cfg-media').checked,
      chat: {
        envioDirecto: $('cfg-chat-envio-directo').checked,
      },
      grupos: {
        permitirEnvio: $('cfg-grupos-permitir-envio').checked,
      },
      transcripcion: {
        activa: $('cfg-trans-activa').checked,
        orden: estadoApp.transcripcionOrden.slice(),
        idioma: $('cfg-trans-idioma').value,
        modelo: $('cfg-trans-modelo').value,
        comando: $('cfg-trans-comando').value.trim(),
      },
    };
    if (estadoApp.soportaBaileys === true) {
      cambios.whatsapp = {
        versionWa: $('cfg-version-wa-modo').value === 'fija' ? $('cfg-version-wa-fija').value.trim() : 'auto',
        actualizarBaileys: $('cfg-actualizar-baileys').value === 'nunca' ? 'nunca' : 'preguntar',
      };
      cambios.actualizaciones = {
        avisar: $('cfg-avisar-novedades').checked,
      };
    }

    try {
      const guardado = await api('/api/config', { method: 'PUT', body: cambios });
      mostrarAviso('aviso-ajustes', 'Ajustes guardados correctamente.', 'sano');
      estadoApp.firmaListaChats = '';
      if (guardado && typeof guardado === 'object') {
        rellenarFormularioConfig(guardado);
      }
      if (estadoApp.transcripcionEstado) {
        estadoApp.transcripcionEstado = {
          ...estadoApp.transcripcionEstado,
          ...cambios.transcripcion,
        };
      }
      await cargarEstadoTranscripcion(true);
      await cargarNovedades();
      mostrarToast('Ajustes guardados.');
    } catch (err) {
      if (err.tipo === 'auth') return;
      mostrarAviso('aviso-ajustes', 'No se pudieron guardar los ajustes: ' + visibleTexto(err.message), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  /* ------------------------------------------------------------------ *
   * 7. Conectar con tu IA (copiar comandos)
   * ------------------------------------------------------------------ */

  async function copiarComando(texto) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(texto);
        mostrarToast('Comando copiado al portapapeles.');
        return;
      }
    } catch (_) {
      // Fallback debajo
    }
    mostrarToast('Selecciona y copia el comando: ' + texto);
  }

  /* ------------------------------------------------------------------ *
   * 8. Asistente por mención
   * ------------------------------------------------------------------ */

  const RE_NOMBRE_ASISTENTE = /^[\p{L}\p{N}]{3,20}$/u;
  const RE_MODELO_ASISTENTE = /^(?!-)[A-Za-z0-9._:/-]{0,80}$/;
  const RE_NUMERO_LISTA_ASISTENTE = /^[1-9]\d{5,14}$/;

  const ETIQUETAS_ESTADO_ASISTENTE = {
    en_cola: { texto: 'En cola', clase: 'etiqueta etiqueta-alerta' },
    analizando: { texto: 'Analizando…', clase: 'etiqueta etiqueta-info' },
    lista: { texto: 'Lista', clase: 'etiqueta etiqueta-sano' },
    detenida: { texto: 'Detenida', clase: 'etiqueta' },
    error: { texto: 'Con error', clase: 'etiqueta etiqueta-error' },
    cerrada: { texto: 'Cerrada', clase: 'etiqueta' },
  };

  const NOMBRES_IA_CONOCIDOS = {
    'claude-code': 'Claude Code',
    codex: 'Codex',
    hermes: 'Hermes',
    deepseek: 'DeepSeek por OpenCode',
    antigravity: 'Antigravity',
  };

  function estadoLegibleAsistente(estado) {
    return ETIQUETAS_ESTADO_ASISTENTE[estado] || {
      texto: visibleTexto(estado || 'Desconocido'),
      clase: 'etiqueta',
    };
  }

  function nombreIaLegible(id) {
    const disponibles = estadoApp.asistenteEstado && Array.isArray(estadoApp.asistenteEstado.disponibles)
      ? estadoApp.asistenteEstado.disponibles
      : [];
    const hallada = disponibles.find((d) => d && d.id === id);
    if (hallada && hallada.nombre) return visibleTexto(hallada.nombre);
    if (NOMBRES_IA_CONOCIDOS[id]) return NOMBRES_IA_CONOCIDOS[id];
    return visibleTexto(id || 'IA');
  }

  function errorAsistenteLegible(raw) {
    const codigo = codigoErrorApi(raw) || visibleTexto(String(raw || ''));
    const mapa = {
      ia_no_disponible: 'La herramienta de IA elegida no está disponible en este equipo.',
      ia_sin_sesion: 'La IA no tiene la sesión iniciada. Ábrela, entra con tu cuenta y vuelve a intentarlo.',
      ia_version_no_probada: 'La versión instalada de esta IA no está probada. Consulta la descarga oficial en Ajustes.',
      aislamiento_no_garantizado: 'La IA intentó usar herramientas o leer fuera de la conversación. Se canceló el turno.',
      carpeta_sin_confianza: 'Abre Claude desde el botón de confianza o con "btochasqui asistente activar". En la terminal de asistente/, acepta la confianza una sola vez; sus conversaciones la heredan.',
      solo_lectura_no_garantizado: 'No se pudo verificar el modo de solo lectura de la IA; el turno se canceló por seguridad.',
      guardia_no_disponible: 'No se pudo comprobar la guardia de la sesión visible. El análisis continúa en el panel.',
      turno_plazo_agotado: 'El análisis superó el tiempo máximo de espera (10 minutos).',
      turno_salida_demasiada: 'La respuesta de la IA superó el tamaño máximo permitido.',
      turno_fallido: 'La IA terminó con un error durante el análisis.',
      turno_interrumpido_dos_intentos: 'El análisis no pudo completarse tras dos intentos.',
      turno_cancelado: 'El análisis fue detenido.',
      stream_json_invalido: 'La salida devuelta por la IA no tuvo un formato válido.',
      sesion_visible_fallida: 'No se pudo iniciar o comunicar la sesión visible de la IA.',
      sesion_visible_no_disponible: 'La sesión visible de la IA no estuvo disponible a tiempo.',
      sesion_visible_no_reanudable: 'No se pudo reanudar la sesión visible anterior.',
      conversacion_mas_nueva: 'No se puede retomar esta conversación porque el chat ya tiene otra abierta.',
      sesion_eliminada: 'La sesión de esta conversación se eliminó. Otra mención abre una nueva.',
      sesion_archivada: 'No se pudo desarchivar la sesión en Codex.',
      sesion_ocupada: 'La sesión está en uso en este momento.',
      servicio_no_disponible: 'El servicio local de BtoChasqui no está activo en este momento.',
      servicio_detenido: 'El servicio local de BtoChasqui está detenido.',
      destino_no_resuelto: 'No se pudo resolver el número de destino de este chat para preparar el borrador.',
      app_no_instalada: 'La aplicación de escritorio elegida no está instalada en este equipo.',
      terminal_no_disponible: 'No se encontró una aplicación de terminal compatible para abrir la sesión.',
      vista_no_disponible: 'No se pudo abrir la vista solicitada en este sistema.',
      no_existe: 'La conversación solicitada ya no existe.',
    };
    if (mapa[codigo]) return mapa[codigo];
    const texto = visibleTexto(typeof raw === 'string' ? raw : (raw && raw.message) || codigo);
    if (texto.startsWith('config_invalida:')) {
      const campo = texto.replace(/^config_invalida:\s*/, '');
      return 'Revisa el valor del campo ' + campo + '.';
    }
    return texto || 'Ocurrió un error inesperado en el asistente.';
  }

  function actualizarPreviaNombreAsistente() {
    const crudo = ($('ast-cfg-nombre').value || '').trim();
    const muestra = '@' + (crudo || 'asistente');
    $('ast-nombre-previa').textContent = muestra;
    $('ast-nombre-ayuda').textContent = muestra;
  }

  function obtenerQuienSeleccionadoAsistente() {
    const sel = document.querySelector('input[name="ast-quien"]:checked');
    return sel && ['todos', 'contactos', 'lista'].includes(sel.value) ? sel.value : 'contactos';
  }

  function actualizarVisibilidadListaAsistente() {
    $('ast-bloque-lista').hidden = obtenerQuienSeleccionadoAsistente() !== 'lista';
  }

  function actualizarPreviaAcuseAsistente() {
    const texto = $('ast-cfg-acuse-texto').value || '';
    $('ast-acuse-contador').textContent = `${texto.length} / 500`;
    const activo = $('ast-cfg-acuse-activo').checked;
    const alerta = $('ast-acuse-alerta');
    alerta.hidden = !activo;
    if (activo) {
      $('ast-acuse-previa').textContent = texto.trim()
        ? visibleTexto(texto, true)
        : '(Escribe arriba el texto fijo del acuse; es obligatorio para activarlo)';
    }
  }

  function formatearListaNumerosAsistente(lista) {
    if (!Array.isArray(lista)) return '';
    return lista
      .filter((n) => typeof n === 'string' && n.trim())
      .map((n) => '+' + n.trim().replace(/^\+/, ''))
      .join('\n');
  }

  function parsearListaNumerosAsistente(texto) {
    const bruto = String(texto || '').trim();
    if (!bruto) return { ok: true, numeros: [] };
    const partes = bruto.split(/[\n,;]+/).map((p) => p.trim()).filter(Boolean);
    const vistos = new Set();
    const numeros = [];
    for (const item of partes) {
      const limpio = item.replace(/^\+/, '').replace(/[\s()-]/g, '');
      if (!RE_NUMERO_LISTA_ASISTENTE.test(limpio)) {
        return {
          ok: false,
          error: `Número no válido en la lista (${visibleTexto(item)}). Usa código de país y de 6 a 15 dígitos sin empezar por 0, por ejemplo +593991234567.`,
        };
      }
      if (!vistos.has(limpio)) {
        vistos.add(limpio);
        numeros.push(limpio);
      }
    }
    if (numeros.length > 200) {
      return { ok: false, error: 'La lista admite como máximo 200 números.' };
    }
    return { ok: true, numeros };
  }

  function rellenarConfigAsistente(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    const a = cfg.asistente && typeof cfg.asistente === 'object' ? cfg.asistente : {};

    $('ast-cfg-activo').checked = Boolean(a.activo);
    estadoApp.asistenteActivoConfirmado = Boolean(a.activo);

    $('ast-cfg-nombre').value = typeof a.nombre === 'string' && a.nombre ? a.nombre : 'asistente';
    actualizarPreviaNombreAsistente();

    estadoApp.asistenteIaSeleccionada = typeof a.ia === 'string' && a.ia ? a.ia : 'claude-code';
    $('ast-cfg-modelo').value = typeof a.modelo === 'string' ? a.modelo : '';

    const quien = ['todos', 'contactos', 'lista'].includes(a.quien) ? a.quien : 'contactos';
    const radioQuien = document.querySelector(`input[name="ast-quien"][value="${quien}"]`);
    if (radioQuien) radioQuien.checked = true;
    actualizarVisibilidadListaAsistente();

    $('ast-cfg-lista').value = formatearListaNumerosAsistente(a.lista);
    $('ast-cfg-grupos').checked = Boolean(a.grupos);

    $('ast-cfg-vista').value = ['app', 'terminal', 'panel'].includes(a.vista) ? a.vista : 'app';
    $('ast-cfg-sifalta').value = ['terminal', 'panel'].includes(a.siFalta) ? a.siFalta : 'terminal';
    $('ast-cfg-abrir').value = ['siempre', 'sin_teclear', 'nunca'].includes(a.abrir) ? a.abrir : 'sin_teclear';
    $('ast-cfg-avisar').checked = a.avisar !== false;
    $('ast-cfg-recursos').checked = a.recursos === true;
    $('ast-recursos-alerta').hidden = a.recursos !== true;

    const acuse = a.acuse && typeof a.acuse === 'object' ? a.acuse : {};
    $('ast-cfg-acuse-activo').checked = Boolean(acuse.activo);
    $('ast-cfg-acuse-texto').value = typeof acuse.texto === 'string' ? acuse.texto : '';
    estadoApp.asistenteAcuseConfirmadoTexto = acuse.activo ? String(acuse.texto || '') : null;
    actualizarPreviaAcuseAsistente();

    $('ast-cfg-tope-conv').value = Number.isInteger(a.conversacionesHora) ? String(a.conversacionesHora) : '12';
    $('ast-cfg-tope-turnos').value = Number.isInteger(a.turnosHora) ? String(a.turnosHora) : '30';

    estadoApp.asistenteConfigCargada = true;
    estadoApp.asistenteConfigEditada = false;
    estadoApp.asistenteFirmaDisponibles = '';
    estadoApp.asistenteFirmaAlertas = '';
    renderizarOpcionesIaAsistente();
    renderizarAlertasInstalacionAsistente();
  }

  async function cargarConfigAsistente() {
    try {
      const cfg = await api('/api/config');
      estadoApp.configActual = cfg;
      rellenarConfigAsistente(cfg);
      mostrarAviso('aviso-config-asistente', '');
    } catch (err) {
      if (err.tipo === 'auth') return;
      if (err.tipo !== 'red') {
        mostrarAviso('aviso-config-asistente', 'No se pudo cargar la configuración del asistente: ' + visibleTexto(err.message), 'error');
      }
    }
  }

  function obtenerCatalogoDisponiblesAsistente() {
    const est = estadoApp.asistenteEstado;
    if (est && Array.isArray(est.disponibles) && est.disponibles.length) {
      return est.disponibles;
    }
    return null;
  }

  function renderizarOpcionesIaAsistente() {
    const cont = $('ast-ia-lista');
    const disponibles = obtenerCatalogoDisponiblesAsistente();
    if (!disponibles) {
      if (!cont.children.length) {
        cont.replaceChildren(el('p', { class: 'texto-tenue', text: 'Comprobando herramientas instaladas…' }));
      }
      return;
    }

    const seleccionada = estadoApp.asistenteIaSeleccionada || 'claude-code';
    const firma = disponibles
      .map((d) => `${d.id}|${d.nombre || ''}|${Boolean(d.disponible)}|${d.motivo || ''}|${Boolean(d.app && d.app.instalada)}`)
      .join(';;') + '::' + seleccionada;
    if (firma === estadoApp.asistenteFirmaDisponibles) return;
    estadoApp.asistenteFirmaDisponibles = firma;

    cont.replaceChildren();
    for (const d of disponibles) {
      const id = String(d.id || '');
      const nombre = visibleTexto(d.nombre || NOMBRES_IA_CONOCIDOS[id] || id);
      const habilitada = Boolean(d.disponible);
      const esSeleccionada = id === seleccionada;

      const input = el('input', {
        type: 'radio',
        name: 'ast-ia',
        value: id,
        checked: esSeleccionada,
        disabled: !habilitada,
      });
      input.addEventListener('change', () => {
        if (!input.checked) return;
        estadoApp.asistenteIaSeleccionada = id;
        estadoApp.asistenteConfigEditada = true;
        estadoApp.asistenteFirmaAlertas = '';
        renderizarAlertasInstalacionAsistente();
      });

      const detalle = habilitada
        ? el('span', {
            class: 'asistente-ia-disponible',
            text: ['codex', 'deepseek'].includes(id)
              ? `Instalada${d.version ? ` (${visibleTexto(d.version)})` : ''}. Los turnos se ven en el panel.`
              : d.app && d.app.nombre
              ? (d.app.instalada ? `Disponible (app ${visibleTexto(d.app.nombre)} instalada)` : `CLI disponible (${visibleTexto(d.app.nombre)} de escritorio no instalada)`)
              : 'Disponible',
          })
        : el('span', {
            class: 'asistente-ia-motivo',
            text: visibleTexto(d.motivo || 'No disponible en este equipo'),
          });

      const opcion = el('label', {
        class: 'radio-opcion' + (!habilitada ? ' radio-opcion-deshabilitada' : ''),
      },
        input,
        el('div', {},
          el('strong', { text: nombre }),
          detalle
        )
      );
      const descarga = validarHrefSeguro(d.descarga || '');
      if (descarga) opcion.appendChild(el('a', {
        href: descarga, target: '_blank', rel: 'noopener noreferrer', text: 'Descargar',
      }));
      cont.appendChild(opcion);
    }
  }

  function renderizarAlertasInstalacionAsistente() {
    const cont = $('asistente-alertas-instalacion');
    const disponibles = obtenerCatalogoDisponiblesAsistente();
    if (!disponibles) {
      cont.hidden = true;
      return;
    }

    const iaId = estadoApp.asistenteIaSeleccionada
      || (estadoApp.asistenteEstado && estadoApp.asistenteEstado.ia)
      || 'claude-code';
    const iaObj = disponibles.find((d) => d && d.id === iaId);
    const vistaElegida = $('ast-cfg-vista').value || 'app';

    const faltantes = [];
    if (iaObj && !iaObj.disponible) {
      faltantes.push({
        tipo: 'ia',
        nombre: visibleTexto(iaObj.nombre || iaObj.id),
        instalada: Boolean(iaObj.instalada),
        detalle: visibleTexto(iaObj.motivo || 'La herramienta de línea de comandos no está instalada en este equipo.'),
        descarga: validarHrefSeguro(iaObj.descarga || ''),
      });
    }
    if (vistaElegida === 'app' && iaObj && (!iaObj.app || !iaObj.app.instalada)) {
      const nombreApp = visibleTexto((iaObj.app && iaObj.app.nombre) || iaObj.nombre || iaObj.id);
      const urlApp = validarHrefSeguro((iaObj.app && iaObj.app.descarga) || iaObj.descarga || '');
      faltantes.push({
        tipo: 'app',
        nombre: nombreApp,
        detalle: 'Elegiste abrir las conversaciones en la aplicación de escritorio, pero no se encontró instalada.',
        descarga: urlApp,
      });
    }

    const firma = faltantes.map((f) => `${f.tipo}:${f.nombre}:${f.detalle}:${f.descarga || ''}`).join('||') + '::' + vistaElegida;
    if (firma === estadoApp.asistenteFirmaAlertas) return;
    estadoApp.asistenteFirmaAlertas = firma;

    cont.replaceChildren();
    if (!faltantes.length) {
      cont.hidden = true;
      return;
    }

    for (const item of faltantes) {
      const acciones = el('div', { class: 'acciones-fila' });
      if (item.descarga) {
        acciones.appendChild(el('a', {
          class: 'btn btn-peq btn-primario',
          href: item.descarga,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: 'Instalar',
        }));
      } else {
        acciones.appendChild(el('button', {
          type: 'button',
          class: 'btn btn-peq btn-primario',
          disabled: true,
          title: 'Esta herramienta no tiene descarga directa registrada',
          text: 'Instalar',
        }));
      }

      if (vistaElegida !== 'terminal') {
        acciones.appendChild(el('button', {
          type: 'button',
          class: 'btn btn-peq btn-secundario',
          text: 'Usar la terminal',
          onClick: (ev) => elegirVistaAlternativaAsistente('terminal', ev.currentTarget),
        }));
      } else {
        acciones.appendChild(el('button', {
          type: 'button',
          class: 'btn btn-peq btn-secundario',
          disabled: true,
          text: 'Usar la terminal',
        }));
      }

      if (vistaElegida !== 'panel') {
        acciones.appendChild(el('button', {
          type: 'button',
          class: 'btn btn-peq btn-secundario',
          text: 'Ver en el panel',
          onClick: (ev) => elegirVistaAlternativaAsistente('panel', ev.currentTarget),
        }));
      } else {
        acciones.appendChild(el('button', {
          type: 'button',
          class: 'btn btn-peq btn-secundario',
          disabled: true,
          text: 'Ver en el panel',
        }));
      }

      acciones.appendChild(el('button', {
        type: 'button',
        class: 'btn btn-peq btn-secundario',
        text: 'Comprobar otra vez',
        onClick: (ev) => comprobarInstalacionAsistente(ev.currentTarget),
      }));

      cont.appendChild(el('div', {
        class: 'asistente-alerta-falta',
        role: 'region',
        'aria-label': (item.instalada ? 'Versión no probada de ' : 'No tienes instalado ') + item.nombre,
      },
        el('div', { class: 'asistente-alerta-texto' },
          el('strong', { text: (item.instalada ? 'Versión no probada de ' : 'No tienes instalado ') + item.nombre }),
          el('span', { class: 'texto-secundario', text: item.detalle })
        ),
        acciones
      ));
    }

    cont.hidden = false;
  }

  async function elegirVistaAlternativaAsistente(nuevaVista, boton) {
    if (!['terminal', 'panel'].includes(nuevaVista)) return;
    $('ast-cfg-vista').value = nuevaVista;
    estadoApp.asistenteFirmaAlertas = '';
    renderizarAlertasInstalacionAsistente();

    if (boton) boton.disabled = true;
    try {
      const guardado = await api('/api/config', {
        method: 'PUT',
        body: { asistente: { vista: nuevaVista } },
      });
      if (guardado && typeof guardado === 'object') {
        estadoApp.configActual = guardado;
      }
      mostrarToast(nuevaVista === 'terminal'
        ? 'Se usará la ventana de terminal para las conversaciones.'
        : 'Las conversaciones se verán en este panel.');
      await cargarAsistente(false);
    } catch (err) {
      if (err.tipo === 'auth') return;
      mostrarAviso('aviso-asistente', 'No se pudo guardar el cambio de vista: ' + errorAsistenteLegible(err), 'error');
    } finally {
      if (boton && boton.isConnected) boton.disabled = false;
    }
  }

  async function comprobarInstalacionAsistente(boton) {
    if (boton) boton.disabled = true;
    try {
      estadoApp.asistenteFirmaDisponibles = '';
      estadoApp.asistenteFirmaAlertas = '';
      const est = await cargarAsistente(true);
      if (!est) return;
      const iaId = estadoApp.asistenteIaSeleccionada || est.ia || 'claude-code';
      const iaObj = Array.isArray(est.disponibles) ? est.disponibles.find((d) => d && d.id === iaId) : null;
      const vista = $('ast-cfg-vista').value || 'app';
      const faltaIa = Boolean(iaObj && !iaObj.disponible);
      const faltaApp = Boolean(vista === 'app' && iaObj && (!iaObj.app || !iaObj.app.instalada));
      if (!faltaIa && !faltaApp) {
        mostrarToast('Instalación detectada correctamente.');
      } else if (faltaIa) {
        mostrarToast('Todavía no se detecta ' + visibleTexto(iaObj.nombre || iaId) + ' en este equipo.');
      } else {
        const nombreApp = visibleTexto((iaObj.app && iaObj.app.nombre) || iaObj.nombre || iaId);
        mostrarToast('Todavía no se detecta ' + nombreApp + ' en este equipo.');
      }
    } finally {
      if (boton && boton.isConnected) boton.disabled = false;
    }
  }

  function construirPayloadConfigAsistente() {
    const nombre = ($('ast-cfg-nombre').value || '').trim().normalize('NFC');
    if (!RE_NOMBRE_ASISTENTE.test(nombre)) {
      $('ast-cfg-nombre').focus();
      return { error: 'El nombre debe tener entre 3 y 20 letras o números, sin espacios ni símbolos.' };
    }

    const modelo = ($('ast-cfg-modelo').value || '').trim();
    if (!RE_MODELO_ASISTENTE.test(modelo)) {
      $('ast-cfg-modelo').focus();
      return { error: 'El modelo solo admite letras, números y . _ : / - (máximo 80 caracteres, sin empezar con guion).' };
    }

    const quien = obtenerQuienSeleccionadoAsistente();
    const resLista = parsearListaNumerosAsistente($('ast-cfg-lista').value);
    if (!resLista.ok) {
      if (quien === 'lista') {
        $('ast-cfg-lista').focus();
        return { error: resLista.error };
      }
    }
    const listaGuardada = estadoApp.configActual
      && estadoApp.configActual.asistente
      && Array.isArray(estadoApp.configActual.asistente.lista)
      ? estadoApp.configActual.asistente.lista
      : [];
    const listaFinal = resLista.ok ? resLista.numeros : listaGuardada;

    const acuseActivo = $('ast-cfg-acuse-activo').checked;
    const acuseTexto = $('ast-cfg-acuse-texto').value || '';
    if (acuseTexto.length > 500) {
      $('ast-cfg-acuse-texto').focus();
      return { error: 'El texto del acuse no puede superar los 500 caracteres.' };
    }
    if (acuseActivo && !acuseTexto.trim()) {
      $('ast-cfg-acuse-texto').focus();
      return { error: 'Escribe el texto exacto del acuse antes de activarlo.' };
    }

    const convHora = Number($('ast-cfg-tope-conv').value);
    if (!Number.isInteger(convHora) || convHora < 1 || convHora > 200) {
      $('ast-cfg-tope-conv').focus();
      return { error: 'El tope de conversaciones por hora debe ser un número entero entre 1 y 200.' };
    }

    const turnosHora = Number($('ast-cfg-tope-turnos').value);
    if (!Number.isInteger(turnosHora) || turnosHora < 1 || turnosHora > 200) {
      $('ast-cfg-tope-turnos').focus();
      return { error: 'El tope de turnos por hora debe ser un número entero entre 1 y 200.' };
    }

    const radioIa = document.querySelector('input[name="ast-ia"]:checked');
    const iaFallback = estadoApp.asistenteIaSeleccionada
      || (estadoApp.configActual && estadoApp.configActual.asistente && estadoApp.configActual.asistente.ia)
      || 'claude-code';
    const ia = radioIa && radioIa.value ? radioIa.value : iaFallback;
    if (ia === 'deepseek' && modelo && !/^[A-Za-z0-9][A-Za-z0-9._:-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(modelo)) {
      $('ast-cfg-modelo').focus();
      return { error: 'Para DeepSeek escribe proveedor/modelo, por ejemplo deepseek/deepseek-flash, o déjalo vacío.' };
    }

    const vista = ['app', 'terminal', 'panel'].includes($('ast-cfg-vista').value) ? $('ast-cfg-vista').value : 'app';
    const siFalta = ['terminal', 'panel'].includes($('ast-cfg-sifalta').value) ? $('ast-cfg-sifalta').value : 'terminal';
    const abrir = ['siempre', 'sin_teclear', 'nunca'].includes($('ast-cfg-abrir').value) ? $('ast-cfg-abrir').value : 'sin_teclear';

    return {
      asistente: {
        activo: $('ast-cfg-activo').checked,
        nombre,
        ia,
        modelo,
        quien,
        lista: listaFinal,
        grupos: $('ast-cfg-grupos').checked,
        vista,
        siFalta,
        abrir,
        avisar: $('ast-cfg-avisar').checked,
        recursos: $('ast-cfg-recursos').checked,
        acuse: {
          activo: acuseActivo,
          texto: acuseTexto,
        },
        conversacionesHora: convHora,
        turnosHora,
      },
    };
  }

  function abrirDialogoAcuseAsistente(textoExacto) {
    $('dialogo-acuse-texto-exacto').textContent = visibleTexto(textoExacto, true);
    $('dialogo-acuse-asistente').showModal();
  }

  async function enviarGuardarConfigAsistente(asistentePayload) {
    const btn = $('btn-guardar-asistente');
    btn.disabled = true;
    mostrarAviso('aviso-config-asistente', '');
    try {
      const guardado = await api('/api/config', {
        method: 'PUT',
        body: { asistente: asistentePayload },
      });
      if (guardado && typeof guardado === 'object') {
        estadoApp.configActual = guardado;
        rellenarConfigAsistente(guardado);
      }
      mostrarAviso('aviso-config-asistente', 'Configuración del asistente guardada.', 'sano');
      mostrarToast('Configuración del asistente guardada.');
      await cargarAsistente(false);
    } catch (err) {
      if (err.tipo === 'auth') return;
      mostrarAviso('aviso-config-asistente', 'No se pudo guardar: ' + errorAsistenteLegible(err), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function guardarConfigAsistente(ev) {
    ev.preventDefault();
    const validado = construirPayloadConfigAsistente();
    if (validado.error) {
      mostrarAviso('aviso-config-asistente', validado.error, 'error');
      return;
    }
    const payload = validado.asistente;
    if (payload.activo && !estadoApp.asistenteActivoConfirmado) {
      $('ast-cfg-activo').checked = false;
      $('dialogo-activar-asistente').showModal();
      return;
    }
    if (payload.acuse.activo && payload.acuse.texto !== estadoApp.asistenteAcuseConfirmadoTexto) {
      estadoApp.asistentePendienteGuardarTrasAcuse = true;
      abrirDialogoAcuseAsistente(payload.acuse.texto);
      return;
    }
    await enviarGuardarConfigAsistente(payload);
  }

  async function prepararConfianzaAsistente() {
    const boton = $('btn-asistente-confianza');
    boton.disabled = true;
    try {
      await api('/api/asistente/confianza', { method: 'POST', body: {} });
      mostrarAviso('aviso-asistente', 'Se abrió Claude en asistente/. Acepta la confianza una sola vez; las conversaciones heredan esa confianza.', 'info');
    } catch (err) {
      mostrarAviso('aviso-asistente', 'No se pudo abrir Claude: ' + errorAsistenteLegible(err), 'error');
    } finally {
      boton.disabled = false;
    }
  }

  function renderizarEncabezadoEstadoAsistente() {
    const est = estadoApp.asistenteEstado;
    $('btn-asistente-confianza').hidden = !est || !String(est.aviso || '').includes('confianza');
    const insignia = $('asistente-estado-insignia');
    const topesEl = $('asistente-topes-resumen');
    if (!est) {
      insignia.className = 'etiqueta';
      insignia.textContent = estadoApp.asistenteCargando ? 'Comprobando…' : 'Sin datos';
      topesEl.textContent = '';
      mostrarAviso('aviso-motor-asistente', '');
      return;
    }

    if (est.activo) {
      insignia.className = 'etiqueta etiqueta-sano';
      insignia.textContent = `Activo · @${visibleTexto(est.nombre || 'asistente')}`;
    } else {
      insignia.className = 'etiqueta';
      insignia.textContent = 'Apagado';
    }

    const cfgAst = estadoApp.configActual && estadoApp.configActual.asistente
      ? estadoApp.configActual.asistente
      : {};
    const maxConv = Number.isInteger(cfgAst.conversacionesHora) ? cfgAst.conversacionesHora : 12;
    const maxTurnos = Number.isInteger(cfgAst.turnosHora) ? cfgAst.turnosHora : 30;
    const usoConv = est.topes && Number.isFinite(Number(est.topes.conversaciones)) ? Number(est.topes.conversaciones) : 0;
    const usoTurnos = est.topes && Number.isFinite(Number(est.topes.turnos)) ? Number(est.topes.turnos) : 0;
    topesEl.textContent = `Última hora: ${usoConv}/${maxConv} conversaciones · ${usoTurnos}/${maxTurnos} turnos`;

    if (est.aviso) {
      mostrarAviso('aviso-motor-asistente', visibleTexto(est.aviso), 'alerta');
    } else {
      mostrarAviso('aviso-motor-asistente', '');
    }
  }

  function ordenarConversacionesAsistente(lista) {
    if (!Array.isArray(lista)) return [];
    return lista.slice().sort((a, b) => {
      const ta = parsearFecha(a && (a.ultima || a.creada));
      const tb = parsearFecha(b && (b.ultima || b.creada));
      return (tb ? tb.getTime() : 0) - (ta ? ta.getTime() : 0);
    });
  }

  function actualizarFilaConversacionAsistente(fila, conv) {
    const esActiva = conv.id === estadoApp.asistenteConvId;
    fila.className = 'asistente-conv-fila' + (esActiva ? ' activa' : '');

    const btnSel = fila._btnSel;
    const btnAbrir = fila._btnAbrir;
    const avatar = fila._avatar;
    const nombreEl = fila._nombreEl;
    const grupoTag = fila._grupoTag;
    const horaEl = fila._horaEl;
    const extractoEl = fila._extractoEl;
    const estadoTag = fila._estadoTag;

    const esGrupo = String(conv.chat || '').endsWith('@g.us');
    const nombreVisible = visibleTexto(conv.nombre || formatearCuenta(conv.chat));
    const estInfo = estadoLegibleAsistente(conv.estado);
    const fechaUltima = parsearFecha(conv.ultima || conv.creada);
    const cantMensajes = Number(conv.mensajes) || 0;
    const textoMensajes = cantMensajes === 1 ? '1 mensaje' : `${fmtNumero.format(cantMensajes)} mensajes`;

    if (esActiva) btnSel.setAttribute('aria-current', 'true');
    else btnSel.removeAttribute('aria-current');

    avatar.textContent = inicialesChat(conv.nombre || conv.chat, conv.chat);
    avatar.className = 'chat-avatar' + (esGrupo ? ' chat-avatar-grupo' : '');
    nombreEl.textContent = nombreVisible;
    grupoTag.hidden = !esGrupo;
    horaEl.textContent = fechaUltima ? formatearFechaCortaOHora(fechaUltima) : '';
    extractoEl.textContent = `${textoMensajes} · ${nombreIaLegible(conv.ia)}`;
    estadoTag.className = estInfo.clase;
    estadoTag.textContent = estInfo.texto;
    btnAbrir.setAttribute('aria-label', 'Abrir conversación con ' + nombreVisible);
  }

  function crearFilaConversacionAsistente(conv) {
    const avatar = el('span', { class: 'chat-avatar', 'aria-hidden': 'true' });
    const nombreEl = el('span', { class: 'chat-item-nombre' });
    const grupoTag = el('span', { class: 'chat-etiqueta-mini', text: 'Grupo', hidden: true });
    const horaEl = el('span', { class: 'chat-item-hora' });
    const extractoEl = el('span', { class: 'chat-item-extracto' });
    const estadoTag = el('span', { class: 'etiqueta' });

    const btnSel = el('button', {
      type: 'button',
      class: 'asistente-conv-item',
      onClick: () => seleccionarConversacionAsistente(conv.id, true),
    },
      avatar,
      el('div', { class: 'chat-item-cuerpo' },
        el('div', { class: 'chat-item-linea1' },
          el('div', { class: 'chat-item-nombre-wrap' }, nombreEl, grupoTag),
          horaEl
        ),
        el('div', { class: 'chat-item-linea2' },
          extractoEl,
          estadoTag
        )
      )
    );

    const btnAbrir = el('button', {
      type: 'button',
      class: 'btn btn-peq btn-secundario asistente-conv-abrir',
      text: 'Abrir',
      onClick: (ev) => abrirConversacionAsistente(conv.id, ev.currentTarget),
    });

    const fila = el('div', {
      class: 'asistente-conv-fila',
      role: 'listitem',
      'data-conv-id': conv.id,
    }, btnSel, btnAbrir);

    fila._btnSel = btnSel;
    fila._btnAbrir = btnAbrir;
    fila._avatar = avatar;
    fila._nombreEl = nombreEl;
    fila._grupoTag = grupoTag;
    fila._horaEl = horaEl;
    fila._extractoEl = extractoEl;
    fila._estadoTag = estadoTag;

    actualizarFilaConversacionAsistente(fila, conv);
    return fila;
  }

  function renderizarListaConversacionesAsistente() {
    const layout = $('asistente-layout');
    const estadoCaja = $('asistente-lista-estado');
    const listaCont = $('asistente-lista-conv');
    const est = estadoApp.asistenteEstado;

    if (!est) {
      layout.classList.add('asistente-layout-vacio');
      listaCont.hidden = true;
      estadoCaja.hidden = false;
      estadoCaja.textContent = estadoApp.asistenteError
        ? 'No se pudieron cargar las conversaciones del asistente.'
        : 'Cargando conversaciones…';
      return;
    }

    const conversaciones = ordenarConversacionesAsistente(est.conversaciones);
    if (!conversaciones.length) {
      layout.classList.add('asistente-layout-vacio');
      layout.classList.remove('mostrando-detalle');
      listaCont.hidden = true;
      listaCont.replaceChildren();
      estadoCaja.hidden = false;
      const mencion = '@' + visibleTexto(est.nombre || 'asistente');
      estadoCaja.textContent = est.activo
        ? `Aún no hay conversaciones. Cuando alguien escriba ${mencion} en un chat permitido, aparecerá aquí.`
        : `El asistente está apagado y todavía no hay conversaciones registradas. Actívalo abajo para responder a ${mencion}.`;
      estadoApp.asistenteConvId = '';
      estadoApp.asistenteDetalle = null;
      $('asistente-detalle-activo').hidden = true;
      $('asistente-detalle-vacio').hidden = false;
      return;
    }

    layout.classList.remove('asistente-layout-vacio');
    estadoCaja.hidden = true;
    listaCont.hidden = false;

    if (estadoApp.asistenteConvId && !conversaciones.some((c) => c.id === estadoApp.asistenteConvId)) {
      estadoApp.asistenteConvId = '';
      estadoApp.asistenteDetalle = null;
      $('asistente-detalle-activo').hidden = true;
      $('asistente-detalle-vacio').hidden = false;
      layout.classList.remove('mostrando-detalle');
    }

    const existentes = new Map();
    for (const hijo of [...listaCont.children]) {
      const cid = hijo.getAttribute('data-conv-id');
      if (cid) existentes.set(cid, hijo);
    }

    const vigentes = new Set(conversaciones.map((c) => c.id));
    for (const [cid, nodo] of existentes.entries()) {
      if (!vigentes.has(cid)) {
        nodo.remove();
        existentes.delete(cid);
      }
    }

    conversaciones.forEach((conv, indice) => {
      let fila = existentes.get(conv.id);
      if (!fila) {
        fila = crearFilaConversacionAsistente(conv);
      } else {
        actualizarFilaConversacionAsistente(fila, conv);
      }
      const actualEnIndice = listaCont.children[indice];
      if (actualEnIndice !== fila) {
        listaCont.insertBefore(fila, actualEnIndice || null);
      }
    });
  }

  async function cargarAsistente(mostrarCarga) {
    if (mostrarCarga && !estadoApp.asistenteEstado) {
      estadoApp.asistenteCargando = true;
      renderizarEncabezadoEstadoAsistente();
      renderizarListaConversacionesAsistente();
    }
    try {
      const datos = await api('/api/asistente');
      estadoApp.asistenteCargando = false;
      estadoApp.asistenteError = '';
      estadoApp.asistenteEstado = datos;
      if (mostrarCarga) mostrarAviso('aviso-asistente', '');

      if (!estadoApp.asistenteConfigCargada && datos) {
        estadoApp.asistenteIaSeleccionada = datos.ia || 'claude-code';
      }

      renderizarEncabezadoEstadoAsistente();
      renderizarOpcionesIaAsistente();
      renderizarAlertasInstalacionAsistente();
      renderizarListaConversacionesAsistente();
      return datos;
    } catch (err) {
      estadoApp.asistenteCargando = false;
      if (err.tipo === 'auth') return null;
      estadoApp.asistenteError = errorAsistenteLegible(err);
      renderizarEncabezadoEstadoAsistente();
      renderizarListaConversacionesAsistente();
      if (mostrarCarga && err.tipo !== 'red') {
        mostrarAviso('aviso-asistente', 'No se pudo consultar el asistente: ' + estadoApp.asistenteError, 'error');
      }
      return null;
    }
  }

  function seleccionarConversacionAsistente(id, abrirEnMovil) {
    if (!id) return;
    const cambio = estadoApp.asistenteConvId !== id;
    estadoApp.asistenteConvId = id;
    if (abrirEnMovil) {
      $('asistente-layout').classList.add('mostrando-detalle');
    }
    renderizarListaConversacionesAsistente();
    mostrarAviso('aviso-detalle-asistente', '');
    $('asistente-detalle-vacio').hidden = true;
    $('asistente-detalle-activo').hidden = false;

    const resumen = estadoApp.asistenteEstado && Array.isArray(estadoApp.asistenteEstado.conversaciones)
      ? estadoApp.asistenteEstado.conversaciones.find((c) => c.id === id)
      : null;
    if (resumen && (!estadoApp.asistenteDetalle || estadoApp.asistenteDetalle.id !== id)) {
      actualizarCabeceraDetalleAsistente({ ...resumen, continuar: '', entradas: [] });
    }
    cargarDetalleAsistente(id, cambio);
  }

  function actualizarCabeceraDetalleAsistente(detalle) {
    const esGrupo = String(detalle.chat || '').endsWith('@g.us');
    const nombreVisible = visibleTexto(detalle.nombre || formatearCuenta(detalle.chat));
    const avatar = $('asistente-detalle-avatar');
    avatar.textContent = inicialesChat(detalle.nombre || detalle.chat, detalle.chat);
    avatar.className = 'chat-avatar' + (esGrupo ? ' chat-avatar-grupo' : '');

    $('asistente-detalle-titulo').textContent = nombreVisible;
    const estInfo = estadoLegibleAsistente(detalle.estado);
    const estBadge = $('asistente-detalle-estado');
    estBadge.className = estInfo.clase;
    estBadge.textContent = estInfo.texto;

    const meta = [];
    meta.push(esGrupo ? 'Grupo' : visibleTexto(formatearCuenta(detalle.chat)));
    meta.push(nombreIaLegible(detalle.ia));
    const cant = Number(detalle.mensajes) || 0;
    meta.push(cant === 1 ? '1 mensaje' : `${fmtNumero.format(cant)} mensajes`);
    if (detalle.ultima) meta.push('Última actividad: ' + formatearFechaHora(detalle.ultima));
    $('asistente-detalle-meta').textContent = meta.join(' · ');

    const enCurso = detalle.estado === 'analizando' || detalle.estado === 'en_cola';
    const continuacionManual = ['codex', 'deepseek'].includes(detalle.ia);
    const btnAbrir = $('btn-asistente-abrir');
    btnAbrir.textContent = continuacionManual ? 'Continuar' : 'Abrir';
    btnAbrir.disabled = continuacionManual && (enCurso || !detalle.continuar);
    const btnDetener = $('btn-asistente-detener');
    btnDetener.disabled = !enCurso;
    btnDetener.title = enCurso ? 'Cortar el análisis en curso' : 'No hay un análisis en curso en esta conversación';

    const btnSeg = $('btn-asistente-seguimiento');
    const cerrada = detalle.estado === 'cerrada' || detalle.estado === 'detenida';
    if (cerrada) {
      btnSeg.textContent = 'Retomar';
      btnSeg.className = 'btn btn-peq btn-primario';
    } else {
      btnSeg.textContent = 'Dejar de seguir';
      btnSeg.className = 'btn btn-peq btn-peligro';
    }

    const continuarWrap = $('asistente-continuar-wrap');
    if (detalle.continuar) {
      $('asistente-continuar-cmd').textContent = detalle.continuar;
      continuarWrap.hidden = false;
    } else {
      $('asistente-continuar-cmd').textContent = '';
      continuarWrap.hidden = true;
    }
  }

  function crearNodoEntradaAsistente(convId, entrada, indice) {
    const tipo = String(entrada && entrada.tipo || 'mensaje');
    const tsTexto = formatearFechaHora(entrada && entrada.ts);

    if (tipo === 'analisis') {
      const cabecera = el('div', { class: 'asistente-entrada-cabecera' },
        el('span', { class: 'asistente-entrada-autor', text: 'Análisis · ' + nombreIaLegible(entrada.quien) }),
        el('time', { class: 'burbuja-hora', datetime: entrada.ts || '', text: tsTexto })
      );
      const tarjeta = el('article', { class: 'asistente-entrada-analisis' }, cabecera);

      if (entrada.texto) {
        tarjeta.appendChild(el('div', {
          class: 'asistente-entrada-texto',
          text: visibleTexto(entrada.texto, true),
        }));
      }

      if (typeof entrada.borrador === 'string' && entrada.borrador.trim()) {
        const claveBorrador = `${convId}:${indice}:${entrada.ts || ''}`;
        const idCampo = `ast-borrador-${indice}`;
        const inicial = estadoApp.borradoresAsistente.has(claveBorrador)
          ? estadoApp.borradoresAsistente.get(claveBorrador)
          : entrada.borrador;

        const ta = el('textarea', {
          id: idCampo,
          class: 'campo asistente-borrador-texto',
          rows: '3',
        });
        ta.value = inicial;
        ta.addEventListener('input', () => {
          estadoApp.borradoresAsistente.set(claveBorrador, ta.value);
        });

        const avisoBorrador = el('div', {
          class: 'aviso aviso-sano',
          role: 'status',
          'aria-live': 'polite',
          hidden: !estadoApp.borradoresEnviadosAsistente.has(claveBorrador),
        });
        const poblarAvisoPendiente = () => {
          avisoBorrador.replaceChildren(
            document.createTextNode('Llevado a la Bandeja: queda pendiente de tu aprobación antes de enviarse.'),
            el('button', {
              type: 'button',
              class: 'btn-enlace',
              text: 'Ir a la Bandeja',
              onClick: () => cambiarVista('bandeja'),
            })
          );
          avisoBorrador.hidden = false;
        };
        if (estadoApp.borradoresEnviadosAsistente.has(claveBorrador)) {
          poblarAvisoPendiente();
        }

        const btnLlevar = el('button', {
          type: 'button',
          class: 'btn btn-peq btn-primario',
          text: 'Llevar a la bandeja',
        });
        btnLlevar.addEventListener('click', () => {
          llevarBorradorAsistente(convId, claveBorrador, ta, avisoBorrador, poblarAvisoPendiente, btnLlevar);
        });

        tarjeta.appendChild(el('div', { class: 'asistente-borrador-caja' },
          el('label', { class: 'asistente-borrador-etiqueta', for: idCampo, text: 'Borrador de respuesta (editable)' }),
          ta,
          avisoBorrador,
          el('div', { class: 'asistente-borrador-pie' },
            el('span', { class: 'texto-tenue', text: 'Quedará en la Bandeja pendiente de tu aprobación.' }),
            btnLlevar
          )
        ));
      }

      return tarjeta;
    }

    if (tipo === 'error') {
      return el('article', { class: 'asistente-entrada-error', role: 'alert' },
        el('div', { class: 'asistente-entrada-cabecera' },
          el('span', {
            class: 'asistente-entrada-error-titulo',
            text: 'Error en el análisis · ' + nombreIaLegible(entrada.quien),
          }),
          el('time', { class: 'burbuja-hora', datetime: entrada.ts || '', text: tsTexto })
        ),
        el('p', { class: 'asistente-entrada-texto', text: errorAsistenteLegible(entrada.texto) })
      );
    }

    const esDueno = entrada.esDueño === true;
    const burbuja = el('article', {
      class: 'burbuja' + (esDueno ? ' burbuja-propia' : ''),
    },
      el('span', {
        class: 'burbuja-remitente',
        text: esDueno ? 'Tú' : visibleTexto(entrada.quien || 'Contacto'),
      })
    );

    if (entrada.adjunto) {
      const baseAdj = nombreArchivoMedia(entrada.adjunto) || entrada.adjunto;
      const fotos = Array.isArray(entrada.fotogramas) && entrada.fotogramas.length
        ? ` (${entrada.fotogramas.length} fotogramas)`
        : '';
      burbuja.appendChild(el('span', {
        class: 'asistente-adjunto-etiqueta',
        text: 'Adjunto: ' + visibleTexto(baseAdj) + fotos,
      }));
    }

    if (entrada.texto) {
      const pTexto = el('p', { class: 'burbuja-texto' });
      poblarTextoConEnlaces(pTexto, visibleTexto(entrada.texto, true));
      burbuja.appendChild(pTexto);
    } else if (!entrada.adjunto && !entrada.nota) {
      burbuja.appendChild(el('span', { class: 'burbuja-etiqueta-tipo', text: '[Mensaje sin texto]' }));
    }

    if (entrada.nota) {
      burbuja.appendChild(el('div', {
        class: 'asistente-entrada-nota',
        text: visibleTexto(entrada.nota, true),
      }));
    }

    burbuja.appendChild(el('div', { class: 'burbuja-pie' },
      el('time', { class: 'burbuja-hora', datetime: entrada.ts || '', text: tsTexto })
    ));

    return burbuja;
  }

  function claveEntradaDetalleAsistente(convId, entrada, indice) {
    return [
      convId,
      indice,
      entrada && entrada.tipo || '',
      entrada && entrada.ts || '',
      entrada && entrada.quien || '',
      entrada && entrada.esDueño === true,
      entrada && entrada.texto || '',
      entrada && entrada.borrador || '',
      entrada && entrada.adjunto || '',
      entrada && entrada.nota || '',
    ].join('|');
  }

  function renderizarEntradasDetalleAsistente(detalle, forzarScroll) {
    const cont = $('asistente-detalle-entradas');
    const entradas = Array.isArray(detalle.entradas) ? detalle.entradas : [];
    const cambioConv = cont.getAttribute('data-conv-id') !== detalle.id;

    const estabaAlFinal = forzarScroll || cambioConv || (cont.scrollHeight - cont.scrollTop - cont.clientHeight < 72);
    const scrollPrevio = cont.scrollTop;

    if (cambioConv) {
      cont.replaceChildren();
      cont.setAttribute('data-conv-id', detalle.id);
    }

    if (!entradas.length) {
      if (!cont.querySelector('[data-vacio="1"]')) {
        cont.replaceChildren(el('p', {
          class: 'estado-vacio-linea',
          'data-vacio': '1',
          text: 'Esta conversación aún no tiene entradas registradas.',
        }));
      }
      return;
    }

    const avisoVacio = cont.querySelector('[data-vacio="1"]');
    if (avisoVacio) avisoVacio.remove();

    let huboCambios = false;
    entradas.forEach((entrada, idx) => {
      const clave = claveEntradaDetalleAsistente(detalle.id, entrada, idx);
      const existente = cont.children[idx];
      if (existente && existente.getAttribute('data-clave-entrada') === clave) {
        return;
      }
      const nuevo = crearNodoEntradaAsistente(detalle.id, entrada, idx);
      nuevo.setAttribute('data-clave-entrada', clave);
      if (existente) {
        cont.replaceChild(nuevo, existente);
      } else {
        cont.appendChild(nuevo);
      }
      huboCambios = true;
    });

    while (cont.children.length > entradas.length) {
      cont.lastElementChild.remove();
      huboCambios = true;
    }

    if (huboCambios || forzarScroll) {
      if (estabaAlFinal) {
        cont.scrollTop = cont.scrollHeight;
      } else {
        cont.scrollTop = scrollPrevio;
      }
    }
  }

  async function cargarDetalleAsistente(id, mostrarCarga) {
    if (!id) return;
    const seq = ++estadoApp.asistenteSeqDetalle;
    const cargandoEl = $('asistente-detalle-cargando');
    if (mostrarCarga) {
      cargandoEl.hidden = false;
    }

    try {
      const detalle = await api('/api/asistente/' + encodeURIComponent(id));
      if (seq !== estadoApp.asistenteSeqDetalle || estadoApp.asistenteConvId !== id) return;
      cargandoEl.hidden = true;
      estadoApp.asistenteDetalle = detalle;
      actualizarCabeceraDetalleAsistente(detalle);
      renderizarEntradasDetalleAsistente(detalle, mostrarCarga);
    } catch (err) {
      if (seq !== estadoApp.asistenteSeqDetalle || estadoApp.asistenteConvId !== id) return;
      cargandoEl.hidden = true;
      if (err.tipo === 'auth') return;
      if (mostrarCarga && err.tipo !== 'red') {
        mostrarAviso('aviso-detalle-asistente', 'No se pudo cargar la conversación: ' + errorAsistenteLegible(err), 'error');
      }
    }
  }

  async function abrirConversacionAsistente(id, boton) {
    if (!id) return;
    if (boton) boton.disabled = true;
    try {
      const res = await api('/api/asistente/' + encodeURIComponent(id) + '/abrir', {
        method: 'POST',
        body: {},
      });
      const vistaUsada = res && res.vista ? res.vista : 'panel';
      seleccionarConversacionAsistente(id, vistaUsada === 'panel' || window.innerWidth > 780);
      if (vistaUsada === 'app') {
        mostrarToast('Conversación abierta en la aplicación de escritorio.');
      } else if (vistaUsada === 'terminal') {
        mostrarToast('Conversación abierta en una ventana de terminal.');
      } else {
        $('asistente-layout').classList.add('mostrando-detalle');
        const vistaPreferida = estadoApp.configActual
          && estadoApp.configActual.asistente
          && estadoApp.configActual.asistente.vista;
        if (vistaPreferida && vistaPreferida !== 'panel') {
          mostrarToast('Mostrando en este panel (la otra vista no estuvo disponible para esta sesión).');
        } else {
          mostrarToast('Conversación abierta en el panel.');
        }
      }
      await cargarAsistente(false);
    } catch (err) {
      if (err.tipo === 'auth') return;
      mostrarAviso('aviso-asistente', 'No se pudo abrir la conversación: ' + errorAsistenteLegible(err), 'error');
    } finally {
      if (boton && boton.isConnected) boton.disabled = false;
    }
  }

  async function detenerConversacionAsistente() {
    const id = estadoApp.asistenteConvId;
    if (!id) return;
    const btn = $('btn-asistente-detener');
    btn.disabled = true;
    mostrarAviso('aviso-detalle-asistente', '');
    try {
      await api('/api/asistente/' + encodeURIComponent(id) + '/detener', {
        method: 'POST',
        body: {},
      });
      mostrarToast('Análisis detenido.');
      await Promise.all([
        cargarAsistente(false),
        cargarDetalleAsistente(id, false),
      ]);
    } catch (err) {
      if (err.tipo === 'auth') return;
      mostrarAviso('aviso-detalle-asistente', 'No se pudo detener el análisis: ' + errorAsistenteLegible(err), 'error');
      btn.disabled = false;
    }
  }

  function solicitarSeguimientoConversacionAsistente() {
    const detalle = estadoApp.asistenteDetalle;
    const id = estadoApp.asistenteConvId;
    if (!id) return;
    const estado = detalle && detalle.id === id ? detalle.estado : '';
    if (estado === 'cerrada' || estado === 'detenida') {
      retomarConversacionAsistente(id);
      return;
    }
    estadoApp.asistenteConvPorCerrar = id;
    $('dialogo-cerrar-asistente').showModal();
  }

  async function confirmarCerrarConversacionAsistente() {
    const id = estadoApp.asistenteConvPorCerrar;
    if (!id) return;
    const btn = $('btn-confirmar-cerrar-asistente');
    btn.disabled = true;
    try {
      const res = await api('/api/asistente/' + encodeURIComponent(id) + '/cerrar', {
        method: 'POST',
        body: {},
      });
      $('dialogo-cerrar-asistente').close();
      estadoApp.asistenteConvPorCerrar = null;
      const omitidos = Number(res && res.omitidos) || 0;
      const msg = omitidos > 0
        ? (omitidos === 1
            ? 'Se dejó de seguir el chat. 1 mensaje recién llegado quedó sin analizar.'
            : `Se dejó de seguir el chat. ${fmtNumero.format(omitidos)} mensajes recién llegados quedaron sin analizar.`)
        : 'Se dejó de seguir esta conversación.';
      mostrarAviso('aviso-detalle-asistente', msg, 'info');
      mostrarToast(msg);
      await Promise.all([
        cargarAsistente(false),
        cargarDetalleAsistente(id, false),
      ]);
    } catch (err) {
      if (err.tipo === 'auth') return;
      $('dialogo-cerrar-asistente').close();
      estadoApp.asistenteConvPorCerrar = null;
      mostrarAviso('aviso-detalle-asistente', 'No se pudo cerrar la conversación: ' + errorAsistenteLegible(err), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function retomarConversacionAsistente(id) {
    const btn = $('btn-asistente-seguimiento');
    btn.disabled = true;
    mostrarAviso('aviso-detalle-asistente', '');
    try {
      await api('/api/asistente/' + encodeURIComponent(id) + '/reabrir', {
        method: 'POST',
        body: {},
      });
      mostrarAviso('aviso-detalle-asistente', 'Conversación retomada. Los mensajes que lleguen desde ahora volverán a entrar aquí.', 'sano');
      mostrarToast('Conversación retomada.');
      await Promise.all([
        cargarAsistente(false),
        cargarDetalleAsistente(id, false),
      ]);
    } catch (err) {
      if (err.tipo === 'auth') return;
      mostrarAviso('aviso-detalle-asistente', errorAsistenteLegible(err), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function llevarBorradorAsistente(convId, claveBorrador, textarea, avisoNodo, poblarAvisoPendiente, boton) {
    const texto = (textarea.value || '').trim();
    if (!texto) {
      avisoNodo.className = 'aviso aviso-error';
      avisoNodo.textContent = 'Escribe un mensaje en el borrador antes de llevarlo a la Bandeja.';
      avisoNodo.hidden = false;
      textarea.focus();
      return;
    }
    boton.disabled = true;
    try {
      await api('/api/asistente/' + encodeURIComponent(convId) + '/borrador', {
        method: 'POST',
        body: { texto },
      });
      estadoApp.borradoresEnviadosAsistente.add(claveBorrador);
      avisoNodo.className = 'aviso aviso-sano';
      poblarAvisoPendiente();
      mostrarToast('Borrador guardado en la Bandeja (pendiente de aprobación).');
      cargarBandeja(true);
    } catch (err) {
      if (err.tipo === 'auth') return;
      avisoNodo.className = 'aviso aviso-error';
      avisoNodo.textContent = 'No se pudo llevar el borrador a la Bandeja: ' + errorAsistenteLegible(err);
      avisoNodo.hidden = false;
    } finally {
      if (boton.isConnected) boton.disabled = false;
    }
  }

  /* ------------------------------------------------------------------ *
   * Enlace de eventos y arranque
   * ------------------------------------------------------------------ */

  function enlazarEventos() {
    for (const btn of document.querySelectorAll('.nav-item[data-vista]')) {
      btn.addEventListener('click', () => {
        cambiarVista(btn.getAttribute('data-vista'));
      });
    }

    for (const btn of document.querySelectorAll('[data-ir-vista]')) {
      btn.addEventListener('click', () => {
        cambiarVista(btn.getAttribute('data-ir-vista'));
      });
    }

    $('btn-reintentar-acceso').addEventListener('click', () => {
      iniciar();
    });

    $('btn-reintentar-red').addEventListener('click', () => {
      cargarEstado();
      cambiarVista(estadoApp.vista);
    });

    $('btn-refrescar-estado').addEventListener('click', () => cargarEstado());
    $('btn-buscar-baileys').addEventListener('click', buscarActualizacionBaileys);
    $('btn-buscar-baileys-aviso').addEventListener('click', buscarActualizacionBaileys);
    $('btn-actualizar-baileys').addEventListener('click', actualizarBaileysDesdePanel);
    $('btn-ahora-no-baileys').addEventListener('click', descartarActualizacionBaileys);
    $('btn-revertir-baileys').addEventListener('click', revertirBaileysDesdePanel);
    $('btn-generar-qr').addEventListener('click', () => solicitarNuevoQr());
    $('btn-desconectar').addEventListener('click', () => pausarConexion());
    $('btn-conectar').addEventListener('click', () => reanudarConexion());
    $('btn-desvincular').addEventListener('click', () => abrirDialogoDesvincular());
    $('btn-cancelar-desvincular').addEventListener('click', () => $('dialogo-desvincular').close());
    $('dialogo-desvincular').addEventListener('click', (ev) => {
      if (ev.target === $('dialogo-desvincular')) $('dialogo-desvincular').close();
    });
    $('input-confirmar-desvincular').addEventListener('input', (ev) => {
      $('btn-confirmar-desvincular').disabled = (ev.target.value || '').trim() !== 'DESVINCULAR';
    });
    $('form-desvincular').addEventListener('submit', confirmarDesvincular);

    $('btn-ir-ajustes-grupos').addEventListener('click', () => {
      cambiarVista('ajustes');
      const chk = $('cfg-grupos-permitir-envio');
      if (chk) chk.focus();
    });

    $('btn-refrescar-resumen').addEventListener('click', () => cargarResumen());

    $('btn-nuevo-chat').addEventListener('click', () => abrirDialogoNuevoChat());
    $('btn-cerrar-nuevo-chat').addEventListener('click', () => $('dialogo-nuevo-chat').close());
    $('dialogo-nuevo-chat').addEventListener('click', (ev) => {
      if (ev.target === $('dialogo-nuevo-chat')) $('dialogo-nuevo-chat').close();
    });
    $('input-nuevo-chat').addEventListener('input', (ev) => {
      const q = (ev.target.value || '').trim();
      if (estadoApp.timerNuevoChat) window.clearTimeout(estadoApp.timerNuevoChat);
      estadoApp.timerNuevoChat = window.setTimeout(() => {
        buscarContactosNuevoChat(q);
      }, 200);
    });

    $('btn-refrescar-chats').addEventListener('click', () => {
      estadoApp.firmaListaChats = '';
      cargarChats(true);
      if (estadoApp.chatActivo) cargarConversacionActiva(estadoApp.chatActivo, false);
    });

    $('buscar-chats').addEventListener('input', (ev) => {
      estadoApp.filtroChats = ev.target.value || '';
      estadoApp.firmaListaChats = '';
      renderizarListaChats();
    });

    $('btn-volver-chats').addEventListener('click', () => {
      $('chats-layout').classList.remove('mostrando-hilo');
    });

    $('compositor-texto').addEventListener('input', (ev) => {
      const val = ev.target.value || '';
      if (estadoApp.chatActivo) {
        estadoApp.borradoresChat.set(estadoApp.chatActivo.chat, val);
      }
      ajustarFilasCompositor();
      actualizarEstadoCompositor();
    });
    $('compositor-texto').addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        enviarDesdeCompositor();
      }
    });
    $('btn-enviar-chat').addEventListener('click', () => enviarDesdeCompositor());
    $('btn-adjuntar').addEventListener('click', () => $('input-adjunto-chat').click());
    $('input-adjunto-chat').addEventListener('change', (ev) => {
      const archivo = ev.target.files && ev.target.files[0];
      if (archivo) seleccionarAdjuntoChat(archivo);
    });
    $('btn-quitar-adjunto').addEventListener('click', () => limpiarAdjuntoPendiente());
    $('btn-grabar-voz').addEventListener('click', () => iniciarGrabacionVoz());
    $('btn-cancelar-voz').addEventListener('click', () => cancelarGrabacionVoz());
    $('btn-enviar-voz').addEventListener('click', () => enviarGrabacionVoz());

    $('btn-refrescar-bandeja').addEventListener('click', () => cargarBandeja(false));
    for (const tab of document.querySelectorAll('.pestana[data-tab-bandeja]')) {
      tab.addEventListener('click', () => {
        estadoApp.tabBandeja = tab.getAttribute('data-tab-bandeja');
        renderizarBandeja();
      });
    }

    $('btn-cancelar-confirmar').addEventListener('click', () => {
      estadoApp.trabajoPorConfirmar = null;
      $('dialogo-confirmar').close();
    });
    $('btn-aceptar-confirmar').addEventListener('click', () => confirmarAprobarTrabajo());

    $('btn-cerrar-imagen').addEventListener('click', () => $('dialogo-imagen').close());
    $('dialogo-imagen').addEventListener('click', (ev) => {
      if (ev.target === $('dialogo-imagen')) $('dialogo-imagen').close();
    });

    $('input-archivo-contactos').addEventListener('change', manejarArchivoContactos);
    $('btn-importar-macos').addEventListener('click', () => ejecutarImportacionContactos({ formato: 'macos' }));
    $('btn-importar-whatsapp').addEventListener('click', () => ejecutarImportacionContactos({ formato: 'whatsapp' }));
    $('btn-agregar-contacto').addEventListener('click', () => abrirDialogoContacto(null));
    $('btn-cancelar-contacto').addEventListener('click', () => {
      estadoApp.contactoEditando = null;
      $('dialogo-contacto').close();
    });
    $('dialogo-contacto').addEventListener('click', (ev) => {
      if (ev.target === $('dialogo-contacto')) {
        estadoApp.contactoEditando = null;
        $('dialogo-contacto').close();
      }
    });
    $('form-contacto').addEventListener('submit', guardarContacto);
    $('btn-cargar-mas-contactos').addEventListener('click', () => {
      cargarContactos('', { cargarMas: true });
    });
    $('btn-exportar-vcf').addEventListener('click', () => exportarContactos('vcf'));
    $('btn-exportar-csv').addEventListener('click', () => exportarContactos('csv'));
    document.addEventListener('click', (ev) => {
      const menu = $('menu-exportar-contactos');
      if (menu && menu.open && !menu.contains(ev.target)) {
        menu.open = false;
      }
    });
    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape') {
        const menu = $('menu-exportar-contactos');
        if (menu && menu.open) menu.open = false;
      }
    });

    $('form-buscar-contactos').addEventListener('submit', (ev) => {
      ev.preventDefault();
      cargarContactos($('input-buscar-contactos').value.trim());
    });
    $('input-buscar-contactos').addEventListener('input', () => {
      if (estadoApp.timerBuscarContactos) window.clearTimeout(estadoApp.timerBuscarContactos);
      estadoApp.timerBuscarContactos = window.setTimeout(() => {
        cargarContactos($('input-buscar-contactos').value.trim());
      }, 250);
    });

    for (const radio of document.querySelectorAll('input[name="aprobacion"]')) {
      radio.addEventListener('change', actualizarAlertaAutomatica);
    }
    $('cfg-version-wa-modo').addEventListener('change', () => {
      actualizarCampoVersionWa();
      validarVersionWaFija();
    });
    $('cfg-version-wa-fija').addEventListener('input', validarVersionWaFija);
    $('cfg-avisar-novedades').addEventListener('change', () => {
      if (!$('cfg-avisar-novedades').checked) ocultarNovedades();
    });
    $('form-ajustes').addEventListener('submit', guardarConfig);
    $('btn-recargar-ajustes').addEventListener('click', async () => {
      if (estadoApp.configActual) rellenarFormularioConfig(estadoApp.configActual);
      else await cargarConfig();
      mostrarAviso('aviso-ajustes', '');
      await cargarEstadoTranscripcion(true);
      await cargarNovedades();
    });

    for (const btn of document.querySelectorAll('[data-copiar]')) {
      btn.addEventListener('click', () => copiarComando(btn.getAttribute('data-copiar')));
    }

    // Asistente por mención
    $('btn-asistente-confianza').addEventListener('click', prepararConfianzaAsistente);
    $('btn-refrescar-asistente').addEventListener('click', () => {
      estadoApp.asistenteFirmaDisponibles = '';
      estadoApp.asistenteFirmaAlertas = '';
      cargarAsistente(true);
      if (estadoApp.asistenteConvId) {
        cargarDetalleAsistente(estadoApp.asistenteConvId, false);
      }
    });
    $('btn-ir-config-asistente').addEventListener('click', (ev) => {
      ev.preventDefault();
      const sec = $('asistente-config-seccion');
      if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      const chk = $('ast-cfg-activo');
      if (chk) chk.focus({ preventScroll: true });
    });
    $('btn-volver-asistente-lista').addEventListener('click', () => {
      $('asistente-layout').classList.remove('mostrando-detalle');
    });
    $('btn-asistente-abrir').addEventListener('click', (ev) => {
      if (estadoApp.asistenteConvId) {
        abrirConversacionAsistente(estadoApp.asistenteConvId, ev.currentTarget);
      }
    });
    $('btn-asistente-detener').addEventListener('click', detenerConversacionAsistente);
    $('btn-asistente-seguimiento').addEventListener('click', solicitarSeguimientoConversacionAsistente);
    $('btn-copiar-continuar').addEventListener('click', () => {
      const cmd = estadoApp.asistenteDetalle && estadoApp.asistenteDetalle.continuar;
      if (cmd) copiarComando(cmd);
    });

    $('form-asistente').addEventListener('input', () => {
      estadoApp.asistenteConfigEditada = true;
    });
    $('form-asistente').addEventListener('change', () => {
      estadoApp.asistenteConfigEditada = true;
    });

    $('ast-cfg-recursos').addEventListener('change', () => {
      $('ast-recursos-alerta').hidden = !$('ast-cfg-recursos').checked;
    });
    $('ast-cfg-activo').addEventListener('change', () => {
      if ($('ast-cfg-activo').checked) {
        if (!estadoApp.asistenteActivoConfirmado) {
          $('ast-cfg-activo').checked = false;
          $('dialogo-activar-asistente').showModal();
        }
      } else {
        estadoApp.asistenteActivoConfirmado = false;
      }
    });
    $('btn-cancelar-activar-asistente').addEventListener('click', () => {
      $('dialogo-activar-asistente').close();
      $('ast-cfg-activo').focus();
    });
    $('dialogo-activar-asistente').addEventListener('click', (ev) => {
      if (ev.target === $('dialogo-activar-asistente')) {
        $('dialogo-activar-asistente').close();
        $('ast-cfg-activo').focus();
      }
    });
    $('btn-confirmar-activar-asistente').addEventListener('click', () => {
      estadoApp.asistenteActivoConfirmado = true;
      $('ast-cfg-activo').checked = true;
      estadoApp.asistenteConfigEditada = true;
      $('dialogo-activar-asistente').close();
      mostrarAviso('aviso-config-asistente', 'Asistente listo para activarse. Pulsa "Guardar configuración" para aplicarlo.', 'info');
      $('btn-guardar-asistente').focus();
    });

    $('ast-cfg-nombre').addEventListener('input', actualizarPreviaNombreAsistente);

    for (const radio of document.querySelectorAll('input[name="ast-quien"]')) {
      radio.addEventListener('change', actualizarVisibilidadListaAsistente);
    }

    $('ast-cfg-vista').addEventListener('change', () => {
      estadoApp.asistenteFirmaAlertas = '';
      renderizarAlertasInstalacionAsistente();
    });

    $('ast-cfg-acuse-texto').addEventListener('input', actualizarPreviaAcuseAsistente);
    $('ast-cfg-acuse-activo').addEventListener('change', () => {
      if ($('ast-cfg-acuse-activo').checked) {
        const texto = $('ast-cfg-acuse-texto').value || '';
        if (texto.trim()) {
          $('ast-cfg-acuse-activo').checked = false;
          estadoApp.asistentePendienteGuardarTrasAcuse = false;
          abrirDialogoAcuseAsistente(texto);
        } else {
          estadoApp.asistenteAcuseConfirmadoTexto = null;
          actualizarPreviaAcuseAsistente();
          $('ast-cfg-acuse-texto').focus();
        }
      } else {
        estadoApp.asistenteAcuseConfirmadoTexto = null;
        actualizarPreviaAcuseAsistente();
      }
    });
    $('btn-cancelar-acuse-asistente').addEventListener('click', () => {
      const eraAlGuardar = estadoApp.asistentePendienteGuardarTrasAcuse;
      estadoApp.asistentePendienteGuardarTrasAcuse = false;
      $('dialogo-acuse-asistente').close();
      if (!eraAlGuardar) {
        $('ast-cfg-acuse-activo').checked = false;
        actualizarPreviaAcuseAsistente();
        $('ast-cfg-acuse-activo').focus();
      } else {
        $('ast-cfg-acuse-texto').focus();
      }
    });
    $('dialogo-acuse-asistente').addEventListener('click', (ev) => {
      if (ev.target === $('dialogo-acuse-asistente')) {
        $('btn-cancelar-acuse-asistente').click();
      }
    });
    $('btn-confirmar-acuse-asistente').addEventListener('click', async () => {
      const texto = $('ast-cfg-acuse-texto').value || '';
      estadoApp.asistenteAcuseConfirmadoTexto = texto;
      $('ast-cfg-acuse-activo').checked = true;
      estadoApp.asistenteConfigEditada = true;
      actualizarPreviaAcuseAsistente();
      const guardarAhora = estadoApp.asistentePendienteGuardarTrasAcuse;
      estadoApp.asistentePendienteGuardarTrasAcuse = false;
      $('dialogo-acuse-asistente').close();
      if (guardarAhora) {
        const validado = construirPayloadConfigAsistente();
        if (!validado.error) {
          await enviarGuardarConfigAsistente(validado.asistente);
        } else {
          mostrarAviso('aviso-config-asistente', validado.error, 'error');
        }
      } else {
        $('btn-guardar-asistente').focus();
      }
    });

    $('btn-cancelar-cerrar-asistente').addEventListener('click', () => {
      estadoApp.asistenteConvPorCerrar = null;
      $('dialogo-cerrar-asistente').close();
    });
    $('dialogo-cerrar-asistente').addEventListener('click', (ev) => {
      if (ev.target === $('dialogo-cerrar-asistente')) {
        estadoApp.asistenteConvPorCerrar = null;
        $('dialogo-cerrar-asistente').close();
      }
    });
    $('btn-confirmar-cerrar-asistente').addEventListener('click', confirmarCerrarConversacionAsistente);

    $('form-asistente').addEventListener('submit', guardarConfigAsistente);
    $('btn-descartar-asistente').addEventListener('click', async () => {
      mostrarAviso('aviso-config-asistente', '');
      if (estadoApp.configActual) {
        rellenarConfigAsistente(estadoApp.configActual);
      } else {
        await cargarConfigAsistente();
      }
    });

    window.addEventListener('hashchange', () => {
      if (window.location.hash && window.location.hash.includes('codigo=')) {
        canjearCodigo().then(iniciar);
      }
    });
    window.addEventListener('beforeunload', revocarTodosLosBlobs);
  }

  function iniciar() {
    const token = extraerToken();
    if (!token) {
      mostrarPantallaAcceso();
      return;
    }

    $('pantalla-acceso').hidden = true;
    $('app').hidden = false;

    cambiarVista(estadoApp.vista || 'estado');
    cargarBandeja(true);
  }

  document.addEventListener('DOMContentLoaded', () => {
    enlazarEventos();
    canjearCodigo().then(iniciar);
  });
})();
