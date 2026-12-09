import { CONFIG } from "./config.js";
import { actualizarLlegada, agregarLlegada, eliminarLlegada, suscribirLlegadas, vigentes } from "./store.js";
import { avisoDemo, boton, el, faltan, hora, listaAvisos, mensaje } from "./comun.js";
import { proveedor, selectorUbicacion } from "./ubicacion.js";
import { normalizarPatente } from "./recinto.js";
import {
  acarreoDePatente, duracion, esAcarreoRuta, estadoAcarreo, importarReporte, leerReporte, parar, reanudar, resumenCarga,
} from "./acarreo.js";

avisoDemo();

const botones = document.getElementById("botones");
const msg = document.getElementById("mensaje");
const lista = document.getElementById("lista");
const msgLista = document.getElementById("mensaje-lista");
document.getElementById("minutos-cl").textContent = CONFIG.minutosCL;

// ============================================================ Pestañas (CL / otra ciudad / Excel / camiones)
const pestanas = [...document.querySelectorAll(".pestanas [role=tab]")];
const HASH = { "panel-cl": "cl", "panel-ruta": "ciudad", "panel-reporte": "excel", "panel-lista": "camiones" };
let alMostrar = {}; // panel → función a ejecutar al mostrarlo

function mostrarPanel(id, { enfocar = false } = {}) {
  for (const t of pestanas) {
    const activa = t.dataset.panel === id;
    t.setAttribute("aria-selected", activa);
    t.classList.toggle("activa", activa);
    document.getElementById(t.dataset.panel).hidden = !activa;
  }
  history.replaceState(null, "", `#${HASH[id]}`);
  alMostrar[id]?.();
  if (enfocar) document.querySelector(".pestanas").scrollIntoView({ behavior: "smooth", block: "start" });
}
pestanas.forEach((t) => t.addEventListener("click", () => mostrarPanel(t.dataset.panel)));

async function enviar(pallets, b) {
  const todos = botones.querySelectorAll("button");
  todos.forEach((x) => (x.disabled = true));
  try {
    const eta = Date.now() + CONFIG.minutosCL * 60_000;
    await agregarLlegada({ tipo: "recepcion", pallets, eta });
    mensaje(msg, `Enviado: camión con ${pallets} pallets llega aprox. a las ${hora(eta)}`);
  } catch (err) {
    console.error(err);
    mensaje(msg, `Error al enviar: ${err.message}`, "error");
  } finally {
    // Pequeña pausa para evitar doble toque accidental.
    setTimeout(() => todos.forEach((x) => (x.disabled = false)), 1500);
    b.blur();
  }
}

for (const n of CONFIG.palletsOpciones) {
  const b = boton(`${n} pallets`, "boton-grande");
  b.addEventListener("click", () => enviar(n, b));
  botones.append(b);
}

// ============================================================ Acarreo desde otra ciudad (ubicación → hora de llegada)
const form = document.getElementById("form");
const inPatente = document.getElementById("patente");
const infoPatente = document.getElementById("info-patente");
const inComentario = document.getElementById("comentario");
const inUbicacion = document.getElementById("ubicacion");
const inMinutos = document.getElementById("minutos");
const btn = document.getElementById("enviar");
const msgRuta = document.getElementById("mensaje-ruta");
const cajaEditando = document.getElementById("editando");
const txtEditando = document.getElementById("editando-texto");

if (!proveedor) {
  inMinutos.required = true;
  document.getElementById("nota-manual").textContent = "Sin API de rutas configurada: ingresa los minutos estimados a mano.";
}

const ubic = selectorUbicacion({
  mapaId: "mapa", input: inUbicacion, btnBuscar: document.getElementById("buscar"), msg: msgRuta,
  textoBoton: "Calcular y enviar", sufijo: ", Chile", zoom: 6,
});

alMostrar["panel-ruta"] = () => ubic.refrescar();

let editando = null; // aviso de acarreo que se está modificando, o null

const nombreAcarreo = (l) => `acarreo ${l.patente ?? `que venía de ${l.origen}`}`;

function empezarEdicion(l) {
  editando = l;
  inPatente.value = l.patente ?? "";
  mostrarInfoPatente();
  inComentario.value = l.comentario ?? "";
  inUbicacion.value = "";
  inMinutos.value = "";
  ubic.limpiar();
  txtEditando.textContent =
    l.eta == null
      ? `Poniendo la ubicación del ${nombreAcarreo(l)} (${l.carga?.origen || "del reporte"}): pon dónde viene (o los minutos) y guarda.`
      : `Modificando el ${nombreAcarreo(l)}: pon su ubicación actual (o los minutos) para recalcular la hora. Si la dejas vacía, se mantiene la hora estimada.`;
  cajaEditando.hidden = false;
  btn.textContent = l.eta == null ? "Calcular y guardar" : "Guardar cambios";
  mensaje(msgRuta, "");
  mostrarPanel("panel-ruta");
  form.scrollIntoView({ behavior: "smooth", block: "start" });
  inUbicacion.focus({ preventScroll: true });
}

function terminarEdicion() {
  editando = null;
  cajaEditando.hidden = true;
  btn.textContent = "Calcular y enviar";
}

function limpiarForm() {
  form.reset();
  ubic.limpiar();
  infoPatente.textContent = "";
}

document.getElementById("cancelar-edicion").addEventListener("click", () => {
  terminarEdicion();
  limpiarForm();
  mensaje(msgRuta, "");
  mostrarPanel("panel-lista", { enfocar: true });
});

/** Tras guardar un camión que se estaba modificando, vuelve a la lista con el mensaje. */
function volverALista(texto) {
  mensaje(msgLista, texto);
  mostrarPanel("panel-lista", { enfocar: true });
}

// Si la patente ya tiene un acarreo (por ejemplo, cargado del reporte), se completa ese mismo.
function mostrarInfoPatente() {
  const l = acarreoDePatente(datos, normalizarPatente(inPatente.value));
  if (!l || l.id === editando?.id) return (infoPatente.textContent = "");
  infoPatente.textContent = l.carga
    ? `Del reporte de tránsito: ${l.carga.origen || "origen sin dato"} · ${resumenCarga(l.carga)}. Se guarda en ese mismo aviso.`
    : "Esta patente ya tiene un aviso: se reemplaza por el nuevo.";
}
inPatente.addEventListener("input", mostrarInfoPatente);

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const texto = inUbicacion.value.trim();
  const manual = parseInt(inMinutos.value, 10);
  const patente = normalizarPatente(inPatente.value) || null;
  if (patente && !/^[A-Z0-9]{4,8}$/.test(patente)) {
    mensaje(msgRuta, "Patente inválida (4 a 8 letras y números, ej. WCTT78).", "error");
    inPatente.focus();
    return;
  }
  if (!texto && !(manual > 0)) {
    // Al modificar un acarreo que ya tiene hora, se puede cambiar solo la patente o el comentario.
    if (editando && editando.eta != null) return guardarSinRuta(patente);
    mensaje(msgRuta, "Pon la ubicación actual del camión o los minutos estimados.", "error");
    inUbicacion.focus();
    return;
  }
  if (!(manual > 0) && !(await ubic.listoParaCalcular(texto))) return;

  btn.disabled = true;
  mensaje(msgRuta, "Calculando hora de llegada…", "info");
  try {
    let minutos, km;
    if (manual > 0) {
      minutos = manual;
    } else {
      try {
        ({ minutos, km } = await ubic.calcular(texto));
      } catch (err) {
        console.error(err);
        inMinutos.focus();
        mensaje(msgRuta, `No se pudo calcular la ruta (${err.message}). Ingresa los minutos a mano y vuelve a enviar.`, "error");
        return;
      }
    }
    const origen = ubic.punto?.etiqueta ?? (texto || "Minutos ingresados a mano");
    const eta = Date.now() + minutos * 60_000;
    const comentario = inComentario.value.trim();
    const aviso = { patente, origen, eta, minutos, km: km ?? null, comentario, parado: null };
    // Un camión, un aviso: si la patente ya tenía uno (ej. cargado del reporte), se completa ese.
    const anterior = editando ?? acarreoDePatente(datos, patente);
    if (anterior) await actualizarLlegada(anterior.id, aviso);
    else await agregarLlegada({ tipo: "recepcion", ...aviso });
    const resultado = `Acarreo${patente ? ` ${patente}` : ""} ${anterior ? "guardado" : "enviado"}: se recepciona aprox. a las ${hora(eta)} (${duracion(minutos)}${km ? `, ${Math.round(km)} km` : ""}).`;
    if (editando) volverALista(resultado);
    else mensaje(msgRuta, resultado);
    terminarEdicion();
    limpiarForm();
  } catch (err) {
    console.error(err);
    mensaje(msgRuta, `Error al guardar: ${err.message}`, "error");
  } finally {
    btn.disabled = false;
  }
});

/** Guarda patente y comentario de un acarreo sin recalcular la hora estimada. */
async function guardarSinRuta(patente) {
  btn.disabled = true;
  try {
    await actualizarLlegada(editando.id, { patente, comentario: inComentario.value.trim() });
    volverALista(`Cambios guardados en el ${nombreAcarreo({ ...editando, patente })} (la hora estimada no cambia).`);
    terminarEdicion();
    limpiarForm();
  } catch (err) {
    console.error(err);
    mensaje(msgRuta, `Error al guardar: ${err.message}`, "error");
  } finally {
    btn.disabled = false;
  }
}

// ============================================================ Avisos enviados (modificar / eliminar)
/** Al modificar, se elige la nueva cantidad de pallets. */
function editorRecepcion(l, cerrar) {
  const caja = el("div", "editor");
  caja.append(el("span", "detalle", `Cambiar cantidad (actual: ${l.pallets} pallets):`));
  const acciones = el("div", "acciones");
  for (const n of CONFIG.palletsOpciones) {
    const b = boton(`${n} pallets`, n === l.pallets ? "boton-chico primario" : "boton-chico");
    b.addEventListener("click", async () => {
      if (n === l.pallets) return cerrar();
      b.disabled = true;
      try {
        await actualizarLlegada(l.id, { pallets: n });
        mensaje(msgLista, `Aviso modificado a ${n} pallets.`);
        cerrar();
      } catch (err) {
        console.error(err);
        alert(`No se pudo modificar: ${err.message}`);
        b.disabled = false;
      }
    });
    acciones.append(b);
  }
  const bCancelar = boton("Cancelar");
  bCancelar.addEventListener("click", cerrar);
  acciones.append(bCancelar);
  caja.append(acciones);
  return caja;
}

function detalleAcarreo(l) {
  const partes = [];
  const estado = estadoAcarreo(l);
  if (estado === "sin-ubicacion") {
    partes.push(`Sin ubicación · del reporte: ${l.carga?.origen || "origen sin dato"}`, resumenCarga(l.carga));
  } else {
    partes.push(`${l.origen}${l.km ? ` · ${Math.round(l.km)} km` : ""}`);
    if (estado === "parado") partes.push(`⏸ Parado en ruta desde las ${hora(l.parado.desde)} (le faltaban ${duracion(l.parado.restanteMin)})`);
    else partes.push(`En ruta · llega ${hora(l.eta)} (${faltan(l.eta)})`);
    if (l.carga) partes.push(resumenCarga(l.carga));
  }
  if (l.comentario) partes.push(`💬 ${l.comentario}`);
  return partes.join(" · ");
}

/** Opciones del menú de un acarreo en ruta: parado / reanudar, comentario y ver carga. */
function accionesAcarreo(l, abrirEditor) {
  if (!esAcarreoRuta(l)) return [];
  const botones = [];
  if (l.eta != null) {
    const b = boton(l.parado ? "▶ Reanudar (sigue en ruta)" : "⏸ Parado en ruta");
    b.addEventListener("click", async () => {
      try {
        await (l.parado ? reanudar(l) : parar(l));
        const n = `El ${nombreAcarreo(l)}`;
        mensaje(msgLista, l.parado ? `${n} sigue en ruta.` : `${n} quedó parado en ruta: su contador se detuvo.`);
      } catch (err) {
        console.error(err);
        alert(`No se pudo cambiar el estado: ${err.message}`);
      }
    });
    botones.push(b);
  }
  const bCom = boton(l.comentario ? "💬 Cambiar comentario" : "💬 Agregar comentario");
  bCom.addEventListener("click", () => abrirEditor(editorComentario));
  botones.push(bCom);
  if (l.carga) {
    const bCarga = boton("📦 Ver carga (OCA y productos)");
    bCarga.addEventListener("click", () => (location.href = `acarreo-detalle.html#${encodeURIComponent(l.id)}`));
    botones.push(bCarga);
  }
  return botones;
}

/** Solo el comentario, sin tocar la ubicación ni la hora estimada. */
function editorComentario(l, cerrar) {
  const caja = el("div", "editor");
  const label = el("label", null, `Comentario de ${nombreAcarreo(l)}`);
  const txt = el("textarea");
  txt.rows = 2;
  txt.maxLength = 500;
  txt.value = l.comentario ?? "";
  txt.placeholder = "Ej: trae producto faltante de Kem Extreme";
  label.append(txt);
  const acciones = el("div", "acciones");
  const bGuardar = boton("Guardar comentario", "boton-chico primario");
  const bCancelar = boton("Cancelar");
  bGuardar.addEventListener("click", async () => {
    bGuardar.disabled = true;
    try {
      const comentario = txt.value.trim();
      await actualizarLlegada(l.id, { comentario });
      mensaje(msgLista, comentario ? `Comentario guardado en el ${nombreAcarreo(l)}.` : `Comentario borrado del ${nombreAcarreo(l)}.`);
      cerrar();
    } catch (err) {
      console.error(err);
      alert(`No se pudo guardar: ${err.message}`);
      bGuardar.disabled = false;
    }
  });
  bCancelar.addEventListener("click", cerrar);
  acciones.append(bGuardar, bCancelar);
  caja.append(label, acciones);
  setTimeout(() => txt.focus());
  return caja;
}

const avisos = listaAvisos(lista, {
  vacio: "Ningún aviso enviado todavía.",
  titulo: (l) =>
    l.pallets
      ? `${l.pallets} pallets · Centro Logístico`
      : `Acarreo ${l.patente ?? "en ruta"}${l.parado ? " · Parado en ruta" : ""}`,
  detalle: (l) =>
    l.pallets ? `Enviado ${hora(l.eta - CONFIG.minutosCL * 60_000)} · llega ${hora(l.eta)} (${faltan(l.eta)})` : detalleAcarreo(l),
  editor: editorRecepcion,
  // Los acarreos en ruta se modifican en el formulario de arriba; los de pallets, en la fila.
  onModificar: (l) => (l.pallets ? false : empezarEdicion(l)),
  textoModificar: (l) =>
    l.pallets ? "✏️ Cambiar cantidad de pallets" : l.eta == null ? "📍 Poner ubicación" : "📍 Cambiar ubicación o patente",
  acciones: accionesAcarreo,
  menu: true,
  onEliminar: async (l) => {
    await eliminarLlegada(l.id);
    if (editando?.id === l.id) terminarEdicion();
    mensaje(msgLista, l.pallets ? `Aviso de ${l.pallets} pallets eliminado.` : "Acarreo eliminado.");
  },
});

// ============================================================ Reporte diario de tránsito (Excel)
const inReporte = document.getElementById("reporte");
const vistaReporte = document.getElementById("reporte-vista");
const listaReporte = document.getElementById("reporte-lista");
const btnCrear = document.getElementById("reporte-crear");
const msgReporte = document.getElementById("mensaje-reporte");
let reporte = null; // camiones leídos del Excel, a la espera de confirmar

function cerrarReporte() {
  reporte = null;
  vistaReporte.hidden = true;
  inReporte.value = "";
}

inReporte.addEventListener("change", async () => {
  const archivo = inReporte.files[0];
  if (!archivo) return;
  mensaje(msgReporte, "Leyendo el reporte…", "info");
  vistaReporte.hidden = true;
  try {
    const r = await leerReporte(archivo);
    if (!r.camiones.length) throw new Error("El reporte no tiene camiones con patente.");
    reporte = r.camiones;
    listaReporte.replaceChildren(
      ...r.camiones.map(({ patente, carga }) => {
        const li = el("li", "aviso");
        const info = el("div", "info");
        const ya = acarreoDePatente(datos, patente);
        info.append(
          el("strong", null, `${patente}${ya ? " · ya cargado" : ""}`),
          el("span", "detalle", `${carga.origen || "Origen sin dato"} · ${carga.empresa || "Empresa sin dato"} · ${resumenCarga(carga)}`)
        );
        li.append(info);
        return li;
      })
    );
    const yaCargados = r.camiones.filter((c) => acarreoDePatente(datos, c.patente)).length;
    btnCrear.textContent = `Crear ${r.camiones.length - yaCargados} acarreo${r.camiones.length - yaCargados === 1 ? "" : "s"}${yaCargados ? ` y actualizar ${yaCargados}` : ""}`;
    vistaReporte.hidden = false;
    mensaje(
      msgReporte,
      `${r.camiones.length} camiones en el reporte${r.omitidas ? ` (${r.omitidas} filas sin patente no se cargan, ej. NORMALIZACIÓN)` : ""}. Revisa y confirma.`,
      "info"
    );
  } catch (err) {
    console.error(err);
    cerrarReporte();
    mensaje(msgReporte, `No se pudo leer el reporte: ${err.message}`, "error");
  }
});

document.getElementById("reporte-cancelar").addEventListener("click", () => {
  cerrarReporte();
  mensaje(msgReporte, "");
});

btnCrear.addEventListener("click", async () => {
  if (!reporte) return;
  btnCrear.disabled = true;
  try {
    const { nuevos, actualizados } = await importarReporte(reporte, datos);
    cerrarReporte();
    mensaje(msgReporte, "");
    volverALista(
      `Listo: ${nuevos} acarreo${nuevos === 1 ? "" : "s"} creado${nuevos === 1 ? "" : "s"}${actualizados ? ` y ${actualizados} actualizado${actualizados === 1 ? "" : "s"}` : ""}. Ahora pon la ubicación de cada uno con «Acciones ▾ → Poner ubicación».`
    );
  } catch (err) {
    console.error(err);
    mensaje(msgReporte, `Error al guardar: ${err.message}`, "error");
  } finally {
    btnCrear.disabled = false;
  }
});

// Desplegable de patentes con los acarreos vigentes.
const datalistPatentes = document.getElementById("lista-patentes");
function actualizarPatentes(lista) {
  datalistPatentes.replaceChildren(
    ...lista.filter((l) => l.patente).map((l) => {
      const o = el("option", null, l.carga?.origen ?? l.origen ?? "");
      o.value = l.patente;
      return o;
    })
  );
}

const cuenta = document.getElementById("cuenta-camiones");
let datos = [];
const render = () => {
  const rcp = vigentes(datos).filter((l) => l.tipo === "recepcion");
  avisos.actualizar(rcp);
  cuenta.textContent = rcp.length || "";
  actualizarPatentes(rcp.filter(esAcarreoRuta));
};
suscribirLlegadas((d) => {
  datos = d;
  render();
});
setInterval(render, 30_000);

// Pestaña inicial: la del link (#cl, #ciudad, #excel, #camiones) o «Desde el CL».
const inicial = Object.keys(HASH).find((id) => `#${HASH[id]}` === location.hash) ?? "panel-cl";
mostrarPanel(inicial);
