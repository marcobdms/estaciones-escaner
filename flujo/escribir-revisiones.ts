// Script de Office: se pega en Excel (Automatizar → Nuevo script) y lo ejecuta el flujo de Power Automate.
// Recibe { "revisiones": [...] } como texto y rellena la fila de cada estación en la pestaña de su planta.
// Las mismas reglas que apps/web/src/hoja.js: lo vacío no borra nada y no se pisa una revisión más reciente.

interface Revision {
  planta: string;
  estacion: string;
  fecha: string;
  modelo?: string;
  serial?: string;
  login?: string;
  comprobaciones?: { [clave: string]: string };
  ticket1?: string;
  ticket2?: string;
  ticket3?: string;
  comentario?: string;
}
interface Datos { revisiones: Revision[] }
interface Columnas { [clave: string]: number }
interface Celda { columna: number; valor: string; comoTexto: boolean }

function main(workbook: ExcelScript.Workbook, datos: string): string {
  const texto = (v: string | number | boolean | undefined) => String(v === undefined || v === null ? '' : v).trim();
  const sinTildes = (s: string) => texto(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
  const claveEstacion = (s: string | number | boolean) => texto(s).toUpperCase().replace(/\s+/g, '');
  const dos = (n: number) => (n < 10 ? '0' : '') + n;
  // La celda de fecha puede venir como número de Excel o como texto dd/mm/aaaa
  const leerFecha = (v: string | number | boolean): number => {
    if (typeof v === 'number') return Date.UTC(1899, 11, 30) + Math.round(v) * 86400000;
    const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(texto(v).replace(/\/{2,}/g, '/'));
    if (!m) return 0;
    let dia = Number(m[1]), mes = Number(m[2]);
    if (mes > 12 && dia <= 12) { const t = dia; dia = mes; mes = t; }
    return Date.UTC(Number(m[3]), mes - 1, dia);
  };
  const enTexto = (ms: number) => { const d = new Date(ms); return dos(d.getUTCDate()) + '/' + dos(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear(); };

  const nombres = ['zona', 'estacion', 'modelo', 'serial', 'fecha', 'login', 'ticket1', 'ticket2', 'ticket3', 'comentario'];
  const patrones = [/^zona/i, /estaci/i, /modelo/i, /s\/?n|serial/i, /fecha/i, /qui[eé]n/i, /ticket\s*1/i, /ticket\s*2/i, /ticket\s*3/i, /comentari/i];
  // Comprobaciones conocidas, en orden de prioridad (en Floor 1 «…Virtual Secure IT aplicado?» es Vsit)
  const preguntas = ['vsit', 'brida', 'anclada', 'etiquetado'];
  const patronesPregunta = [/vsit|virtual\s*secure/i, /brida/i, /anclad/i, /etiquetad/i];

  const entrada = JSON.parse(datos) as Datos;
  const hechas: string[] = [];
  const fuera: string[] = [];

  for (const rev of entrada.revisiones) {
    const hoja = workbook.getWorksheets().filter((h) => sinTildes(h.getName()) === sinTildes(rev.planta))[0];
    if (!hoja) { fuera.push(rev.estacion + ' (sin pestaña ' + rev.planta + ')'); continue; }
    const usado = hoja.getUsedRange();
    const filas = usado.getRowIndex() + usado.getRowCount();
    const ancho = usado.getColumnIndex() + usado.getColumnCount();
    const valores = hoja.getRangeByIndexes(0, 0, filas, ancho).getValues();

    let cabecera = -1;
    for (let i = 0; i < Math.min(filas, 15) && cabecera < 0; i++) {
      if (valores[i].some((c) => /estaci/i.test(texto(c))) && valores[i].some((c) => /zona/i.test(texto(c)))) cabecera = i;
    }
    if (cabecera < 0) { fuera.push(rev.estacion + ' (sin cabecera)'); continue; }
    // Cabecera en dos filas: la segunda (tickets, comentarios) tiene vacías las cuatro primeras celdas
    const titulos = valores[cabecera].map((c) => texto(c));
    let primera = cabecera + 1;
    const segunda = valores[cabecera + 1];
    if (segunda && segunda.slice(0, 4).every((c) => texto(c) === '') && segunda.some((c) => /ticket|comentari/i.test(texto(c)))) {
      segunda.forEach((c, j) => { if (texto(c)) titulos[j] = texto(c); });
      primera++;
    }
    const col: Columnas = {};
    const ocupadas: number[] = [];
    nombres.forEach((nombre, n) => {
      for (let j = 0; j < titulos.length; j++) {
        if (patrones[n].test(titulos[j]) && ocupadas.indexOf(j) < 0) { col[nombre] = j; ocupadas.push(j); break; }
      }
    });
    if (col['estacion'] === undefined) { fuera.push(rev.estacion + ' (sin columna Estación)'); continue; }

    let fila = -1;
    for (let k = primera; k < filas && fila < 0; k++) if (claveEstacion(valores[k][col['estacion']]) === claveEstacion(rev.estacion)) fila = k;
    if (fila < 0) { fuera.push(rev.estacion + ' (no está)'); continue; }
    const enHoja = col['fecha'] === undefined ? 0 : leerFecha(valores[fila][col['fecha']]);
    if (enHoja > leerFecha(rev.fecha)) { fuera.push(rev.estacion + ' (hay una más reciente: ' + enTexto(enHoja) + ')'); continue; }

    const celdas: Celda[] = [];
    const poner = (columna: number | undefined, valor: string | undefined, comoTexto: boolean) => {
      if (columna !== undefined && texto(valor) !== '' && texto(valores[fila][columna]) !== texto(valor)) celdas.push({ columna: columna, valor: texto(valor), comoTexto: comoTexto });
    };
    poner(col['modelo'], rev.modelo, false);
    poner(col['serial'], rev.serial, true);
    // Comprobaciones: las columnas entre S/N y Fecha
    const desde = col['serial'] === undefined ? 0 : col['serial'] + 1;
    const hasta = col['fecha'] === undefined ? titulos.length : col['fecha'];
    const usadas: string[] = [];
    for (let j = desde; j < hasta; j++) {
      if (!titulos[j] || ocupadas.indexOf(j) >= 0) continue;
      let clave = '';
      preguntas.forEach((p, n) => { if (!clave && usadas.indexOf(p) < 0 && patronesPregunta[n].test(titulos[j])) clave = p; });
      clave = clave || 'q' + j;
      usadas.push(clave);
      poner(j, rev.comprobaciones ? rev.comprobaciones[clave] : '', false);
    }
    poner(col['fecha'], rev.fecha, true);
    poner(col['login'], rev.login, false);
    poner(col['ticket1'], rev.ticket1, false);
    poner(col['ticket2'], rev.ticket2, false);
    poner(col['ticket3'], rev.ticket3, false);
    poner(col['comentario'], rev.comentario, false);

    for (const c of celdas) {
      const celda = hoja.getCell(fila, c.columna);
      if (String(celda.getFormula()).charAt(0) === '=') continue; // las fórmulas no se tocan
      // fechas y seriales como texto: así Excel no los reinterpreta (mm/dd, ceros a la izquierda)
      if (c.comoTexto || c.valor.charAt(0) === '=') celda.setNumberFormat('@');
      celda.setValue(c.valor);
    }
    hechas.push(rev.estacion);
  }
  return 'Escritas: ' + (hechas.join(', ') || 'ninguna') + (fuera.length ? ' · Sin escribir: ' + fuera.join(', ') : '');
}
