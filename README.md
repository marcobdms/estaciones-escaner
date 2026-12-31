# Estaciones y escáneres

Une `revision-estaciones` (ficha y mapa de estaciones) y `scanner-sequence` (secuencia de códigos para configurar escáneres).

```
apps/web   front (Vite, JS sin framework) → lo sirve el back
apps/api   back (Node, sin dependencias)  → VPS
```

## Arrancar

```
npm install
npm run dev
```

Abre http://localhost:5173. El back escucha en http://127.0.0.1:3001 y el front le pasa todo lo que va a `/api`.
`npm run build` genera el front en `apps/web/dist`.

## Historial común y acceso

El historial vive en el servidor (`apps/api`), así que todos ven lo mismo. Se entra con una contraseña común. Cada
navegador guarda una copia para seguir funcionando sin conexión y sube los cambios al volver; **Salir** la borra.

- Contraseña: `APP_PASSWORD` en `apps/api/.env` (ver `.env.example`). Sin ella se genera una en
  `apps/api/data/password.txt`. Cambiarla cierra las sesiones abiertas.
- Datos en `apps/api/data/` (fuera del repositorio): `estado.json` y 14 copias diarias en `copias/`.
- Logins fijos: `apps/api/data/logins.json` (`["nombre", "otro"]`). Se pueden añadir más desde **Editor**.

## Publicar en un VPS

```bash
npm ci && npm run build
cp apps/api/.env.example apps/api/.env   # poner APP_PASSWORD, FLOW_URL y TRUST_PROXY=1
npm start                                 # API y front en 127.0.0.1:3001
```

Delante tiene que ir un proxy con **HTTPS** (Caddy, nginx, Traefik) hacia ese puerto: sin él la contraseña viaja en
claro. Copiar `logins.json` a `apps/api/data/` y hacer copia de seguridad de esa carpeta.

> Con datos reales, el servidor guarda seriales y logins de la empresa. Consultar antes con IT.

## Enviar al Excel de SharePoint

El servidor manda cada revisión a un flujo de Power Automate, que ejecuta un script en el Excel. **Sin probar todavía
con un flujo real.**

1. En Excel online: **Automatizar → Nuevo script**, pegar `flujo/escribir-revisiones.ts` y guardarlo.
2. En Power Automate, flujo nuevo con el disparador **Cuando se recibe una solicitud de webhook de Teams**, con acceso
   **Cualquiera**.
3. Acción **Excel Online (Business) → Ejecutar script**: elegir el archivo y el script; en `datos`, la expresión
   `string(triggerBody())`.
4. Guardar, copiar la dirección del disparador en `FLOW_URL` y reiniciar el servidor.

La dirección es la única protección del flujo: no compartirla ni subirla al repositorio.

- Solo va en un sentido: los cambios hechos a mano en el Excel llegan a la app al **Importar** el archivo.
- «Todo enviado» significa que el flujo lo ha recibido. Lo que escribió (o no) sale en el historial de ejecuciones.
- El script no escribe si la estación no está o si la hoja tiene una revisión más reciente. Borrar en la app no borra
  del Excel.

## Uso

1. **⚙ → Importar** el Excel de estaciones (`.xlsx`, todas las pestañas). El mapa ya está fijo; el Excel pone los datos.
2. Elige la **planta** arriba y tu login.
3. Escribe la estación o pulsa en el mapa. Lo último que se sabe de ella aparece en gris: **Tab** lo acepta y pasa
   al campo siguiente. Si escribes encima, manda lo que escribes.
4. **▶ Configurar escáner** muestra los códigos uno a uno. Espacio avanza y, tras el último, vuelve a la ficha.
5. **Guardar**. Cada revisión se añade al historial de la estación.

**Otras herramientas → Estado global** resume todas las plantas: con problemas (algún «No» o un serial que cambió), pendientes (sin revisión
este año) y correctas.

El historial y la hoja importada se guardan en el servidor. **Otras herramientas → Editor → Copia de seguridad** lo descarga todo y
**Restaurar copia** añade lo que falte.

## Cambiar la secuencia

La secuencia oficial está en `apps/web/src/secuencia-pasos.js` y sus imágenes en `apps/web/public/codigos/`.
Si alguien la modifica desde la pantalla, el cambio solo afecta a su navegador.

## Datos que no van al repositorio

Los Excel y CSV reales y las copias de seguridad están en el `.gitignore`. Las imágenes de los códigos sí están en el repo.
