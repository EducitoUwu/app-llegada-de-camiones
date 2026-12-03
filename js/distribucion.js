import { CONFIG } from "./config.js";
import { extraerCoords, geocodificar } from "./geocodificar.js";
import {
  actualizarLlegada, agregarLlegada, eliminarLlegada, suscribirFlota, suscribirLlegadas, vigentes,
} from "./store.js";
import {
  avisoDemo, boton, campoCamion, el, faltan, hora, listaAvisos, mensaje, normalizarCamion, numeroCamion,
} from "./comun.js";
import { normalizarPatente } from "./recinto.js";

avisoDemo();

const form = document.getElementById("form");
const inCamion = document.getElementById("camion");
const inUbicacion = document.getElementById("ubicacion");
const btnBuscar = document.getElementById("buscar");
const inPrioridad = document.getElementById("prioridad");
const inMinutos = document.getElementById("minutos");
const bloqueManual = document.getElementById("bloque-manual");
const btn = document.getElementById("enviar");
const msg = document.getElementById("mensaje");
const lista = document.getElementById("lista");

const proveedor = CONFIG.orsApiKey ? "ors" : CONFIG.googleMapsApiKey ? "google" : null;
const hayApi = Boolean(proveedor);
if (!hayApi) {
  bloqueManual.hidden = false;
  inMinutos.required = true;
  document.getElementById("nota-manual").textContent =
    "Sin API de rutas configurada: ingresa los minutos estimados a mano.";
}

// ============================================================ Flota (desplegable con buscador)
const datalist = document.getElementById("lista-flota");
const infoCamion = document.getElementById("info-camion");
let flota = [];

/** Acepta el N° (84, E-84) o la patente (JLJH60) y devuelve el N° del camión. */
function resolverCamion(valor) {
  const patente = normalizarPatente(valor);
  const porPatente = patente.length >= 4 && flota.find((c) => c.patente === patente);
  return porPatente ? porPatente.numero : normalizarCamion(valor);
}

/** Si se escribió una patente, la cambia por el N° del camión en el campo. */
function patenteANumero(input) {
  const numero = resolverCamion(input.value);
  if (numero && numero !== normalizarCamion(input.value)) input.value = numeroCamion(numero);
}

function mostrarInfoCamion() {
  const numero = resolverCamion(inCamion.value);
  if (!numero) return (infoCamion.textContent = "");
  const c = flota.find((x) => x.numero === numero);
  infoCamion.textContent = c
    ? `Patente ${c.patente}`
    : flota.length
      ? "Este número no está en la flota: el CD no podrá detectar cuándo entra (agrégalo en «Flota»)."
      : "";
}
inCamion.addEventListener("input", mostrarInfoCamion);
inCamion.addEventListener("change", () => {
  patenteANumero(inCamion);
  mostrarInfoCamion();
});

suscribirFlota((f) => {
  flota = f;
  datalist.replaceChildren(
    ...f.map((c) => {
      const o = el("option", null, `${c.numero} · ${c.patente}`);
      o.value = numeroCamion(c.numero);
      return o;
    })
  );
  mostrarInfoCamion();
});

// ============================================================ Mapa (Leaflet + OpenStreetMap)
// Punto de origen elegido: { lat, lng, etiqueta } o null.
let punto = null;
const CD = [CONFIG.destino.lat, CONFIG.destino.lng];
const mapa = L.map("mapa").setView(CD, 11);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(mapa);
L.circleMarker(CD, { radius: 9, color: "#1d7a46", fillColor: "#2e9d5b", fillOpacity: 1 })
  .addTo(mapa)
  .bindTooltip(CONFIG.destino.nombre, { permanent: false });

const marcador = L.marker(CD, { draggable: true });
marcador.on("dragend", () => {
  const { lat, lng } = marcador.getLatLng();
  fijarPunto(lat, lng, null, { centrar: false });
});
mapa.on("click", (e) => fijarPunto(e.latlng.lat, e.latlng.lng, null, { centrar: false }));

/** Pone el marcador del camión. Sin etiqueta, intenta ponerle un nombre con geocodificación inversa. */
async function fijarPunto(lat, lng, etiqueta, { centrar = true } = {}) {
  punto = { lat, lng, etiqueta: etiqueta ?? `${lat.toFixed(5)}, ${lng.toFixed(5)}` };
  marcador.setLatLng([lat, lng]).addTo(mapa);
  if (centrar) mapa.setView([lat, lng], 14);
  if (etiqueta) {
    inUbicacion.value = etiqueta;
    return;
  }
  inUbicacion.value = punto.etiqueta;
  if (proveedor !== "ors") return;
  const actual = punto;
  try {
    const nombre = await orsReverso(lat, lng);
    if (nombre && punto === actual) {
      punto.etiqueta = nombre;
      inUbicacion.value = nombre;
    }
  } catch (err) {
    console.warn("Geocodificación inversa falló:", err);
  }
}

function limpiarPunto() {
  punto = null;
  marcador.remove();
  mapa.setView(CD, 11);
}

// Si se edita el texto a mano, el punto anterior deja de valer.
inUbicacion.addEventListener("input", () => {
  if (punto) {
    punto = null;
    marcador.remove();
  }
});
// Enter en el campo de ubicación busca, no envía.
inUbicacion.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    buscar();
  }
});
btnBuscar.addEventListener("click", buscar);

async function buscar() {
  const texto = inUbicacion.value.trim();
  if (!texto) return;
  btnBuscar.disabled = true;
  mensaje(msg, "Buscando ubicación… (puede tardar unos segundos)", "info");
  try {
    const r = await geocodificar(texto);
    await fijarPunto(r.lat, r.lng, r.etiqueta);
    mensaje(msg, `Ubicación encontrada (${r.precision}). Revisa el mapa; si no es correcto, toca el lugar exacto.`, "info");
  } catch (err) {
    mensaje(msg, err.message, "error");
  } finally {
    btnBuscar.disabled = false;
  }
}

// ============================================================ Cálculo de ruta
const conRegion = (texto) =>
  /chile|coquimbo|serena/i.test(texto) ? texto : texto + CONFIG.sufijoDireccion;

const resultado = (segundos, metros) => ({
  minutos: Math.max(1, Math.round((segundos / 60) * (CONFIG.factorCamion[proveedor] ?? 1))),
  km: (metros ?? 0) / 1000,
});

// ---------- OpenRouteService / HeiGIT (perfil camión, sin tráfico) ----------
const HEIGIT = "https://api.heigit.org";

async function orsJson(url) {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message ?? data.error ?? `HTTP ${res.status}`);
  return data;
}

async function orsReverso(lat, lng) {
  const p = new URLSearchParams({
    api_key: CONFIG.orsApiKey,
    "point.lat": lat,
    "point.lon": lng,
    size: "1",
  });
  const data = await orsJson(`${HEIGIT}/pelias/v1/reverse?${p}`);
  return data.features?.[0]?.properties?.label ?? null;
}

async function rutaORS(o) {
  const p = new URLSearchParams({
    api_key: CONFIG.orsApiKey,
    start: `${o.lng},${o.lat}`,
    end: `${CONFIG.destino.lng},${CONFIG.destino.lat}`,
  });
  const data = await orsJson(`${HEIGIT}/openrouteservice/v2/directions/driving-hgv?${p}`);
  const s = data.features?.[0]?.properties?.summary;
  if (!s) throw new Error("No se encontró una ruta para esa ubicación.");
  return resultado(s.duration, s.distance);
}

// ---------- Google Routes API (con tráfico) ----------
async function rutaGoogle(o, textoLibre) {
  const res = await fetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": CONFIG.googleMapsApiKey,
      "X-Goog-FieldMask": "routes.duration,routes.distanceMeters",
    },
    body: JSON.stringify({
      origin: o
        ? { location: { latLng: { latitude: o.lat, longitude: o.lng } } }
        : { address: conRegion(textoLibre) },
      destination: {
        location: { latLng: { latitude: CONFIG.destino.lat, longitude: CONFIG.destino.lng } },
      },
      travelMode: "DRIVE",
      routingPreference: "TRAFFIC_AWARE",
      regionCode: "CL",
      languageCode: "es-419",
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error?.message ?? `HTTP ${res.status}`);
  const ruta = data.routes?.[0];
  if (!ruta) throw new Error("No se encontró una ruta para esa ubicación.");
  return resultado(parseInt(ruta.duration, 10), ruta.distanceMeters);
}

// ============================================================ Envío
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const camion = resolverCamion(inCamion.value);
  const texto = inUbicacion.value.trim();
  const manual = parseInt(inMinutos.value, 10);
  if (!camion || !texto) return;

  // Coordenadas pegadas en el campo cuentan como punto.
  if (!punto && extraerCoords(texto)) {
    const c = extraerCoords(texto);
    await fijarPunto(c.lat, c.lng, null);
  }

  // Con OpenRouteService hace falta un punto confirmado en el mapa (su búsqueda de calles es imprecisa).
  if (!(manual > 0) && proveedor === "ors" && !punto) {
    await buscar();
    if (punto) mensaje(msg, "Revisa el punto en el mapa y presiona «Calcular y enviar» de nuevo.", "info");
    return;
  }

  btn.disabled = true;
  mensaje(msg, "Calculando hora de llegada…", "info");
  try {
    let minutos, km;
    if (manual > 0) {
      minutos = manual;
    } else {
      try {
        ({ minutos, km } =
          proveedor === "ors" ? await rutaORS(punto) : await rutaGoogle(punto, texto));
      } catch (err) {
        console.error(err);
        bloqueManual.hidden = false;
        inMinutos.focus();
        mensaje(msg, `No se pudo calcular la ruta (${err.message}). Ingresa los minutos a mano y vuelve a enviar.`, "error");
        return;
      }
    }
    const origen = punto?.etiqueta ?? texto;
    const eta = Date.now() + minutos * 60_000;
    const prioridad = inPrioridad.checked;
    await agregarLlegada({ tipo: "recarga", camion, origen, eta, minutos, km: km ?? null, prioridad });
    mensaje(
      msg,
      `Camión ${camion}${prioridad ? " (★ prioridad)" : ""} enviado: llega aprox. a las ${hora(eta)} (${minutos} min${km ? `, ${km.toFixed(1)} km` : ""}).`
    );
    form.reset();
    infoCamion.textContent = "";
    limpiarPunto();
    if (hayApi) {
      bloqueManual.hidden = true;
      inMinutos.required = false;
    }
    inCamion.focus();
  } catch (err) {
    console.error(err);
    mensaje(msg, `Error al guardar: ${err.message}`, "error");
  } finally {
    btn.disabled = false;
  }
});

// ============================================================ Avisos enviados (modificar / eliminar)
/** Formulario para modificar N° de camión y minutos que faltan. */
function editorRecarga(l, cerrar) {
  const f = el("form", "editor");
  const { caja, input } = campoCamion(numeroCamion(l.camion));
  input.setAttribute("list", "lista-flota");
  input.inputMode = "text";
  input.placeholder = "N° o patente";
  input.addEventListener("change", () => patenteANumero(input));
  const min = el("input");
  min.type = "number";
  min.min = "1";
  min.max = "600";
  min.required = true;
  min.value = Math.max(1, Math.ceil((l.eta - Date.now()) / 60_000));
  const lCam = el("label", null, "N° de camión");
  const lMin = el("label", null, "Minutos que faltan");
  lCam.append(caja);
  lMin.append(min);
  const lPri = el("label", "check-prioridad");
  const pri = el("input");
  pri.type = "checkbox";
  pri.checked = Boolean(l.prioridad);
  const txtPri = el("span");
  txtPri.append(el("strong", null, "★ Prioridad"));
  lPri.append(pri, txtPri);
  const bGuardar = boton("Guardar", "boton-chico primario", "submit");
  const bCancelar = boton("Cancelar");
  bCancelar.addEventListener("click", cerrar);
  const acciones = el("div", "acciones");
  acciones.append(bGuardar, bCancelar);
  f.append(lCam, lMin, lPri, acciones);
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const camion = resolverCamion(input.value);
    const minutos = parseInt(min.value, 10);
    if (!camion || !(minutos > 0)) return;
    bGuardar.disabled = true;
    try {
      await actualizarLlegada(l.id, {
        camion, minutos, prioridad: pri.checked, eta: Date.now() + minutos * 60_000,
      });
      mensaje(msg, `Aviso de ${camion} modificado.`);
      cerrar();
    } catch (err) {
      console.error(err);
      alert(`No se pudo modificar: ${err.message}`);
      bGuardar.disabled = false;
    }
  });
  setTimeout(() => input.focus());
  return f;
}

const avisos = listaAvisos(lista, {
  vacio: "Ningún camión informado todavía.",
  titulo: (l) => (l.prioridad ? `★ ${l.camion} · Prioridad` : l.camion),
  detalle: (l) => `${l.origen} · llega ${hora(l.eta)} (${faltan(l.eta)})`,
  editor: editorRecarga,
  onEliminar: async (l) => {
    await eliminarLlegada(l.id);
    mensaje(msg, `Aviso de ${l.camion} eliminado.`);
  },
});

let datos = [];
const render = () => avisos.actualizar(vigentes(datos).filter((l) => l.tipo === "recarga"));
suscribirLlegadas((d) => {
  datos = d;
  render();
});
setInterval(render, 30_000);
