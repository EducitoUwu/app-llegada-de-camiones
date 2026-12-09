// Capa de datos: Firebase Firestore si está configurado, si no, modo demo con localStorage.
// Cada registro: { id, tipo: "recarga"|"recepcion", camion?, origen?, pallets?, eta (ms), expiraEn (ms) }
// Acarreo en ruta (tipo "recepcion" sin pallets) además puede tener: patente, comentario,
// parado: { desde (ms), restanteMin } si está parado en ruta, y carga: { ocas: [...] } si vino del reporte de tránsito.
// Un acarreo cargado del reporte sin ubicación todavía tiene eta = null.
import { CONFIG } from "./config.js";

export const modoDemo = !CONFIG.firebase;

const FB = "https://www.gstatic.com/firebasejs/11.0.2";
let backendPromise;

function backend() {
  backendPromise ??= modoDemo ? Promise.resolve(demoBackend()) : firebaseBackend();
  return backendPromise;
}

/** Guarda una llegada. `datos.eta` en milisegundos (o null, con `datos.expiraEn` puesto). */
export async function agregarLlegada(datos) {
  const expiraEn = datos.expiraEn ?? datos.eta + CONFIG.minutosGracia * 60_000;
  const b = await backend();
  await b.agregar({ ...datos, expiraEn });
}

/** Modifica campos de una llegada. Si cambia `eta`, se recalcula `expiraEn`. */
export async function actualizarLlegada(id, cambios) {
  const c = { ...cambios };
  if (c.eta != null) c.expiraEn = c.eta + CONFIG.minutosGracia * 60_000;
  const b = await backend();
  await b.actualizar(id, c);
}

export async function eliminarLlegada(id) {
  const b = await backend();
  await b.eliminar(id);
}

/** Llama a `cb(lista)` cada vez que cambian las llegadas vigentes. Devuelve función para cancelar. */
export function suscribirLlegadas(cb) {
  let cancelar = () => {};
  let cancelado = false;
  backend().then((b) => {
    if (!cancelado) cancelar = b.suscribir(cb);
  });
  return () => {
    cancelado = true;
    cancelar();
  };
}

/** Filtra las vencidas y ordena por hora estimada. */
export function vigentes(lista, ahora = Date.now()) {
  // Los que aún no tienen hora estimada (eta null) van al final.
  const orden = (l) => l.eta ?? Number.MAX_SAFE_INTEGER;
  return lista.filter((l) => l.expiraEn > ahora).sort((a, b) => orden(a) - orden(b));
}

// ---------------------------------------------------------------- Firebase
let firestorePromise;
function firestore() {
  firestorePromise ??= (async () => {
    const { initializeApp } = await import(`${FB}/firebase-app.js`);
    const fs = await import(`${FB}/firebase-firestore.js`);
    return { fs, db: fs.getFirestore(initializeApp(CONFIG.firebase)) };
  })();
  return firestorePromise;
}

async function firebaseBackend() {
  const { fs, db } = await firestore();
  const col = fs.collection(db, "llegadas");

  return {
    async agregar(d) {
      await fs.addDoc(col, {
        ...d,
        eta: d.eta == null ? null : fs.Timestamp.fromMillis(d.eta),
        expiraEn: fs.Timestamp.fromMillis(d.expiraEn),
        creadoEn: fs.serverTimestamp(),
      });
    },
    async actualizar(id, c) {
      const datos = { ...c };
      if (c.eta != null) datos.eta = fs.Timestamp.fromMillis(c.eta);
      if (c.expiraEn != null) datos.expiraEn = fs.Timestamp.fromMillis(c.expiraEn);
      await fs.updateDoc(fs.doc(col, id), datos);
    },
    async eliminar(id) {
      await fs.deleteDoc(fs.doc(col, id));
    },
    suscribir(cb) {
      // Solo trae lo no vencido; los documentos viejos los borra la política TTL de Firestore.
      const q = fs.query(col, fs.where("expiraEn", ">", fs.Timestamp.now()));
      return fs.onSnapshot(
        q,
        (snap) =>
          cb(
            snap.docs.map((doc) => {
              const x = doc.data();
              return {
                ...x,
                id: doc.id,
                eta: x.eta?.toMillis() ?? null,
                expiraEn: x.expiraEn.toMillis(),
                creadoEn: x.creadoEn?.toMillis?.() ?? Date.now(), // null mientras el servidor no lo confirma
              };
            })
          ),
        (err) => console.error("Error leyendo Firestore:", err)
      );
    },
  };
}

// ---------------------------------------------------------------- Demo (localStorage)
function demoBackend() {
  const KEY = "ccu-llegadas-demo";
  const leer = () => {
    try {
      return JSON.parse(localStorage.getItem(KEY)) ?? [];
    } catch {
      return [];
    }
  };
  const oyentes = new Set();

  window.addEventListener("storage", (e) => {
    if (e.key === KEY) oyentes.forEach((cb) => cb(leer()));
  });

  const guardar = (lista) => {
    localStorage.setItem(KEY, JSON.stringify(lista));
    oyentes.forEach((cb) => cb(lista));
  };

  return {
    async agregar(d) {
      guardar([...vigentes(leer()), { ...d, id: crypto.randomUUID(), creadoEn: Date.now() }]);
    },
    async actualizar(id, c) {
      guardar(leer().map((l) => (l.id === id ? { ...l, ...c } : l)));
    },
    async eliminar(id) {
      guardar(leer().filter((l) => l.id !== id));
    },
    suscribir(cb) {
      oyentes.add(cb);
      cb(leer());
      return () => oyentes.delete(cb);
    },
  };
}

// ================================================================ Flota (N° de camión ↔ patente)
// Cada camión: { numero: "E-84", patente: "JLJH60" }. En Firestore el id del documento es el número.
const KEY_FLOTA = "ccu-flota-demo";
const oyentesFlota = new Set();
const leerFlotaDemo = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY_FLOTA)) ?? [];
  } catch {
    return [];
  }
};
const guardarFlotaDemo = (lista) => {
  localStorage.setItem(KEY_FLOTA, JSON.stringify(lista));
  oyentesFlota.forEach((cb) => cb(ordenarFlota(lista)));
};
const ordenarFlota = (l) =>
  [...l].sort((a, b) => a.numero.localeCompare(b.numero, "es", { numeric: true }));

/** Llama a `cb(lista)` con la flota ordenada por número cada vez que cambia. */
export function suscribirFlota(cb) {
  if (modoDemo) {
    const f = (e) => e.key === KEY_FLOTA && cb(ordenarFlota(leerFlotaDemo()));
    window.addEventListener("storage", f);
    oyentesFlota.add(cb);
    cb(ordenarFlota(leerFlotaDemo()));
    return () => {
      window.removeEventListener("storage", f);
      oyentesFlota.delete(cb);
    };
  }
  let cancelar = () => {};
  let cancelado = false;
  firestore().then(({ fs, db }) => {
    if (cancelado) return;
    cancelar = fs.onSnapshot(
      fs.collection(db, "flota"),
      (snap) => cb(ordenarFlota(snap.docs.map((d) => ({ ...d.data(), id: d.id })))),
      (err) => console.error("Error leyendo la flota:", err)
    );
  });
  return () => {
    cancelado = true;
    cancelar();
  };
}

/** Crea o modifica un camión. Si cambió el número, `numeroAnterior` se borra. */
export async function guardarCamion({ numero, patente }, numeroAnterior = null) {
  if (modoDemo) {
    const otros = leerFlotaDemo().filter((c) => c.numero !== numero && c.numero !== numeroAnterior);
    guardarFlotaDemo([...otros, { id: numero, numero, patente }]);
    return;
  }
  const { fs, db } = await firestore();
  await fs.setDoc(fs.doc(db, "flota", numero), { numero, patente });
  if (numeroAnterior && numeroAnterior !== numero) await fs.deleteDoc(fs.doc(db, "flota", numeroAnterior));
}

export async function eliminarCamion(numero) {
  if (modoDemo) {
    guardarFlotaDemo(leerFlotaDemo().filter((c) => c.numero !== numero));
    return;
  }
  const { fs, db } = await firestore();
  await fs.deleteDoc(fs.doc(db, "flota", numero));
}

// ================================================================ Camiones quitados de la pantalla del CD
// Estadías ("PATENTE@entrada") que alguien quitó con la ✕ (ya salió pero la barrera no registró la salida).
// Documento: { expiraEn }. Se comparten entre todas las pantallas.
const KEY_OCULTOS = "ccu-ocultos-demo";
const oyentesOcultos = new Set();
const leerOcultosDemo = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY_OCULTOS)) ?? {};
  } catch {
    return {};
  }
};
const clavesVigentes = (obj, ahora = Date.now()) => new Set(Object.keys(obj).filter((k) => obj[k] > ahora));

/** Llama a `cb(Set de claves)` cada vez que cambian los camiones quitados. Devuelve función para cancelar. */
export function suscribirOcultos(cb) {
  if (modoDemo) {
    const f = (e) => e.key === KEY_OCULTOS && cb(clavesVigentes(leerOcultosDemo()));
    window.addEventListener("storage", f);
    oyentesOcultos.add(cb);
    cb(clavesVigentes(leerOcultosDemo()));
    return () => {
      window.removeEventListener("storage", f);
      oyentesOcultos.delete(cb);
    };
  }
  let cancelar = () => {};
  let cancelado = false;
  firestore().then(({ fs, db }) => {
    if (cancelado) return;
    const q = fs.query(fs.collection(db, "ocultos"), fs.where("expiraEn", ">", fs.Timestamp.now()));
    cancelar = fs.onSnapshot(
      q,
      (snap) => cb(new Set(snap.docs.map((d) => d.id))),
      (err) => console.error("Error leyendo camiones quitados:", err)
    );
  });
  return () => {
    cancelado = true;
    cancelar();
  };
}

/** Quita una estadía de la pantalla del CD hasta `expiraEn` (ms). */
export async function ocultarEstadia(clave, expiraEn) {
  if (modoDemo) {
    const obj = { ...leerOcultosDemo(), [clave]: expiraEn };
    for (const k of Object.keys(obj)) if (obj[k] <= Date.now()) delete obj[k];
    localStorage.setItem(KEY_OCULTOS, JSON.stringify(obj));
    oyentesOcultos.forEach((cb) => cb(clavesVigentes(obj)));
    return;
  }
  const { fs, db } = await firestore();
  await fs.setDoc(fs.doc(db, "ocultos", clave), { expiraEn: fs.Timestamp.fromMillis(expiraEn) });
}
