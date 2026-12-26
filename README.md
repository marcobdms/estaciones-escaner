# Estaciones y escáneres

Une `revision-estaciones` (ficha y mapa de estaciones) y `scanner-sequence` (secuencia de códigos para configurar escáneres).

```
apps/web   front (Vite, JS sin framework) → Vercel
apps/api   back (Node, sin dependencias)  → VPS
```

## Arrancar

```
npm install
npm run dev
```

Abre http://localhost:5173. El back escucha en http://127.0.0.1:3001 y el front le pasa todo lo que va a `/api`.
`npm run build` genera el front en `apps/web/dist`.

## Escribir en el Excel compartido (SharePoint)

La app escribe en el archivo que OneDrive sincroniza en tu PC; OneDrive lo sube con tu cuenta. No usa cookies ni
contraseñas y el archivo no sale de tu navegador. Hace falta **Chrome o Edge**.

1. En SharePoint, abre la carpeta del Excel y pulsa **Sincronizar** (o **Agregar acceso directo a OneDrive**).
2. En el Explorador, clic derecho sobre el archivo → **Conservar siempre en este dispositivo**.
3. En la app, **🔗 Conectar Excel**, elige ese archivo y acepta el permiso.

Al **Guardar** se escriben en la fila de la estación el modelo, el serial, las comprobaciones, la fecha, quién, y los
tickets y comentarios que no estén vacíos. Solo cambia esa pestaña; el resto del archivo se copia tal cual.

- Si el Excel está abierto en el escritorio, no se puede escribir: la revisión queda pendiente y aparece
  **⤒ Enviar al Excel**.
- No escribe si la estación no está en el Excel o si la hoja ya tiene una revisión más reciente.
- Lo anterior se puede recuperar con el historial de versiones de SharePoint.

## Uso

1. **Conectar Excel** (o **Importar** una copia, solo para leer). El mapa ya está fijo; el Excel pone los datos.
2. Elige la **planta** arriba y tu login.
3. Escribe la estación o pulsa en el mapa. Lo último que se sabe de ella aparece en gris: **Tab** lo acepta y pasa
   al campo siguiente. Si escribes encima, manda lo que escribes.
4. **▶ Configurar escáner** muestra los códigos uno a uno. Espacio avanza y, tras el último, vuelve a la ficha.
5. **Guardar**. Cada revisión se añade al historial de la estación.

**Estado global** resume todas las plantas: con problemas (algún «No» o un serial que cambió), pendientes (sin revisión
este año) y correctas.

El historial y la hoja importada se guardan en el navegador. **Editor → Copia de seguridad** y **Restaurar copia** los
mueven a otro.

## Cambiar la secuencia

La secuencia oficial está en `apps/web/src/secuencia-pasos.js` y sus imágenes en `apps/web/public/codigos/`.
Si alguien la modifica desde la pantalla, el cambio solo afecta a su navegador; **↺ Secuencia oficial** lo deshace.

## Datos que no van al repositorio

Los Excel y CSV reales y las copias de seguridad están en el `.gitignore`. Las imágenes de los códigos sí están en el repo.
