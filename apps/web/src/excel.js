// Lectura de CSV y Excel (.xlsx) sin librerías: ZIP + XML
const each = (list, fn) => Array.prototype.forEach.call(list, fn);

export function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  var first = text.split(/\r?\n/)[0] || '';
  var sep = (first.split(';').length > first.split(',').length) ? ';' : ',';
  var rows = [], row = [], f = '', q = false;
  for (var i = 0; i < text.length; i++) {
    var c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === sep) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); rows.push(row); row = []; f = '';
    } else f += c;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  return rows;
}

export function readXlsx(buf) {
  var dv = new DataView(buf), u8 = new Uint8Array(buf), dec = new TextDecoder('utf-8'), eocd = -1, entries = {};
  for (var i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return Promise.reject(new Error('no es un .xlsx'));
  var p = dv.getUint32(eocd + 16, true);
  for (var n = dv.getUint16(eocd + 10, true); n > 0 && dv.getUint32(p, true) === 0x02014b50; n--) {
    var nlen = dv.getUint16(p + 28, true);
    entries[dec.decode(u8.subarray(p + 46, p + 46 + nlen))] = { method: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true), local: dv.getUint32(p + 42, true) };
    p += 46 + nlen + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  function text(name) {
    var e = entries[name]; if (!e) return Promise.resolve(null);
    var start = e.local + 30 + dv.getUint16(e.local + 26, true) + dv.getUint16(e.local + 28, true);
    var data = u8.subarray(start, start + e.size);
    if (e.method === 0) return Promise.resolve(dec.decode(data));
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  }
  function xml(s) { return new DOMParser().parseFromString(s, 'application/xml'); }
  return Promise.all([text('xl/workbook.xml'), text('xl/_rels/workbook.xml.rels'), text('xl/sharedStrings.xml')]).then(function (r) {
    if (!r[0] || !r[1]) throw new Error('no es un .xlsx');
    var rels = {}, shared = [];
    each(xml(r[1]).getElementsByTagName('Relationship'), function (el) { rels[el.getAttribute('Id')] = el.getAttribute('Target'); });
    if (r[2]) each(xml(r[2]).getElementsByTagName('si'), function (si) {
      var t = ''; each(si.getElementsByTagName('t'), function (x) { if (x.parentNode.nodeName !== 'rPh') t += x.textContent; }); shared.push(t);
    });
    var sheets = Array.prototype.map.call(xml(r[0]).getElementsByTagName('sheet'), function (el) {
      var target = rels[el.getAttribute('r:id')] || '';
      return { name: el.getAttribute('name'), path: target.charAt(0) === '/' ? target.slice(1) : 'xl/' + target };
    });
    return Promise.all(sheets.map(function (s) {
      return text(s.path).then(function (x) { s.rows = x ? sheetRows(xml(x), shared) : []; return s; });
    }));
  });
}
function colIndex(ref) { var m = /^[A-Z]+/.exec(ref)[0], n = 0; for (var i = 0; i < m.length; i++) n = n * 26 + m.charCodeAt(i) - 64; return n - 1; }
function sheetRows(doc, shared) {
  var rows = [];
  each(doc.getElementsByTagName('row'), function (r) {
    var idx = (+r.getAttribute('r') || rows.length + 1) - 1, row = [];
    each(r.getElementsByTagName('c'), function (c) {
      var t = c.getAttribute('t'), v = c.getElementsByTagName('v')[0], val = v ? v.textContent : '';
      if (t === 's') val = shared[+val] || '';
      else if (t === 'inlineStr') val = c.textContent;
      else if (t === 'b') val = val === '1' ? 'TRUE' : 'FALSE';
      else if ((!t || t === 'n') && val !== '' && !isNaN(+val)) val = String(+val); // 2423382885.0 → 2423382885
      var ref = c.getAttribute('r'), j = ref ? colIndex(ref) : row.length;
      while (row.length < j) row.push('');
      row[j] = val;
    });
    while (rows.length < idx) rows.push([]);
    rows[idx] = row;
  });
  return rows;
}
