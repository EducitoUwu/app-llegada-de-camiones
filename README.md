# Llegada de camiones — Piloto CD Coquimbo

Página web con varias pantallas para saber qué camiones vienen al Centro de Distribución (CD):

| Pantalla | Quién la usa | Qué hace |
|---|---|---|
| `distribucion.html` | Distribución | Ingresa N° de camión + ubicación actual → calcula hora estimada de llegada con OpenRouteService o Google Routes (o minutos a mano) |
| `cl.html` | Acarreo | Centro Logístico: toca la cantidad de pallets (10 o 28) → llega en 5 min fijos. Desde otra ciudad (ej. Santiago): patente, ubicación o minutos y comentarios → hora de recepción en el CD. Se puede subir el Excel del reporte diario de tránsito y marcar un camión como «Parado en ruta» |
| `acarreo-detalle.html` | Acarreo / CD | Como la pantalla del CD pero solo con acarreo (en ruta, parados, sin ubicación). Al tocar un camión se ven sus OCA y productos |
| `cd.html` | Centro de Distribución | Pantalla solo de visualización (ideal en un TV). Se actualiza sola y cada camión desaparece 10 min después de su hora estimada |

Es HTML + JavaScript puro (sin instalar nada, sin build). Los datos se comparten en tiempo real con **Firebase Firestore** (plan gratuito).

Todos los parámetros (coordenadas del CD, minutos del CL, margen para camiones, tiempo en pantalla, botones de pallets) están en **`js/config.js`**.

---

## 1. Probar localmente (modo demo)

Sin configurar nada, la app funciona en **modo demo**: los datos se guardan en el navegador y se comparten entre pestañas del mismo computador.

```bash
python3 -m http.server 8000
```

Abrir `http://localhost:8000` y abrir las 3 pantallas en pestañas distintas.

> No sirve abrir el archivo con doble clic (`file://`): los módulos JS necesitan un servidor.

## 2. Configurar Firebase (para usarlo en varios equipos)

1. Entrar a <https://console.firebase.google.com> → **Agregar proyecto** (se puede desactivar Analytics).
2. **Compilación → Firestore Database → Crear base de datos** → ubicación `southamerica-east1` (São Paulo) → modo producción.
3. En la pestaña **Reglas**, pegar el contenido de [`firestore.rules`](firestore.rules) y **Publicar**.
4. **Configuración del proyecto (⚙️) → Tus apps → Web (`</>`)** → registrar la app → copiar el objeto `firebaseConfig` y pegarlo en `js/config.js` en el campo `firebase`.
5. (Recomendado) Borrado automático de registros viejos: en Google Cloud Console → **Firestore → Tiempo de actividad (TTL)** → crear política para el grupo de colecciones `llegadas`, campo `expiraEn`. Si no se hace, la app igual los oculta; solo quedan guardados.

## 3. Cálculo de ETA

### Opción recomendada: OpenRouteService (gratis, sin tarjeta)

1. Registrarse en <https://openrouteservice.org/dev/#/signup>.
2. En el panel (**Dashboard → Tokens**) crear un token gratuito (*Standard*).
3. Pegarlo en `js/config.js` → `orsApiKey`.

Usa el perfil de **camión** (`driving-hgv`). No considera tráfico en tiempo real; se ajusta con `factorCamion.ors`.

### Alternativa: Google Routes API (con tráfico, requiere tarjeta de crédito)


1. En <https://console.cloud.google.com> (puede ser el mismo proyecto de Firebase) → **APIs y servicios → Biblioteca** → habilitar **Routes API**. Pide asociar una cuenta de facturación, pero hay un cupo mensual gratuito que un piloto no supera.
2. **Credenciales → Crear credenciales → Clave de API**. Luego **editarla**:
   - *Restricciones de aplicación*: **Sitios web** → agregar el dominio donde se publique (ej. `https://tuusuario.github.io/*`) y `http://localhost:8000/*`.
   - *Restricciones de API*: solo **Routes API**.
3. (Recomendado) **APIs y servicios → Routes API → Cuotas** → bajar el límite diario (ej. 300 solicitudes/día) para que nunca se cobre.
4. Pegar la clave en `js/config.js` → `googleMapsApiKey`.
5. Poner las coordenadas exactas del CD en `destino` (clic derecho sobre el CD en Google Maps → copiar coordenadas).

Si no hay clave o la ruta falla, la pantalla de Distribución pide los minutos estimados a mano.

La ubicación se puede escribir como dirección (`Ruta 5 km 470`, `Av. Balmaceda 1500, La Serena`) o pegar coordenadas (`-29.90, -71.25`).

## 4. Publicar gratis

**GitHub Pages** (lo más simple, ya está en GitHub):
repo → **Settings → Pages** → *Source*: `Deploy from a branch` → `main` / `(root)` → Save. Queda en `https://<usuario>.github.io/<repo>/`.

Alternativas igual de gratuitas: Netlify o Cloudflare Pages (arrastrar la carpeta), o `firebase deploy` con Firebase Hosting.

## Notas del piloto

- Las claves de Firebase y Google en el frontend son públicas por diseño; la seguridad está en las **reglas de Firestore** y en las **restricciones de la API key**.
- Cualquiera con el link puede ingresar datos. Para el piloto está bien; si se formaliza, agregar inicio de sesión (Firebase Auth) y coordinar con TI de CCU.
- No ingresar datos personales (nombres de choferes, RUT, clientes).
- El tiempo calculado se ajusta con `factorCamion` (Google +15% porque calcula para auto; OpenRouteService +10% porque no considera tráfico).

## Safe Card (barreras del CD) y Flota

- La pantalla del CD muestra **"En el CD"** y **"Estacionados"**: los camiones que entraron por la barrera del CD según Safe Card (porteo, centro `COQUIMBO`), con el tiempo que llevan adentro. Cuando entra un camión avisado por Distribución, sale de "Recarga" y aparece ahí indicando si llegó antes o después de lo estimado.
- La consulta a Safe Card la hace la función de Netlify `netlify/functions/recinto.mjs` (`/api/recinto`). **La clave no va en el código**: se configura en Netlify → *Site configuration → Environment variables* → `SAFECARD_API_KEY`. La función devuelve solo patente, tipo (entrada/salida) y hora; nada de RUT ni nombres.
- **Flota** (`flota.html`): tabla N° de camión ↔ patente, para que el CD reconozca cada camión. Distribución la usa como desplegable con buscador.
- Reglas: **En el CD** = camiones adentro hace menos de `minutosEstacionado` (90 min), o sea recargando; con más tiempo pasan a **Estacionados** (pernoctan, mantención, fuera de servicio). "Demorado" solo para recargues avisados que llevan más de `minutosDemora` (45 min). Un camión "adentro" más de `horasMaxRecinto` se descarta (faltó registrar la salida).

## KPIs

`kpis.html` (desde el inicio) muestra los indicadores de las últimas 6, 12, 24 o 48 h con los datos de las barreras.
Solo cuentan estadías terminadas: un camión que entró hace menos de 1 h 30 puede estar recargando o haber llegado
a estacionarse por el día, así que no se cuenta como recargue hasta que sale (o pasa a "estacionado").

## Probar en el computador (sin gastar créditos de Netlify)

```bash
./probar-local.sh             # abre http://localhost:8888 con Firebase real
./probar-local.sh --demo      # Firebase en modo demo: no toca los datos reales
./probar-local.sh --simulado  # barreras simuladas
```

En Windows: doble clic en `probar-local.bat`. Necesita Python 3.
Para ver las barreras reales, crea `.env.local` (no se sube a GitHub) con `SAFECARD_API_KEY=sk_ext_...`;
sin ese archivo las barreras se simulan. Al editar un archivo basta con recargar la página.

## Acarreo: reporte de tránsito y parado en ruta

- La página está separada en pestañas: **Desde el CL**, **Desde otra ciudad**, **Cargar Excel** y **Camiones** (la lista
  con el menú de acciones). Se puede enlazar directo a una con `cl.html#cl`, `#ciudad`, `#excel` o `#camiones`.

- **Reporte diario de tránsito** (Excel, hoja `MB5T`): en Acarreo → pestaña «Cargar Excel». Se agrupa por patente
  (un camión puede traer varias OCA) y se crea un acarreo **sin ubicación** por camión con sus productos. Las filas sin patente
  (ej. `NORMALIZACIÓN`) se omiten. Luego se toca «Poner ubicación» en cada uno. Si se vuelve a subir el reporte, los camiones
  que ya estaban solo se actualizan. Un acarreo sin ubicación desaparece solo a las `horasAcarreoSinUbicacion` (72 h).
  El Excel se lee en el navegador: no se sube a ningún lado, solo se guardan patente, OCA y productos en Firestore.
- **Parado en ruta**: detiene la cuenta regresiva (guarda cuánto le faltaba). «Reanudar» sigue desde ahí. Un camión parado
  sigue en pantalla hasta `horasParado` (24 h).
- En la lista de Acarreo cada aviso tiene un menú **Acciones ▾**: poner o cambiar ubicación, comentario (sin tener que volver
  a poner la ubicación), parado en ruta / reanudar, ver carga y eliminar.
- Los acarreos sin ubicación no aparecen en la pantalla del CD; se ven en **Acarreo detalle**.
- Pantalla del CD: la **✕** de cada camión de "En el CD" / "Estacionados" lo quita de la pantalla (por ejemplo, si salió y la
  barrera no registró la salida). Se guarda en la colección `ocultos` y se ve en todas las pantallas; si el camión vuelve a
  entrar, aparece de nuevo. (Opcional: política TTL para `ocultos`, campo `expiraEn`.)
- Importante: la carga del reporte y la ✕ del CD necesitan las reglas nuevas de [`firestore.rules`](firestore.rules) publicadas en Firebase
  (Firestore → Reglas → pegar y Publicar).
