(function () {
  'use strict';

  var KEY = 'station-review-v1';

  // Comprobaciones Sí/No por defecto (sin hoja importada). Con hoja, salen de sus columnas entre S/N y Fecha.
  var QUESTIONS = [
    { key: 'etiquetado', short: 'Etiquetado', label: '¿Se ha etiquetado a conciencia la base y el scanner?', header: '¿Se ha etiquetado a conciencia la base y el scanner?', match: /etiquetad/i },
    { key: 'anclada', short: 'Anclada', label: '¿La base está anclada a la estación?', header: '¿La base está anclada a la estación?', match: /anclad/i },
    { key: 'brida', short: 'Brida', label: 'Brida', header: 'Brida', match: /brida/i },
    { key: 'vsit', short: 'Vsit', label: 'Vsit estaba configurado?', header: 'Vsit estaba configurado?', match: /vsit|virtual\s*secure/i }
  ];
  // Orden para reconocer columnas: Floor 1 tiene «¿Etiquetadas y Virtual Secure IT aplicado?», que es Vsit
  var QUESTION_PRIORITY = ['vsit', 'brida', 'anclada', 'etiquetado'];
  var COLS = [
    { key: 'zona', header: 'Zona', match: /^zona/i },
    { key: 'estacion', header: 'Estación', match: /estaci/i },
    { key: 'modelo', header: 'Modelo', match: /modelo/i },
    { key: 'serial', header: 'S/N Scanner', match: /s\/?n|serial/i },
    { key: 'fecha', header: '¿Fecha Ultima Revisión?', match: /fecha/i },
    { key: 'login', header: '¿Quien lo revisó?', match: /qui[eé]n/i },
    { key: 'ticket1', header: 'Ticket 1', match: /ticket\s*1/i },
    { key: 'ticket2', header: 'Ticket 2', match: /ticket\s*2/i },
    { key: 'ticket3', header: 'Ticket 3', match: /ticket\s*3/i },
    { key: 'comentario', header: 'Comentarios', match: /comentari/i }
  ];
  var TICKET_KEYS = ['ticket1', 'ticket2', 'ticket3'];

  function defaults() {
    return {
      lists: {
        logins: [],   // se añaden desde Editor (no se publican en el repo)
        zones: ['Mar', 'Rambla', 'Ríos', 'Tibidabo', 'P3 ICQA AA2'],
        floors: ['Floor 1', 'Robotics Floor 2', 'Robotics Floor 3', 'Robotics Floor 4'],
        models: ['Antiguo', 'Nuevo'],
        sides: ['A', 'B', 'Otra'] // Otra: nombre libre (VERNIER3 P2, SLAM_WEST_02...)
      },
      floor: 'Floor 1',
      login: '',
      zone: 'Mar',
      side: 'A',
      records: [],   // revisiones guardadas
      sheets: {},    // hoja importada por planta: { pre, hdrRows, headers, rows, map, questions, file, at }
      drafts: {},    // ficha a medias por planta: no se pierde al cambiar de planta ni al recargar
      view: 'ficha', // 'ficha' | 'secuencia'
      mapSide: 'all', mapFilter: 'all', mapDate: 'any', mapFrom: '', mapTo: ''
    };
  }

  var state = defaults();
  var form = {};       // valores en edición
  var editingId = null;

  // ---------- Persistencia ----------
  function adopt(s) {
    var d = defaults();
    state = s;
    state.lists = Object.assign(d.lists, s.lists || {});
    state.lists.sides = d.lists.sides;
    state.sheets = s.sheets || {};
    state.drafts = s.drafts || {};
    ['view', 'mapSide'].forEach(function (k) { if (!state[k]) state[k] = d[k]; });
    state.mapFilter = 'all'; state.mapDate = 'any'; state.mapFrom = ''; state.mapTo = ''; // al abrir, siempre todas
    delete state.snow; delete state.seqUrl; // restos de copias de versiones anteriores
    // Hojas de la versión anterior (sin comprobaciones detectadas): hay que volver a importarlas
    Object.keys(state.sheets).forEach(function (f) { if (!state.sheets[f].questions) delete state.sheets[f]; });
  }
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) { var s = JSON.parse(raw); if (s && Array.isArray(s.records)) adopt(s); }
    } catch (e) {}
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); }
    catch (e) { toast('No se pudo guardar en el navegador (¿lleno?). Haz una copia de seguridad.'); }
  }

  // ---------- Utilidades ----------
  var $ = function (id) { return document.getElementById(id); };
  var each = function (list, fn) { Array.prototype.forEach.call(list, fn); };
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('show'); }, Math.max(2800, msg.length * 55));
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function pad2(n) { return String(n).padStart(2, '0'); }
  // Fecha del portátil, siempre dd/mm/aaaa aunque el formato regional sea el de EE. UU.
  function todayStr() { var d = new Date(); return pad2(d.getDate()) + '/' + pad2(d.getMonth() + 1) + '/' + d.getFullYear(); }
  // Fecha del Excel (número de días desde 1899-12-30) a dd/mm/aaaa
  function excelDate(n) { var d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86400000); return pad2(d.getUTCDate()) + '/' + pad2(d.getUTCMonth() + 1) + '/' + d.getUTCFullYear(); }
  // El CSV de Quip mezcla dd/mm/aaaa y mm/dd/aaaa. Solo se corrige si no hay duda (un valor > 12)
  function fixDate(s) {
    var m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(String(s || ''));
    if (!m) return s;
    var a = +m[1], b = +m[2];
    return b > 12 && a <= 12 ? pad2(b) + '/' + pad2(a) + '/' + m[3] : s;
  }
  function snNorm(s) { return String(s || '').toUpperCase().replace(/\s+/g, ''); }
  function stationId(side, num) {
    num = String(num || '').trim();
    if (!num) return '';
    return side === 'Otra' ? num.toUpperCase() : side + '-' + num;
  }
  function stationKey(s) { return String(s || '').toUpperCase().replace(/\s+/g, ''); }
  // Zona sin tildes ni paréntesis: 'Ríos' = 'Rios', 'Mar (col. A17)' = 'Mar'
  function zoneKey(z) { return String(z || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function zoneLabel(z) { return String(z || '').replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim(); }
  function keyOf(zone, station) { return zoneKey(zone) + '|' + stationKey(station); }
  function cell(v) { return String(v == null ? '' : v).trim(); }
  function yesNo(v) { v = cell(v); return /^s[ií]$/i.test(v) ? 'Si' : /^no$/i.test(v) ? 'No' : ''; }
  function uid() { return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  // ---------- CSV ----------
  function parseCSV(text) {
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
  function download(name, text, type) {
    var blob = new Blob([text], { type: type });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 500);
  }
  function stamp() { var d = new Date(); return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()); }

  // ---------- Excel (.xlsx) sin librerías: ZIP + XML ----------
  function readXlsx(buf) {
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

  // ---------- Hoja importada ----------
  // Devuelve un error en texto o null. rows: filas tal cual (CSV o pestaña del Excel)
  function importRows(rows, fileName, floor) {
    var hi = -1;
    for (var i = 0; i < Math.min(rows.length, 15); i++) {
      if (rows[i].some(function (c) { return /estaci/i.test(c); }) && rows[i].some(function (c) { return /zona/i.test(c); })) { hi = i; break; }
    }
    if (hi < 0) return 'sin cabecera Zona / Estación';
    // Cabecera en dos filas: la segunda (Ticket 1/2/3, Comentarios) tiene vacías las cuatro primeras celdas
    var hdrRows = [rows[hi]], sub = rows[hi + 1];
    if (sub && sub.slice(0, 4).every(function (c) { return cell(c) === ''; }) && sub.some(function (c) { return /ticket|comentari/i.test(c); })) hdrRows.push(sub);
    var headers = rows[hi].slice();
    if (hdrRows[1]) hdrRows[1].forEach(function (h, j) { if (cell(h)) headers[j] = h; });
    var map = {};
    COLS.forEach(function (col) {
      for (var j = 0; j < headers.length; j++) {
        if (col.match.test(headers[j]) && !Object.keys(map).some(function (k) { return map[k] === j; })) { map[col.key] = j; break; }
      }
    });
    if (map.estacion == null || map.zona == null) return 'faltan las columnas Zona o Estación';

    // Comprobaciones: las columnas entre S/N y Fecha (Floor 1 tiene 3, Robotics 4)
    var questions = [], used = {}, mapped = Object.keys(map).map(function (k) { return map[k]; });
    var from = map.serial != null ? map.serial + 1 : 0, to = map.fecha != null ? map.fecha : headers.length;
    for (var j = from; j < to; j++) {
      var h = cell(headers[j]); if (!h || mapped.indexOf(j) >= 0) continue;
      var def = null;
      QUESTION_PRIORITY.forEach(function (k) { var q = QUESTIONS.filter(function (x) { return x.key === k; })[0]; if (!def && !used[k] && q.match.test(h)) def = q; });
      var key = def ? def.key : 'q' + j; used[key] = true;
      questions.push({ key: key, col: j, header: h, label: h, short: def ? def.short : h });
    }

    var data = rows.slice(hi + hdrRows.length).map(function (r) { return r.slice(); })
      .filter(function (r) { return r.some(function (c) { return cell(c) !== ''; }); });
    // En el Excel las fechas reales vienen como número de días
    if (map.fecha != null) data.forEach(function (r) { if (/^\d{5}(\.\d+)?$/.test(cell(r[map.fecha]))) r[map.fecha] = excelDate(+r[map.fecha]); });
    state.sheets[floor] = { pre: rows.slice(0, hi), hdrRows: hdrRows, headers: headers, rows: data, map: map, questions: questions, file: fileName, at: todayStr() };
    return null;
  }
  function floorSheet() { return state.sheets[state.floor] || null; }
  function floorQuestions() { var sh = floorSheet(); return sh && sh.questions.length ? sh.questions : QUESTIONS; }
  function floorZones() {
    var sh = floorSheet(); if (!sh) return state.lists.zones;
    var seen = {}, out = [];
    sh.rows.forEach(function (r) { var z = zoneLabel(r[sh.map.zona]); if (z && !seen[zoneKey(z)]) { seen[zoneKey(z)] = 1; out.push(z); } });
    return out.length ? out : state.lists.zones;
  }
  // Busca la estación en la hoja de la planta (en cualquier zona; si se repite, gana la zona elegida)
  function lookup(station, zone) {
    var sh = floorSheet(); if (!sh || !station) return null;
    var k = stationKey(station), hits = [];
    sh.rows.forEach(function (r, i) { if (stationKey(r[sh.map.estacion]) === k) hits.push(i); });
    if (!hits.length) return null;
    var i = hits.filter(function (h) { return zoneKey(sh.rows[h][sh.map.zona]) === zoneKey(zone); })[0];
    if (i == null) i = hits[0];
    var r = sh.rows[i], get = function (key) { return sh.map[key] != null ? cell(r[sh.map[key]]) : ''; };
    var answers = {};
    sh.questions.forEach(function (q) { var v = yesNo(r[q.col]); if (v) answers[q.key] = v; });
    return {
      index: i, zona: get('zona'), serial: snNorm(get('serial')), modelo: get('modelo'), fecha: fixDate(get('fecha')), login: get('login'),
      tickets: TICKET_KEYS.map(get), comentario: get('comentario'), answers: answers
    };
  }

  // ---------- Ficha ----------
  function emptyForm() {
    return { number: '', serial: '', comment: '', modelo: '', ticket1: '', ticket2: '', ticket3: '', answers: {}, prefilled: '' };
  }
  function formHasData() {
    return !!(form.number || form.serial || form.comment || form.modelo || form.ticket1 || form.ticket2 || form.ticket3 || Object.keys(form.answers).length);
  }
  function persistDraft() {
    state.drafts[state.floor] = { form: form, editingId: editingId, zone: state.zone, side: state.side };
    save();
  }
  function restoreDraft() {
    var d = state.drafts[state.floor];
    form = Object.assign(emptyForm(), d && d.form);
    editingId = d && d.editingId && findRec(d.editingId) ? d.editingId : null;
    if (d && d.zone) state.zone = d.zone;
    if (d && d.side) state.side = d.side;
    var zs = floorZones();
    if (!zs.some(function (z) { return zoneKey(z) === zoneKey(state.zone); })) state.zone = zs[0] || '';
    fillInputs();
  }
  // Al escribir una estación que está en la hoja, se rellena todo con lo que pone la hoja
  function checkPrefill() {
    if (editingId) return;
    var st = stationId(state.side, form.number), found = lookup(st, state.zone);
    if (found && form.prefilled !== stationKey(st)) {
      form.serial = found.serial; form.modelo = found.modelo; form.answers = Object.assign({}, found.answers);
      form.ticket1 = found.tickets[0]; form.ticket2 = found.tickets[1]; form.ticket3 = found.tickets[2];
      form.comment = found.comentario; form.prefilled = stationKey(st);
      if (found.zona) state.zone = zoneLabel(found.zona);
      fillInputs();
    } else if (!found && form.prefilled) {
      // La estación ya no es la rellenada: se quita lo que vino de la hoja
      var keep = form.number; form = emptyForm(); form.number = keep; fillInputs();
    }
  }
  function chipGroup(el, options, current, onPick, cls) {
    el.innerHTML = '';
    options.forEach(function (o) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'chip' + (cls ? ' ' + cls : '') + (o === current ? ' is-active' : ''); b.textContent = o;
      b.setAttribute('aria-pressed', o === current);
      b.addEventListener('click', function () { onPick(o); });
      el.appendChild(b);
    });
  }
  var listSig = '';
  function renderStationList() {
    var sh = floorSheet(), sig = state.floor + '|' + state.side + '|' + (sh ? sh.file + sh.at + sh.rows.length : '');
    if (sig === listSig) return; listSig = sig;
    var opts = [];
    if (sh) sh.rows.forEach(function (r) {
      var st = cell(r[sh.map.estacion]), m = /^([AB])-(\d+)$/i.exec(st), z = zoneLabel(r[sh.map.zona]);
      if (!st) return;
      if (state.side === 'Otra' ? !m : m && m[1].toUpperCase() === state.side) opts.push('<option value="' + esc(m && state.side !== 'Otra' ? m[2] : st) + '">' + esc(z) + '</option>');
    });
    $('stationList').innerHTML = opts.join('');
  }
  function renderForm() {
    var L = state.lists;
    var sel = $('login'); sel.innerHTML = '<option value="">— Elige tu login —</option>' +
      L.logins.map(function (l) { return '<option' + (l === state.login ? ' selected' : '') + '>' + esc(l) + '</option>'; }).join('');
    var zones = floorZones(), activeZone = zones.filter(function (z) { return zoneKey(z) === zoneKey(state.zone); })[0];
    chipGroup($('zoneChips'), zones, activeZone, function (z) { state.zone = z; checkPrefill(); renderForm(); });
    chipGroup($('sideChips'), L.sides, state.side, function (s) { state.side = s; checkPrefill(); renderForm(); }, 'big');
    chipGroup($('modelChips'), L.models, form.modelo, function (m) { form.modelo = m; renderForm(); });
    renderStationList();

    var q = $('questions'); q.innerHTML = '<span class="label">Comprobaciones</span>';
    floorQuestions().forEach(function (qq) {
      var row = document.createElement('div'); row.className = 'q';
      var lab = document.createElement('span'); lab.textContent = qq.label; row.appendChild(lab);
      var g = document.createElement('div'); g.className = 'chips';
      ['Si', 'No'].forEach(function (v) {
        var b = document.createElement('button'); b.type = 'button';
        b.className = 'chip ' + (v === 'Si' ? 'yes' : 'no') + (form.answers[qq.key] === v ? ' is-active' : '');
        b.textContent = v === 'Si' ? 'Sí' : 'No';
        b.addEventListener('click', function () { form.answers[qq.key] = v; renderForm(); });
        g.appendChild(b);
      });
      row.appendChild(g); q.appendChild(row);
    });

    var free = state.side === 'Otra', num = $('number');
    num.placeholder = free ? 'SLAM_WEST_02' : '2310';
    num.setAttribute('inputmode', free ? 'text' : 'numeric');
    num.style.maxWidth = free ? '260px' : '';

    var st = stationId(state.side, form.number);
    $('stationBig').firstChild.nodeValue = st || '—';
    $('stationZone').textContent = st ? state.zone + ' · ' + state.floor : '';
    $('today').textContent = todayStr();

    // Serial esperado y comparación
    var found = lookup(st, state.zone), exp = $('expected'), m = $('match'), sh = floorSheet();
    if (found) {
      exp.classList.remove('hidden');
      $('expectedSn').textContent = found.serial || '(vacío en la hoja)';
      $('expectedExtra').textContent = [found.modelo, found.fecha ? 'última revisión ' + found.fecha : '', found.login].filter(Boolean).join(' · ');
    } else if (st && sh) {
      exp.classList.remove('hidden');
      $('expectedSn').textContent = 'No está en la hoja';
      $('expectedExtra').textContent = 'Revisa lado y número. Si es nueva, se añadirá al final';
    } else {
      exp.classList.add('hidden');
    }
    var status = matchStatus(snNorm(form.serial), found);
    m.className = 'match' + (status ? ' ' + status.cls : '');
    m.textContent = status ? status.text + (status.cls === 'ok' && form.prefilled ? '. Compruébalo con la etiqueta del escáner' : status.cls !== 'ok' ? '. Explica qué pasa en Comentarios' : '') : '';

    $('btnSave').textContent = editingId ? 'Guardar cambios' : 'Guardar y siguiente';
    $('sheetState').textContent = sh
      ? 'Hoja de ' + state.floor + ': ' + sh.rows.length + ' estaciones (' + sh.file + ', ' + sh.at + '). Escribe la estación y se rellena sola.'
      : 'Sin hoja para ' + state.floor + '. Importa el Excel de estaciones (todas las pestañas) para que la ficha se rellene sola.';
    persistDraft();
  }
  function matchStatus(sn, found) {
    if (!sn || !found || !found.serial) return null;
    if (sn === found.serial) return { cls: 'ok', text: '✓ Coincide con la hoja', match: true };
    var oz = function (s) { return s.replace(/O/g, '0'); };
    if (oz(sn) === oz(found.serial)) return { cls: 'warn', text: '≈ Solo cambia una O por un 0. Revisa la etiqueta', match: false };
    return { cls: 'bad', text: '✗ No coincide con la hoja', match: false };
  }

  // Campos de texto
  function setVal(id, v) { if ($(id).value !== (v || '')) $(id).value = v || ''; }
  function fillInputs() {
    setVal('number', form.number); setVal('serial', form.serial); setVal('comment', form.comment);
    setVal('ticket1', form.ticket1); setVal('ticket2', form.ticket2); setVal('ticket3', form.ticket3);
  }
  $('number').addEventListener('input', function (e) {
    form.number = state.side === 'Otra' ? e.target.value : e.target.value.replace(/\s+/g, '');
    checkPrefill(); renderForm();
  });
  $('serial').addEventListener('input', function (e) {
    var el = e.target, pos = el.selectionStart, v = snNorm(el.value);
    if (v !== el.value) { el.value = v; try { el.setSelectionRange(pos, pos); } catch (x) {} }
    form.serial = v; renderForm();
  });
  ['comment', 'ticket1', 'ticket2', 'ticket3'].forEach(function (id) {
    $(id).addEventListener('input', function (e) { form[id] = e.target.value; persistDraft(); });
  });
  $('login').addEventListener('change', function (e) { state.login = e.target.value; save(); });

  // ---------- Guardar ----------
  $('btnSave').addEventListener('click', function () {
    var st = stationId(state.side, form.number), qs = floorQuestions();
    var missing = [];
    if (!state.login) missing.push('login');
    if (!st) missing.push('número de estación');
    if (!snNorm(form.serial)) missing.push('serial');
    qs.forEach(function (q) { if (!form.answers[q.key]) missing.push(q.short.toLowerCase()); });
    if (missing.length) { toast('Falta: ' + missing.join(', ')); return; }

    var found = lookup(st, state.zone), status = matchStatus(snNorm(form.serial), found);
    var rec = {
      id: editingId || uid(), floor: state.floor, zona: state.zone, lado: state.side, numero: form.number, estacion: st,
      serial: snNorm(form.serial), esperado: found ? found.serial : '', coincide: status ? status.match : null,
      modelo: form.modelo, fecha: todayStr(), login: state.login,
      ticket1: form.ticket1.trim(), ticket2: form.ticket2.trim(), ticket3: form.ticket3.trim(), comentario: form.comment.trim(), ts: Date.now()
    };
    qs.forEach(function (q) { rec[q.key] = form.answers[q.key]; });

    // Una sola revisión por estación y planta
    var dup = state.records.filter(function (r) { return r.id !== rec.id && r.floor === rec.floor && keyOf(r.zona, r.estacion) === keyOf(rec.zona, rec.estacion); });
    if (dup.length && !confirm(st + ' (' + rec.zona + ') ya está en la lista. ¿Reemplazarla?')) return;
    state.records = state.records.filter(function (r) { return dup.indexOf(r) < 0 && r.id !== rec.id; });
    state.records.push(rec);
    toast((editingId ? 'Actualizada ' : 'Guardada ') + st);
    editingId = null; form = emptyForm(); fillInputs(); renderAll();
    $('number').focus();
  });
  $('btnClear').addEventListener('click', function () {
    if (formHasData() && !confirm('¿Limpiar la ficha? Se pierde lo que no hayas guardado.')) return;
    editingId = null; form = emptyForm(); fillInputs(); renderAll(); $('number').focus();
  });
  function findRec(id) { for (var i = 0; i < state.records.length; i++) if (state.records[i].id === id) return state.records[i]; return null; }

  // ---------- Lista ----------
  function floorRecords() {
    return state.records.filter(function (r) { return r.floor === state.floor; })
      .sort(function (a, b) { return a.zona.localeCompare(b.zona) || a.estacion.localeCompare(b.estacion, undefined, { numeric: true }); });
  }
  function renderList() {
    var recs = floorRecords(), t = $('list'), qs = floorQuestions();
    $('listTitle').textContent = 'Revisiones · ' + state.floor;
    $('count').textContent = recs.length + ' revisadas en ' + state.floor;
    if (!recs.length) { t.innerHTML = '<tr><td class="empty-list">Todavía no hay revisiones en esta planta.</td></tr>'; return; }
    var h = '<tr><th>Zona</th><th>Estación</th><th>Modelo</th><th>S/N</th>' +
      qs.map(function (q) { return '<th title="' + esc(q.header) + '">' + esc(q.short) + '</th>'; }).join('') +
      '<th>Fecha</th><th>Quién</th><th>Ticket 1</th><th>Ticket 2</th><th>Ticket 3</th><th>Comentarios</th><th></th></tr>';
    recs.forEach(function (r) {
      var snBad = r.coincide === false;
      h += '<tr class="rec' + (r.id === editingId ? ' editing' : '') + '" data-id="' + r.id + '">' +
        '<td>' + esc(r.zona) + '</td><td><b>' + esc(r.estacion) + '</b></td><td>' + esc(r.modelo) + '</td>' +
        '<td class="sn' + (snBad ? ' bad' : '') + '"' + (snBad ? ' title="En la hoja: ' + esc(r.esperado) + '"' : '') + '>' + esc(r.serial) + '</td>' +
        qs.map(function (q) { var v = r[q.key]; return '<td>' + (v === 'Si' ? '<span class="pill ok">Sí</span>' : v === 'No' ? '<span class="pill bad">No</span>' : '<span class="pill muted">—</span>') + '</td>'; }).join('') +
        '<td>' + esc(r.fecha) + '</td><td>' + esc(r.login) + '</td>' +
        '<td>' + esc(r.ticket1) + '</td><td>' + esc(r.ticket2) + '</td><td>' + esc(r.ticket3) + '</td>' +
        '<td class="comment" title="' + esc(r.comentario) + '">' + esc(r.comentario) + '</td>' +
        '<td><button class="icon-btn" data-del="' + r.id + '" title="Borrar">✕</button></td></tr>';
    });
    t.innerHTML = h;
  }
  $('list').addEventListener('click', function (e) {
    var del = e.target.closest('[data-del]');
    if (del) {
      var r = findRec(del.dataset.del);
      if (r && confirm('¿Borrar la revisión de ' + r.estacion + '?')) {
        state.records = state.records.filter(function (x) { return x.id !== r.id; });
        if (editingId === r.id) { editingId = null; form = emptyForm(); fillInputs(); }
        renderAll();
      }
      return;
    }
    var tr = e.target.closest('tr.rec'); if (!tr) return;
    var rec = findRec(tr.dataset.id); if (!rec) return;
    if (formHasData() && !editingId && !confirm('Tienes una ficha a medias. ¿Dejarla y abrir ' + rec.estacion + '?')) return;
    startEdit(rec); renderAll(); window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  function startEdit(rec) {
    editingId = rec.id; state.zone = rec.zona; state.side = rec.lado;
    form = Object.assign(emptyForm(), { number: rec.numero, serial: rec.serial, comment: rec.comentario || '', modelo: rec.modelo || '',
      ticket1: rec.ticket1 || '', ticket2: rec.ticket2 || '', ticket3: rec.ticket3 || '', prefilled: stationKey(rec.estacion) });
    floorQuestions().forEach(function (q) { if (rec[q.key]) form.answers[q.key] = rec[q.key]; });
    fillInputs();
  }

  // ---------- Plantas ----------
  function renderFloors() {
    var sel = $('floorSelect'), floors = state.lists.floors;
    sel.innerHTML = floors.map(function (f) { return '<option' + (f === state.floor ? ' selected' : '') + '>' + esc(f) + '</option>'; }).join('');
    sel.value = state.floor;
  }
  $('floorSelect').addEventListener('change', function (e) {
    var f = e.target.value; if (!f || f === state.floor) return;
    persistDraft();           // la ficha a medias se queda guardada en su planta
    state.floor = f; restoreDraft(); renderAll();
  });
  function renderAll() { renderFloors(); renderForm(); renderList(); renderView(); }
  var VIEWS = { ficha: 'Ficha', secuencia: '▶ Secuencia' };
  function renderView() {
    if (!VIEWS[state.view]) state.view = 'ficha';
    chipGroup($('viewChips'), Object.keys(VIEWS).map(function (k) { return VIEWS[k]; }), VIEWS[state.view], function (v) {
      state.view = Object.keys(VIEWS).filter(function (k) { return VIEWS[k] === v; })[0]; save(); renderView();
    });
    $('fichaView').classList.toggle('hidden', state.view !== 'ficha');
    $('seqView').classList.toggle('hidden', state.view !== 'secuencia');
    $('tip').classList.add('hidden');
    if (state.view === 'ficha') renderMap();
    if (state.view === 'secuencia') showSequence();
  }

  // ---------- Secuencia de escáneres ----------
  // Va en secuencia.html dentro de un iframe del mismo origen: aquí solo se ajusta su alto y se le pide reproducir.
  function showSequence() {
    var fr = $('seqFrame');
    var top = fr.getBoundingClientRect().top + window.scrollY;
    fr.style.height = Math.max(480, window.innerHeight - top) + 'px';
  }
  // Desde la ficha: reproduce la secuencia para la estación en curso y al terminar vuelve a la ficha
  $('btnConfigurar').addEventListener('click', function () {
    var seq = $('seqFrame').contentWindow.Secuencia;
    if (!seq) { toast('La secuencia todavía se está cargando'); return; }
    state.view = 'secuencia'; save(); renderView();
    $('seqFrame').contentWindow.focus();
    seq.reproducir(stationId(state.side, form.number), function (completa) {
      state.view = 'ficha'; save(); renderView(); window.focus();
      if (completa) toast('Secuencia terminada. Repasa las comprobaciones y guarda');
    });
  });

  // ---------- Mapa ----------
  // Número de estación = planta + tramo + posición. x1xx Tibidabo (norte), x3xx Mar (sur);
  // lado A: x2xx Ramblas, x4xx Ríos · lado B: x2xx Ríos, x4xx Ramblas. B queda al oeste, A al este y Ramblas en medio.
  // Cada lado se numera en sentido antihorario desde la esquina de Tibidabo junto a Ramblas.
  function parseStation(st) {
    var m = /^([AB])-(\d)(\d)(\d\d)$/i.exec(cell(st)); if (!m) return null;
    var side = m[1].toUpperCase(), y = m[3], seg = null;
    if (y === '1') seg = 'tib'; else if (y === '3') seg = 'mar';
    else if (y === '2' || y === '4') seg = (y === '2') === (side === 'A') ? 'ram' : 'rio';
    return seg ? { side: side, seg: seg, n: +(m[2] + m[3] + m[4]) } : null;
  }
  var thisYear = new Date().getFullYear();

  // Lo que pone la hoja, con lo revisado en la app (sin exportar) por encima
  function stationInfo(i) {
    var sh = floorSheet(), r = sh.rows[i], get = function (k) { return sh.map[k] != null ? cell(r[sh.map[k]]) : ''; };
    var st = get('estacion'), zona = get('zona');
    var rec = state.records.filter(function (x) { return x.floor === state.floor && keyOf(x.zona, x.estacion) === keyOf(zona, st); })[0] || null;
    var answers = {};
    sh.questions.forEach(function (q) { answers[q.key] = (rec && rec[q.key]) || yesNo(r[q.col]); });
    var fecha = rec ? rec.fecha : fixDate(get('fecha')), y = /(\d{4})\s*$/.exec(fecha || '');
    return {
      index: i, estacion: st, zona: zona, rec: rec, answers: answers, fecha: fecha,
      serial: rec ? rec.serial : get('serial'), modelo: (rec && rec.modelo) || get('modelo'), login: rec ? rec.login : get('login'),
      tickets: (rec ? TICKET_KEYS.map(function (k) { return rec[k]; }) : TICKET_KEYS.map(get)).filter(Boolean),
      comentario: rec ? rec.comentario : get('comentario'),
      pending: !rec && (!y || +y[1] < thisYear),
      hasNo: sh.questions.some(function (q) { return answers[q.key] === 'No'; })
    };
  }
  function mapStatus(it) { return it.rec ? 'app-st' : it.pending ? 'pend-st' : 'ok-st'; }
  // Filtro por fecha de revisión (independiente del de estado: se combinan). Las fechas de la hoja son dd/mm/aaaa
  var DATE_FILTERS = { any: 'Cualquiera', today: 'Hoy', d7: 'Últimos 7 días', d30: 'Últimos 30 días', year: 'Este año', old: 'Año anterior o antes', none: 'Sin fecha' };
  function dateOf(s) {
    var m = /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*$/.exec(String(s || ''));
    return m ? new Date(+m[3], +m[2] - 1, +m[1]) : null;
  }
  function isoDate(s) { var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || ''); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; }
  function dateMatch(it, key, from, to) {
    var d = dateOf(it.fecha), now = new Date(), today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var daysAgo = d ? Math.round((today - d) / 86400000) : null;
    if (key === 'today' && daysAgo !== 0) return false;
    if (key === 'd7' && !(daysAgo !== null && daysAgo >= 0 && daysAgo <= 6)) return false;
    if (key === 'd30' && !(daysAgo !== null && daysAgo >= 0 && daysAgo <= 29)) return false;
    if (key === 'year' && !(d && d.getFullYear() === thisYear)) return false;
    if (key === 'old' && !(d && d.getFullYear() < thisYear)) return false;
    if (key === 'none' && d) return false;
    if (from && !(d && d >= from)) return false;
    if (to && !(d && d <= to)) return false;
    return true;
  }
  function mapMatch(it) {
    var f = state.mapFilter;
    return (f === 'all' || (f === 'pend' && it.pending) || (f === 'no' && it.hasNo) || (f === 'app' && !!it.rec)) &&
      dateMatch(it, state.mapDate, isoDate(state.mapFrom), isoDate(state.mapTo));
  }
  var mapItems = [];
  function renderMapBar() {
    var sides = { all: 'Toda la planta', B: 'Lado B (oeste)', A: 'Lado A (este)' }, sideNames = Object.keys(sides).map(function (k) { return sides[k]; });
    chipGroup($('mapSideChips'), sideNames, sides[state.mapSide], function (v) {
      state.mapSide = Object.keys(sides).filter(function (k) { return sides[k] === v; })[0]; save(); renderMap();
    });
    var n = function (fn) { return mapItems.filter(fn).length; };
    var filters = {
      all: 'Todas · ' + mapItems.length,
      pend: 'Pendientes · ' + n(function (i) { return i.pending; }),
      no: 'Con algún No · ' + n(function (i) { return i.hasNo; }),
      app: 'Revisadas en la app · ' + n(function (i) { return !!i.rec; })
    };
    chipGroup($('mapFilterChips'), Object.keys(filters).map(function (k) { return filters[k]; }), filters[state.mapFilter], function (v) {
      state.mapFilter = Object.keys(filters).filter(function (k) { return filters[k] === v; })[0]; save(); renderMap();
    });
    // Fecha de revisión: los números cuentan cuántas estaciones cumplen esa fecha (con el rango Desde/Hasta aplicado)
    var from = isoDate(state.mapFrom), to = isoDate(state.mapTo), dates = {};
    Object.keys(DATE_FILTERS).forEach(function (k) { dates[k] = DATE_FILTERS[k] + ' · ' + n(function (i) { return dateMatch(i, k, from, to); }); });
    chipGroup($('mapDateChips'), Object.keys(dates).map(function (k) { return dates[k]; }), dates[state.mapDate], function (v) {
      state.mapDate = Object.keys(dates).filter(function (k) { return dates[k] === v; })[0]; renderMap();
    });
    if ($('dateFrom').value !== state.mapFrom) $('dateFrom').value = state.mapFrom;
    if ($('dateTo').value !== state.mapTo) $('dateTo').value = state.mapTo;
    var on = [];
    if (state.mapFilter !== 'all') on.push(filters[state.mapFilter].split(' · ')[0]);
    if (state.mapDate !== 'any') on.push(DATE_FILTERS[state.mapDate]);
    var dmy = function (s) { return s ? s.split('-').reverse().join('/') : '…'; };
    if (state.mapFrom || state.mapTo) on.push(dmy(state.mapFrom) + ' → ' + dmy(state.mapTo));
    var b = $('btnFilters');
    b.textContent = (filtersOpen ? '▴ ' : '▾ ') + 'Filtros' + (on.length ? ' · ' + on.join(' · ') : '');
    b.classList.toggle('is-active', on.length > 0);
    b.setAttribute('aria-expanded', filtersOpen);
    $('mapFilters').classList.toggle('hidden', !filtersOpen);
  }
  var filtersOpen = false;
  $('btnFilters').addEventListener('click', function () { filtersOpen = !filtersOpen; renderMap(); });
  ['dateFrom', 'dateTo'].forEach(function (id) {
    $(id).addEventListener('change', function (e) { state[id === 'dateFrom' ? 'mapFrom' : 'mapTo'] = e.target.value; renderMap(); });
  });
  function renderMap() {
    var sh = floorSheet(), el = $('map'), lists = $('mapLists');
    $('tip').classList.add('hidden');
    mapItems = sh ? sh.rows.map(function (r, i) { return stationInfo(i); }).filter(function (it) { return it.estacion; }) : [];
    var groups = {}, others = [];
    mapItems.forEach(function (it, k) {
      it.k = k; it.p = parseStation(it.estacion);
      if (it.p) (groups[it.p.seg + it.p.side] = groups[it.p.seg + it.p.side] || []).push(it); else others.push(it);
    });
    renderMapBar();
    var hasPlan = Object.keys(groups).length > 0;
    $('mapSideChips').classList.toggle('hidden', !hasPlan);
    el.style.height = '';
    if (!sh) { el.className = 'map empty'; el.textContent = 'Importa el Excel de estaciones para ver el mapa de ' + state.floor + '.'; lists.innerHTML = ''; return; }

    var byStation = function (a, b) { return a.zona.localeCompare(b.zona) || a.estacion.localeCompare(b.estacion, undefined, { numeric: true }); };
    var unplaced = others;
    if (hasPlan) drawFloor(el, groups);
    else {
      // Sin numeración A/B (Floor 1): se coloca por el nombre; lo que no se reconoce va a la lista de abajo
      var regions = { west: [], center: [] }; unplaced = [];
      others.forEach(function (it) { var r = regionOf(it); if (r) regions[r].push(it); else unplaced.push(it); });
      if (regions.west.length || regions.center.length) drawFree(el, regions, byStation);
      else { el.className = 'map empty'; el.textContent = state.floor + ' todavía no tiene plano: sus estaciones van abajo, por zona.'; }
    }

    var chips = function (list) {
      return '<div class="chips">' + list.map(function (it) { return miniBtn(it, it.estacion); }).join('') + '</div>';
    };
    var section = function (id, title, body) { return '<details class="map-sec" data-sec="' + id + '"' + (openSecs[id] ? ' open' : '') + '><summary>' + title + '</summary>' + body + '</details>'; };
    var pend = mapItems.filter(function (i) { return i.pending; }).sort(byStation);
    var html = '';
    html += section('pend', 'Pendientes: fecha de ' + (thisYear - 1) + ' o anterior (' + pend.length + ')', pend.length ? chips(pend) : '<p class="sub">Ninguna. Todo revisado este año.</p>');
    if (unplaced.length) {
      var zones = groupByZone(unplaced.sort(byStation), 'Sin zona');
      html += section('fuera', (hasPlan ? 'Fuera del plano' : 'Sin ubicar en el plano') + ' (' + unplaced.length + ')',
        hasPlan ? chips(unplaced) : Object.keys(zones).map(function (z) { return '<div class="free-t" style="margin-top:10px">' + esc(z) + ' (' + zones[z].length + ')</div>' + chips(zones[z]); }).join(''));
    }
    lists.innerHTML = html;
    each(lists.querySelectorAll('details'), function (d) { d.addEventListener('toggle', function () { openSecs[d.dataset.sec] = d.open; }); });
  }
  var openSecs = {}; // secciones de abajo desplegadas (empiezan plegadas)
  // Agrupa por zona sin distinguir mayúsculas, tildes ni paréntesis ('PS West' = 'ps West'); manda el primer nombre visto
  function groupByZone(list, fallback) {
    var out = {}, names = {};
    list.forEach(function (it) {
      var k = zoneKey(it.zona) || '-', z = names[k] || (names[k] = zoneLabel(it.zona) || fallback);
      (out[z] = out[z] || []).push(it);
    });
    return out;
  }
  function miniBtn(it, text) {
    return '<button type="button" class="mini ' + mapStatus(it) + (it.hasNo ? ' has-no' : '') + (mapMatch(it) ? '' : ' dim') + '" data-k="' + it.k + '" title="' + esc(it.estacion) + '">' + esc(text) + '</button>';
  }
  // Floor 1: «ws…» (wsAFE2_GW…) = oeste (Llobregat); Problem Solve (PS…, zona PS…) = centro
  function regionOf(it) {
    if (/^ws/i.test(it.estacion)) return 'west';
    if (/^(ps|psolve|problem[_ ]?solve)/i.test(it.estacion) || /^ps\b/i.test(cell(it.zona))) return 'center';
    return null;
  }
  function drawFree(el, regions, byStation) {
    el.className = 'map free';
    var west = regions.west.slice().sort(byStation), clusters = groupByZone(regions.center.slice().sort(byStation), 'Problem Solve');
    el.innerHTML =
      '<div class="free-n free-t">Tibidabo · norte</div>' +
      '<div class="free-w"><div class="free-t">Llobregat · oeste</div><div class="chips">' +
        west.map(function (it) { return miniBtn(it, it.estacion.replace(/^wsAFE2_?/i, '').replace(/^ws_?/i, '')); }).join('') + '</div></div>' +
      '<div class="free-c">' + Object.keys(clusters).map(function (z) {
        return '<div class="cluster"><div class="free-t">' + esc(z) + '</div><div class="chips">' + clusters[z].map(function (it) { return miniBtn(it, it.estacion); }).join('') + '</div></div>';
      }).join('') + '</div>' +
      '<div class="free-e"><div class="free-t">Besòs · este</div></div>' +
      '<div class="free-s free-t">Mar · sur</div>';
  }
  function drawFloor(el, groups) {
    el.className = 'map';
    var side = state.mapSide, showB = side !== 'A', showA = side !== 'B', both = showB && showA;
    var get = function (key, dir) { return (groups[key] || []).slice().sort(function (a, b) { return dir * (a.p.n - b.p.n); }); };
    var none = function () { return []; };
    var tibB = showB ? get('tibB', -1) : none(), tibA = showA ? get('tibA', -1) : none();
    var marB = showB ? get('marB', 1) : none(), marA = showA ? get('marA', 1) : none();
    var rioB = showB ? get('rioB', 1) : none(), ramB = showB ? get('ramB', -1) : none();
    var ramA = showA ? get('ramA', 1) : none(), rioA = showA ? get('rioA', -1) : none();

    // El mapa ocupa el ancho disponible y el alto de la ventana. Si no caben en una fila, van en zigzag (dos filas)
    var W = el.clientWidth, top = el.getBoundingClientRect().top + window.scrollY;
    var H = Math.round(Math.max(520, Math.min(1000, window.innerHeight - top - 16)));
    el.style.height = H + 'px';
    var PAD = 12, CEN = 18, cx = W / 2;
    var nRow = Math.max(tibB.length, tibA.length, marB.length, marA.length, 2);
    var laneW = (W - 2 * PAD - (both ? 2 * CEN : 0)) / (both ? 2 : 1), stepX = laneW / nRow;
    // En zigzag cada estación tiene el doble de ancho: se usa si en una sola fila quedarían de menos de 50 px
    var bw = Math.max(32, Math.min(66, stepX - 6)), zigH = false;
    if (bw < 50) { zigH = true; bw = Math.max(32, Math.min(66, 2 * stepX - 8)); }
    var bh = Math.round(Math.max(20, Math.min(30, bw * 0.52))), fs = Math.max(11, Math.min(16, bw / 3.4)).toFixed(1);
    var band = zigH ? 2 * bh + 4 : bh;
    var y0 = PAD + band + 26 + bh / 2, y1 = H - PAD - band - 26 - bh / 2;
    var nCol = Math.max(rioB.length, ramB.length, ramA.length, rioA.length, 2);
    var zigV = (y1 - y0) / (nCol - 1) < bh + 4;
    var L = PAD + bw / 2, R = W - PAD - bw / 2, yT = PAD + bh / 2, yB = H - PAD - bh / 2, html = '';

    function box(it, x, y) {
      html += '<button type="button" class="stn ' + mapStatus(it) + (it.hasNo ? ' has-no' : '') + (mapMatch(it) ? '' : ' dim') + '" data-k="' + it.k +
        '" style="left:' + x.toFixed(1) + 'px;top:' + y.toFixed(1) + 'px;width:' + bw + 'px;height:' + bh + 'px;font-size:' + fs + 'px">' + it.p.n + '</button>';
    }
    function row(list, a, b, y, dir) {
      list.forEach(function (it, i) { var t = list.length === 1 ? 0.5 : i / (list.length - 1); box(it, a + (b - a) * t, y + (zigH && i % 2 ? dir * (bh + 4) : 0)); });
    }
    function col(list, x, dir) {
      list.forEach(function (it, i) { var t = list.length === 1 ? 0.5 : i / (list.length - 1); box(it, x + (zigV && i % 2 ? dir * (bw + 4) : 0), y0 + (y1 - y0) * t); });
    }
    function label(text, x, y, vertical) { html += '<div class="map-label' + (vertical ? ' v' : '') + '" style="left:' + x + 'px;top:' + y + 'px">' + text + '</div>'; }
    function half(letter, x, list) {
      var p = list.filter(function (i) { return i.pending; }).length, no = list.filter(function (i) { return i.hasNo; }).length;
      html += '<div class="map-half" style="left:' + x + 'px;top:' + (H / 2) + 'px"><b>' + letter + '</b>' + list.length + ' estaciones<br>' + p + ' pendientes · ' + no + ' con algún No</div>';
    }
    var colW = zigV ? 2 * bw + 4 : bw, inner = colW + 16;  // ancho de una columna y separación de sus etiquetas
    var yLabT = PAD + band + 13, yLabB = H - PAD - band - 13;
    var all = function () { return [].concat.apply([], arguments); };
    if (both) {
      row(tibB, L, cx - CEN - bw / 2, yT, 1); row(tibA, cx + CEN + bw / 2, R, yT, 1);
      row(marB, L, cx - CEN - bw / 2, yB, -1); row(marA, cx + CEN + bw / 2, R, yB, -1);
      col(rioB, L, 1); col(ramB, cx - bw / 2 - 3, -1); col(ramA, cx + bw / 2 + 3, 1); col(rioA, R, -1);
      label('Tibidabo · norte', W / 4, yLabT); label('Tibidabo · norte', 3 * W / 4, yLabT);
      label('Mar · sur', W / 4, yLabB); label('Mar · sur', 3 * W / 4, yLabB);
      label('Llobregat · oeste', L - bw / 2 + inner, H / 2, true); label('Besòs · este', R + bw / 2 - inner, H / 2, true);
      label('Ramblas', cx - bw - 3 - (zigV ? bw + 4 : 0) - 14, H / 2, true);
      label('B', cx - bw / 2 - 3, y0 - bh / 2 - 12); label('A', cx + bw / 2 + 3, y0 - bh / 2 - 12);
      half('B', (L + inner + cx - inner) / 2, all(tibB, marB, rioB, ramB));
      half('A', (cx + inner + R - inner) / 2, all(tibA, marA, ramA, rioA));
    } else if (showB) {
      row(tibB, L, R, yT, 1); row(marB, L, R, yB, -1); col(rioB, L, 1); col(ramB, R, -1);
      label('Tibidabo · norte', cx, yLabT); label('Mar · sur', cx, yLabB);
      label('Llobregat · oeste', L - bw / 2 + inner, H / 2, true); label('Ramblas B', R + bw / 2 - inner, H / 2, true);
      half('B', cx, all(tibB, marB, rioB, ramB));
    } else {
      row(tibA, L, R, yT, 1); row(marA, L, R, yB, -1); col(ramA, L, 1); col(rioA, R, -1);
      label('Tibidabo · norte', cx, yLabT); label('Mar · sur', cx, yLabB);
      label('Ramblas A', L - bw / 2 + inner, H / 2, true); label('Besòs · este', R + bw / 2 - inner, H / 2, true);
      half('A', cx, all(tibA, marA, ramA, rioA));
    }
    el.innerHTML = html;
  }

  // Vista previa al pasar el ratón; clic = ficha completa
  function showTip(target) {
    var it = mapItems[+target.dataset.k], sh = floorSheet(); if (!it || !sh) return;
    var tip = $('tip');
    tip.innerHTML = '<h4>' + esc(it.estacion) + '<span>' + esc(it.zona) + '</span></h4>' +
      '<div class="sn">' + (it.serial ? '<span class="sn">' + esc(it.serial) + '</span>' : '<span class="muted">sin serial</span>') + (it.modelo ? ' · ' + esc(it.modelo) : '') + '</div>' +
      '<div class="pills">' + sh.questions.map(function (q) {
        var v = it.answers[q.key];
        return '<span class="pill ' + (v === 'Si' ? 'ok' : v === 'No' ? 'bad' : 'muted') + '">' + esc(q.short) + ' ' + (v === 'Si' ? 'Sí' : v || '—') + '</span>';
      }).join('') + '</div>' +
      '<div>' + (it.fecha ? esc(it.fecha) : '<span class="muted">sin fecha</span>') + (it.login ? ' · ' + esc(it.login) : '') +
      (it.pending ? ' <span class="pill warn">pendiente</span>' : '') + (it.rec ? ' <span class="pill app">revisada en la app</span>' : '') + '</div>' +
      (it.tickets.length ? '<div>Tickets: ' + esc(it.tickets.join(', ')) + '</div>' : '') +
      (it.comentario ? '<div class="muted">' + esc(it.comentario.length > 90 ? it.comentario.slice(0, 90) + '…' : it.comentario) + '</div>' : '') +
      '<div class="muted" style="margin-top:6px;font-size:12px">Clic para ver todo</div>';
    tip.classList.remove('hidden');
    var r = target.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight;
    var x = r.right + 10; if (x + tw > window.innerWidth - 8) x = r.left - tw - 10; if (x < 8) x = 8;
    var y = Math.min(Math.max(8, r.top + r.height / 2 - th / 2), window.innerHeight - th - 8);
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  function openStation(k) {
    var it = mapItems[k], sh = floorSheet(); if (!it || !sh) return;
    var r = sh.rows[it.index];
    $('tip').classList.add('hidden');
    var val = function (v) {
      var yn = yesNo(v);
      return yn ? '<span class="pill ' + (yn === 'Si' ? 'ok' : 'bad') + '">' + (yn === 'Si' ? 'Sí' : 'No') + '</span>' : (cell(v) ? esc(v) : '<span class="muted">—</span>');
    };
    var rows = sh.headers.map(function (h, j) {
      var v = j === sh.map.fecha ? fixDate(r[j]) : r[j];
      return cell(h) || cell(v) ? '<tr><th>' + esc(cell(h) || 'Columna ' + (j + 1)) + '</th><td>' + val(v) + '</td></tr>' : '';
    }).join('');
    var html = '<h2>' + esc(it.estacion) + '</h2><p class="sub">' + esc(it.zona) + ' · ' + esc(state.floor) +
      (it.pending ? ' · <span class="pill warn">pendiente</span>' : '') + (it.hasNo ? ' · <span class="pill bad">algún No</span>' : '') + '</p>' +
      '<h3>En la hoja</h3><table class="kv">' + rows + '</table>';
    if (it.rec) {
      var rec = it.rec;
      html += '<h3>Revisión guardada en la app (falta pasarla a la hoja)</h3><table class="kv">' +
        [['Fecha', rec.fecha], ['Quién', rec.login], ['S/N', rec.serial + (rec.coincide === false ? ' (en la hoja: ' + rec.esperado + ')' : '')], ['Modelo', rec.modelo]]
          .concat(sh.questions.map(function (q) { return [q.header, rec[q.key]]; }))
          .concat([['Tickets', TICKET_KEYS.map(function (k) { return rec[k]; }).filter(Boolean).join(', ')], ['Comentarios', rec.comentario]])
          .map(function (p) { return '<tr><th>' + esc(p[0]) + '</th><td>' + val(p[1]) + '</td></tr>'; }).join('') + '</table>';
    }
    html += '<div class="actions"><span class="spacer"></span><button class="chip" id="stClose">Cerrar</button>' +
      '<button class="chip primary" id="stOpen">' + (it.rec ? 'Corregir revisión' : 'Revisar esta estación') + '</button></div>';
    $('stBody').innerHTML = html;
    $('stClose').addEventListener('click', function () { $('stDlg').close(); });
    $('stOpen').addEventListener('click', function () { openInFicha(it); });
    $('stDlg').showModal();
  }
  function openInFicha(it) {
    if (formHasData() && !confirm('Tienes una ficha a medias en ' + state.floor + '. ¿Sustituirla por ' + it.estacion + '?')) return;
    $('stDlg').close();
    state.view = 'ficha';
    if (it.rec) startEdit(it.rec);
    else {
      editingId = null; form = emptyForm();
      var m = /^([AB])-(.+)$/i.exec(it.estacion);
      if (m) { state.side = m[1].toUpperCase(); form.number = m[2]; } else { state.side = 'Otra'; form.number = it.estacion; }
      state.zone = zoneLabel(it.zona);
      checkPrefill(); fillInputs();
    }
    renderAll(); window.scrollTo(0, 0); $('serial').focus();
  }
  ['map', 'mapLists'].forEach(function (id) {
    var el = $(id);
    el.addEventListener('mouseover', function (e) { var t = e.target.closest('[data-k]'); if (t) showTip(t); });
    el.addEventListener('mouseout', function (e) { if (e.target.closest('[data-k]')) $('tip').classList.add('hidden'); });
    el.addEventListener('focusin', function (e) { var t = e.target.closest('[data-k]'); if (t) showTip(t); });
    el.addEventListener('focusout', function () { $('tip').classList.add('hidden'); });
    el.addEventListener('click', function (e) { var t = e.target.closest('[data-k]'); if (t) openStation(+t.dataset.k); });
  });
  var resizeT;
  window.addEventListener('resize', function () {
    clearTimeout(resizeT);
    resizeT = setTimeout(function () { if (state.view === 'ficha') renderMap(); if (state.view === 'secuencia') showSequence(); }, 120);
  });
  window.addEventListener('scroll', function () { $('tip').classList.add('hidden'); }, { passive: true });

  // ---------- Buscar ----------
  // Vale B-3217, b3217, B 3217 o solo 3217 (salen la A y la B), y nombres (psafe3) en todas las plantas importadas
  function searchKey(s) { return String(s || '').toUpperCase().replace(/[\s\-_]+/g, ''); }
  function searchStations(q) {
    var raw = searchKey(q); if (!raw) return [];
    var digits = /^\d+$/.test(raw), out = [];
    state.lists.floors.forEach(function (floor) {
      var sh = state.sheets[floor]; if (!sh) return;
      sh.rows.forEach(function (r) {
        var st = cell(r[sh.map.estacion]); if (!st) return;
        var key = searchKey(st), num = key.replace(/^[AB](?=\d+$)/, ''), at = key.indexOf(raw);
        var rank = key === raw ? 0 : digits && num === raw ? 1 : at === 0 ? 2 : at > 0 ? 3 : -1;
        if (rank >= 0) out.push({ rank: rank, floor: floor, estacion: st, zona: cell(r[sh.map.zona]) });
      });
    });
    return out.sort(function (a, b) {
      return a.rank - b.rank || (b.floor === state.floor) - (a.floor === state.floor) || a.estacion.localeCompare(b.estacion, undefined, { numeric: true });
    }).slice(0, 12);
  }
  var searchHits = [], searchSel = 0;
  function openSearch() {
    var p = $('searchPop');
    p.style.top = ($('btnSearch').getBoundingClientRect().bottom + 8) + 'px';
    p.classList.remove('hidden'); $('btnSearch').setAttribute('aria-expanded', 'true');
    $('searchInput').value = ''; renderSearch(); $('searchInput').focus();
  }
  function closeSearch() { $('searchPop').classList.add('hidden'); $('btnSearch').setAttribute('aria-expanded', 'false'); }
  function renderSearch() {
    var q = $('searchInput').value;
    searchHits = searchStations(q); searchSel = Math.min(searchSel, Math.max(0, searchHits.length - 1));
    $('searchRes').innerHTML = !q.trim() ? '<p class="sub">Escribe la estación: B-3217, b3217 o solo 3217. Enter abre la primera.</p>'
      : !Object.keys(state.sheets).length ? '<p class="sub">Primero importa el Excel de estaciones.</p>'
      : !searchHits.length ? '<p class="sub">Ninguna estación coincide.</p>'
      : searchHits.map(function (h, i) {
        return '<button type="button" data-i="' + i + '" class="' + (i === searchSel ? 'sel' : '') + '"><b>' + esc(h.estacion) + '</b><span>' + esc(zoneLabel(h.zona)) + ' · ' + esc(h.floor) + '</span></button>';
      }).join('');
  }
  // Lleva al mapa de su planta, la marca y enseña su vista previa
  function goToStation(h) {
    closeSearch();
    if (state.floor !== h.floor) { persistDraft(); state.floor = h.floor; restoreDraft(); }
    state.view = 'ficha'; state.mapFilter = 'all'; state.mapDate = 'any'; state.mapFrom = ''; state.mapTo = '';
    var p = parseStation(h.estacion);
    if (p && state.mapSide !== 'all' && state.mapSide !== p.side) state.mapSide = 'all';
    renderAll();
    var it = mapItems.filter(function (i) { return stationKey(i.estacion) === stationKey(h.estacion) && zoneKey(i.zona) === zoneKey(h.zona); })[0];
    var el = it && (document.querySelector('#map [data-k="' + it.k + '"]') || document.querySelector('#mapLists [data-k="' + it.k + '"]'));
    if (!el) return;
    var det = el.closest('details'); if (det && !det.open) { det.open = true; openSecs[det.dataset.sec] = true; }
    el.classList.add('found');
    el.scrollIntoView({ block: 'nearest' });
    setTimeout(function () { showTip(el); }, 60);
  }
  $('btnSearch').addEventListener('click', function () { if ($('searchPop').classList.contains('hidden')) openSearch(); else closeSearch(); });
  $('searchInput').addEventListener('input', function () { searchSel = 0; renderSearch(); });
  $('searchInput').addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); searchSel = Math.max(0, Math.min(searchHits.length - 1, searchSel + (e.key === 'ArrowDown' ? 1 : -1))); renderSearch(); }
    else if (e.key === 'Enter' && searchHits[searchSel]) goToStation(searchHits[searchSel]);
    else if (e.key === 'Escape') closeSearch();
  });
  $('searchRes').addEventListener('click', function (e) { var b = e.target.closest('[data-i]'); if (b) goToStation(searchHits[+b.dataset.i]); });
  document.addEventListener('mousedown', function (e) {
    if (!$('searchPop').classList.contains('hidden') && !e.target.closest('#searchPop, #btnSearch')) closeSearch();
  });
  document.addEventListener('keydown', function (e) {
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
    if ((e.ctrlKey && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing)) { e.preventDefault(); openSearch(); }
  });

  // ---------- Importar hoja ----------
  $('btnImport').addEventListener('click', function () {
    if (Object.keys(state.sheets).length && !confirm('Las pestañas que importes sustituyen a las ya cargadas. Tus revisiones no se tocan. ¿Seguir?')) return;
    $('fileSheet').click();
  });
  $('fileSheet').addEventListener('change', function (e) {
    var f = e.target.files[0]; if (!f) return;
    e.target.value = '';
    var finish = function (msg) { listSig = ''; restoreDraft(); renderAll(); toast(msg); };
    if (/\.xlsx$/i.test(f.name)) {
      f.arrayBuffer().then(readXlsx).then(function (sheets) {
        var done = [], skipped = [];
        sheets.forEach(function (s) {
          var floor = state.lists.floors.filter(function (fl) { return zoneKey(fl) === zoneKey(s.name); })[0];
          var err = floor ? importRows(s.rows, f.name, floor) : 'no es una planta';
          if (err) skipped.push(s.name); else done.push(floor + ' (' + state.sheets[floor].rows.length + ')');
        });
        finish(done.length ? 'Cargadas: ' + done.join(', ') + (skipped.length ? ' · Sin usar: ' + skipped.join(', ') : '') : 'Ninguna pestaña coincide con las plantas del Editor');
      }).catch(function (x) { toast('No se pudo leer el Excel: ' + x.message); });
    } else {
      var r = new FileReader();
      r.onload = function () {
        var err = importRows(parseCSV(String(r.result)), f.name, state.floor);
        if (err) toast('CSV no válido: ' + err); else finish(state.sheets[state.floor].rows.length + ' filas cargadas en ' + state.floor);
      };
      r.readAsText(f, 'utf-8');
    }
  });

  // ---------- Editor ----------
  function lines(v) { return v.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean); }
  $('btnEditor').addEventListener('click', function () {
    $('edLogins').value = state.lists.logins.join('\n');
    $('edZones').value = state.lists.zones.join('\n');
    $('edFloors').value = state.lists.floors.join('\n');
    $('edModels').value = state.lists.models.join('\n');
    var names = Object.keys(state.sheets);
    $('sheetInfo').textContent = names.length ? 'Hojas importadas: ' + names.map(function (n) { return n + ' (' + state.sheets[n].rows.length + ' filas, ' + state.sheets[n].questions.length + ' comprobaciones)'; }).join(' · ') : 'No hay hojas importadas.';
    $('editor').showModal();
  });
  $('edCancel').addEventListener('click', function () { $('editor').close(); });
  $('edSave').addEventListener('click', function () {
    var L = { logins: lines($('edLogins').value), zones: lines($('edZones').value), floors: lines($('edFloors').value), models: lines($('edModels').value) };
    if (!L.zones.length || !L.floors.length) { toast('Tiene que haber al menos una zona y una planta'); return; }
    Object.assign(state.lists, L);
    if (L.floors.indexOf(state.floor) < 0) { state.floor = L.floors[0]; restoreDraft(); }
    if (L.logins.indexOf(state.login) < 0) state.login = '';
    $('editor').close(); renderAll(); toast('Listas guardadas');
  });
  $('btnClearFloor').addEventListener('click', function () {
    var n = floorRecords().length;
    if (!n) { toast('No hay revisiones en ' + state.floor); return; }
    if (confirm('¿Borrar las ' + n + ' revisiones de ' + state.floor + '? Exporta antes si las necesitas.')) {
      state.records = state.records.filter(function (r) { return r.floor !== state.floor; });
      editingId = null; renderAll(); toast('Revisiones borradas');
    }
  });
  $('btnBackup').addEventListener('click', function () {
    download('revision-estaciones-copia-' + stamp() + '.json', JSON.stringify(state), 'application/json');
  });
  $('btnRestore').addEventListener('click', function () { $('fileRestore').click(); });
  $('fileRestore').addEventListener('change', function (e) {
    var f = e.target.files[0]; if (!f) return;
    var r = new FileReader();
    r.onload = function () {
      try {
        var s = JSON.parse(r.result); if (!s || !Array.isArray(s.records)) throw 0;
        if (!confirm('Restaurar sustituye todo lo de este navegador (' + state.records.length + ' revisiones). ¿Continuar?')) return;
        adopt(s); $('editor').close(); listSig = ''; restoreDraft(); renderAll(); toast('Copia restaurada');
      } catch (x) { toast('Archivo no válido'); }
    };
    r.readAsText(f); e.target.value = '';
  });

  load();
  if (state.lists.floors.indexOf(state.floor) < 0) state.floor = state.lists.floors[0];
  restoreDraft();
  renderAll();
})();
