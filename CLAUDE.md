# Guía para agentes

Monorepo que sustituye a `revision-estaciones` y `scanner-sequence`. Ver `README.md` para arrancar y para el uso.

## Decisiones

- **Sin ServiceNow.** Se quitó a petición del usuario (tickets, puente de Tampermonkey). No volver a añadirlo.
- Quip se queda sin soporte: la hoja se ha migrado a un Excel compartido en SharePoint.
- La app se publica en un VPS y la usan varias personas: historial común en `apps/api` y **una sola** conexión al Excel
  desde el servidor (flujo de Power Automate). Nada de inicios de sesión por persona, extensiones ni userscripts, y
  nunca copiar o guardar cookies de la empresa.
- Barra superior con pocos botones (petición del usuario): lo nuevo va en «Otras herramientas» o en la tuerca, los filtros
  del mapa dentro de «Buscar». Las estaciones del mapa van coloreadas por estado.
- La ficha de la izquierda es permanente: cada vista (mapa, estado global, secuencia, códigos de base) se abre en el panel
  derecho (`#workSide`), y la secuencia se reproduce ahí dentro, sin pantalla completa.
- Interfaz, comentarios y textos en español. Código del front en JS sin framework, dentro de una IIFE.

## Front (`apps/web`)

- `index.html` + `src/app.js`: ficha, mapa, historial, estado global, búsqueda e importación. Estado en `localStorage`, clave
  `station-review-v1`; `adopt()` mantiene la compatibilidad con copias antiguas. `src/excel.js` lee CSV y `.xlsx`.
- `src/servidor.js` habla con la API. En `app.js`, todo cambio al historial pasa por `cambiar(ops)`: queda en
  `state.cola` hasta que el servidor lo confirma. No modificar `records`/`sheets` sin encolar la operación.
- `src/hoja.js` (columnas y qué celdas cambiar) lo repite `flujo/escribir-revisiones.ts`: cambiar los dos a la vez.
  `src/escribir.js` (parchea un `.xlsx`) no se usa hoy; serviría si IT registra una aplicación con Graph.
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
  El Aztec inicial tiene su versión redibujada en `LIMPIOS` (`01-qr-inicial.svg`): es un símbolo de programación del
  lector, así que no regenerarlo desde el texto; si cambia la foto, hay que volver a muestrear su rejilla.
  Igual con los de borrado (`12-` y `13-`, Aztec 53×53 reconstruidos desde las tarjetas): llevan la marca de
  «inicialización de lector», que un generador normal de Aztec no pone y sin la cual el escáner no los ejecuta.
- El reproductor (`#player`) es **blanco a propósito**: los códigos tienen que poder escanearse. Enter no avanza, porque un
  escáner con auto-enter se saltaría pasos.
- `codigos-base.html` + `src/codigos-base.js`: genera los códigos de base (`BT_ADR`+MAC+`.`, Code 128 con FNC3 al final)
  para imprimir los adhesivos de las bases nuevas. Va en un iframe propio, igual que la secuencia. No tocar `barras()`
  ni la tabla `P`: sin FNC3 el 1911i no lo toma como código de programación. Las etiquetas (`.etq`) son siempre blanco
  y negro, en pantalla y al imprimir (68,8 mm de ancho), aunque el resto de la página esté en el tema oscuro.

## Back (`apps/api`) y flujo

- Node sin dependencias. `server.js` (rutas y front compilado), `almacen.js` (JSON en `data/`), `acceso.js`
  (contraseña común, cookie firmada), `flujo.js` (cola de envío). Todo `/api` salvo `health`, `sesion` y `entrar`
  exige sesión.
- `FLOW_URL` es un secreto: no mandarla al navegador ni a los registros.
- `excel: 'pendiente' | 'enviado'` en cada revisión lo pone solo el servidor. Lo subido de golpe (`sinExcel`) no se envía.

## Reglas de datos

- Fechas `dd/mm/aaaa` generadas a mano (`todayStr`): el portátil tiene formato de EE. UU., no usar `toLocaleDateString`.
- Cabecera de la hoja en dos filas; las comprobaciones cambian por planta y se detectan entre las columnas S/N y Fecha.
- Seriales en mayúsculas. Comparación: igual, solo difiere O/0, distinto.
- Numeración `A-XYZZ` / `B-XYZZ`: X = planta, Y = tramo (`parseStation`). B al oeste, A al este.
- Seriales y logins reales no van al repo ni al código del front (los logins fijos están en `apps/api/data/logins.json`). Las imágenes de los códigos (`public/codigos/`) sí van, por decisión del usuario (repo público).
