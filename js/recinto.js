// Camiones dentro del CD según las barreras de Safe Card (vía la función de Netlify /api/recinto).
import { CONFIG } from "./config.js";

/** Lee los eventos de entrada/salida: [{ placa, tipo: "in"|"out", fecha (ms) }]. */
export async function leerEventos() {
  const res = await fetch(CONFIG.recintoUrl, { cache: "no-store" });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error ?? `HTTP ${res.status}`);
  return d.eventos ?? [];
}

export const normalizarPatente = (v) => String(v ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

/**
 * Empareja entradas y salidas por patente.
 * Tolera registros faltantes de portería: una salida sin entrada se ignora, y un camión
 * "adentro" por más de `CONFIG.horasMaxRecinto` se descarta (probablemente faltó su salida).
 * Devuelve { adentro: [{ placa, entrada }], estadias: [{ placa, entrada, salida }], salidasSinEntrada: [fecha] }.
 */
export function calcularRecinto(eventos, ahora = Date.now()) {
  const abiertos = new Map();
  const estadias = [];
  const salidasSinEntrada = [];
  for (const e of [...eventos].sort((a, b) => a.fecha - b.fecha)) {
    if (e.tipo === "in") {
      abiertos.set(e.placa, e.fecha);
    } else if (abiertos.has(e.placa)) {
      estadias.push({ placa: e.placa, entrada: abiertos.get(e.placa), salida: e.fecha });
      abiertos.delete(e.placa);
    } else {
      salidasSinEntrada.push(e.fecha);
    }
  }
  const limite = ahora - CONFIG.horasMaxRecinto * 3_600_000;
  const adentro = [...abiertos]
    .filter(([, entrada]) => entrada > limite)
    .map(([placa, entrada]) => ({ placa, entrada }))
    .sort((a, b) => a.entrada - b.entrada);
  return { adentro, estadias, salidasSinEntrada };
}

/** Estacionado: lleva más de `CONFIG.minutosEstacionado` adentro (ya no es un recargue en curso). */
export const esEstacionado = (entrada, ahora = Date.now()) =>
  ahora - entrada >= CONFIG.minutosEstacionado * 60_000;

const HORA = 3_600_000;
const MIN = 60_000;

/**
 * KPIs de las últimas `horas` horas a partir de los eventos de barrera.
 * Solo cuentan estadías terminadas: un camión que lleva menos de `minutosEstacionado` adentro todavía
 * puede estar recargando o haber llegado a estacionarse por el día, así que no se sabe qué es.
 * Un recargue cuenta en el período si terminó (salió) dentro de él y duró de 3 min a `minutosEstacionado`.
 */
export function kpisPeriodo(eventos, horas, ahora = Date.now()) {
  const desde = ahora - horas * HORA;
  const { adentro, estadias, salidasSinEntrada } = calcularRecinto(eventos, ahora);
  const limite = CONFIG.minutosEstacionado * MIN;
  const recargues = estadias
    .filter((s) => s.salida >= desde && s.salida - s.entrada >= 3 * MIN && s.salida - s.entrada < limite)
    .map((s) => ({ ...s, min: (s.salida - s.entrada) / MIN }))
    .sort((a, b) => b.min - a.min);
  // Entraron en el período y se quedaron 1 h 30 o más (ya salieron o siguen adentro).
  const estacionados =
    estadias.filter((s) => s.entrada >= desde && s.salida - s.entrada >= limite).length +
    adentro.filter((a) => a.entrada >= desde && esEstacionado(a.entrada, ahora)).length;
  const sinDefinir = adentro.filter((a) => !esEstacionado(a.entrada, ahora)).length;
  const entradas = eventos.filter((e) => e.tipo === "in" && e.fecha >= desde);
  const salidas = eventos.filter((e) => e.tipo === "out" && e.fecha >= desde);

  // Entradas por hora del reloj.
  const porHora = [];
  for (let h = Math.floor(desde / HORA) * HORA; h <= ahora; h += HORA) {
    porHora.push({ hora: h, entradas: entradas.filter((e) => e.fecha >= h && e.fecha < h + HORA).length });
  }
  const peak = porHora.reduce((a, b) => (b.entradas > a.entradas ? b : a), { entradas: 0, hora: null });

  // Máximo de camiones recargando a la vez (solo recargues terminados).
  const puntos = recargues
    .flatMap((r) => [[Math.max(r.entrada, desde), 1], [r.salida, -1]])
    .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let actual = 0;
  let simultaneos = 0;
  for (const [, d] of puntos) simultaneos = Math.max(simultaneos, (actual += d));

  const mins = recargues.map((r) => r.min).sort((a, b) => a - b);
  const mediana = mins.length ? (mins[(mins.length - 1) >> 1] + mins[mins.length >> 1]) / 2 : null;
  return {
    desde,
    hasta: ahora,
    recargues,
    promedio: mins.length ? mins.reduce((a, b) => a + b, 0) / mins.length : null,
    mediana,
    sobreDemora: mins.filter((m) => m >= CONFIG.minutosDemora).length,
    estacionados,
    sinDefinir,
    entradas: entradas.length,
    salidas: salidas.length,
    camiones: new Set(entradas.map((e) => e.placa)).size,
    porHora,
    peak: peak.entradas ? peak : null,
    simultaneos,
    sinEntrada: salidasSinEntrada.filter((f) => f >= desde).length,
  };
}
