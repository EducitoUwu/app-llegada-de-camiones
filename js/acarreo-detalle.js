// Acarreo detalle: como la pantalla del CD pero solo con acarreo; al tocar un camión se ve su carga (OCA y productos).
import { suscribirLlegadas, vigentes } from "./store.js";
import { avisoDemo, el, faltan, hora } from "./comun.js";
import { TEXTO_ESTADO, duracion, estadoAcarreo, resumenCarga } from "./acarreo.js";

avisoDemo();

const colRuta = document.getElementById("ruta");
const colParados = document.getElementById("parados");
const colSin = document.getElementById("sin-ubicacion");
const inBuscar = document.getElementById("buscar");
const dialogo = document.getElementById("detalle");
const tituloDetalle = document.getElementById("detalle-titulo");
const cuerpoDetalle = document.getElementById("detalle-cuerpo");
const reloj = document.getElementById("reloj");

let datos = [];
let abierto = null; // id del aviso que se está viendo

const fecha = (ms) => new Date(ms).toLocaleDateString("es-CL", { weekday: "short", day: "numeric", month: "short" });
const numero = (n) => n.toLocaleString("es-CL", { maximumFractionDigits: 2 });
const nombre = (l) => (l.pallets ? `${l.pallets} pallets` : l.patente ?? "Acarreo");
const estadoDe = (l) => (l.pallets ? "en-ruta" : estadoAcarreo(l));

/** Texto en el que se busca: patente, OCA, productos, origen y comentario. */
function textoBusqueda(l) {
  const partes = [l.patente, l.origen, l.comentario, l.carga?.origen, l.carga?.empresa, l.pallets && "centro logistico"];
  for (const o of l.carga?.ocas ?? []) {
    partes.push(o.oca);
    for (const p of o.productos) partes.push(p.texto, p.material);
  }
  return sinTildes(partes.filter(Boolean).join(" "));
}
const sinTildes = (t) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function tarjeta(l, ahora) {
  const est = estadoDe(l);
  const clases = ["tarjeta", "tarjeta-carga"];
  if (est === "parado") clases.push("parado");
  else if (est === "sin-ubicacion") clases.push("estacionado");
  else if (l.eta <= ahora) clases.push("llegando");
  else if (l.eta - ahora <= 10 * 60_000) clases.push("pronto");
  const t = el("button", clases.join(" "));
  t.type = "button";
  t.addEventListener("click", () => abrir(l.id));

  const izq = el("div");
  izq.append(el("div", "titulo", nombre(l)));
  const origen = l.pallets ? "Desde Centro Logístico" : l.carga?.origen ? `Desde ${l.carga.origen}` : l.origen ?? "";
  izq.append(el("div", "detalle", [origen, resumenCarga(l.carga)].filter(Boolean).join(" · ")));
  if (l.comentario) izq.append(el("div", "comentario", `💬 ${l.comentario}`));

  const der = el("div", "tiempo");
  if (est === "parado") der.append(el("div", "faltan", "⏸ Parado"), el("div", "detalle", `le faltaban ${duracion(l.parado.restanteMin)}`));
  else if (est === "sin-ubicacion") der.append(el("div", "faltan", "Sin ubicación"), el("div", "detalle", "poner en Acarreo"));
  else der.append(el("div", "faltan", faltan(l.eta, ahora)), el("div", "detalle", hora(l.eta)));
  t.append(izq, der);
  return t;
}

function render() {
  const ahora = Date.now();
  const q = sinTildes(inBuscar.value.trim());
  const rcp = vigentes(datos, ahora).filter((l) => l.tipo === "recepcion" && (!q || textoBusqueda(l).includes(q)));
  const grupos = { "en-ruta": [], parado: [], "sin-ubicacion": [] };
  for (const l of rcp) grupos[estadoDe(l)].push(l);

  const vacio = (t) => [el("p", "vacio", q ? "Nada coincide con la búsqueda" : t)];
  const llenar = (col, lista, t) => col.replaceChildren(...(lista.length ? lista.map((l) => tarjeta(l, ahora)) : vacio(t)));
  llenar(colRuta, grupos["en-ruta"], "Sin camiones en ruta");
  llenar(colParados, grupos.parado, "Ningún camión parado");
  llenar(colSin, grupos["sin-ubicacion"], "Todos tienen ubicación");
  document.getElementById("cnt-ruta").textContent = grupos["en-ruta"].length;
  document.getElementById("cnt-parados").textContent = grupos.parado.length;
  document.getElementById("cnt-sin").textContent = grupos["sin-ubicacion"].length;
}

// ============================================================ Detalle de la carga
function abrir(id) {
  abierto = id;
  renderDetalle();
  if (!dialogo.open) dialogo.showModal();
}
dialogo.addEventListener("close", () => (abierto = null));
// Clic fuera del cuadro lo cierra.
dialogo.addEventListener("click", (e) => e.target === dialogo && dialogo.close());

function dato(dl, etiqueta, valor) {
  if (valor == null || valor === "") return;
  dl.append(el("dt", null, etiqueta), el("dd", null, String(valor)));
}

function renderDetalle() {
  const l = datos.find((x) => x.id === abierto);
  if (!l) return dialogo.open && dialogo.close();
  const ahora = Date.now();
  const est = estadoDe(l);
  tituloDetalle.replaceChildren(nombre(l), el("span", `sello-estado ${est}`, l.pallets ? "Centro Logístico" : TEXTO_ESTADO[est]));

  const dl = el("dl", "datos-carga");
  if (est === "en-ruta") dato(dl, "Llega", `${hora(l.eta)} (${faltan(l.eta, ahora)})`);
  if (est === "parado") dato(dl, "Parado desde", `${hora(l.parado.desde)} · le faltaban ${duracion(l.parado.restanteMin)}`);
  dato(dl, "Ubicación informada", l.origen);
  if (l.km) dato(dl, "Distancia", `${Math.round(l.km)} km`);
  const c = l.carga;
  if (c) {
    dato(dl, "Origen (reporte)", c.origen);
    dato(dl, "Empresa", c.empresa);
    dato(dl, "Categoría", c.categorias?.join(", "));
    if (c.fecha) dato(dl, "Fecha de despacho", fecha(c.fecha));
    if (c.diasAtraso != null) dato(dl, "Días de atraso (reporte)", c.diasAtraso);
    if (c.pallets) dato(dl, "Pallets", c.pallets);
  }
  const nodos = [dl];
  if (l.comentario) nodos.push(el("p", "comentario-detalle", `💬 ${l.comentario}`));

  if (!c?.ocas?.length) {
    nodos.push(el("p", "vacio", l.pallets ? "Pallets desde el Centro Logístico: sin detalle de productos." : "Este acarreo se ingresó a mano: no tiene OCA ni productos (vienen del reporte de tránsito)."));
  }
  for (const o of c?.ocas ?? []) {
    const bloque = el("section", "bloque-oca");
    bloque.append(el("h3", null, `OCA ${o.oca}`));
    const tabla = el("table", "tabla-productos");
    const cab = el("tr");
    for (const h of ["Material", "Producto", "Cantidad", "Unidad"]) cab.append(el("th", null, h));
    tabla.append(el("thead"));
    tabla.tHead.append(cab);
    const cuerpo = el("tbody");
    for (const p of o.productos) {
      const tr = el("tr");
      tr.append(el("td", "codigo", p.material), el("td", null, p.texto), el("td", "num", numero(p.cantidad)), el("td", null, p.unidad));
      cuerpo.append(tr);
    }
    tabla.append(cuerpo);
    // Totales por unidad (CJA, UN, PAC…).
    const totales = new Map();
    for (const p of o.productos) totales.set(p.unidad, (totales.get(p.unidad) ?? 0) + p.cantidad);
    const pie = el("tfoot");
    const tr = el("tr");
    tr.append(el("td", null, ""), el("td", null, "Total"), el("td", "num", [...totales].map(([u, n]) => `${numero(n)} ${u}`).join(" · ")), el("td", null, ""));
    pie.append(tr);
    tabla.append(pie);
    bloque.append(tabla);
    nodos.push(bloque);
  }
  cuerpoDetalle.replaceChildren(...nodos);
}

inBuscar.addEventListener("input", render);
// acarreo-detalle.html#<id> abre directamente ese camión (desde «Ver carga» en Acarreo).
let pendienteHash = decodeURIComponent(location.hash.slice(1)) || null;
suscribirLlegadas((d) => {
  datos = d;
  render();
  if (pendienteHash && datos.some((l) => l.id === pendienteHash)) {
    abrir(pendienteHash);
    pendienteHash = null;
    history.replaceState(null, "", location.pathname);
  } else if (abierto) renderDetalle();
});
// Las tarjetas se redibujan cada 15 s (no cada segundo, para no perder un toque mientras se redibujan).
const tic = () => (reloj.textContent = new Date().toLocaleTimeString("es-CL"));
tic();
setInterval(tic, 1000);
setInterval(() => {
  render();
  if (abierto) renderDetalle();
}, 15_000);
