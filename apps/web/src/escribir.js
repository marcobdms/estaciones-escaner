// Cambia celdas de un .xlsx sin reconstruirlo: se reescribe solo la pestaña tocada y el resto del ZIP
// (estilos, validaciones, imágenes, otras pestañas) se copia byte a byte. Sin librerías ni DOM.

const dec = new TextDecoder('utf-8'), enc = new TextEncoder();

const CRC = new Uint32Array(256).map((_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(data) {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const pipe = async (data, stream) => new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());

function readZip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let end = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error('no es un .xlsx');
  const total = dv.getUint16(end + 10, true), cdStart = dv.getUint32(end + 16, true);
  if (cdStart === 0xffffffff || total === 0xffff) throw new Error('Excel demasiado grande (zip64)');
  const entries = [];
  for (let p = cdStart, n = 0; n < total; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('el .xlsx está dañado');
    const nlen = dv.getUint16(p + 28, true), len = 46 + nlen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
    entries.push({
      name: dec.decode(u8.subarray(p + 46, p + 46 + nlen)), central: u8.slice(p, p + len),
      method: dv.getUint16(p + 10, true), csize: dv.getUint32(p + 20, true), local: dv.getUint32(p + 42, true)
    });
    p += len;
  }
  // Cada registro local llega hasta donde empieza el siguiente (incluye el descriptor de datos, si lo hay)
  const byOffset = entries.slice().sort((a, b) => a.local - b.local);
  byOffset.forEach((e, i) => { e.until = i + 1 < byOffset.length ? byOffset[i + 1].local : cdStart; });
  return { entries, byOffset, tail: u8.slice(end), dv };
}

async function entryText(u8, zip, e) {
  const start = e.local + 30 + zip.dv.getUint16(e.local + 26, true) + zip.dv.getUint16(e.local + 28, true);
  const data = u8.subarray(start, start + e.csize);
  return dec.decode(e.method === 0 ? data : await pipe(data, new DecompressionStream('deflate-raw')));
}

async function writeZip(u8, zip, changed) {
  const parts = [];
  let offset = 0;
  const push = (b) => { parts.push(b); offset += b.length; };
  for (const e of zip.byOffset) {
    const at = offset, text = changed[e.name];
    const central = e.central.slice(), cv = new DataView(central.buffer);
    cv.setUint32(42, at, true);
    if (text == null) {
      push(u8.subarray(e.local, e.until));
    } else {
      const raw = enc.encode(text), data = await pipe(raw, new CompressionStream('deflate-raw')), crc = crc32(raw);
      const flags = cv.getUint16(8, true) & 0x0800; // solo «nombre en UTF-8»
      cv.setUint16(8, flags, true); cv.setUint16(10, 8, true);
      cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, raw.length, true);
      const nlen = cv.getUint16(28, true), head = new Uint8Array(30 + nlen), hv = new DataView(head.buffer);
      hv.setUint32(0, 0x04034b50, true); hv.setUint16(4, 20, true); hv.setUint16(6, flags, true); hv.setUint16(8, 8, true);
      hv.setUint32(10, cv.getUint32(12, true), true); // hora y fecha
      hv.setUint32(14, crc, true); hv.setUint32(18, data.length, true); hv.setUint32(22, raw.length, true);
      hv.setUint16(26, nlen, true);
      head.set(central.subarray(46, 46 + nlen), 30);
      push(head); push(data);
    }
    e.newCentral = central;
  }
  const cdStart = offset;
  zip.entries.forEach((e) => push(e.newCentral));
  const tail = zip.tail.slice(), tv = new DataView(tail.buffer);
  tv.setUint32(12, offset - cdStart, true); tv.setUint32(16, cdStart, true);
  push(tail);
  const out = new Uint8Array(offset);
  let p = 0;
  for (const b of parts) { out.set(b, p); p += b.length; }
  return out;
}

const colName = (i) => { let s = ''; for (i += 1; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
const colNum = (name) => [...name].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const xml = (s) => String(s).replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = (tag, name) => { const m = new RegExp('\\s' + name + '="([^"]*)"').exec(tag); return m ? m[1] : null; };
const cellRe = () => /<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g;

// Devuelve el XML de la pestaña con las celdas cambiadas. cells: [{ row (desde 1), col (desde 0), value }]
export function patchSheet(sheet, cells) {
  for (const { row, col, value } of cells) {
    const ref = colName(col) + row;
    const rowRe = new RegExp('<row\\b(?=[^>]*\\sr="' + row + '")[^>]*?(?:/>|>[\\s\\S]*?</row>)');
    const found = rowRe.exec(sheet);
    if (!found) throw new Error('no encuentro la fila ' + row);
    let xmlRow = found[0];
    if (xmlRow.endsWith('/>')) xmlRow = xmlRow.slice(0, -2) + '></row>';

    const list = xmlRow.match(cellRe()) || [];
    const old = list.find((c) => attr(c, 'r') === ref);
    if (old && /<f[\s>/]/.test(old)) continue; // una fórmula no se pisa
    let style = old && attr(old, 's');
    if (!old) {
      // celda que no existía: toma el estilo de otra de la misma columna
      const other = new RegExp('<c\\b(?=[^>]*\\sr="' + colName(col) + '\\d+")(?=[^>]*\\ss="(\\d+)")').exec(sheet);
      style = other && other[1];
    }
    const next = '<c r="' + ref + '"' + (style ? ' s="' + style + '"' : '') + ' t="inlineStr"><is><t xml:space="preserve">' + xml(value) + '</t></is></c>';
    if (old) xmlRow = xmlRow.replace(old, () => next);
    else {
      const after = list.find((c) => colNum(attr(c, 'r').replace(/\d+$/, '')) > col);
      xmlRow = after ? xmlRow.replace(after, () => next + after) : xmlRow.replace(/<\/row>$/, () => next + '</row>');
    }
    sheet = sheet.slice(0, found.index) + xmlRow + sheet.slice(found.index + found[0].length);
  }
  return sheet;
}

// bytes: el .xlsx; changes: { 'xl/worksheets/sheet1.xml': [celdas] }
export async function patchXlsx(bytes, changes) {
  const u8 = new Uint8Array(bytes), zip = readZip(u8), changed = {};
  for (const path of Object.keys(changes)) {
    const entry = zip.entries.find((e) => e.name === path);
    if (!entry) throw new Error('falta la pestaña ' + path);
    changed[path] = patchSheet(await entryText(u8, zip, entry), changes[path]);
  }
  return writeZip(u8, zip, changed);
}
