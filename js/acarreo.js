// Acarreo en ruta (camiones que vienen de otra ciudad): estado, parar / reanudar y el reporte de tránsito.
// Lo usan Acarreo (cl.js), la pantalla del CD y Acarreo detalle.
import { CONFIG } from "./config.js";
import { actualizarLlegada, agregarLlegada, vigentes } from "./store.js";
import { normalizarPatente } from "./recinto.js";

const MIN = 60_000;
const HORA = 3_600_000;

/** Acarreo en ruta: aviso de recepción que no es de pallets del Centro Logístico. */
export const esAcarreoRuta = (l) => l.tipo === "recepcion" && !l.pallets;

/** "sin-ubicacion" (cargado del reporte, sin hora estimada), "parado" o "en-ruta". */
export function estadoAcarreo(l) {
  if (l.eta == null) return "sin-ubicacion";
  if (l.parado) return "parado";
  return "en-ruta";
}

export const TEXTO_ESTADO = { "sin-ubicacion": "Sin ubicación", parado: "Parado en ruta", "en-ruta": "En ruta" };

/** "45 min" o "6 h 30 min". */
export function duracion(min) {
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;
}

/** Detiene la cuenta regresiva: guarda cuánto le faltaba y lo mantiene en pantalla `horasParado`. */
export function parar(l, ahora = Date.now()) {
  const restanteMin = Math.max(0, Math.ceil((l.eta - ahora) / MIN));
  return actualizarLlegada(l.id, { parado: { desde: ahora, restanteMin }, expiraEn: ahora + CONFIG.horasParado * HORA });
}

/** Sigue la cuenta regresiva desde lo que le faltaba al pararse. */
export function reanudar(l, ahora = Date.now()) {
  return actualizarLlegada(l.id, { parado: null, eta: ahora + (l.parado?.restanteMin ?? 0) * MIN });
}

// ============================================================ Reporte diario de tránsito (Excel)
const SHEETJS = "https://cdn.sheetjs.com/xlsx-0.20.3/package/xlsx.mjs";

/**
 * Lee el Excel del reporte de tránsito (hoja MB5T: una fila por producto) y lo agrupa por camión (patente).
 * Devuelve { camiones: [{ patente, carga }], omitidas } donde `omitidas` son filas sin patente (ej. NORMALIZACIÓN).
 * carga = { empresa, origen, categorias, fecha, diasAtraso, pallets, ocas: [{ oca, productos: [{ material, texto, cantidad, unidad }] }] }
 */
export async function leerReporte(archivo) {
  const XLSX = await import(SHEETJS);
  const libro = XLSX.read(await archivo.arrayBuffer(), { cellDates: true });
  for (const nombre of [libro.SheetNames.find((n) => n.trim().toUpperCase() === "MB5T"), ...libro.SheetNames]) {
    if (!nombre) continue;
    const filas = XLSX.utils.sheet_to_json(libro.Sheets[nombre], { header: 1, raw: true, defval: null });
    const r = agruparReporte(filas);
    if (r) return r;
  }
  throw new Error("No se encontró la hoja del reporte (columnas OCA y Patente).");
}

const texto = (v) => (v == null ? "" : typeof v === "number" ? String(Math.round(v)) : String(v).trim());
const fechaMs = (v) => (v instanceof Date ? v.getTime() : null);

/** Agrupa las filas de la hoja por patente. null si la hoja no tiene el formato del reporte. */
export function agruparReporte(filas) {
  const iEnc = filas.findIndex((f) => f?.includes("Patente") && f.includes("OCA"));
  if (iEnc < 0) return null;
  const enc = filas[iEnc].map((h) => texto(h));
  const col = (nombre) => enc.indexOf(nombre);
  const c = {
    material: col("Material"),
    texto: col("Texto breve material"),
    cantidad: col("Cantidad"),
    unidad: col("Unidad medida base"),
    oca: col("OCA"),
    fecha: col("FECHA"),
    empresa: col("Empresa"),
    patente: col("Patente"),
    origen: enc.lastIndexOf("Centro"), // hay dos "Centro": el último es el nombre del centro de origen (Lampa, Modelo…)
    dias: col("Días atraso"),
    categoria: col("Categorias"),
  };
  const val = (f, i) => (i >= 0 ? f[i] : null);

  const porPatente = new Map();
  let omitidas = 0;
  for (const f of filas.slice(iEnc + 1)) {
    if (!f?.some((x) => x != null)) continue;
    const patente = normalizarPatente(val(f, c.patente));
    if (patente.length < 4) {
      omitidas++;
      continue;
    }
    let cam = porPatente.get(patente);
    if (!cam) {
      cam = { patente, empresa: "", origen: "", categorias: new Set(), fecha: null, diasAtraso: null, pallets: 0, ocas: new Map() };
      porPatente.set(patente, cam);
    }
    cam.empresa ||= texto(val(f, c.empresa));
    cam.origen ||= texto(val(f, c.origen));
    const cat = texto(val(f, c.categoria));
    if (cat) cam.categorias.add(cat);
    const fecha = fechaMs(val(f, c.fecha));
    if (fecha && (!cam.fecha || fecha < cam.fecha)) cam.fecha = fecha;
    const dias = Number(val(f, c.dias));
    if (Number.isFinite(dias)) cam.diasAtraso = Math.max(cam.diasAtraso ?? 0, dias);

    const prod = {
      material: texto(val(f, c.material)),
      texto: texto(val(f, c.texto)),
      cantidad: Number(val(f, c.cantidad)) || 0,
      unidad: texto(val(f, c.unidad)),
    };
    if (/PALLET/i.test(prod.texto)) cam.pallets += prod.cantidad;
    const oca = texto(val(f, c.oca)) || "Sin OCA";
    if (!cam.ocas.has(oca)) cam.ocas.set(oca, []);
    cam.ocas.get(oca).push(prod);
  }

  const camiones = [...porPatente.values()].map(({ patente, categorias, ocas, ...resto }) => ({
    patente,
    carga: {
      ...resto,
      categorias: [...categorias],
      ocas: [...ocas].map(([oca, productos]) => ({ oca, productos })),
    },
  }));
  return { camiones, omitidas };
}

/** Acarreo vigente de esa patente (para no crear dos avisos del mismo camión). */
export const acarreoDePatente = (datos, patente) =>
  patente ? vigentes(datos).find((l) => esAcarreoRuta(l) && l.patente === patente) : undefined;

/**
 * Crea un acarreo "sin ubicación" por cada camión del reporte. Si el camión ya tenía aviso,
 * solo se actualiza su carga (y si sigue sin ubicación, se renueva su tiempo en pantalla).
 * Devuelve { nuevos, actualizados }.
 */
export async function importarReporte(camiones, datos, ahora = Date.now()) {
  const expiraEn = ahora + CONFIG.horasAcarreoSinUbicacion * HORA;
  let nuevos = 0;
  let actualizados = 0;
  await Promise.all(
    camiones.map(async ({ patente, carga }) => {
      const existente = acarreoDePatente(datos, patente);
      if (existente) {
        actualizados++;
        await actualizarLlegada(existente.id, existente.eta == null ? { carga, expiraEn } : { carga });
      } else {
        nuevos++;
        await agregarLlegada({
          tipo: "recepcion", patente, origen: null, eta: null, minutos: null, km: null,
          comentario: "", parado: null, carga, expiraEn,
        });
      }
    })
  );
  return { nuevos, actualizados };
}

/** "2 OCA · 21 productos · 29 pallets". */
export function resumenCarga(carga) {
  if (!carga) return "";
  const productos = carga.ocas.reduce((s, o) => s + o.productos.length, 0);
  const partes = [`${carga.ocas.length} OCA`, `${productos} producto${productos === 1 ? "" : "s"}`];
  if (carga.pallets) partes.push(`${carga.pallets} pallets`);
  return partes.join(" · ");
}
