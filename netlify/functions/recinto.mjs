// Intermediario de solo lectura hacia Safe Card (CCUSafe).
//
// La clave de la API va en la variable de entorno SAFECARD_API_KEY de Netlify, nunca en la página
// (con esa clave también se puede modificar la lista negra).
// Devuelve solo patente, tipo de movimiento y hora: sin RUT ni nombres de conductores.
// La respuesta queda en la caché de Netlify 60 s, así varias pantallas del CD hacen una sola consulta.

const API = "https://www.cccsafe.cl/api/v1/viajes/porteo";
const CENTRO = "COQUIMBO";
const HORAS_ATRAS = 72; // cubre camiones estacionados o fuera de servicio por varios días

export default async () => {
  const key = globalThis.Netlify?.env?.get("SAFECARD_API_KEY") ?? process.env.SAFECARD_API_KEY;
  if (!key) return json({ error: "Falta la variable SAFECARD_API_KEY en Netlify." }, 503, 30);

  const desde = new Date(Date.now() - HORAS_ATRAS * 3_600_000).toISOString().replace(/\.\d+Z$/, "Z");
  const eventos = [];
  try {
    for (let page = 0; page < 5; page++) {
      const p = new URLSearchParams({ desde, centro_id: CENTRO, page: String(page), page_size: "1000" });
      const res = await fetch(`${API}?${p}`, {
        headers: { "X-Api-Key": key },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) return json({ error: `Safe Card respondió HTTP ${res.status}` }, 502, 30);
      const d = await res.json();
      for (const e of d.data ?? []) {
        const placa = String(e.license_plate || e.placa || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        const fecha = Date.parse(e.fecha_evento);
        if (placa && fecha && (e.movement_type === "in" || e.movement_type === "out")) {
          eventos.push({ placa, tipo: e.movement_type, fecha });
        }
      }
      if (!d.has_more) break;
    }
  } catch (err) {
    return json({ error: `No se pudo consultar Safe Card: ${err.message ?? err}` }, 502, 30);
  }

  eventos.sort((a, b) => a.fecha - b.fecha);
  return json({ centro: CENTRO, generado: Date.now(), eventos });
};

function json(body, status = 200, cacheSegundos = 60) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Netlify-CDN-Cache-Control": `public, durable, s-maxage=${cacheSegundos}, stale-while-revalidate=60`,
    },
  });
}

export const config = { path: "/api/recinto" };
