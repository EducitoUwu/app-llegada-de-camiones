import { modoDemo } from "./store.js";

export const hora = (ms) =>
  new Date(ms).toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" });

/** "12 min", "1 h 05 min" o "Llegando" si ya pasó la hora. */
export function faltan(ms, ahora = Date.now()) {
  const min = Math.ceil((ms - ahora) / 60_000);
  if (min <= 0) return "Llegando";
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;
}

/** Crea un elemento con texto seguro (sin innerHTML para datos del usuario). */
export function el(tag, clase, texto) {
  const e = document.createElement(tag);
  if (clase) e.className = clase;
  if (texto != null) e.textContent = texto;
  return e;
}

export function avisoDemo() {
  if (!modoDemo) return;
  const a = el(
    "div",
    "aviso-demo",
    "MODO DEMO: los datos solo se comparten entre pestañas de este navegador. Configura Firebase en js/config.js para usarlo en varios equipos."
  );
  document.body.prepend(a);
}

export function mensaje(nodo, texto, tipo = "ok") {
  nodo.textContent = texto;
  nodo.className = `mensaje ${tipo}`;
}

/** "46", "e46", "E-46", " e - 46 " → "E-46". Vacío si no hay número. */
export function normalizarCamion(valor) {
  const n = valor.trim().toUpperCase().replace(/^E\s*-?\s*/, "").trim();
  return n ? `E-${n}` : "";
}

/** Número sin el prefijo, para rellenar el campo al modificar. */
export const numeroCamion = (camion) => String(camion ?? "").replace(/^E-/, "");

/** Campo de texto con el prefijo fijo "E-" delante. */
export function campoCamion(valor = "") {
  const caja = el("div", "con-prefijo");
  const input = el("input");
  input.required = true;
  input.maxLength = 15;
  input.inputMode = "numeric";
  input.placeholder = "46";
  input.value = valor;
  caja.append(el("span", "prefijo", "E-"), input);
  return { caja, input };
}

export function boton(texto, clase = "boton-chico", tipo = "button") {
  const b = el("button", clase, texto);
  b.type = tipo;
  return b;
}

/**
 * Lista de avisos con Modificar / Eliminar. `editor(l, cerrar)` abre un formulario en la fila;
 * o bien `onModificar(l)` para manejar la modificación en otro lado (si devuelve false, se usa `editor`).
 * Opcionales: `textoModificar(l)` cambia el texto del botón; `acciones(l, abrirEditor)` agrega botones antes de él
 * (`abrirEditor(crear)` reemplaza la fila por `crear(l, cerrar)`); `menu: true` junta los botones en un desplegable.
 */
export function listaAvisos(ul, { vacio, titulo, detalle, editor, onModificar, onEliminar, textoModificar, acciones: extra, menu = false }) {
  let items = [];
  let editando = null;

  function render() {
    // No interrumpir una edición ni un menú abiertos (salvo que el aviso haya desaparecido).
    if (editando && items.some((l) => l.id === editando)) return;
    if (ul.querySelector(".menu-acciones[open]")) return;
    editando = null;
    ul.replaceChildren(...(items.length ? items.map(fila) : [el("li", "vacio", vacio)]));
  }

  function fila(l) {
    const li = el("li", "aviso");
    const info = el("div", "info");
    info.append(el("strong", null, titulo(l)), el("span", "detalle", detalle(l)));
    const abrirEditor = (crear) => {
      editando = l.id;
      li.classList.add("editando");
      li.replaceChildren(
        crear(l, () => {
          editando = null;
          render();
        })
      );
    };
    const bMod = boton(textoModificar?.(l) ?? "Modificar");
    const bEli = boton(menu ? "🗑 Eliminar" : "Eliminar", "boton-chico peligro");
    bMod.addEventListener("click", () => {
      if (onModificar && onModificar(l) !== false) return;
      abrirEditor(editor);
    });
    bEli.addEventListener("click", async () => {
      if (!confirm(`¿Eliminar el aviso "${titulo(l)}"?`)) return;
      bEli.disabled = true;
      try {
        await onEliminar(l);
      } catch (err) {
        console.error(err);
        alert(`No se pudo eliminar: ${err.message}`);
        bEli.disabled = false;
      }
    });
    const botones = [...(extra?.(l, abrirEditor) ?? []), bMod, bEli];
    li.append(info, menu ? menuAcciones(botones, render) : acciones(botones));
    return li;
  }

  return {
    actualizar(nuevos) {
      items = nuevos;
      render();
    },
    render,
  };
}

function acciones(botones) {
  const caja = el("div", "acciones");
  caja.append(...botones);
  return caja;
}

/** Botón "Acciones ▾" que despliega los botones uno debajo del otro. Al cerrarse, llama a `alCerrar`. */
function menuAcciones(botones, alCerrar) {
  const d = el("details", "menu-acciones");
  const s = el("summary", "boton-chico", "Acciones ▾");
  const lista = el("div", "menu-lista");
  for (const b of botones) {
    b.classList.add("item-menu");
    // Al elegir una opción, el menú se cierra (la acción ya se lanzó con su propio listener).
    b.addEventListener("click", () => (d.open = false));
    lista.append(b);
  }
  d.append(s, lista);
  d.addEventListener("toggle", () => {
    if (d.open) document.querySelectorAll(".menu-acciones[open]").forEach((o) => o !== d && (o.open = false));
    else setTimeout(alCerrar); // aplicar cambios que llegaron mientras estaba abierto
  });
  return d;
}

// Clic fuera de un menú de acciones lo cierra.
document.addEventListener("click", (e) => {
  for (const d of document.querySelectorAll(".menu-acciones[open]")) if (!d.contains(e.target)) d.open = false;
});
