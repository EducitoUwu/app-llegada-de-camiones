import { proveedor, selectorUbicacion } from "./ubicacion.js";
import {
  actualizarLlegada, agregarLlegada, eliminarLlegada, suscribirFlota, suscribirLlegadas, vigentes,
} from "./store.js";
import {
  avisoDemo, el, faltan, hora, listaAvisos, mensaje, normalizarCamion, numeroCamion,
} from "./comun.js";
import { normalizarPatente } from "./recinto.js";

avisoDemo();

const form = document.getElementById("form");
const inCamion = document.getElementById("camion");
const inUbicacion = document.getElementById("ubicacion");
const btnBuscar = document.getElementById("buscar");
const inPrioridad = document.getElementById("prioridad");
const inMinutos = document.getElementById("minutos");
const btn = document.getElementById("enviar");
const msg = document.getElementById("mensaje");
const lista = document.getElementById("lista");

const hayApi = Boolean(proveedor);
if (!hayApi) {
  inMinutos.required = true;
  document.getElementById("nota-manual").textContent =
    "Sin API de rutas configurada: ingresa los minutos estimados a mano.";
}

// ============================================================ Modificar un aviso (en el mismo formulario)
const cajaEditando = document.getElementById("editando");
const txtEditando = document.getElementById("editando-texto");
let editando = null; // aviso que se está modificando, o null

function empezarEdicion(l) {
  editando = l;
  inCamion.value = numeroCamion(l.camion);
  mostrarInfoCamion();
  inPrioridad.checked = Boolean(l.prioridad);
  inUbicacion.value = "";
  inMinutos.value = "";
  limpiarPunto();
  txtEditando.textContent = `Modificando el aviso de ${l.camion}: pon su ubicación actual (o los minutos) y guarda.`;
  cajaEditando.hidden = false;
  btn.textContent = "Recalcular y guardar cambios";
  mensaje(msg, "");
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
  infoCamion.textContent = "";
  limpiarPunto();
  mensaje(msg, "");
});

// ============================================================ Flota (desplegable con buscador)
const datalist = document.getElementById("lista-flota");
const infoCamion = document.getElementById("info-camion");
let flota = [];

/** Acepta el N° (84, E-84) o la patente (JLJH60) y devuelve el N° del camión. */
function resolverCamion(valor) {
  const patente = normalizarPatente(valor);
  const porPatente = patente.length >= 4 && flota.find((c) => c.patente === patente);
  return porPatente ? porPatente.numero : normalizarCamion(valor);
}

/** Si se escribió una patente, la cambia por el N° del camión en el campo. */
function patenteANumero(input) {
  const numero = resolverCamion(input.value);
  if (numero && numero !== normalizarCamion(input.value)) input.value = numeroCamion(numero);
}

function mostrarInfoCamion() {
  const numero = resolverCamion(inCamion.value);
  if (!numero) return (infoCamion.textContent = "");
  const c = flota.find((x) => x.numero === numero);
  infoCamion.textContent = c
    ? `Patente ${c.patente}`
    : flota.length
      ? "Este número no está en la flota: el CD no podrá detectar cuándo entra (agrégalo en «Flota»)."
      : "";
}
inCamion.addEventListener("input", mostrarInfoCamion);
inCamion.addEventListener("change", () => {
  patenteANumero(inCamion);
  mostrarInfoCamion();
});

suscribirFlota((f) => {
  flota = f;
  datalist.replaceChildren(
    ...f.map((c) => {
      const o = el("option", null, `${c.numero} · ${c.patente}`);
      o.value = numeroCamion(c.numero);
      return o;
    })
  );
  mostrarInfoCamion();
});

// ============================================================ Ubicación (mapa + ruta)
const ubic = selectorUbicacion({
  mapaId: "mapa", input: inUbicacion, btnBuscar, msg, textoBoton: "Calcular y enviar",
});
const limpiarPunto = () => ubic.limpiar();

// ============================================================ Envío
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const camion = resolverCamion(inCamion.value);
  const texto = inUbicacion.value.trim();
  const manual = parseInt(inMinutos.value, 10);
  if (!camion) return;
  if (!texto && !(manual > 0)) {
    mensaje(msg, "Pon la ubicación actual del camión o los minutos estimados.", "error");
    inUbicacion.focus();
    return;
  }

  if (!(manual > 0) && !(await ubic.listoParaCalcular(texto))) return;

  btn.disabled = true;
  mensaje(msg, "Calculando hora de llegada…", "info");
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
        mensaje(msg, `No se pudo calcular la ruta (${err.message}). Ingresa los minutos a mano y vuelve a enviar.`, "error");
        return;
      }
    }
    const origen = ubic.punto?.etiqueta ?? (texto || "Minutos ingresados a mano");
    const eta = Date.now() + minutos * 60_000;
    const prioridad = inPrioridad.checked;
    const aviso = { camion, origen, eta, minutos, km: km ?? null, prioridad };
    // Un camión tiene un solo aviso: si ya había uno vigente, se reemplaza por el nuevo.
    const anterior = editando ?? vigentes(datos).find((l) => l.tipo === "recarga" && l.camion === camion);
    if (anterior) await actualizarLlegada(anterior.id, aviso);
    else await agregarLlegada({ tipo: "recarga", ...aviso });
    // Si quedaron otros avisos del mismo camión (p. ej. se cambió el N° al modificar), se borran.
    const repetidos = vigentes(datos).filter((l) => l.tipo === "recarga" && l.camion === camion && l.id !== anterior?.id);
    if (anterior) await Promise.all(repetidos.map((l) => eliminarLlegada(l.id)));
    const que = editando ? "modificado" : anterior ? "actualizado (reemplaza el aviso anterior)" : "enviado";
    mensaje(
      msg,
      `Camión ${camion}${prioridad ? " (★ prioridad)" : ""} ${que}: llega aprox. a las ${hora(eta)} (${minutos} min${km ? `, ${km.toFixed(1)} km` : ""}).`
    );
    terminarEdicion();
    form.reset();
    infoCamion.textContent = "";
    limpiarPunto();
    inCamion.focus();
  } catch (err) {
    console.error(err);
    mensaje(msg, `Error al guardar: ${err.message}`, "error");
  } finally {
    btn.disabled = false;
  }
});

// ============================================================ Avisos enviados (modificar / eliminar)
const avisos = listaAvisos(lista, {
  vacio: "Ningún camión informado todavía.",
  titulo: (l) => (l.prioridad ? `★ ${l.camion} · Prioridad` : l.camion),
  detalle: (l) => `${l.origen} · llega ${hora(l.eta)} (${faltan(l.eta)})`,
  onModificar: empezarEdicion,
  onEliminar: async (l) => {
    await eliminarLlegada(l.id);
    if (editando?.id === l.id) terminarEdicion();
    mensaje(msg, `Aviso de ${l.camion} eliminado.`);
  },
});

let datos = [];
const render = () => avisos.actualizar(vigentes(datos).filter((l) => l.tipo === "recarga"));
suscribirLlegadas((d) => {
  datos = d;
  render();
});
setInterval(render, 30_000);
