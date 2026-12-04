import { CONFIG } from "./config.js";
import { extraerCoords, geocodificar } from "./geocodificar.js";
import {
  actualizarLlegada, agregarLlegada, eliminarLlegada, suscribirFlota, suscribirLlegadas, vigentes,
} from "./store.js";
import {
  avisoDemo, el, faltan, hora, listaAvisos, mensaje, normalizarCamion, numeroCamion,
} from "./comun.js";
import { normalizarPatente } from "./recinto.js";

avisoDemo();

const form = document.getElementById("form");
const inCamion = document.getElementById("camion");
const inUbicacion = document.getElementById("ubicacion");
const btnBuscar = document.getElementById("buscar");
const inPrioridad = document.getElementById("prioridad");
const inMinutos = document.getElementById("minutos");
const btn = document.getElementById("enviar");
const msg = document.getElementById("mensaje");
const lista = document.getElementById("lista");

const proveedor = CONFIG.orsApiKey ? "ors" : CONFIG.googleMapsApiKey ? "google" : null;
const hayApi = Boolean(proveedor);
if (!hayApi) {
  inMinutos.required = true;
  document.getElementById("nota-manual").textContent =
    "Sin API de rutas configurada: ingresa los minutos estimados a mano.";
}

// ============================================================ Modificar un aviso (en el mismo formulario)
const cajaEditando = document.getElementById("editando");
const txtEditando = document.getElementById("editando-texto");
let editando = null; // aviso que se está modificando, o null

function empezarEdicion(l) {
  editando = l;
  inCamion.value = numeroCamion(l.camion);
  mostrarInfoCamion();
  inPrioridad.checked = Boolean(l.prioridad);
  inUbicacion.value = "";
  inMinutos.value = "";
  limpiarPunto();
  txtEditando.textContent = `Modificando el aviso de ${l.camion}: pon su ubicación actual (o los minutos) y guarda.`;
  cajaEditando.hidden = false;
  btn.textContent = "Recalcular y guardar cambios";
  mensaje(msg, "");
  form.scrollIntoView({ behavior: "smooth", block: "start" });
  inUbicacion.focus({ preventScroll: true });
}

function terminarEdicion() {
  editando = null;
  cajaEditando.hidden = true;
  btn.textContent = "Calcular y enviar";
}

document.getElementById("cancelar-edicion").addEventListener("click", () => {
  terminarEdicion();
  form.reset();
  infoCamion.textContent = "";
  limpiarPunto();
  mensaje(msg, "");
});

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
  if (!camion) return;
  if (!texto && !(manual > 0)) {
    mensaje(msg, "Pon la ubicación actual del camión o los minutos estimados.", "error");
    inUbicacion.focus();
    return;
  }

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
        inMinutos.focus();
        mensaje(msg, `No se pudo calcular la ruta (${err.message}). Ingresa los minutos a mano y vuelve a enviar.`, "error");
        return;
      }
    }
    const origen = punto?.etiqueta ?? (texto || "Minutos ingresados a mano");
    const eta = Date.now() + minutos * 60_000;
    const prioridad = inPrioridad.checked;
    const aviso = { camion, origen, eta, minutos, km: km ?? null, prioridad };
    // Un camión tiene un solo aviso: si ya había uno vigente, se reemplaza por el nuevo.
    const anterior = editando ?? vigentes(datos).find((l) => l.tipo === "recarga" && l.camion === camion);
    if (anterior) await actualizarLlegada(anterior.id, aviso);
    else await agregarLlegada({ tipo: "recarga", ...aviso });
    // Si quedaron otros avisos del mismo camión (p. ej. se cambió el N° al modificar), se borran.
    const repetidos = vigentes(datos).filter((l) => l.tipo === "recarga" && l.camion === camion && l.id !== anterior?.id);
    if (anterior) await Promise.all(repetidos.map((l) => eliminarLlegada(l.id)));
    const que = editando ? "modificado" : anterior ? "actualizado (reemplaza el aviso anterior)" : "enviado";
    mensaje(
      msg,
      `Camión ${camion}${prioridad ? " (★ prioridad)" : ""} ${que}: llega aprox. a las ${hora(eta)} (${minutos} min${km ? `, ${km.toFixed(1)} km` : ""}).`
    );
    terminarEdicion();
    form.reset();
    infoCamion.textContent = "";
    limpiarPunto();
    inCamion.focus();
  } catch (err) {
    console.error(err);
    mensaje(msg, `Error al guardar: ${err.message}`, "error");
  } finally {
    btn.disabled = false;
  }
});

// ============================================================ Avisos enviados (modificar / eliminar)
const avisos = listaAvisos(lista, {
  vacio: "Ningún camión informado todavía.",
  titulo: (l) => (l.prioridad ? `★ ${l.camion} · Prioridad` : l.camion),
  detalle: (l) => `${l.origen} · llega ${hora(l.eta)} (${faltan(l.eta)})`,
  onModificar: empezarEdicion,
  onEliminar: async (l) => {
    await eliminarLlegada(l.id);
    if (editando?.id === l.id) terminarEdicion();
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
