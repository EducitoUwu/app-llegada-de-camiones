// Ubicación de un camión en ruta: campo de texto + mapa (Leaflet/OpenStreetMap) + cálculo de la hora de llegada.
// Lo usan Distribución (recargues) y Acarreo (camiones que vienen de otra ciudad).
import { CONFIG } from "./config.js";
import { extraerCoords, geocodificar } from "./geocodificar.js";
import { mensaje } from "./comun.js";

export const proveedor = CONFIG.orsApiKey ? "ors" : CONFIG.googleMapsApiKey ? "google" : null;

/**
 * @param {object} o
 * @param {string} o.mapaId       id del div del mapa
 * @param {HTMLInputElement} o.input   campo de ubicación
 * @param {HTMLButtonElement} o.btnBuscar
 * @param {HTMLElement} o.msg     donde mostrar mensajes
 * @param {string} o.textoBoton   texto del botón de envío (para "presiona … de nuevo")
 * @param {string} [o.sufijo]     se agrega a direcciones escritas a mano (ej. ", Región de Coquimbo, Chile")
 * @param {number} [o.zoom]       zoom inicial del mapa
 */
export function selectorUbicacion({ mapaId, input, btnBuscar, msg, textoBoton, sufijo = CONFIG.sufijoDireccion, zoom = 11 }) {
  // Punto de origen elegido: { lat, lng, etiqueta } o null.
  let punto = null;
  const CD = [CONFIG.destino.lat, CONFIG.destino.lng];
  const mapa = L.map(mapaId).setView(CD, zoom);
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
      input.value = etiqueta;
      return;
    }
    input.value = punto.etiqueta;
    if (proveedor !== "ors") return;
    const actual = punto;
    try {
      const nombre = await orsReverso(lat, lng);
      if (nombre && punto === actual) {
        punto.etiqueta = nombre;
        input.value = nombre;
      }
    } catch (err) {
      console.warn("Geocodificación inversa falló:", err);
    }
  }

  function limpiar() {
    punto = null;
    marcador.remove();
    mapa.setView(CD, zoom);
  }

  // Si se edita el texto a mano, el punto anterior deja de valer.
  input.addEventListener("input", () => {
    if (punto) {
      punto = null;
      marcador.remove();
    }
  });
  // Enter en el campo de ubicación busca, no envía.
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      buscar();
    }
  });
  btnBuscar.addEventListener("click", buscar);

  async function buscar() {
    const texto = input.value.trim();
    if (!texto) return;
    btnBuscar.disabled = true;
    mensaje(msg, "Buscando ubicación… (puede tardar unos segundos)", "info");
    try {
      const r = await geocodificar(texto, { sufijo });
      await fijarPunto(r.lat, r.lng, r.etiqueta);
      mensaje(msg, `Ubicación encontrada (${r.precision}). Revisa el mapa; si no es correcto, toca el lugar exacto.`, "info");
    } catch (err) {
      mensaje(msg, err.message, "error");
    } finally {
      btnBuscar.disabled = false;
    }
  }

  /**
   * Prepara el punto antes de calcular. Devuelve false si hay que confirmar el punto en el mapa primero
   * (con OpenRouteService la búsqueda de calles es imprecisa, así que se pide revisar el mapa).
   */
  async function listoParaCalcular(texto) {
    if (!punto && extraerCoords(texto)) {
      const c = extraerCoords(texto);
      await fijarPunto(c.lat, c.lng, null);
    }
    if (proveedor === "ors" && !punto) {
      await buscar();
      if (punto) mensaje(msg, `Revisa el punto en el mapa y presiona «${textoBoton}» de nuevo.`, "info");
      return false;
    }
    return true;
  }

  /** { minutos, km } desde el punto (o el texto, con Google) hasta el CD. */
  const calcular = (texto) => (proveedor === "ors" ? rutaORS(punto) : rutaGoogle(punto, texto, sufijo));

  return {
    get punto() {
      return punto;
    },
    limpiar,
    /** Recalcula el tamaño del mapa (cuando estaba oculto, ej. en otra pestaña). */
    refrescar: () => mapa.invalidateSize(),
    listoParaCalcular,
    calcular,
  };
}

// ============================================================ Cálculo de ruta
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
async function rutaGoogle(o, textoLibre, sufijo) {
  const conRegion = (t) => (/chile/i.test(t) ? t : t + sufijo);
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
