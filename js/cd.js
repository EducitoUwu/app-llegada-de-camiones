import { CONFIG } from "./config.js";
import { suscribirFlota, suscribirLlegadas, vigentes } from "./store.js";
import { calcularRecinto, esEstacionado, kpisPeriodo, leerEventos } from "./recinto.js";
import { avisoDemo, el, faltan, hora } from "./comun.js";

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
  const t = el("article", `tarjeta ${estado(l.eta, ahora)}${l.prioridad ? " prioridad" : ""}`);
  const izq = el("div");
  if (l.tipo === "recarga") {
    const titulo = el("div", "titulo", l.camion);
    if (l.prioridad) titulo.append(el("span", "sello-prioridad", "★ PRIORIDAD"));
    izq.append(titulo);
  } else {
    izq.append(el("div", "titulo", `${l.pallets} pallets`), el("div", "detalle", "Desde Centro Logístico"));
  }
  const der = el("div", "tiempo");
  der.append(el("div", "faltan", faltan(l.eta, ahora)), el("div", "detalle", hora(l.eta)));
  t.append(izq, der);
  return t;
}

/** Tarjeta de un camión que está dentro del CD según Safe Card. */
function tarjetaRecinto(c, ahora) {
  const estacionado = esEstacionado(c.entrada, ahora);
  const min = (ahora - c.entrada) / 60_000;
  // Solo un recargue avisado por Distribución puede estar "demorado".
  const demorado = Boolean(c.aviso) && !estacionado && min >= CONFIG.minutosDemora;
  const clases = ["tarjeta", "adentro"];
  if (estacionado) clases.push("estacionado");
  if (demorado) clases.push("demorado");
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
  const estadoTxt = estacionado ? "Estacionado" : demorado ? "Demorado" : "En recarga";
  der.append(el("div", "faltan", duracion(ahora - c.entrada)), el("div", "detalle", estadoTxt));
  t.append(izq, der);
  return t;
}

function render() {
  const ahora = Date.now();
  reloj.textContent = new Date(ahora).toLocaleTimeString("es-CL");
  const v = vigentes(datos, ahora);
  let rec = v.filter((l) => l.tipo === "recarga");
  const rcp = v.filter((l) => l.tipo === "recepcion");

  // ---- Safe Card: quién está adentro, y qué avisos ya llegaron.
  if (CONFIG.recintoUrl) {
    seccionRecinto.hidden = false;
    const porPatente = new Map(flota.map((c) => [c.patente, c.numero]));
    const porNumero = new Map(flota.map((c) => [c.numero, c.patente]));
    const adentro = eventos ? calcularRecinto(eventos, ahora).adentro : [];
    const enRecinto = adentro.map((a) => ({ ...a, numero: porPatente.get(a.placa) ?? null }));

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

// ============================================================ KPIs del día (botón al pie)
const dlgKpis = document.getElementById("kpis");
const cuerpoKpis = document.getElementById("kpis-cuerpo");
let horasKpis = 12;

const nombre = (placa) => flota.find((c) => c.patente === placa)?.numero ?? placa;
const minTxt = (m) => (m == null ? "—" : `${Math.round(m)} min`);
const horaRango = (ms) => { const h = new Date(ms).getHours(); return `${h}:00 a ${(h + 1) % 24}:00`; };
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

function tile(etiqueta, valor, nota, clase = "") {
  const t = el("div", `kpi-tile ${clase}`.trim());
  t.append(el("span", "kpi-etiqueta", etiqueta), el("span", "kpi-valor", valor));
  if (nota) t.append(el("span", "kpi-nota", nota));
  return t;
}

function renderKpis() {
  const ahora = Date.now();
  document.getElementById("kpis-horas").textContent = horasKpis;
  for (const b of document.querySelectorAll("#kpis-ventana button")) b.classList.toggle("activo", +b.dataset.h === horasKpis);
  if (!eventos) {
    cuerpoKpis.replaceChildren(el("p", "vacio", errorSafecard ? "Safe Card sin conexión: no hay datos para calcular." : "Consultando Safe Card…"));
    return;
  }
  const k = kpisPeriodo(eventos, horasKpis, ahora);
  document.getElementById("kpis-rango").textContent = `Desde las ${hora(k.desde)} hasta ahora (${hora(ahora)}) · según las barreras de Safe Card`;

  const masLargo = k.recargues[0];
  const pctDemora = k.recargues.length ? Math.round((100 * k.sobreDemora) / k.recargues.length) : 0;
  const tiles = el("div", "kpi-grilla");
  tiles.append(
    tile("Recargues terminados", String(k.recargues.length), `${plural(k.camiones, "camión distinto entró", "camiones distintos entraron")}`),
    tile("Estadía promedio", minTxt(k.promedio), k.mediana != null ? `Mediana ${minTxt(k.mediana)}` : "Sin recargues en el período"),
    tile("Recargue más largo", masLargo ? minTxt(masLargo.min) : "—", masLargo ? `${nombre(masLargo.placa)} · entró ${hora(masLargo.entrada)}` : null),
    tile(`Más de ${CONFIG.minutosDemora} min`, String(k.sobreDemora), k.recargues.length ? `${pctDemora} % de los recargues` : null, k.sobreDemora ? "alerta" : ""),
    tile("Hora peak", k.peak ? horaRango(k.peak.hora) : "—", k.peak ? plural(k.peak.entradas, "entrada", "entradas") : null),
    tile("Máximo a la vez", String(k.simultaneos), "Camiones recargando al mismo tiempo"),
    tile("Ahora en el CD", String(k.enCurso), `${plural(k.estacionadosAhora, "estacionado", "estacionados")} o sin salida registrada`),
    tile("Entradas / salidas", `${k.entradas} / ${k.salidas}`, k.sinEntrada ? plural(k.sinEntrada, "salida sin entrada registrada", "salidas sin entrada registrada") : "Registro de portería completo", k.sinEntrada ? "aviso" : "")
  );

  // Entradas por hora
  const max = Math.max(1, ...k.porHora.map((h) => h.entradas));
  const barras = el("div", "kpi-horas");
  for (const h of k.porHora) {
    const col = el("div", `kpi-col${k.peak && h.hora === k.peak.hora ? " peak" : ""}`);
    const barra = el("div", "kpi-barra");
    barra.style.height = `${(100 * h.entradas) / max}%`;
    col.title = `${horaRango(h.hora)}: ${plural(h.entradas, "entrada", "entradas")}`;
    col.append(el("span", "kpi-n", h.entradas ? String(h.entradas) : ""), barra, el("span", "kpi-h", String(new Date(h.hora).getHours())));
    barras.append(col);
  }

  const bloqueHoras = el("section", "kpi-bloque");
  bloqueHoras.append(el("h3", null, "Entradas por hora"), barras);

  const bloqueLargos = el("section", "kpi-bloque");
  bloqueLargos.append(el("h3", null, "Recargues más largos"));
  const lista = el("ol", "kpi-lista");
  for (const r of k.recargues.slice(0, 5)) {
    const li = el("li", r.min >= CONFIG.minutosDemora ? "alerta" : "");
    li.append(el("strong", null, nombre(r.placa)), el("span", null, `${hora(r.entrada)} → ${hora(r.salida)}`), el("b", null, minTxt(r.min)));
    lista.append(li);
  }
  bloqueLargos.append(k.recargues.length ? lista : el("p", "vacio", "Ningún recargue terminado en el período."));

  const abajo = el("div", "kpi-abajo");
  abajo.append(bloqueHoras, bloqueLargos);
  cuerpoKpis.replaceChildren(tiles, abajo);
}

document.getElementById("btn-kpis").addEventListener("click", () => {
  renderKpis();
  dlgKpis.showModal();
});
document.getElementById("kpis-cerrar").addEventListener("click", () => dlgKpis.close());
dlgKpis.addEventListener("click", (e) => {
  if (e.target === dlgKpis) dlgKpis.close(); // clic fuera del panel
});
for (const b of document.querySelectorAll("#kpis-ventana button")) {
  b.addEventListener("click", () => {
    horasKpis = +b.dataset.h;
    renderKpis();
  });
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
  if (dlgKpis.open) renderKpis();
}

suscribirLlegadas((d) => {
  datos = d;
  render();
});
suscribirFlota((f) => {
  flota = f;
  render();
});
if (CONFIG.recintoUrl) {
  document.getElementById("pie-kpis").hidden = false;
  actualizarRecinto();
  setInterval(actualizarRecinto, CONFIG.segundosRecinto * 1000);
}
setInterval(render, 1000);
