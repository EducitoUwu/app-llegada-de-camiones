import { CONFIG } from "./config.js";
import { ocultarEstadia, suscribirFlota, suscribirLlegadas, suscribirOcultos, vigentes } from "./store.js";
import { calcularRecinto, esEstacionado, leerEventos } from "./recinto.js";
import { avisoDemo, el, faltan, hora } from "./comun.js";
import { duracion as duracionMin } from "./acarreo.js";

avisoDemo();

const colRecarga = document.getElementById("recarga");
const colRecepcion = document.getElementById("recepcion");
const colRecinto = document.getElementById("recinto");
const colEstacionados = document.getElementById("estacionados");
const seccionRecinto = document.getElementById("seccion-recinto");
const seccionEstacionados = document.getElementById("seccion-estacionados");
const cntEstacionados = document.getElementById("cnt-estacionados");
const cntRecarga = document.getElementById("cnt-recarga");
const cntRecepcion = document.getElementById("cnt-recepcion");
const cntRecinto = document.getElementById("cnt-recinto");
const estadoSafecard = document.getElementById("estado-safecard");
const reloj = document.getElementById("reloj");

let datos = [];
let flota = [];
let eventos = null; // null = Safe Card aún no responde
let errorSafecard = null;
// Estadías quitadas con la ✕ ("PATENTE@entrada"): las de Firebase (todas las pantallas) y las quitadas aquí,
// que se ocultan al tiro aunque Firebase aún no responda.
let ocultos = new Set();
const quitadasAqui = new Set();
const claveEstadia = (c) => `${c.placa}@${c.entrada}`;
const oculta = (c) => ocultos.has(claveEstadia(c)) || quitadasAqui.has(claveEstadia(c));

// Estadías ("patente@entrada") que se sabe que terminaron aunque no haya salida registrada.
const CLAVE_SALIDOS = "ccu-cd-salidos-sin-registro";
const salioSinRegistro = new Set(JSON.parse(localStorage.getItem(CLAVE_SALIDOS) ?? "[]"));
function guardarSalidos(enRecinto) {
  const vigentesAdentro = new Set(enRecinto.map((c) => `${c.placa}@${c.entrada}`));
  for (const k of salioSinRegistro) if (eventos && !vigentesAdentro.has(k)) salioSinRegistro.delete(k); // ya no hace falta
  localStorage.setItem(CLAVE_SALIDOS, JSON.stringify([...salioSinRegistro]));
}

function estado(eta, ahora) {
  const min = (eta - ahora) / 60_000;
  if (min <= 0) return "llegando";
  if (min <= 10) return "pronto";
  return "lejos";
}

/** "23 min" o "1 h 05 min". */
function duracion(ms) {
  const min = Math.max(0, Math.floor(ms / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;
}

function tarjeta(l, ahora) {
  if (l.parado) return tarjetaParado(l);
  const t = el("article", `tarjeta ${estado(l.eta, ahora)}${l.prioridad ? " prioridad" : ""}`);
  const izq = el("div");
  if (l.tipo === "recarga") {
    const titulo = el("div", "titulo", l.camion);
    if (l.prioridad) titulo.append(el("span", "sello-prioridad", "★ PRIORIDAD"));
    izq.append(titulo);
  } else {
    if (l.pallets) izq.append(el("div", "titulo", `${l.pallets} pallets`), el("div", "detalle", "Desde Centro Logístico"));
    else izq.append(el("div", "titulo", l.patente ?? "Acarreo"), el("div", "detalle", `Acarreo en ruta${l.km ? ` · ${Math.round(l.km)} km` : ""}`));
    if (l.comentario) izq.append(el("div", "comentario", `💬 ${l.comentario}`));
  }
  const der = el("div", "tiempo");
  der.append(el("div", "faltan", faltan(l.eta, ahora)), el("div", "detalle", hora(l.eta)));
  t.append(izq, der);
  return t;
}

/** Acarreo parado en ruta: la cuenta regresiva queda detenida. */
function tarjetaParado(l) {
  const t = el("article", "tarjeta parado");
  const izq = el("div");
  izq.append(el("div", "titulo", l.patente ?? "Acarreo"), el("div", "detalle", `Parado en ruta desde las ${hora(l.parado.desde)}`));
  if (l.comentario) izq.append(el("div", "comentario", `💬 ${l.comentario}`));
  const der = el("div", "tiempo");
  der.append(el("div", "faltan", "⏸ Parado"), el("div", "detalle", `le faltaban ${duracionMin(l.parado.restanteMin)}`));
  t.append(izq, der);
  return t;
}

/** Tarjeta de un camión que está dentro del CD según Safe Card. */
function tarjetaRecinto(c, ahora) {
  const estacionado = esEstacionado(c.entrada, ahora);
  const min = (ahora - c.entrada) / 60_000;
  // Más de 20 min adentro: amarillo; más de 30: rojo (CONFIG.minutosAmarillo / minutosRojo).
  const demorado = !estacionado && min >= CONFIG.minutosRojo;
  const lento = !estacionado && !demorado && min >= CONFIG.minutosAmarillo;
  const clases = ["tarjeta", "adentro"];
  if (estacionado) clases.push("estacionado");
  if (demorado) clases.push("demorado");
  if (lento) clases.push("lento");
  if (c.aviso?.prioridad && !estacionado) clases.push("prioridad");
  const t = el("article", clases.join(" "));

  const izq = el("div");
  const titulo = el("div", "titulo", c.numero ?? c.placa);
  if (c.aviso?.prioridad && !estacionado) titulo.append(el("span", "sello-prioridad", "★ PRIORIDAD"));
  izq.append(titulo);
  let detalle = `${c.numero ? c.placa : "Sin N° en la flota"} · entró ${hora(c.entrada)}`;
  if (c.aviso && !estacionado) {
    const dif = Math.round((c.entrada - c.aviso.eta) / 60_000);
    detalle += ` · avisado, ${dif === 0 ? "a la hora estimada" : dif > 0 ? `${dif} min tarde` : `${-dif} min antes`}`;
  }
  izq.append(el("div", "detalle", detalle));

  const der = el("div", "tiempo");
  const estadoTxt = estacionado ? "Estacionado" : demorado ? "Demorado" : lento ? `Más de ${CONFIG.minutosAmarillo} min` : "En recarga";
  der.append(el("div", "faltan", duracion(ahora - c.entrada)), el("div", "detalle", estadoTxt));
  t.append(izq, der, botonQuitar(c));
  return t;
}

/** ✕ para quitar de la pantalla un camión que ya salió (la barrera no registró su salida). */
function botonQuitar(c) {
  const b = el("button", "quitar", "✕");
  b.type = "button";
  b.title = "Quitar de la pantalla";
  b.setAttribute("aria-label", `Quitar ${c.numero ?? c.placa} de la pantalla`);
  b.addEventListener("click", async () => {
    const nombre = c.numero ? `${c.numero} (${c.placa})` : c.placa;
    if (!confirm(`¿Quitar ${nombre} de la pantalla?\n\nÚsalo cuando el camión ya no está en el CD (salió y no se registró la salida). Si vuelve a entrar, aparece de nuevo.`)) return;
    const clave = claveEstadia(c);
    quitadasAqui.add(clave);
    render();
    try {
      await ocultarEstadia(clave, c.entrada + CONFIG.horasMaxRecinto * 3_600_000);
    } catch (err) {
      console.error(err);
      alert(`Se quitó solo de esta pantalla: no se pudo guardar (${err.message}).`);
    }
  });
  return b;
}

function render() {
  const ahora = Date.now();
  reloj.textContent = new Date(ahora).toLocaleTimeString("es-CL");
  const v = vigentes(datos, ahora);
  // Un camión, un aviso: si se informó dos veces, vale el último enviado.
  const enviadoEn = (l) => l.eta - (l.minutos ?? 0) * 60_000;
  const ultimo = new Map();
  for (const l of v) {
    if (l.tipo !== "recarga") continue;
    const otro = ultimo.get(l.camion);
    if (!otro || enviadoEn(l) >= enviadoEn(otro)) ultimo.set(l.camion, l);
  }
  let rec = v.filter((l) => l.tipo === "recarga" && ultimo.get(l.camion) === l);
  // Recepción: los acarreos aún sin ubicación (cargados del reporte) se ven en «Acarreo detalle»; los parados, al final.
  const rcp = v
    .filter((l) => l.tipo === "recepcion" && l.eta != null)
    .sort((a, b) => Boolean(a.parado) - Boolean(b.parado));

  // ---- Safe Card: quién está adentro, y qué avisos ya llegaron.
  if (CONFIG.recintoUrl) {
    seccionRecinto.hidden = false;
    const porPatente = new Map(flota.map((c) => [c.patente, c.numero]));
    const porNumero = new Map(flota.map((c) => [c.numero, c.patente]));
    const adentro = eventos ? calcularRecinto(eventos, ahora).adentro : [];
    const enRecinto = adentro
      .filter((a) => !oculta(a))
      .map((a) => ({ ...a, numero: porPatente.get(a.placa) ?? null }));

    // Un aviso de recarga "llegó" si su camión entró después de que se envió el aviso (5 min de margen).
    rec = rec.filter((l) => {
      const placa = porNumero.get(l.camion);
      const enviado = l.eta - (l.minutos ?? 0) * 60_000;
      const c = placa && enRecinto.find((x) => x.placa === placa && x.entrada >= enviado - 5 * 60_000);
      if (c) c.aviso = l;
      return !c;
    });

    // En el CD (operativos): avisados primero, luego por hora de entrada. Estacionados: los más recientes arriba.
    const operativos = enRecinto
      .filter((c) => !esEstacionado(c.entrada, ahora))
      .sort((a, b) => Boolean(b.aviso) - Boolean(a.aviso) || a.entrada - b.entrada);
    // Estacionados o sin salida registrada. Si Distribución avisa un recargue de ese camión después de su
    // entrada, es que ya salió (el guardia no registró la salida): se saca de la lista y queda recordado.
    for (const l of datos) {
      if (l.tipo !== "recarga") continue;
      const placa = porNumero.get(l.camion);
      const enviado = l.eta - (l.minutos ?? 0) * 60_000;
      for (const c of enRecinto) if (c.placa === placa && c.entrada < enviado - 5 * 60_000) salioSinRegistro.add(`${c.placa}@${c.entrada}`);
    }
    guardarSalidos(enRecinto);
    const estacionados = enRecinto
      .filter((c) => esEstacionado(c.entrada, ahora) && !salioSinRegistro.has(`${c.placa}@${c.entrada}`))
      .sort((a, b) => b.entrada - a.entrada);

    const vacio = (t) => [el("p", "vacio", eventos ? t : "Consultando Safe Card…")];
    colRecinto.replaceChildren(
      ...(operativos.length ? operativos.map((c) => tarjetaRecinto(c, ahora)) : vacio("No hay camiones recargando"))
    );
    colEstacionados.replaceChildren(
      ...(estacionados.length ? estacionados.map((c) => tarjetaRecinto(c, ahora)) : vacio("No hay camiones sin salida registrada"))
    );
    seccionEstacionados.hidden = false;
    cntRecinto.textContent = operativos.length;
    cntEstacionados.textContent = estacionados.length;
    estadoSafecard.textContent = errorSafecard ? "⚠ Safe Card sin conexión" : "";
  }

  colRecarga.replaceChildren(...(rec.length ? rec.map((l) => tarjeta(l, ahora)) : [el("p", "vacio", "Sin camiones en camino")]));
  colRecepcion.replaceChildren(...(rcp.length ? rcp.map((l) => tarjeta(l, ahora)) : [el("p", "vacio", "Sin camiones en camino")]));

  cntRecarga.textContent = rec.length;
  const pallets = rcp.reduce((s, l) => s + (l.pallets || 0), 0);
  cntRecepcion.textContent = rcp.length ? `${rcp.length} · ${pallets} pallets` : "0";
}

async function actualizarRecinto() {
  try {
    eventos = await leerEventos();
    errorSafecard = null;
  } catch (err) {
    console.warn("Safe Card:", err);
    errorSafecard = err;
  }
  render();
}

suscribirLlegadas((d) => {
  datos = d;
  render();
});
suscribirFlota((f) => {
  flota = f;
  render();
});
suscribirOcultos((o) => {
  ocultos = o;
  render();
});
if (CONFIG.recintoUrl) {
  actualizarRecinto();
  setInterval(actualizarRecinto, CONFIG.segundosRecinto * 1000);
}
// El reloj cada segundo; las tarjetas cada 10 s (así no se pierde un toque en la ✕ mientras se redibujan).
setInterval(() => (reloj.textContent = new Date().toLocaleTimeString("es-CL")), 1000);
setInterval(render, 10_000);
