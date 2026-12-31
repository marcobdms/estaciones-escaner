import CATALOG from './estaciones.js';
import { parseCSV, readXlsx } from './excel.js';
import { QUESTIONS, TICKET_KEYS, analizarHoja, cell, excelDate, fixDate, stationKey } from './hoja.js';
import * as servidor from './servidor.js';

(function () {
  'use strict';

  var KEY = 'station-review-v1';
  var FLOORS = Object.keys(CATALOG); // el mapa es fijo: las plantas salen de él
  var VIEWS = { trabajo: 'Revisar', global: 'Estado global', secuencia: '▶ Secuencia', codigos: 'Códigos de base' };
  var STATUS = { bad: 'Con problemas', pend: 'Pendientes', ok: 'Correctas', none: 'Sin datos' };

  function defaults() {
    return {
      lists: { logins: [], models: ['Antiguo', 'Nuevo'], sides: ['A', 'B', 'Otra'] }, // logins: los añadidos en el Editor
      floor: FLOORS[0],
      login: '',
      zone: '',
      side: 'A',
      records: [],   // historial de revisiones: una estación puede tener varias
      sheets: {},    // hoja importada por planta: { pre, hdrRows, headers, rows, map, questions, file, at }
      drafts: {},    // ficha a medias por planta: no se pierde al cambiar de planta ni al recargar
      fijos: [],     // logins fijos, los da el servidor
      rev: null,     // versión del historial común que tiene este navegador (null: nunca sincronizado)
      cola: [],      // cambios hechos aquí que el servidor aún no tiene
      view: 'trabajo',
      mapSide: 'all', mapFilter: 'all', mapDate: 'any', mapFrom: '', mapTo: ''
    };
  }

  var state = defaults();
  var form = emptyForm(); // valores en edición
  var editingId = null;
  var cache = {};         // estaciones por planta (mapa + hoja)

  // ---------- Persistencia ----------
  function adopt(s) {
    state = Object.assign(defaults(), s);
    state.lists = Object.assign(defaults().lists, s.lists || {});
    state.lists.sides = ['A', 'B', 'Otra'];
    state.sheets = s.sheets || {};
    state.drafts = s.drafts || {};
    if (!VIEWS[state.view]) state.view = 'trabajo'; // 'ficha' y 'mapa' de versiones anteriores
    if (FLOORS.indexOf(state.floor) < 0) state.floor = FLOORS[0];
    if (!state.mapSide) state.mapSide = 'all';
    state.mapFilter = 'all'; state.mapDate = 'any'; state.mapFrom = ''; state.mapTo = ''; // al abrir, siempre todas
    delete state.snow; delete state.seqUrl; // restos de copias de versiones anteriores
    // Hojas de la versión anterior (sin comprobaciones detectadas): hay que volver a importarlas
    Object.keys(state.sheets).forEach(function (f) { if (!state.sheets[f].questions) delete state.sheets[f]; });
    cache = {};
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

  function logins() { return state.fijos.concat(state.lists.logins.filter(function (l) { return state.fijos.indexOf(l) < 0; })); }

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
  function snNorm(s) { return String(s || '').toUpperCase().replace(/\s+/g, ''); }
  function stationId(side, num) {
    num = String(num || '').trim();
    if (!num) return '';
    return side === 'Otra' ? num.toUpperCase() : side + '-' + num;
  }
  // Zona sin tildes ni paréntesis: 'Ríos' = 'Rios', 'Mar (col. A17)' = 'Mar'
  function zoneKey(z) { return String(z || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim().toLowerCase(); }
  function zoneLabel(z) { return String(z || '').replace(/\(.*?\)/g, '').replace(/\s+/g, ' ').trim(); }
  function keyOf(zone, station) { return zoneKey(zone) + '|' + stationKey(station); }
  function yesNo(v) { v = cell(v); return /^s[ií]$/i.test(v) ? 'Si' : /^no$/i.test(v) ? 'No' : ''; }
  function uid() { return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  function download(name, text, type) {
    var blob = new Blob([text], { type: type });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 500);
  }
  function stamp() { var d = new Date(); return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()); }

  // ---------- Hoja importada ----------
  // Devuelve un error en texto o null. rows: filas tal cual (CSV o pestaña del Excel)
  function importRows(rows, fileName, floor) {
    var a = analizarHoja(rows);
    if (a.error) return a.error;
    var hi = a.hi, hdrRows = a.hdrRows, headers = a.headers, map = a.map, questions = a.questions;

    var data = rows.slice(hi + hdrRows.length).map(function (r) { return r.slice(); })
      .filter(function (r) { return r.some(function (c) { return cell(c) !== ''; }); });
    // En el Excel las fechas reales vienen como número de días
    if (map.fecha != null) data.forEach(function (r) { if (/^\d{5}(\.\d+)?$/.test(cell(r[map.fecha]))) r[map.fecha] = excelDate(+r[map.fecha]); });
    state.sheets[floor] = { pre: rows.slice(0, hi), hdrRows: hdrRows, headers: headers, rows: data, map: map, questions: questions, file: fileName, at: todayStr() };
    return null;
  }

  // ---------- Estaciones ----------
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

  function floorQuestions(floor) {
    var sh = state.sheets[floor || state.floor];
    return sh && sh.questions.length ? sh.questions : QUESTIONS;
  }
  // Las del mapa fijo, más las que traiga la hoja y no estén en él. La hoja solo aporta datos
  function stations(floor) {
    if (cache[floor]) return cache[floor];
    var list = [], byKey = {};
    function add(st, zona) {
      var e = { floor: floor, estacion: st, zona: zona, row: null };
      byKey[stationKey(st)] = e; list.push(e); return e;
    }
    Object.keys(CATALOG[floor] || {}).forEach(function (z) { CATALOG[floor][z].forEach(function (st) { add(st, z); }); });
    var sh = state.sheets[floor];
    if (sh) sh.rows.forEach(function (r) {
      var st = cell(r[sh.map.estacion]); if (!st) return;
      var e = byKey[stationKey(st)] || add(st, cell(r[sh.map.zona]));
      if (!e.row) e.row = r;
    });
    list.byKey = byKey;
    return (cache[floor] = list);
  }
  function findStation(floor, name) { return name ? stations(floor).byKey[stationKey(name)] || null : null; }
  function floorHasSides(floor) { return stations(floor).some(function (e) { return parseStation(e.estacion); }); }
  function floorZones() {
    var seen = {}, out = [];
    stations(state.floor).forEach(function (e) { var z = zoneLabel(e.zona); if (z && !seen[zoneKey(z)]) { seen[zoneKey(z)] = 1; out.push(z); } });
    return out;
  }

  // ---------- Historial y estado ----------
  function dateNum(s) { var d = dateOf(s); return d ? d.getTime() : 0; }
  function history(floor, station) {
    var k = stationKey(station);
    return state.records.filter(function (r) { return r.floor === floor && stationKey(r.estacion) === k; })
      .sort(function (a, b) { return dateNum(b.fecha) - dateNum(a.fecha) || (b.ts || 0) - (a.ts || 0); });
  }
  function sheetData(e) {
    var sh = state.sheets[e.floor]; if (!sh || !e.row) return null;
    var get = function (k) { return sh.map[k] != null ? cell(e.row[sh.map[k]]) : ''; };
    var answers = {};
    sh.questions.forEach(function (q) { var v = yesNo(e.row[q.col]); if (v) answers[q.key] = v; });
    return { serial: snNorm(get('serial')), modelo: get('modelo'), fecha: fixDate(get('fecha')), login: get('login'),
      tickets: TICKET_KEYS.map(get), comentario: get('comentario'), answers: answers };
  }
  function recData(r, qs) {
    var answers = {};
    qs.forEach(function (q) { if (r[q.key]) answers[q.key] = r[q.key]; });
    return { rec: r, serial: r.serial, modelo: r.modelo || '', fecha: r.fecha, login: r.login,
      tickets: TICKET_KEYS.map(function (k) { return r[k] || ''; }), comentario: r.comentario || '', answers: answers,
      mismatch: r.coincide === false, esperado: r.esperado };
  }
  function problemsOf(data, qs) {
    var out = qs.filter(function (q) { return data.answers[q.key] === 'No'; }).map(function (q) { return q.short + ': No'; });
    if (data.mismatch) out.push('S/N distinto al anterior');
    return out;
  }
  // Estado actual = lo más reciente entre la última revisión de la app y lo que ponga la hoja
  function stationState(e) {
    var qs = floorQuestions(e.floor), hist = history(e.floor, e.estacion), sheet = sheetData(e);
    var app = hist.length ? recData(hist[0], qs) : null;
    var cur = app && (!sheet || dateNum(app.fecha) >= dateNum(sheet.fecha)) ? app : sheet;
    var problems = cur ? problemsOf(cur, qs) : [];
    var d = cur && dateOf(cur.fecha);
    var status = !cur ? 'none' : problems.length ? 'bad' : (!d || d.getFullYear() < thisYear) ? 'pend' : 'ok';
    return { entry: e, floor: e.floor, estacion: e.estacion, zona: e.zona, hist: hist, sheet: sheet, cur: cur,
      problems: problems, status: status, fecha: cur ? cur.fecha : '' };
  }

  // ---------- Ficha ----------
  // acc: campos aceptados de la sugerencia (si cambia la estación se quitan; lo escrito a mano se queda)
  function emptyForm() {
    return { number: '', serial: '', comment: '', modelo: '', ticket1: '', ticket2: '', ticket3: '', answers: {}, acc: {} };
  }
  function isDirty() {
    return !!(form.serial || form.comment || form.modelo || form.ticket1 || form.ticket2 || form.ticket3 || Object.keys(form.answers).length);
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
    fillInputs();
  }
  function currentName() { return stationId(state.side, form.number); }
  function currentInfo() { var e = findStation(state.floor, currentName()); return e ? stationState(e) : null; }
  function dropAccepted() {
    Object.keys(form.acc).forEach(function (k) { if (k.indexOf('q:') === 0) delete form.answers[k.slice(2)]; else form[k] = ''; });
    form.acc = {};
  }
  // Cambia lado o número
  function setStation(change) {
    var before = stationKey(currentName());
    change();
    if (stationKey(currentName()) !== before && !editingId) { dropAccepted(); fillInputs(); }
    renderForm();
  }

  function tabStops() {
    return Array.prototype.filter.call($('ficha').querySelectorAll('input, select, textarea, button, summary'),
      function (el) { return el.tabIndex >= 0 && !el.disabled && el.offsetParent !== null; });
  }
  // Grupo de opciones con sugerencia: el foco cae en la sugerida y Tab la acepta y pasa al siguiente campo
  function choiceGroup(el, options, value, sug, onPick) {
    el.innerHTML = '';
    var known = options.map(function (o) { return o.v; });
    var tabAt = known.indexOf(value) >= 0 ? value : known.indexOf(sug) >= 0 ? sug : known[0];
    options.forEach(function (o) {
      var b = document.createElement('button'), suggested = !value && sug === o.v;
      b.type = 'button'; b.textContent = o.text || o.v;
      b.className = 'chip' + (o.cls ? ' ' + o.cls : '') + (o.v === value ? ' is-active' : '') + (suggested ? ' sug' : '');
      b.tabIndex = o.v === tabAt ? 0 : -1;
      b.setAttribute('aria-pressed', o.v === value);
      if (suggested) b.title = 'Sugerido: Tab para aceptar';
      b.addEventListener('click', function () {
        onPick(o.v, false);
        var again = el.querySelector('[tabindex="0"]'); if (again) again.focus();
      });
      b.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          var next = e.key === 'ArrowRight' ? b.nextElementSibling : b.previousElementSibling;
          if (next) { e.preventDefault(); next.focus(); }
        } else if (e.key === 'Tab' && !e.shiftKey && suggested) {
          e.preventDefault();
          var at = tabStops().indexOf(b) >= 0 ? tabStops().indexOf(b) : tabStops().indexOf(el.querySelector('[tabindex="0"]'));
          onPick(o.v, true);
          var after = tabStops(); if (after[at + 1]) after[at + 1].focus();
        }
      });
      el.appendChild(b);
    });
  }

  // Campos de texto: la sugerencia se ve en gris y Tab la acepta
  var PLACEHOLDERS = { serial: 'SERIAL COMPLETO', ticket1: 'Ticket 1', ticket2: 'Ticket 2', ticket3: 'Ticket 3', comment: 'Base suelta, escáner cambiado, etiqueta ilegible…' };
  function acceptText(id) {
    var el = $(id), s = el.dataset.sug;
    if (!s || el.value) return;
    form[id] = s; form.acc[id] = true; el.value = s; renderForm();
  }
  function suggestionsOf(info) {
    var c = info && info.cur; if (!c) return { answers: {} };
    return { serial: c.serial, modelo: c.modelo, comment: c.comentario, ticket1: c.tickets[0], ticket2: c.tickets[1], ticket3: c.tickets[2], answers: c.answers };
  }

  var listSig = '';
  function renderStationList() {
    var sig = state.floor + '|' + state.side + '|' + stations(state.floor).length;
    if (sig === listSig) return; listSig = sig;
    $('stationList').innerHTML = stations(state.floor).map(function (e) {
      var m = /^([AB])-(\d+)$/i.exec(e.estacion);
      if (state.side !== 'Otra' && !(m && m[1].toUpperCase() === state.side)) return '';
      return '<option value="' + esc(state.side !== 'Otra' ? m[2] : e.estacion) + '">' + esc(zoneLabel(e.zona)) + '</option>';
    }).join('');
  }

  function renderForm() {
    var sided = floorHasSides(state.floor);
    if (!sided) state.side = 'Otra';
    $('login').innerHTML = '<option value="">— Elige tu login —</option>' +
      logins().map(function (l) { return '<option' + (l === state.login ? ' selected' : '') + '>' + esc(l) + '</option>'; }).join('');
    $('sideChips').classList.toggle('hidden', !sided);
    choiceGroup($('sideChips'), state.lists.sides.map(function (s) { return { v: s }; }), state.side, '', function (s) {
      setStation(function () { state.side = s; });
    });
    renderStationList();

    var free = state.side === 'Otra', num = $('number'), st = currentName(), info = currentInfo(), sug = suggestionsOf(info);
    num.placeholder = free ? (sided ? 'VERNIER3 P2' : 'SLAM_WEST_02') : '2310';
    num.setAttribute('inputmode', free ? 'text' : 'numeric');
    num.parentNode.classList.toggle('free', free);

    if (info) state.zone = zoneLabel(info.zona);
    var name = info ? info.estacion : st;
    $('stationName').textContent = name || '—';
    $('stationName').classList.toggle('long', name.length > 10);
    $('stationZone').textContent = name ? (info ? state.zone + ' · ' : '') + state.floor : 'Escribe la estación o elígela en el mapa';
    $('stationPill').className = 'pill ' + (info ? info.status : 'hidden');
    $('stationPill').textContent = info ? { bad: 'Con problemas', pend: 'Pendiente', ok: 'Correcta', none: 'Sin datos' }[info.status] : '';

    var unknown = !!st && !info;
    $('zoneField').classList.toggle('hidden', !unknown);
    if (unknown) {
      var zs = floorZones();
      if (!zs.some(function (z) { return zoneKey(z) === zoneKey(state.zone); })) state.zone = zs[0] || '';
      $('zoneSel').innerHTML = zs.map(function (z) { return '<option' + (zoneKey(z) === zoneKey(state.zone) ? ' selected' : '') + '>' + esc(z) + '</option>'; }).join('');
    }

    Object.keys(PLACEHOLDERS).forEach(function (id) {
      var el = $(id), s = sug[id] || '';
      el.dataset.sug = s;
      el.placeholder = s || PLACEHOLDERS[id];
      el.parentNode.classList.toggle('has-sug', !!s && !form[id]);
    });

    choiceGroup($('modelChips'), state.lists.models.map(function (m) { return { v: m }; }), form.modelo, sug.modelo, function (m, accepted) {
      form.modelo = m; if (accepted) form.acc.modelo = true; else delete form.acc.modelo; renderForm();
    });

    var q = $('questions'); q.innerHTML = '<span class="label">Comprobaciones</span>';
    floorQuestions().forEach(function (qq) {
      var row = document.createElement('div'); row.className = 'q';
      var lab = document.createElement('span'); lab.textContent = qq.label; row.appendChild(lab);
      var g = document.createElement('div'); g.className = 'chips';
      row.appendChild(g); q.appendChild(row);
      choiceGroup(g, [{ v: 'Si', text: 'Sí', cls: 'yes' }, { v: 'No', cls: 'no' }], form.answers[qq.key] || '', sug.answers[qq.key], function (v, accepted) {
        form.answers[qq.key] = v; if (accepted) form.acc['q:' + qq.key] = true; else delete form.acc['q:' + qq.key]; renderForm();
      });
    });

    $('today').textContent = editingId ? findRec(editingId).fecha : todayStr();

    var m = $('match'), status = matchStatus(snNorm(form.serial), info);
    m.className = 'match' + (status ? ' ' + status.cls : '');
    m.textContent = status ? status.text + (status.cls === 'ok' ? (form.acc.serial ? '. Compruébalo con la etiqueta del escáner' : '') : '. Explica qué pasa en Comentarios') : '';

    $('btnSave').textContent = editingId ? 'Guardar cambios' : 'Guardar y siguiente';
    var note = !state.sheets[state.floor] ? 'Sin Excel para ' + state.floor + ': no hay sugerencias. Impórtalo desde la tuerca ⚙︎.'
      : unknown ? 'No está en el mapa de ' + state.floor + '. Revisa lado y número; si es nueva, se guarda igual.' : '';
    $('stationNote').textContent = note;
    $('stationNote').classList.toggle('hidden', !note);

    renderHistory(info);
    markSelected();
    persistDraft();
  }
  // Compara con el último serial conocido (hoja o revisión anterior)
  function matchStatus(sn, info) {
    var expected = info && info.cur && info.cur.serial;
    if (editingId && info) expected = findRec(editingId).esperado;
    if (!sn || !expected) return null;
    if (sn === expected) return { cls: 'ok', text: '✓ Coincide con el último registro', match: true };
    var oz = function (s) { return s.replace(/O/g, '0'); };
    if (oz(sn) === oz(expected)) return { cls: 'warn', text: '≈ Solo cambia una O por un 0 (' + expected + ')', match: false };
    return { cls: 'bad', text: '✗ No coincide: antes era ' + expected, match: false };
  }

  function renderHistory(info) {
    var box = $('hist');
    var items = info ? info.hist.map(function (r) { return recData(r, floorQuestions()); }) : [];
    var sheet = info && info.sheet;
    if (sheet && (sheet.fecha || sheet.serial) && !items.some(function (i) { return i.fecha === sheet.fecha && i.serial === sheet.serial; })) items.push(sheet);
    box.classList.toggle('hidden', !items.length);
    if (!items.length) return;
    $('histTitle').textContent = 'Historial (' + items.length + ')' + (info.problems.length ? ' · ' + info.problems.join(' · ') : '');
    $('histTitle').classList.toggle('bad', info.problems.length > 0);
    $('histList').innerHTML = items.map(function (it) {
      var bad = problemsOf(it, floorQuestions()), tickets = it.tickets.filter(Boolean);
      return '<div class="h-item"><div class="h-head"><b>' + esc(it.fecha || 'sin fecha') + '</b> <span>' + esc(it.login) + '</span>' +
        '<span class="pill ' + (it.rec ? 'app' : 'none') + '">' + (it.rec ? (it.rec.excel === 'pendiente' ? 'app · pendiente de Excel' : 'app') : 'Excel') + '</span></div>' +
        '<div class="sn">' + esc(it.serial || 'sin serial') + (it.modelo ? ' · ' + esc(it.modelo) : '') + '</div>' +
        (bad.length ? '<div class="h-bad">' + esc(bad.join(' · ')) + '</div>' : '') +
        (tickets.length ? '<div>Tickets: ' + esc(tickets.join(', ')) + '</div>' : '') +
        (it.comentario ? '<div class="h-muted">' + esc(it.comentario) + '</div>' : '') +
        (it.rec ? '<div class="h-actions"><button type="button" tabindex="-1" data-edit="' + esc(it.rec.id) + '">Corregir</button><button type="button" tabindex="-1" data-del="' + esc(it.rec.id) + '">Borrar</button></div>' : '') +
        '</div>';
    }).join('');
  }

  // Campos de texto
  function setVal(id, v) { if ($(id).value !== (v || '')) $(id).value = v || ''; }
  function fillInputs() {
    setVal('number', form.number); setVal('serial', form.serial); setVal('comment', form.comment);
    setVal('ticket1', form.ticket1); setVal('ticket2', form.ticket2); setVal('ticket3', form.ticket3);
  }
  $('number').addEventListener('input', function (e) {
    var v = state.side === 'Otra' ? e.target.value : e.target.value.replace(/\s+/g, '');
    setStation(function () { form.number = v; });
  });
  $('serial').addEventListener('input', function (e) {
    var el = e.target, pos = el.selectionStart, v = snNorm(el.value);
    if (v !== el.value) { el.value = v; try { el.setSelectionRange(pos, pos); } catch (x) {} }
    form.serial = v; delete form.acc.serial; renderForm();
  });
  ['comment', 'ticket1', 'ticket2', 'ticket3'].forEach(function (id) {
    $(id).addEventListener('input', function (e) {
      form[id] = e.target.value; delete form.acc[id];
      e.target.parentNode.classList.toggle('has-sug', !!e.target.dataset.sug && !e.target.value);
      persistDraft();
    });
  });
  Object.keys(PLACEHOLDERS).forEach(function (id) {
    $(id).addEventListener('keydown', function (e) { if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey) acceptText(id); });
    $(id).parentNode.querySelector('.use').addEventListener('click', function () { acceptText(id); $(id).focus(); });
  });
  $('login').addEventListener('change', function (e) { state.login = e.target.value; save(); });
  $('zoneSel').addEventListener('change', function (e) { state.zone = e.target.value; renderForm(); });

  // ---------- Guardar ----------
  $('btnSave').addEventListener('click', function () {
    var info = currentInfo(), st = info ? info.estacion : currentName(), qs = floorQuestions();
    var missing = [];
    if (!state.login) missing.push('login');
    if (!st) missing.push('número de estación');
    if (!snNorm(form.serial)) missing.push('serial');
    qs.forEach(function (q) { if (!form.answers[q.key]) missing.push(q.short.toLowerCase()); });
    if (missing.length) { toast('Falta: ' + missing.join(', ')); return; }

    // Corregir conserva la fecha original; una revisión nueva se añade al historial
    var old = editingId ? findRec(editingId) : null, status = matchStatus(snNorm(form.serial), info);
    var rec = {
      id: old ? old.id : uid(), floor: state.floor, zona: state.zone, lado: state.side, numero: form.number, estacion: st,
      serial: snNorm(form.serial), esperado: old ? old.esperado : (info && info.cur ? info.cur.serial : ''), coincide: status ? status.match : null,
      modelo: form.modelo, fecha: old ? old.fecha : todayStr(), login: state.login,
      ticket1: form.ticket1.trim(), ticket2: form.ticket2.trim(), ticket3: form.ticket3.trim(), comentario: form.comment.trim(), ts: old ? old.ts : Date.now()
    };
    qs.forEach(function (q) { rec[q.key] = form.answers[q.key]; });

    var today = old ? [] : history(state.floor, st).filter(function (r) { return r.fecha === rec.fecha; });
    if (today.length && !confirm(st + ' ya tiene una revisión de hoy. ¿Reemplazarla?')) return;
    state.records = state.records.filter(function (r) { return today.indexOf(r) < 0 && r.id !== rec.id; });
    state.records.push(rec);
    var cambios = today.filter(function (r) { return r.id !== rec.id; }).map(function (r) { return { t: 'del', id: r.id }; }).concat({ t: 'rec', rec: rec });
    toast((old ? 'Actualizada ' : 'Guardada ') + st);
    editingId = null; form = emptyForm(); fillInputs(); renderAll();
    $('number').focus();
    cambiar(cambios);
  });
  $('btnClear').addEventListener('click', function () {
    if (isDirty() && !confirm('¿Limpiar la ficha? Se pierde lo que no hayas guardado.')) return;
    editingId = null; form = emptyForm(); fillInputs(); renderAll(); $('number').focus();
  });
  function findRec(id) { for (var i = 0; i < state.records.length; i++) if (state.records[i].id === id) return state.records[i]; return null; }
  function startEdit(rec) {
    editingId = rec.id; state.zone = rec.zona; state.side = rec.lado;
    form = Object.assign(emptyForm(), { number: rec.numero, serial: rec.serial, comment: rec.comentario || '', modelo: rec.modelo || '',
      ticket1: rec.ticket1 || '', ticket2: rec.ticket2 || '', ticket3: rec.ticket3 || '' });
    floorQuestions().forEach(function (q) { if (rec[q.key]) form.answers[q.key] = rec[q.key]; });
    fillInputs();
  }
  function editRecord(id) {
    var rec = findRec(id); if (!rec) return;
    if (isDirty() && editingId !== id && !confirm('Tienes una ficha a medias. ¿Dejarla y abrir ' + rec.estacion + '?')) return;
    startEdit(rec); renderAll();
  }
  function deleteRecord(id) {
    var r = findRec(id);
    if (!r || !confirm('¿Borrar la revisión de ' + r.estacion + ' del ' + r.fecha + '? Se borra para todos.' + (r.excel === 'enviado' ? ' Lo que ya está en el Excel no se deshace.' : ''))) return;
    state.records = state.records.filter(function (x) { return x.id !== r.id; });
    if (editingId === r.id) { editingId = null; form = emptyForm(); fillInputs(); }
    renderAll();
    cambiar([{ t: 'del', id: r.id }]);
  }
  $('histList').addEventListener('click', function (e) {
    var ed = e.target.closest('[data-edit]'), del = e.target.closest('[data-del]');
    if (ed) editRecord(ed.dataset.edit); else if (del) deleteRecord(del.dataset.del);
  });

  // Carga una estación en la ficha (desde el mapa, el buscador o el estado global)
  function selectStation(e) {
    if (e.floor !== state.floor) { persistDraft(); state.floor = e.floor; restoreDraft(); }
    var other = stationKey(currentName()) !== stationKey(e.estacion);
    if (other && (!isDirty() || confirm('Tienes una ficha a medias en ' + state.floor + '. ¿Dejarla y abrir ' + e.estacion + '?'))) {
      editingId = null; form = emptyForm();
      var m = /^([AB])-(\d+)$/i.exec(e.estacion);
      if (m && floorHasSides(e.floor)) { state.side = m[1].toUpperCase(); form.number = m[2]; } else { state.side = 'Otra'; form.number = e.estacion; }
      state.zone = zoneLabel(e.zona);
    }
    state.view = 'trabajo'; fillInputs(); renderAll(); $('serial').focus({ preventScroll: true });
  }

  // ---------- Lista de revisiones de la planta ----------
  function floorRecords() {
    return state.records.filter(function (r) { return r.floor === state.floor; })
      .sort(function (a, b) { return dateNum(b.fecha) - dateNum(a.fecha) || (b.ts || 0) - (a.ts || 0); });
  }
  function renderList() {
    var recs = floorRecords(), t = $('list'), qs = floorQuestions();
    $('listTitle').textContent = 'Revisiones guardadas en ' + state.floor + ' (' + recs.length + ')';
    if (!recs.length) { t.innerHTML = '<tr><td class="empty-list">Todavía no hay revisiones en esta planta.</td></tr>'; return; }
    var h = '<tr><th>Fecha</th><th>Estación</th><th>Zona</th><th>Modelo</th><th>S/N</th>' +
      qs.map(function (q) { return '<th title="' + esc(q.header) + '">' + esc(q.short) + '</th>'; }).join('') +
      '<th>Quién</th><th>Tickets</th><th>Comentarios</th><th></th></tr>';
    recs.forEach(function (r) {
      var snBad = r.coincide === false;
      h += '<tr class="rec' + (r.id === editingId ? ' editing' : '') + '" data-id="' + esc(r.id) + '">' +
        '<td>' + esc(r.fecha) + '</td><td><b>' + esc(r.estacion) + '</b></td><td>' + esc(r.zona) + '</td><td>' + esc(r.modelo) + '</td>' +
        '<td class="sn' + (snBad ? ' bad' : '') + '"' + (snBad ? ' title="Antes: ' + esc(r.esperado) + '"' : '') + '>' + esc(r.serial) + '</td>' +
        qs.map(function (q) { var v = r[q.key]; return '<td>' + (v === 'Si' ? '<span class="pill ok">Sí</span>' : v === 'No' ? '<span class="pill bad">No</span>' : '<span class="pill none">—</span>') + '</td>'; }).join('') +
        '<td>' + esc(r.login) + '</td><td>' + esc([r.ticket1, r.ticket2, r.ticket3].filter(Boolean).join(', ')) + '</td>' +
        '<td class="comment" title="' + esc(r.comentario) + '">' + esc(r.comentario) + '</td>' +
        '<td><button class="icon-btn" data-del="' + esc(r.id) + '" title="Borrar">✕</button></td></tr>';
    });
    t.innerHTML = h;
  }
  $('list').addEventListener('click', function (e) {
    var del = e.target.closest('[data-del]');
    if (del) { deleteRecord(del.dataset.del); return; }
    var tr = e.target.closest('tr.rec'); if (tr) editRecord(tr.dataset.id);
  });

  // ---------- Vistas ----------
  function renderTop() {
    $('floorSel').innerHTML = FLOORS.map(function (f) { return '<option' + (f === state.floor ? ' selected' : '') + '>' + esc(f) + '</option>'; }).join('');
    var list = stations(state.floor), year = String(thisYear);
    var done = list.filter(function (e) { return String(stationState(e).fecha).slice(-4) === year; }).length;
    $('count').textContent = done + ' de ' + list.length + ' revisadas este año';
    var v = $('viewChips'); v.innerHTML = '';
    ['trabajo', 'secuencia'].forEach(function (k) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'chip' + (k === state.view ? ' is-active' : ''); b.textContent = VIEWS[k];
      b.addEventListener('click', function () { state.view = k; save(); renderAll(); });
      v.appendChild(b);
    });
    each($('toolsMenu').querySelectorAll('[data-view]'), function (el) { el.classList.toggle('is-active', el.dataset.view === state.view); });
    $('btnTools').classList.toggle('is-active', state.view === 'global' || state.view === 'codigos');
    $('mapSideSel').value = state.mapSide;
    $('mapSideSel').classList.toggle('hidden', state.view !== 'trabajo');
    $('workView').classList.toggle('hidden', state.view !== 'trabajo');
    $('globalView').classList.toggle('hidden', state.view !== 'global');
    $('seqView').classList.toggle('hidden', state.view !== 'secuencia');
    $('codesView').classList.toggle('hidden', state.view !== 'codigos');
    $('tip').classList.add('hidden');
    renderEstado();
  }
  function renderAll() {
    renderTop(); renderForm(); renderList();
    if (state.view === 'trabajo') renderMap();
    if (state.view === 'global') renderGlobal();
    if (state.view === 'secuencia') showSequence();
    if (state.view === 'codigos') showCodigos();
  }
  function setFloor(f) {
    if (f === state.floor) return;
    persistDraft(); // la ficha a medias se queda guardada en su planta
    state.floor = f; restoreDraft();
  }
  $('floorSel').addEventListener('change', function (e) { setFloor(e.target.value); renderAll(); });

  // ---------- Secuencia de escáneres ----------
  // Va en secuencia.html dentro de un iframe del mismo origen: aquí solo se ajusta su alto y se le pide reproducir.
  function showSequence() {
    var fr = $('seqFrame');
    var top = fr.getBoundingClientRect().top + window.scrollY;
    fr.style.height = Math.max(480, window.innerHeight - top) + 'px';
  }
  // Códigos de base: misma idea, página propia (codigos-base.html) dentro de un iframe
  function showCodigos() {
    var fr = $('codesFrame');
    var top = fr.getBoundingClientRect().top + window.scrollY;
    fr.style.height = Math.max(480, window.innerHeight - top) + 'px';
  }
  // Desde la ficha: reproduce la secuencia para la estación en curso y al terminar vuelve a la ficha
  $('btnConfigurar').addEventListener('click', function () {
    var seq = $('seqFrame').contentWindow.Secuencia;
    if (!seq) { toast('La secuencia todavía se está cargando'); return; }
    state.view = 'secuencia'; save(); renderAll();
    $('seqFrame').contentWindow.focus();
    seq.reproducir(currentName(), function (completa) {
      state.view = 'trabajo'; save(); renderAll(); window.focus();
      if (completa) toast('Secuencia terminada. Repasa las comprobaciones y guarda');
    });
  });

  // ---------- Mapa ----------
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

  function mapStatus(it) { return it.status + '-st'; }
  function mapMatch(it) {
    return (state.mapFilter === 'all' || it.status === state.mapFilter) &&
      dateMatch(it, state.mapDate, isoDate(state.mapFrom), isoDate(state.mapTo));
  }
  var mapItems = [];
  // Filtros del mapa: viven dentro de «Buscar». Los números cuentan las estaciones de la planta actual
  function renderFilters() {
    var items = stations(state.floor).map(stationState);
    var n = function (fn) { return items.filter(fn).length; };
    var options = function (el, labels, current) {
      el.innerHTML = Object.keys(labels).map(function (k) { return '<option value="' + k + '">' + labels[k] + '</option>'; }).join('');
      el.value = current;
    };
    // Las fechas cuentan con el rango Desde/Hasta ya aplicado
    var from = isoDate(state.mapFrom), to = isoDate(state.mapTo), dates = {}, status = { all: 'Todas · ' + items.length };
    Object.keys(DATE_FILTERS).forEach(function (k) { dates[k] = DATE_FILTERS[k] + ' · ' + n(function (i) { return dateMatch(i, k, from, to); }); });
    Object.keys(STATUS).forEach(function (k) {
      var c = n(function (i) { return i.status === k; });
      if (k !== 'none' || c || state.mapFilter === k) status[k] = STATUS[k] + ' · ' + c;
    });
    options($('mapDateSel'), dates, state.mapDate);
    options($('mapStatusSel'), status, state.mapFilter);
    if ($('dateFrom').value !== state.mapFrom) $('dateFrom').value = state.mapFrom;
    if ($('dateTo').value !== state.mapTo) $('dateTo').value = state.mapTo;
    // Con un filtro puesto se ve en el botón, para saber por qué hay estaciones atenuadas
    var on = [];
    if (state.mapFilter !== 'all') on.push(STATUS[state.mapFilter]);
    if (state.mapDate !== 'any') on.push(DATE_FILTERS[state.mapDate]);
    var dmy = function (s) { return s ? s.split('-').reverse().join('/') : '…'; };
    if (state.mapFrom || state.mapTo) on.push(dmy(state.mapFrom) + ' → ' + dmy(state.mapTo));
    $('btnSearch').textContent = '⌕ Buscar' + (on.length ? ' · ' + on.join(' · ') : '');
    $('btnSearch').classList.toggle('is-active', on.length > 0);
    $('btnNoFilters').classList.toggle('hidden', !on.length);
  }
  function filtrar(cambios) {
    Object.assign(state, cambios);
    var otraVista = state.view !== 'trabajo';
    state.view = 'trabajo'; save();
    if (otraVista) renderAll(); else renderMap();
  }
  $('mapDateSel').addEventListener('change', function (e) { filtrar({ mapDate: e.target.value }); });
  $('mapStatusSel').addEventListener('change', function (e) { filtrar({ mapFilter: e.target.value }); });
  $('dateFrom').addEventListener('change', function (e) { filtrar({ mapFrom: e.target.value }); });
  $('dateTo').addEventListener('change', function (e) { filtrar({ mapTo: e.target.value }); });
  $('btnNoFilters').addEventListener('click', function () { filtrar({ mapFilter: 'all', mapDate: 'any', mapFrom: '', mapTo: '' }); });
  $('mapSideSel').addEventListener('change', function (e) { state.mapSide = e.target.value; save(); renderMap(); });
  function markSelected() {
    var st = stationKey(currentName());
    each(document.querySelectorAll('#map [data-k], #mapLists [data-k]'), function (el) {
      var it = mapItems[+el.dataset.k];
      el.classList.toggle('sel', !!it && !!st && stationKey(it.estacion) === st);
    });
  }
  function renderMap() {
    var el = $('map'), lists = $('mapLists');
    $('tip').classList.add('hidden');
    mapItems = stations(state.floor).map(stationState);
    var groups = {}, others = [];
    mapItems.forEach(function (it, k) {
      it.k = k; it.p = parseStation(it.estacion);
      if (it.p) (groups[it.p.seg + it.p.side] = groups[it.p.seg + it.p.side] || []).push(it); else others.push(it);
    });
    renderFilters();
    var hasPlan = Object.keys(groups).length > 0;
    $('mapSideSel').classList.toggle('hidden', !hasPlan);
    el.style.height = '';

    var byStation = function (a, b) { return a.zona.localeCompare(b.zona) || a.estacion.localeCompare(b.estacion, undefined, { numeric: true }); };
    var unplaced = others;
    var chips = function (list) {
      return '<div class="chips">' + list.map(function (it) { return miniBtn(it, it.estacion); }).join('') + '</div>';
    };
    if (!hasPlan) {
      // Sin numeración A/B (Floor 1): se coloca por el nombre; lo que no se reconoce va debajo, por zona
      var regions = { west: [], center: [] }; unplaced = [];
      others.forEach(function (it) { var r = regionOf(it); if (r) regions[r].push(it); else unplaced.push(it); });
      drawFree(el, regions, byStation);
    }
    var html = '';
    if (unplaced.length) {
      var zones = groupByZone(unplaced.sort(byStation), 'Sin zona');
      html = '<h3>' + (hasPlan ? 'Fuera del plano' : 'Resto de la planta') + ' (' + unplaced.length + ')</h3>' +
        (hasPlan ? chips(unplaced) : '<div class="zones">' + Object.keys(zones).map(function (z) { return '<div><div class="free-t">' + esc(z) + ' (' + zones[z].length + ')</div>' + chips(zones[z]); }).join('</div>') + '</div></div>');
    }
    lists.innerHTML = html;
    if (hasPlan) drawFloor(el, groups);
    markSelected();
  }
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
    return '<button type="button" class="mini ' + mapStatus(it) + (mapMatch(it) ? '' : ' dim') + '" data-k="' + it.k + '">' + esc(text) + '</button>';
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
    var pane = $('workMain'), used = el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop;
    var W = el.clientWidth, free = window.innerWidth < 900 ? 560 : pane.clientHeight - used - 16;
    var H = Math.round(Math.max(460, Math.min(1000, free)));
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
      html += '<button type="button" class="stn ' + mapStatus(it) + (mapMatch(it) ? '' : ' dim') + '" data-k="' + it.k +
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
      var p = list.filter(function (i) { return i.status === 'pend'; }).length, no = list.filter(function (i) { return i.status === 'bad'; }).length;
      html += '<div class="map-half" style="left:' + x + 'px;top:' + (H / 2) + 'px"><b>' + letter + '</b>' + list.length + ' estaciones<br>' + p + ' pendientes · ' + no + ' con problemas</div>';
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

  // Vista previa al pasar el ratón; clic = cargar en la ficha
  function showTip(target) {
    var it = mapItems[+target.dataset.k]; if (!it) return;
    var tip = $('tip'), c = it.cur, qs = floorQuestions();
    tip.innerHTML = '<h4>' + esc(it.estacion) + '<span>' + esc(zoneLabel(it.zona)) + '</span></h4>' +
      (!c ? '<div class="muted">Sin datos: importa el Excel o revísala</div>' :
        '<div class="sn">' + esc(c.serial || 'sin serial') + (c.modelo ? ' · ' + esc(c.modelo) : '') + '</div>' +
        '<div class="pills">' + qs.map(function (q) {
          var v = c.answers[q.key];
          return '<span class="pill ' + (v === 'Si' ? 'ok' : v === 'No' ? 'bad' : 'none') + '">' + esc(q.short) + ' ' + (v === 'Si' ? 'Sí' : v || '—') + '</span>';
        }).join('') + '</div>' +
        '<div>' + esc(c.fecha || 'sin fecha') + (c.login ? ' · ' + esc(c.login) : '') + '</div>' +
        (c.mismatch ? '<div class="h-bad">S/N distinto al anterior</div>' : '') +
        (c.tickets.filter(Boolean).length ? '<div>Tickets: ' + esc(c.tickets.filter(Boolean).join(', ')) + '</div>' : '') +
        (c.comentario ? '<div class="muted">' + esc(c.comentario.length > 90 ? c.comentario.slice(0, 90) + '…' : c.comentario) + '</div>' : ''));
    tip.classList.remove('hidden');
    var r = target.getBoundingClientRect(), tw = tip.offsetWidth, th = tip.offsetHeight;
    var x = r.right + 10; if (x + tw > window.innerWidth - 8) x = r.left - tw - 10; if (x < 8) x = 8;
    var y = Math.min(Math.max(8, r.top + r.height / 2 - th / 2), window.innerHeight - th - 8);
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  ['map', 'mapLists'].forEach(function (id) {
    var el = $(id);
    el.addEventListener('mouseover', function (e) { var t = e.target.closest('[data-k]'); if (t) showTip(t); });
    el.addEventListener('mouseout', function (e) { if (e.target.closest('[data-k]')) $('tip').classList.add('hidden'); });
    el.addEventListener('focusin', function (e) { var t = e.target.closest('[data-k]'); if (t) showTip(t); });
    el.addEventListener('focusout', function () { $('tip').classList.add('hidden'); });
    el.addEventListener('click', function (e) { var t = e.target.closest('[data-k]'); if (t) selectStation(mapItems[+t.dataset.k].entry); });
  });
  var resizeT;
  window.addEventListener('resize', function () {
    clearTimeout(resizeT);
    resizeT = setTimeout(function () { if (state.view === 'trabajo') renderMap(); if (state.view === 'secuencia') showSequence(); if (state.view === 'codigos') showCodigos(); }, 120);
  });
  document.addEventListener('scroll', function () { $('tip').classList.add('hidden'); }, { passive: true, capture: true });

  // ---------- Estado global ----------
  var globalFilter = 'bad', globalFloor = '';
  function renderGlobal() {
    var all = [];
    var floors = FLOORS.map(function (f) { var l = stations(f).map(stationState); all = all.concat(l); return { floor: f, list: l }; });
    var count = function (list, k) { return list.filter(function (i) { return i.status === k; }).length; };
    var card = function (title, list, floor) {
      var keys = Object.keys(STATUS);
      return '<button type="button" class="g-card' + (floor === globalFloor ? ' is-active' : '') + '" data-floor="' + esc(floor) + '">' +
        '<span class="label">' + esc(title) + '</span><b>' + list.length + '</b> estaciones' +
        '<span class="bar">' + keys.map(function (k) { return '<i class="' + k + '-st" style="flex:' + count(list, k) + '"></i>'; }).join('') + '</span>' +
        '<span class="g-legend">' + keys.filter(function (k) { return count(list, k); }).map(function (k) {
          return '<span><i class="dot ' + k + '-st"></i>' + STATUS[k] + ' ' + count(list, k) + '</span>';
        }).join('') + '</span></button>';
    };
    var scope = globalFloor ? all.filter(function (i) { return i.floor === globalFloor; }) : all;
    var errors = {};
    scope.forEach(function (i) { i.problems.forEach(function (p) { errors[p] = (errors[p] || 0) + 1; }); });
    var errorList = Object.keys(errors).sort(function (a, b) { return errors[b] - errors[a]; });
    var rows = scope.filter(function (i) { return globalFilter === 'all' || i.status === globalFilter; });
    var filters = { bad: STATUS.bad, pend: STATUS.pend, ok: STATUS.ok, all: 'Todas' };

    $('globalBody').innerHTML =
      (Object.keys(state.sheets).length ? '' : '<p class="note">Todavía no has importado el Excel: solo se ve el mapa y lo revisado en la app.</p>') +
      '<div class="g-cards">' + card('Todo el edificio', all, '') + floors.map(function (f) { return card(f.floor, f.list, f.floor); }).join('') + '</div>' +
      '<div class="g-errors"><span class="label">Errores' + (globalFloor ? ' en ' + esc(globalFloor) : '') + '</span>' +
        (errorList.length ? errorList.map(function (p) { return '<span class="pill bad">' + esc(p) + ' · ' + errors[p] + '</span>'; }).join('') : '<span class="muted">Ninguno registrado</span>') + '</div>' +
      '<div class="chips g-filters">' + Object.keys(filters).map(function (k) {
        return '<button type="button" class="chip' + (k === globalFilter ? ' is-active' : '') + '" data-gf="' + k + '">' + filters[k] + ' · ' + (k === 'all' ? scope.length : count(scope, k)) + '</button>';
      }).join('') + '</div>' +
      '<div class="panel table-wrap"><table>' + (rows.length ?
        '<tr><th>Estado</th><th>Planta</th><th>Zona</th><th>Estación</th><th>Errores</th><th>Última revisión</th><th>Quién</th><th>S/N</th><th>Tickets</th><th>Comentarios</th></tr>' +
        rows.map(function (i) {
          var c = i.cur || { tickets: [] };
          return '<tr class="rec" data-go="' + esc(i.floor) + '" data-st="' + esc(i.estacion) + '"><td><i class="dot ' + i.status + '-st"></i></td><td>' + esc(i.floor) + '</td><td>' + esc(zoneLabel(i.zona)) +
            '</td><td><b>' + esc(i.estacion) + '</b></td><td class="h-bad">' + esc(i.problems.join(' · ')) + '</td><td>' + esc(c.fecha) + '</td><td>' + esc(c.login) +
            '</td><td class="sn">' + esc(c.serial) + '</td><td>' + esc(c.tickets.filter(Boolean).join(', ')) + '</td><td class="comment" title="' + esc(c.comentario) + '">' + esc(c.comentario) + '</td></tr>';
        }).join('') : '<tr><td class="empty-list">Ninguna estación en este estado.</td></tr>') + '</table></div>';
  }
  $('globalBody').addEventListener('click', function (e) {
    var card = e.target.closest('[data-floor]'), f = e.target.closest('[data-gf]'), row = e.target.closest('[data-go]');
    if (card) { globalFloor = card.dataset.floor; if (globalFloor) setFloor(globalFloor); renderAll(); }
    else if (f) { globalFilter = f.dataset.gf; renderGlobal(); }
    else if (row) selectStation(findStation(row.dataset.go, row.dataset.st));
  });

  // ---------- Buscar ----------
  // Vale B-3217, b3217, B 3217 o solo 3217 (salen la A y la B), y nombres (psafe3) en todas las plantas
  function searchKey(s) { return String(s || '').toUpperCase().replace(/[\s\-_]+/g, ''); }
  function searchStations(q) {
    var raw = searchKey(q); if (!raw) return [];
    var digits = /^\d+$/.test(raw), out = [];
    FLOORS.forEach(function (floor) {
      stations(floor).forEach(function (e) {
        var key = searchKey(e.estacion), num = key.replace(/^[AB](?=\d+$)/, ''), at = key.indexOf(raw);
        var rank = key === raw ? 0 : digits && num === raw ? 1 : at === 0 ? 2 : at > 0 ? 3 : -1;
        if (rank >= 0) out.push({ rank: rank, floor: floor, estacion: e.estacion, zona: e.zona, entry: e });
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
    $('searchInput').value = ''; renderSearch(); renderFilters(); $('searchInput').focus();
  }
  function closeSearch() { $('searchPop').classList.add('hidden'); $('btnSearch').setAttribute('aria-expanded', 'false'); }
  function renderSearch() {
    var q = $('searchInput').value;
    searchHits = searchStations(q); searchSel = Math.min(searchSel, Math.max(0, searchHits.length - 1));
    $('searchRes').innerHTML = !q.trim() ? '<p class="sub">Escribe la estación: B-3217, b3217 o solo 3217. Enter abre la primera.</p>'
      : !searchHits.length ? '<p class="sub">Ninguna estación coincide.</p>'
      : searchHits.map(function (h, i) {
        return '<button type="button" data-i="' + i + '" class="' + (i === searchSel ? 'sel' : '') + '"><b>' + esc(h.estacion) + '</b><span>' + esc(zoneLabel(h.zona)) + ' · ' + esc(h.floor) + '</span></button>';
      }).join('');
  }
  // La carga en la ficha y queda marcada en el mapa de su planta
  function goToStation(h) {
    closeSearch();
    state.mapFilter = 'all'; state.mapDate = 'any'; state.mapFrom = ''; state.mapTo = '';
    var p = parseStation(h.estacion);
    if (p && state.mapSide !== 'all' && state.mapSide !== p.side) state.mapSide = 'all';
    selectStation(h.entry);
    renderFilters();
    var el = document.querySelector('#map .sel, #mapLists .sel');
    if (el) el.scrollIntoView({ block: 'nearest' });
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

  // ---------- Menús («Otras herramientas» y la tuerca) ----------
  var MENUS = { btnTools: 'toolsMenu', btnGear: 'gearMenu' };
  function closeMenus(salvo) {
    Object.keys(MENUS).forEach(function (b) {
      if (b === salvo) return;
      $(MENUS[b]).classList.add('hidden'); $(b).setAttribute('aria-expanded', 'false');
    });
  }
  Object.keys(MENUS).forEach(function (b) {
    $(b).addEventListener('click', function () {
      closeMenus(b); closeSearch();
      var abierto = !$(MENUS[b]).classList.toggle('hidden');
      $(b).setAttribute('aria-expanded', String(abierto));
    });
    $(MENUS[b]).addEventListener('click', function (e) {
      var item = e.target.closest('.menu-item'); if (!item) return;
      closeMenus();
      if (item.dataset.view) { state.view = item.dataset.view; save(); renderAll(); }
    });
  });
  document.addEventListener('mousedown', function (e) { if (!e.target.closest('.menu')) closeMenus(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') { closeMenus(); closeSearch(); } });
  window.addEventListener('blur', function () { closeMenus(); }); // clic dentro de un iframe

  // ---------- Importar hoja ----------
  $('btnImport').addEventListener('click', function () {
    if (Object.keys(state.sheets).length && !confirm('Las pestañas que importes sustituyen a las ya cargadas. Tus revisiones no se tocan. ¿Seguir?')) return;
    $('fileSheet').click();
  });
  $('fileSheet').addEventListener('change', function (e) {
    var f = e.target.files[0]; if (!f) return;
    e.target.value = '';
    var finish = function (msg) { cache = {}; listSig = ''; restoreDraft(); renderAll(); toast(msg); };
    if (/\.xlsx$/i.test(f.name)) {
      f.arrayBuffer().then(readXlsx).then(function (sheets) {
        var done = [], skipped = [], plantas = [];
        sheets.forEach(function (s) {
          var floor = FLOORS.filter(function (fl) { return zoneKey(fl) === zoneKey(s.name); })[0];
          var err = floor ? importRows(s.rows, f.name, floor) : 'no es una planta';
          if (err) skipped.push(s.name); else { done.push(floor + ' (' + state.sheets[floor].rows.length + ')'); plantas.push(floor); }
        });
        cambiar(plantas.map(hojaOp));
        finish(done.length ? 'Cargadas: ' + done.join(', ') + (skipped.length ? ' · Sin usar: ' + skipped.join(', ') : '') : 'Ninguna pestaña coincide con las plantas');
      }).catch(function (x) { toast('No se pudo leer el Excel: ' + x.message); });
    } else {
      var r = new FileReader();
      r.onload = function () {
        var err = importRows(parseCSV(String(r.result)), f.name, state.floor);
        if (err) { toast('CSV no válido: ' + err); return; }
        cambiar([hojaOp(state.floor)]);
        finish(state.sheets[state.floor].rows.length + ' filas cargadas en ' + state.floor);
      };
      r.readAsText(f, 'utf-8');
    }
  });

  // ---------- Editor ----------
  function lines(v) { return v.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean); }
  $('btnEditor').addEventListener('click', function () {
    $('edLogins').value = logins().join('\n');
    $('edModels').value = state.lists.models.join('\n');
    var names = Object.keys(state.sheets);
    $('sheetInfo').textContent = names.length ? 'Hojas importadas: ' + names.map(function (n) { return n + ' (' + state.sheets[n].rows.length + ' filas, ' + state.sheets[n].file + ', ' + state.sheets[n].at + ')'; }).join(' · ') : 'No hay hojas importadas.';
    $('editor').showModal();
  });
  $('edCancel').addEventListener('click', function () { $('editor').close(); });
  $('edSave').addEventListener('click', function () {
    var fijos = state.fijos.map(function (l) { return l.toLowerCase(); }); // los fijos no se pueden quitar desde aquí
    state.lists.logins = lines($('edLogins').value).filter(function (l) { return fijos.indexOf(l.toLowerCase()) < 0; });
    state.lists.models = lines($('edModels').value);
    if (logins().indexOf(state.login) < 0) state.login = '';
    $('editor').close(); renderAll(); toast('Listas guardadas');
    cambiar([{ t: 'lists', lists: listasComunes() }]);
  });
  $('btnClearFloor').addEventListener('click', function () {
    var n = floorRecords().length;
    if (!n) { toast('No hay revisiones en ' + state.floor); return; }
    if (confirm('¿Borrar las ' + n + ' revisiones de ' + state.floor + ' PARA TODOS? Haz antes una copia de seguridad si las necesitas.')) {
      var borradas = floorRecords().map(function (r) { return { t: 'del', id: r.id }; });
      state.records = state.records.filter(function (r) { return r.floor !== state.floor; });
      editingId = null; renderAll(); toast('Revisiones borradas');
      cambiar(borradas);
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
        if (!confirm('¿Añadir al historial común lo que falte de esta copia (' + s.records.length + ' revisiones)? No borra ni cambia lo que ya hay, ni se envía al Excel.')) return;
        cambiar(subida(s));
        $('editor').close(); toast('Copia añadida al historial');
      } catch (x) { toast('Archivo no válido'); }
    };
    r.readAsText(f); e.target.value = '';
  });

  // ---------- Historial común (apps/api) ----------
  var flujo = null, enLinea = true, enviando = false, otraVez = false, sinSesion = false;

  function hojaOp(floor) { return { t: 'sheet', floor: floor, sheet: state.sheets[floor] }; }
  function listasComunes() { return { logins: state.lists.logins, models: state.lists.models }; }
  // Todo lo de un estado guardado (copia o datos previos del navegador): solo añade lo que falte
  function subida(s) {
    var ops = (s.records || []).map(function (r) { return { t: 'rec', rec: r, sinExcel: true }; });
    Object.keys(s.sheets || {}).forEach(function (f) { ops.push({ t: 'sheet', floor: f, sheet: s.sheets[f], soloSiFalta: true }); });
    return ops;
  }
  function cambiar(ops) {
    if (!ops.length) return;
    state.cola = state.cola.concat(ops); save(); renderEstado(); sincronizar();
  }
  // Lo del servidor manda; encima se repone lo que aún no se ha podido subir
  function aplicar(s) {
    flujo = s.flujo;
    if (!s.records) return false;
    state.rev = s.rev; state.records = s.records; state.sheets = s.sheets; state.fijos = s.fijos;
    state.lists.logins = s.lists.logins; state.lists.models = s.lists.models;
    state.cola.forEach(function (op) {
      if (op.t === 'del') state.records = state.records.filter(function (r) { return r.id !== op.id; });
      else if (op.t === 'rec' && !op.sinExcel) state.records = state.records.filter(function (r) { return r.id !== op.rec.id; }).concat(op.rec);
      else if (op.t === 'sheet' && !op.soloSiFalta) state.sheets[op.floor] = op.sheet;
      else if (op.t === 'lists') { state.lists.logins = op.lists.logins; state.lists.models = op.lists.models; }
    });
    cache = {}; listSig = '';
    if (editingId && !findRec(editingId)) editingId = null;
    return true;
  }
  async function sincronizar() {
    if (sinSesion) return;
    if (enviando) { otraVez = true; return; }
    enviando = true;
    try {
      // Primera vez en este navegador: lo que ya tuviera se sube al historial común
      if (state.rev == null) { state.cola = subida(state).concat(state.cola); state.rev = -1; }
      var n = state.cola.length, s;
      if (n) {
        s = await servidor.mandar(state.cola.slice(0, n));
        state.cola = state.cola.slice(n);
        if (s.rechazadas) toast(s.rechazadas + ' cambios no válidos: no se han guardado');
      } else s = await servidor.leer(state.rev);
      enLinea = true;
      if (aplicar(s)) renderAll();
      save();
    } catch (e) {
      if (e.status === 401) pedirClave();
      else { enLinea = false; if (e.status) toast('El servidor no ha guardado los cambios: ' + e.message); }
    }
    enviando = false;
    renderEstado();
    if (otraVez) { otraVez = false; sincronizar(); }
  }
  function renderEstado() {
    var b = $('btnExcel'), texto, titulo = '';
    if (!enLinea) { texto = '⚠ Sin conexión' + (state.cola.length ? ' · ' + state.cola.length + ' sin subir' : ''); titulo = 'Se guarda aquí y se sube al volver la conexión'; }
    else if (!flujo || !flujo.activo) { texto = 'Excel sin configurar'; titulo = 'El historial se guarda en el servidor; no se envía al Excel'; }
    else if (flujo.pendientes) { texto = '⤒ Excel: ' + flujo.pendientes + (flujo.pendientes === 1 ? ' pendiente' : ' pendientes'); titulo = flujo.error || 'Clic para reintentar'; }
    else { texto = '✓ Todo enviado'; titulo = 'Entregado al flujo. Si escribió en el Excel se ve en el historial de Power Automate'; }
    b.textContent = texto; b.title = titulo;
    b.classList.toggle('connected', !!(enLinea && flujo && flujo.activo && !flujo.pendientes));
    // Lo que requiere atención se avisa en la tuerca, que es donde está metido
    var aviso = !enLinea || !!(flujo && flujo.activo && flujo.pendientes);
    $('btnGear').classList.toggle('warn', aviso);
    $('btnGear').title = aviso ? 'Opciones · ' + texto : 'Opciones';
  }
  $('btnExcel').addEventListener('click', async function () {
    if (!enLinea || !flujo || !flujo.activo) { await sincronizar(); toast($('btnExcel').title || 'Sincronizado'); return; }
    try {
      aplicar(await servidor.reenviar()); renderAll();
      toast(flujo.pendientes ? 'Quedan ' + flujo.pendientes + ' sin enviar: ' + (flujo.error || 'reintentando') : 'Todo entregado al flujo');
    } catch (e) { if (e.status === 401) pedirClave(); else toast(motivo(e)); }
  });
  function motivo(e) { return (e && e.message) || String(e); }

  function pedirClave() {
    sinSesion = true;
    var d = $('entrarDlg');
    if (!d.open) { $('clave').value = ''; $('claveError').textContent = ''; d.showModal(); }
  }
  $('entrarDlg').addEventListener('cancel', function (e) { e.preventDefault(); });
  // Chrome cierra el diálogo con un segundo Escape aunque se cancele el primero
  $('entrarDlg').addEventListener('close', function () { if (sinSesion) this.showModal(); });
  $('entrarForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    try {
      await servidor.entrar($('clave').value);
      sinSesion = false; $('entrarDlg').close(); $('clave').value = '';
      await sincronizar();
    } catch (x) { $('claveError').textContent = motivo(x); }
  });
  $('btnSalir').addEventListener('click', async function () {
    await sincronizar();
    if (state.cola.length && !confirm('Hay ' + state.cola.length + ' cambios sin subir y se perderán. ¿Salir?')) return;
    try { await servidor.salir(); } catch (e) { toast('No se pudo salir: ' + motivo(e)); return; }
    // En este navegador no queda nada del historial
    var vacio = defaults();
    ['records', 'sheets', 'drafts', 'fijos', 'rev', 'cola', 'lists', 'login'].forEach(function (k) { state[k] = vacio[k]; });
    form = emptyForm(); editingId = null; cache = {}; listSig = ''; fillInputs(); save(); renderAll();
    pedirClave();
  });

  // Cambios de otras personas: cada 20 s con la pestaña a la vista y al volver a ella
  setInterval(function () { if (!document.hidden) sincronizar(); }, 20000);
  window.addEventListener('focus', sincronizar);

  load();
  if (state.rev != null) state.rev = -1; // al abrir se lee todo de nuevo
  restoreDraft();
  renderAll();
  sincronizar();
})();
