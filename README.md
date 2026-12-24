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

## Uso

1. **Importar** el Excel de estaciones (`.xlsx`, todas las pestañas).
2. En la **Ficha**, elige planta, lado y número: se rellena con lo que pone la hoja.
3. **▶ Configurar escáner** muestra los códigos uno a uno. Espacio avanza y, tras el último, vuelve a la ficha.
4. Repasa las comprobaciones y **Guardar**.

Las revisiones y la hoja importada se guardan en el navegador. Para traer las de la versión anterior: allí,
**Editor → Copia de seguridad**; aquí, **Editor → Restaurar copia**.

## Cambiar la secuencia

La secuencia oficial está en `apps/web/src/secuencia-pasos.js` y sus imágenes en `apps/web/public/codigos/`.
Si alguien la modifica desde la pantalla, el cambio solo afecta a su navegador; **↺ Secuencia oficial** lo deshace.

## Datos que no van al repositorio

Los Excel y CSV reales y las copias de seguridad están en el `.gitignore`. Las imágenes de los códigos sí están en el repo.
