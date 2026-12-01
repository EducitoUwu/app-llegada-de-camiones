import { eliminarCamion, guardarCamion, suscribirFlota } from "./store.js";
import { normalizarPatente } from "./recinto.js";
import { avisoDemo, boton, campoCamion, el, listaAvisos, mensaje, normalizarCamion, numeroCamion } from "./comun.js";

avisoDemo();

const form = document.getElementById("form");
const inNumero = document.getElementById("numero");
const inPatente = document.getElementById("patente");
const msg = document.getElementById("mensaje");
const inFiltro = document.getElementById("filtro");
const cantidad = document.getElementById("cantidad");
const masivo = document.getElementById("masivo");

let flota = [];

const patenteValida = (p) => /^[A-Z0-9]{4,8}$/.test(p);
const numeroValido = (n) => /^E-[0-9A-Z]{1,10}$/.test(n);

/** Revisa que la patente no esté asignada a otro número. Devuelve el mensaje de error o null. */
function conflicto(numero, patente, numeroAnterior = null) {
  if (!numeroValido(numero)) return "N° de camión inválido (solo números y letras).";
  if (!patenteValida(patente)) return "Patente inválida (4 a 8 letras y números, ej. JLJH60).";
  const otro = flota.find((c) => c.patente === patente && c.numero !== numero && c.numero !== numeroAnterior);
  if (otro) return `La patente ${patente} ya está asignada a ${otro.numero}.`;
  if (numero !== numeroAnterior && numeroAnterior && flota.some((c) => c.numero === numero))
    return `Ya existe el camión ${numero}.`;
  return null;
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const numero = normalizarCamion(inNumero.value);
  const patente = normalizarPatente(inPatente.value);
  const err = conflicto(numero, patente);
  if (err) return mensaje(msg, err, "error");
  const existia = flota.find((c) => c.numero === numero);
  try {
    await guardarCamion({ numero, patente });
    mensaje(msg, existia ? `${numero} actualizado: ${existia.patente} → ${patente}.` : `${numero} agregado (${patente}).`);
    form.reset();
    inNumero.focus();
  } catch (error) {
    console.error(error);
    mensaje(msg, `No se pudo guardar: ${error.message}`, "error");
  }
});

document.getElementById("cargar").addEventListener("click", async () => {
  const lineas = masivo.value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const errores = [];
  let ok = 0;
  for (const linea of lineas) {
    const partes = linea.split(/[\s,;:|]+/).filter(Boolean);
    if (partes.length < 2) {
      errores.push(`"${linea}": falta número o patente`);
      continue;
    }
    const numero = normalizarCamion(partes[0]);
    const patente = normalizarPatente(partes[partes.length - 1]);
    const err = conflicto(numero, patente);
    if (err) {
      errores.push(`"${linea}": ${err}`);
      continue;
    }
    try {
      await guardarCamion({ numero, patente });
      flota = [...flota.filter((c) => c.numero !== numero), { numero, patente }];
      ok++;
    } catch (error) {
      errores.push(`"${linea}": ${error.message}`);
    }
  }
  mensaje(
    msg,
    `${ok} camión(es) cargados.${errores.length ? ` Con problemas: ${errores.join(" · ")}` : ""}`,
    errores.length ? "error" : "ok"
  );
  if (!errores.length) masivo.value = "";
});

function editorCamion(c, cerrar) {
  const f = el("form", "editor");
  const { caja, input } = campoCamion(numeroCamion(c.numero));
  input.inputMode = "text";
  const pat = el("input", "mayus");
  pat.required = true;
  pat.maxLength = 10;
  pat.value = c.patente;
  const lNum = el("label", null, "N° de camión");
  const lPat = el("label", null, "Patente");
  lNum.append(caja);
  lPat.append(pat);
  const bGuardar = boton("Guardar", "boton-chico primario", "submit");
  const bCancelar = boton("Cancelar");
  bCancelar.addEventListener("click", cerrar);
  const acciones = el("div", "acciones");
  acciones.append(bGuardar, bCancelar);
  f.append(lNum, lPat, acciones);
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const numero = normalizarCamion(input.value);
    const patente = normalizarPatente(pat.value);
    const err = conflicto(numero, patente, c.numero);
    if (err) return alert(err);
    bGuardar.disabled = true;
    try {
      await guardarCamion({ numero, patente }, c.numero);
      mensaje(msg, `${numero} guardado (${patente}).`);
      cerrar();
    } catch (error) {
      console.error(error);
      alert(`No se pudo guardar: ${error.message}`);
      bGuardar.disabled = false;
    }
  });
  setTimeout(() => input.focus());
  return f;
}

const lista = listaAvisos(document.getElementById("lista"), {
  vacio: "Todavía no hay camiones. Agrégalos arriba o pega la lista completa.",
  titulo: (c) => c.numero,
  detalle: (c) => `Patente ${c.patente}`,
  editor: editorCamion,
  onEliminar: async (c) => {
    await eliminarCamion(c.numero);
    mensaje(msg, `${c.numero} eliminado de la flota.`);
  },
});

function render() {
  const q = inFiltro.value.trim().toUpperCase().replace(/^E-?/, "");
  const vis = flota
    .map((c) => ({ ...c, id: c.numero }))
    .filter((c) => !q || numeroCamion(c.numero).includes(q) || c.patente.includes(normalizarPatente(q)));
  cantidad.textContent = flota.length;
  lista.actualizar(vis);
}
inFiltro.addEventListener("input", render);

suscribirFlota((f) => {
  flota = f;
  render();
});
