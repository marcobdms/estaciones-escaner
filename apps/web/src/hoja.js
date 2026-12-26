// Cómo se lee y se rellena la hoja de estaciones. Sin DOM: lo usan la importación y la escritura.

// Comprobaciones Sí/No por defecto (sin hoja). Con hoja, salen de sus columnas entre S/N y Fecha
export const QUESTIONS = [
  { key: 'etiquetado', short: 'Etiquetado', label: '¿Se ha etiquetado a conciencia la base y el scanner?', header: '¿Se ha etiquetado a conciencia la base y el scanner?', match: /etiquetad/i },
  { key: 'anclada', short: 'Anclada', label: '¿La base está anclada a la estación?', header: '¿La base está anclada a la estación?', match: /anclad/i },
  { key: 'brida', short: 'Brida', label: 'Brida', header: 'Brida', match: /brida/i },
  { key: 'vsit', short: 'Vsit', label: 'Vsit estaba configurado?', header: 'Vsit estaba configurado?', match: /vsit|virtual\s*secure/i }
];
// Orden para reconocer columnas: Floor 1 tiene «¿Etiquetadas y Virtual Secure IT aplicado?», que es Vsit
const QUESTION_PRIORITY = ['vsit', 'brida', 'anclada', 'etiquetado'];
const COLS = [
  { key: 'zona', match: /^zona/i },
  { key: 'estacion', match: /estaci/i },
  { key: 'modelo', match: /modelo/i },
  { key: 'serial', match: /s\/?n|serial/i },
  { key: 'fecha', match: /fecha/i },
  { key: 'login', match: /qui[eé]n/i },
  { key: 'ticket1', match: /ticket\s*1/i },
  { key: 'ticket2', match: /ticket\s*2/i },
  { key: 'ticket3', match: /ticket\s*3/i },
  { key: 'comentario', match: /comentari/i }
];
export const TICKET_KEYS = ['ticket1', 'ticket2', 'ticket3'];

export const cell = (v) => String(v == null ? '' : v).trim();
export const stationKey = (s) => String(s || '').toUpperCase().replace(/\s+/g, '');

// «24/10//2025» → «24/10/2025»; mm/dd/aaaa se corrige solo si no hay duda (un valor > 12)
export function fixDate(s) {
  s = String(s || '').replace(/\/{2,}/g, '/');
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(s);
  if (!m) return s;
  const a = +m[1], b = +m[2], pad = (n) => String(n).padStart(2, '0');
  return b > 12 && a <= 12 ? pad(b) + '/' + pad(a) + '/' + m[3] : s;
}
// Fecha del Excel (número de días desde 1899-12-30) a dd/mm/aaaa
export function excelDate(n) {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000), pad = (x) => String(x).padStart(2, '0');
  return pad(d.getUTCDate()) + '/' + pad(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear();
}
// La celda de fecha puede venir como número o como texto
export const readDate = (v) => (/^\d{5}(\.\d+)?$/.test(cell(v)) ? excelDate(+v) : fixDate(cell(v)));
const dateNum = (s) => {
  const m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(String(s || ''));
  return m ? new Date(+m[3], +m[2] - 1, +m[1]).getTime() : 0;
};

// rows: filas tal cual (CSV o pestaña del Excel). Devuelve dónde está cada columna, o { error }
export function analizarHoja(rows) {
  let hi = -1;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    if ((rows[i] || []).some((c) => /estaci/i.test(c)) && rows[i].some((c) => /zona/i.test(c))) { hi = i; break; }
  }
  if (hi < 0) return { error: 'sin cabecera Zona / Estación' };
  // Cabecera en dos filas: la segunda (Ticket 1/2/3, Comentarios) tiene vacías las cuatro primeras celdas
  const hdrRows = [rows[hi]], sub = rows[hi + 1];
  if (sub && sub.slice(0, 4).every((c) => cell(c) === '') && sub.some((c) => /ticket|comentari/i.test(c))) hdrRows.push(sub);
  const headers = rows[hi].slice();
  if (hdrRows[1]) hdrRows[1].forEach((h, j) => { if (cell(h)) headers[j] = h; });
  const map = {};
  COLS.forEach((col) => {
    for (let j = 0; j < headers.length; j++) {
      if (col.match.test(headers[j]) && !Object.keys(map).some((k) => map[k] === j)) { map[col.key] = j; break; }
    }
  });
  if (map.estacion == null || map.zona == null) return { error: 'faltan las columnas Zona o Estación' };

  // Comprobaciones: las columnas entre S/N y Fecha (Floor 1 tiene 3, Robotics 4)
  const questions = [], used = {}, mapped = Object.keys(map).map((k) => map[k]);
  const from = map.serial != null ? map.serial + 1 : 0, to = map.fecha != null ? map.fecha : headers.length;
  for (let j = from; j < to; j++) {
    const h = cell(headers[j]);
    if (!h || mapped.indexOf(j) >= 0) continue;
    let def = null;
    QUESTION_PRIORITY.forEach((k) => { const q = QUESTIONS.find((x) => x.key === k); if (!def && !used[k] && q.match.test(h)) def = q; });
    const key = def ? def.key : 'q' + j;
    used[key] = true;
    questions.push({ key, col: j, header: h, label: h, short: def ? def.short : h });
  }
  return { hi, hdrRows, headers, map, questions, first: hi + hdrRows.length };
}

// Celdas a escribir para una revisión. rows: la pestaña recién leída, con sus filas en su sitio.
// Devuelve { cells: [{ row, col, value }] } o { error }
export function cambiosPara(hoja, rows, rec) {
  const { map, questions, first } = hoja, key = stationKey(rec.estacion);
  let i = -1;
  for (let k = first; k < rows.length; k++) if (rows[k] && stationKey(rows[k][map.estacion]) === key) { i = k; break; }
  if (i < 0) return { error: 'no está en el Excel' };
  const actual = map.fecha != null ? readDate(rows[i][map.fecha]) : '';
  if (dateNum(actual) > dateNum(rec.fecha)) return { error: 'el Excel tiene una revisión más reciente (' + actual + ')' };

  const cells = [];
  const put = (col, value) => {
    if (col != null && cell(rows[i][col]) !== value) cells.push({ row: i + 1, col, value });
  };
  // Lo vacío no borra lo que ya hubiera en la hoja (tickets y comentarios antiguos)
  const putIf = (col, value) => { if (cell(value)) put(col, cell(value)); };
  putIf(map.modelo, rec.modelo);
  putIf(map.serial, rec.serial);
  questions.forEach((q) => putIf(q.col, rec[q.key]));
  putIf(map.fecha, rec.fecha);
  putIf(map.login, rec.login);
  TICKET_KEYS.forEach((k) => putIf(map[k], rec[k]));
  putIf(map.comentario, rec.comentario);
  return { cells };
}
