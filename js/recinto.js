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
 * Devuelve { adentro: [{ placa, entrada }], estadias: [{ placa, entrada, salida }] }.
 */
export function calcularRecinto(eventos, ahora = Date.now()) {
  const abiertos = new Map();
  const estadias = [];
  for (const e of [...eventos].sort((a, b) => a.fecha - b.fecha)) {
    if (e.tipo === "in") {
      abiertos.set(e.placa, e.fecha);
    } else if (abiertos.has(e.placa)) {
      estadias.push({ placa: e.placa, entrada: abiertos.get(e.placa), salida: e.fecha });
      abiertos.delete(e.placa);
    }
  }
  const limite = ahora - CONFIG.horasMaxRecinto * 3_600_000;
  const adentro = [...abiertos]
    .filter(([, entrada]) => entrada > limite)
    .map(([placa, entrada]) => ({ placa, entrada }))
    .sort((a, b) => a.entrada - b.entrada);
  return { adentro, estadias };
}

/** Recargue nocturno: entró en la tarde/noche, o lleva más de 3 h (se queda hasta la mañana). */
export function esNocturno(entrada, ahora = Date.now()) {
  const h = new Date(entrada).getHours();
  return h >= CONFIG.horaInicioNocturno || h < 5 || ahora - entrada > 3 * 3_600_000;
}
