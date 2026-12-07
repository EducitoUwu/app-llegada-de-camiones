import { CONFIG } from "./config.js";
import { actualizarLlegada, agregarLlegada, eliminarLlegada, suscribirLlegadas, vigentes } from "./store.js";
import { avisoDemo, boton, el, faltan, hora, listaAvisos, mensaje } from "./comun.js";
import { proveedor, selectorUbicacion } from "./ubicacion.js";

avisoDemo();

const botones = document.getElementById("botones");
const msg = document.getElementById("mensaje");
const lista = document.getElementById("lista");
document.getElementById("minutos-cl").textContent = CONFIG.minutosCL;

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

let editando = null; // aviso de acarreo que se está modificando, o null

function empezarEdicion(l) {
  editando = l;
  inUbicacion.value = "";
  inMinutos.value = "";
  ubic.limpiar();
  txtEditando.textContent = `Modificando el acarreo que venía de ${l.origen}: pon su ubicación actual (o los minutos) y guarda.`;
  cajaEditando.hidden = false;
  btn.textContent = "Recalcular y guardar cambios";
  mensaje(msgRuta, "");
  form.scrollIntoView({ behavior: "smooth", block: "start" });
  inUbicacion.focus({ preventScroll: true });
}

function terminarEdicion() {
  editando = null;
  cajaEditando.hidden = true;
  btn.textContent = "Calcular y enviar";
}

document.getElementById("cancelar-edicion").addEventListener("click", () => {
  terminarEdicion();
  form.reset();
  ubic.limpiar();
  mensaje(msgRuta, "");
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const texto = inUbicacion.value.trim();
  const manual = parseInt(inMinutos.value, 10);
  if (!texto && !(manual > 0)) {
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
    const aviso = { origen, eta, minutos, km: km ?? null };
    if (editando) await actualizarLlegada(editando.id, aviso);
    else await agregarLlegada({ tipo: "recepcion", ...aviso });
    mensaje(
      msgRuta,
      `Acarreo ${editando ? "modificado" : "enviado"}: se recepciona aprox. a las ${hora(eta)} (${duracion(minutos)}${km ? `, ${Math.round(km)} km` : ""}).`
    );
    terminarEdicion();
    form.reset();
    ubic.limpiar();
  } catch (err) {
    console.error(err);
    mensaje(msgRuta, `Error al guardar: ${err.message}`, "error");
  } finally {
    btn.disabled = false;
  }
});

/** "45 min" o "6 h 30 min". */
function duracion(min) {
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;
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
        mensaje(msg, `Aviso modificado a ${n} pallets.`);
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

const avisos = listaAvisos(lista, {
  vacio: "Ningún aviso enviado todavía.",
  titulo: (l) => (l.pallets ? `${l.pallets} pallets · Centro Logístico` : "Acarreo en ruta"),
  detalle: (l) =>
    l.pallets
      ? `Enviado ${hora(l.eta - CONFIG.minutosCL * 60_000)} · llega ${hora(l.eta)} (${faltan(l.eta)})`
      : `${l.origen}${l.km ? ` · ${Math.round(l.km)} km` : ""} · llega ${hora(l.eta)} (${faltan(l.eta)})`,
  editor: editorRecepcion,
  // Los acarreos en ruta se modifican en el formulario de arriba; los de pallets, en la fila.
  onModificar: (l) => (l.pallets ? false : empezarEdicion(l)),
  onEliminar: async (l) => {
    await eliminarLlegada(l.id);
    if (editando?.id === l.id) terminarEdicion();
    mensaje(l.pallets ? msg : msgRuta, l.pallets ? `Aviso de ${l.pallets} pallets eliminado.` : "Acarreo eliminado.");
  },
});

let datos = [];
const render = () => avisos.actualizar(vigentes(datos).filter((l) => l.tipo === "recepcion"));
suscribirLlegadas((d) => {
  datos = d;
  render();
});
setInterval(render, 30_000);
