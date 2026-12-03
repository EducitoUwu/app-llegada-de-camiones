// KPIs del CD a partir de las barreras de Safe Card (mismos datos que la pantalla del CD).
import { CONFIG } from "./config.js";
import { suscribirFlota } from "./store.js";
import { kpisPeriodo, leerEventos } from "./recinto.js";
import { el, hora } from "./comun.js";

let flota = [];
let eventos = null; // null = Safe Card aún no responde
let errorSafecard = null;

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
    tile("Hora peak", k.peak ? `${new Date(k.peak.hora).getHours()} a ${(new Date(k.peak.hora).getHours() + 1) % 24} h` : "—", k.peak ? plural(k.peak.entradas, "entrada", "entradas") : null),
    tile("Máximo a la vez", String(k.simultaneos), "Camiones recargando al mismo tiempo (recargues terminados)"),
    tile("Se quedaron estacionados", String(k.estacionados), k.sinDefinir ? `Más de 1 h 30 adentro · ${k.sinDefinir} recién entrados aún sin contar` : "Más de 1 h 30 adentro", "gris"),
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

for (const b of document.querySelectorAll("#kpis-ventana button")) {
  b.addEventListener("click", () => {
    horasKpis = +b.dataset.h;
    renderKpis();
  });
}

async function actualizar() {
  try {
    eventos = await leerEventos();
    errorSafecard = null;
  } catch (err) {
    console.warn("Safe Card:", err);
    errorSafecard = err;
  }
  renderKpis();
}

suscribirFlota((f) => {
  flota = f;
  if (eventos) renderKpis();
});
if (CONFIG.recintoUrl) {
  actualizar();
  setInterval(actualizar, CONFIG.segundosRecinto * 1000);
} else {
  cuerpoKpis.replaceChildren(el("p", "vacio", "Safe Card no está configurado (recintoUrl en js/config.js)."));
}
