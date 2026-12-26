# Guía para agentes

Monorepo que sustituye a `revision-estaciones` y `scanner-sequence`. Ver `README.md` para arrancar y para el uso.

## Decisiones

- **Sin ServiceNow.** Se quitó a petición del usuario (tickets, puente de Tampermonkey). No volver a añadirlo.
- Quip se queda sin soporte: la hoja se ha migrado a un Excel compartido en SharePoint. La escritura va en el **front**
  (File System Access sobre el archivo sincronizado con OneDrive), no en `apps/api`. Sin cookies ni tokens de la empresa.
- Interfaz, comentarios y textos en español. Código del front en JS sin framework, dentro de una IIFE.

## Front (`apps/web`)

- `index.html` + `src/app.js`: ficha, mapa, historial, estado global, búsqueda e importación. Estado en `localStorage`, clave
  `station-review-v1`; `adopt()` mantiene la compatibilidad con copias antiguas. `src/excel.js` lee CSV y `.xlsx`.
- `src/hoja.js` (columnas y qué celdas cambiar), `src/escribir.js` (parchea el `.xlsx` sin reconstruir el ZIP: no meter
  librerías que reescriban el libro) y `src/conexion.js` (recuerda el archivo). Los tres sin DOM de la app.
  `rec.porEnviar` marca lo que aún no está en el Excel; lo vacío nunca borra celdas.
- `src/estaciones.js`: mapa fijo (planta → zona → estaciones). El Excel solo aporta datos; si trae una estación que no está,
  se añade a lo que se ve. Solo nombres de estación, nunca datos.
- `records` es un historial: varias revisiones por estación (una por día salvo que se confirme reemplazar).
- Las sugerencias salen de lo más reciente (app o Excel) y no rellenan nada solas: se aceptan con Tab.
- `secuencia.html` + `src/secuencia.js`: va en un iframe del mismo origen. La app lo arranca con
  `window.Secuencia.reproducir(estacion, alTerminar)`.
- `src/secuencia-pasos.js`: secuencia oficial. En `localStorage` (`scanner-sequence-v1`) solo se guardan los pasos si el
  usuario los ha editado (`custom`); si no, solo sus preferencias. Los cambios de pasos llaman a `saveEdit()`, no a `save()`.
- `fisico: true`: el código se lee de la base real, la imagen es solo una guía.
- «Códigos limpios»: `measureBars` mide el recorte y lo redibuja nítido si cuadra como Code 128; si no, enseña la imagen.
- El reproductor (`#player`) es **blanco a propósito**: los códigos tienen que poder escanearse. Enter no avanza, porque un
  escáner con auto-enter se saltaría pasos.

## Reglas de datos

- Fechas `dd/mm/aaaa` generadas a mano (`todayStr`): el portátil tiene formato de EE. UU., no usar `toLocaleDateString`.
- Cabecera de la hoja en dos filas; las comprobaciones cambian por planta y se detectan entre las columnas S/N y Fecha.
- Seriales en mayúsculas. Comparación: igual, solo difiere O/0, distinto.
- Numeración `A-XYZZ` / `B-XYZZ`: X = planta, Y = tramo (`parseStation`). B al oeste, A al este.
- Seriales y logins reales no van al repo. Las imágenes de los códigos (`public/codigos/`) sí van, por decisión del usuario (repo público).
