// Convierte el texto de ubicación en coordenadas.
//
// Entiende el formato que entrega el GPS de la flota, por ejemplo:
//   "Valdivia - Pedro Aguirre Cerda y Rafael Sotomayor, Coquimbo, Provincia de Elqui, Región de Coquimbo, Chile"
//   "Guillermo Ulriksen y Avenida Cuatro Esquinas, La Serena, Provincia de Elqui, ..."
//   "Cantournet 725 y ~112 mts José Ignacio Cienfuegos, La Serena, ..."
//   "Ruta 5 Norte 1712 (5), Coquimbo, ..."
//   "S/N, Vicuña, ..."
// y prueba, de más a menos preciso: número de calle → cruce de calles → calle → comuna.
// Servicios: OpenRouteService/Pelias (números) y Nominatim de OpenStreetMap (cruces, calles, comunas).
import { CONFIG } from "./config.js";

const REGION = "Región de Coquimbo"; // si el texto del GPS no trae la región

export const PRECISION = {
  coordenadas: "coordenadas exactas",
  numero: "dirección exacta",
  cruce: "cruce de calles",
  calle: "aproximada: centro de la calle",
  comuna: "aproximada: centro de la comuna",
  texto: "búsqueda por texto",
};

/** Coordenadas sueltas ("-29.95, -71.34") o dentro de un link de Google Maps ("…/@-29.95,-71.34,17z"). */
export function extraerCoords(texto) {
  const m = texto.match(/(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)/);
  if (!m) return null;
  const lat = +m[1];
  const lng = +m[2];
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { lat, lng };
}

/** Separa el texto del GPS en sus partes. Devuelve null si no tiene ese formato. */
export function parsearDireccionGPS(texto) {
  const partes = texto.split(",").map((s) => s.trim()).filter(Boolean);
  if (partes.length < 2 || !/regi[oó]n de|provincia de/i.test(texto)) return null;

  const comuna = partes[1];
  const original = partes[0];
  const region = partes.find((x) => /^regi[oó]n\b/i.test(x)) ?? REGION;
  const r = { comuna, region, calle: null, numero: null, cruces: [], etiqueta: `${original}, ${comuna}` };

  const seg = original.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  if (!seg || /^s\/?n$/i.test(seg)) return r;

  let principal;
  let cruces = [];
  const iGuion = seg.indexOf(" - ");
  if (iGuion >= 0) {
    // "Calle - Cruce1 y Cruce2": el camión está en "Calle", entre los dos cruces.
    principal = seg.slice(0, iGuion);
    cruces = seg.slice(iGuion + 3).split(/\s+y\s+/);
  } else {
    // "Calle y Cruce" o "Calle 123 y ~606 mts Otra" (esta última es solo referencia de distancia).
    [principal, ...cruces] = seg.split(/\s+y\s+/);
  }
  r.cruces = cruces.map((c) => c.trim()).filter((c) => c && !c.startsWith("~"));

  const m = principal.trim().match(/^(.*?)\s+(\d+)$/);
  if (m) {
    r.calle = m[1];
    r.numero = m[2];
  } else {
    r.calle = principal.trim();
  }
  return r;
}

/**
 * Devuelve { lat, lng, etiqueta, precision } o lanza un error si no encontró nada.
 * `sufijo` se agrega a una dirección escrita a mano que no dice el país (por defecto, la Región de Coquimbo).
 */
export async function geocodificar(texto, { sufijo = CONFIG.sufijoDireccion } = {}) {
  const c = extraerCoords(texto);
  if (c) return { ...c, etiqueta: null, precision: PRECISION.coordenadas };

  const gps = parsearDireccionGPS(texto);
  if (!gps) {
    const r = await peliasBuscar(/chile/i.test(texto) ? texto : texto + sufijo);
    if (!r) throw new Error("No se encontró esa dirección. Toca el mapa donde está el camión.");
    return { ...r, precision: PRECISION.texto };
  }

  const intentos = [];
  if (gps.calle && gps.numero && CONFIG.orsApiKey) {
    intentos.push(async () => {
      const r = await peliasBuscar(`${gps.calle} ${gps.numero}, ${gps.comuna}, ${gps.region}, Chile`);
      return r?.capa === "address" ? { ...r, precision: PRECISION.numero } : null;
    });
  }
  if (gps.calle) {
    let lineasCalle = null;
    const calle = async () => (lineasCalle ??= await nominatimLineas(gps.calle, gps.comuna, gps.region));
    for (const cruce of gps.cruces) {
      intentos.push(async () => {
        const a = await calle();
        if (!a.length) return null;
        const p = puntoDeCruce(a, await nominatimLineas(cruce, gps.comuna, gps.region));
        return p && { ...p, precision: PRECISION.cruce };
      });
    }
    intentos.push(async () => {
      // Calles largas (ej. Ruta 5): el punto de la calle más cercano al centro de la comuna.
      const a = await calle();
      if (!a.length) return null;
      const centro = await nominatimPunto(gps.comuna, gps.region);
      const p = centro ? puntoMasCercano(a, centro) : { lat: a[0][0][1], lng: a[0][0][0] };
      return { ...p, precision: PRECISION.calle };
    });
  }
  intentos.push(async () => {
    const r = await nominatimPunto(gps.comuna, gps.region);
    return r && { ...r, precision: PRECISION.comuna };
  });

  for (const intento of intentos) {
    try {
      const r = await intento();
      if (r) return { lat: r.lat, lng: r.lng, etiqueta: gps.etiqueta, precision: r.precision };
    } catch (err) {
      console.warn("Intento de geocodificación falló:", err);
    }
  }
  throw new Error("No se encontró esa ubicación. Toca el mapa donde está el camión.");
}

// ------------------------------------------------------------ Servicios

async function conTimeout(url, opciones = {}, ms = 10_000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opciones, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

/** Búsqueda de OpenRouteService (Pelias). */
async function peliasBuscar(texto) {
  if (!CONFIG.orsApiKey) return null;
  const p = new URLSearchParams({
    api_key: CONFIG.orsApiKey,
    text: texto,
    "boundary.country": "CL",
    "focus.point.lat": CONFIG.destino.lat,
    "focus.point.lon": CONFIG.destino.lng,
    size: "1",
  });
  const res = await conTimeout(`https://api.heigit.org/pelias/v1/search?${p}`);
  if (!res.ok) throw new Error(`Pelias HTTP ${res.status}`);
  const f = (await res.json()).features?.[0];
  if (!f) return null;
  const [lng, lat] = f.geometry.coordinates;
  return { lat, lng, etiqueta: f.properties?.label ?? texto, capa: f.properties?.layer };
}

// ---------- Nominatim (OpenStreetMap). Política de uso: máximo 1 consulta por segundo.
let ultimaNominatim = 0;
async function nominatim(params, region = REGION) {
  const espera = ultimaNominatim + 1100 - Date.now();
  if (espera > 0) await new Promise((r) => setTimeout(r, espera));
  ultimaNominatim = Date.now();
  const p = new URLSearchParams({
    state: region,
    country: "Chile",
    format: "jsonv2",
    "accept-language": "es",
    ...params,
  });
  const res = await conTimeout(`https://nominatim.openstreetmap.org/search?${p}`);
  if (!res.ok) throw new Error(`Nominatim HTTP ${res.status}`);
  return res.json();
}

/** Centro de una comuna. */
async function nominatimPunto(comuna, region) {
  const d = (await nominatim({ city: comuna, limit: "1" }, region))[0];
  return d ? { lat: +d.lat, lng: +d.lon } : null;
}

/** Todos los tramos de una calle dentro de la comuna, como listas de [lng, lat]. */
async function nominatimLineas(calle, comuna, region) {
  const d = await nominatim({ street: calle, city: comuna, limit: "40", dedupe: "0", polygon_geojson: "1" }, region);
  const lineas = [];
  for (const x of d) {
    const g = x.geojson;
    if (g?.type === "LineString") lineas.push(g.coordinates);
    else if (g?.type === "MultiLineString") lineas.push(...g.coordinates);
    else if (g?.type === "Point") lineas.push([g.coordinates]);
  }
  return lineas;
}

// ---------- Geometría simple (distancias cortas, aproximación plana)
function metros([lng1, lat1], [lng2, lat2]) {
  const dx = (lng1 - lng2) * Math.cos((lat1 * Math.PI) / 180) * 111_320;
  const dy = (lat1 - lat2) * 110_540;
  return Math.hypot(dx, dy);
}

/** Punto donde se tocan dos calles (vértices a menos de 40 m), o null si no se cruzan. */
function puntoDeCruce(lineasA, lineasB) {
  let mejor = { d: Infinity, p: null };
  for (const la of lineasA)
    for (const a of la)
      for (const lb of lineasB)
        for (const b of lb) {
          const d = metros(a, b);
          if (d < mejor.d) mejor = { d, p: { lat: (a[1] + b[1]) / 2, lng: (a[0] + b[0]) / 2 } };
        }
  return mejor.d <= 40 ? mejor.p : null;
}

function puntoMasCercano(lineas, { lat, lng }) {
  let mejor = { d: Infinity, p: null };
  for (const l of lineas)
    for (const v of l) {
      const d = metros(v, [lng, lat]);
      if (d < mejor.d) mejor = { d, p: { lat: v[1], lng: v[0] } };
    }
  return mejor.p;
}
