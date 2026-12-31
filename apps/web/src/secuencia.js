import { PASOS, LIMPIOS } from './secuencia-pasos.js';

(function () {
  'use strict';

  var KEY = 'scanner-sequence-v1';

  // La secuencia oficial sale de secuencia-pasos.js, así que los códigos están siempre puestos
  function template() {
    return PASOS.map(function (p) {
      var it = newItem(p.name, p.cmd, p.kind, '/codigos/' + p.img);
      if (p.fisico) it.fisico = true;
      return it;
    });
  }

  var uid = 0;
  function newItem(name, cmd, kind, img) {
    return { id: 'c' + Date.now().toString(36) + (uid++), name: name || 'Nuevo código', cmd: cmd || '', kind: kind || 'normal', img: img || '' };
  }

  var state = { items: [], windows: false, clean: true, zoom: 0, savedAt: 0, custom: false };
  var selectedId = null;
  var swapId = null;
  var swapMode = false;

  // ---------- Persistencia ----------
  function valid(s) { return s && Array.isArray(s.items); }
  // Sin cambios propios (custom) se usa siempre la oficial: en el navegador solo se guardan las preferencias
  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (valid(s)) state = Object.assign(state, s);
    } catch (e) {}
    if (!state.custom) state.items = template();
  }
  function save() {
    state.savedAt = Date.now();
    var out = state.custom ? state : Object.assign({}, state, { items: [] });
    try { localStorage.setItem(KEY, JSON.stringify(out)); }
    catch (e) { toast('No se pudo guardar (almacenamiento lleno). Exporta una copia.'); }
  }
  // Cambios en los pasos: a partir de aquí este navegador usa su propia versión
  function saveEdit() { state.custom = true; save(); }

  // ---------- Utilidades ----------
  var $ = function (id) { return document.getElementById(id); };
  function toast(msg) {
    var t = $('toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('show'); }, 2400);
  }
  function idx(id) { return state.items.findIndex(function (i) { return i.id === id; }); }
  function move(from, to) {
    if (to < 0 || to >= state.items.length || from === to) return;
    var it = state.items.splice(from, 1)[0];
    state.items.splice(to, 0, it);
  }
  var KINDS = ['normal', 'alarm'];

  // Reduce la imagen (máx. 1200 px de ancho) conservando nitidez (PNG)
  function fileToData(file, cb) {
    var r = new FileReader();
    r.onload = function () {
      var img = new Image();
      img.onload = function () {
        var w = img.width, h = img.height, max = 1200;
        if (w > max) { h = Math.round(h * max / w); w = max; }
        var c = document.createElement('canvas'); c.width = w; c.height = h;
        var ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        cb(c.toDataURL('image/png'));
      };
      img.src = r.result;
    };
    r.readAsDataURL(file);
  }
  function setImage(id, file) {
    fileToData(file, function (data) {
      var i = idx(id); if (i < 0) return;
      state.items[i].img = data; state.items[i].bars = undefined; delete state.items[i].fisico; saveEdit(); render(); analyzeItem(state.items[i]);
    });
  }

  // La imagen que se enseña: la redibujada si hay y están activados los códigos limpios
  function fuente(it) { return (state.clean && LIMPIOS[it.img]) || it.img; }

  // ---------- Render ----------
  function render() {
    var grid = $('grid');
    grid.innerHTML = '';
    var stepOf = {};
    playable().forEach(function (q, k) { stepOf[q.id] = k + 1; });
    state.items.forEach(function (it, n) {
      var card = document.createElement('div');
      var skipped = !stepOf[it.id];
      card.className = 'card' + (skipped ? ' skipped' : '') + (it.id === selectedId ? ' selected' : '') + (it.id === swapId ? ' swap-src' : '');
      card.dataset.id = it.id;
      card.draggable = false;

      var media = document.createElement('div');
      media.className = 'media';
      media.tabIndex = 0;
      media.innerHTML = it.img
        ? '<img alt="" src="' + fuente(it) + '">'
        : '<div class="empty"><b>Sin imagen</b>Clic aquí y pega (Ctrl+V)<br>o arrastra un archivo</div>';

      var tag = document.createElement('span'); tag.className = 'tag' + (skipped ? ' skip' : '');
      tag.textContent = skipped ? 'Alarma · se salta (Windows)' : 'Paso ' + stepOf[it.id];
      var handle = document.createElement('span'); handle.className = 'handle'; handle.textContent = '⠿'; handle.title = 'Arrastrar para ordenar';
      handle.draggable = true;

      var actions = document.createElement('div'); actions.className = 'actions';
      actions.appendChild(btn('↑', 'Subir', function () { move(n, n - 1); saveEdit(); render(); }));
      actions.appendChild(btn('↓', 'Bajar', function () { move(n, n + 1); saveEdit(); render(); }));
      actions.appendChild(btn('⇄', 'Intercambiar con otro', function () { startSwap(it.id); }, it.id === swapId));
      actions.appendChild(btn('⧉', 'Duplicar', function () {
        var c = JSON.parse(JSON.stringify(it)); c.id = newItem().id; state.items.splice(n + 1, 0, c); saveEdit(); render();
      }));
      actions.appendChild(btn('✕', 'Quitar', function () {
        if (confirm('¿Quitar "' + it.name + '"?')) { state.items.splice(n, 1); saveEdit(); render(); }
      }));

      media.appendChild(tag); media.appendChild(handle); media.appendChild(actions);
      if (it.bars || LIMPIOS[it.img]) { var cp = document.createElement('span'); cp.className = 'clean-pill'; cp.textContent = '✓ limpio'; cp.title = 'Se puede redibujar nítido'; media.appendChild(cp); }

      var info = document.createElement('div'); info.className = 'info';
      var row = document.createElement('div'); row.className = 'row';
      var name = document.createElement('input'); name.className = 'name'; name.value = it.name; name.setAttribute('aria-label', 'Nombre');
      name.addEventListener('input', function () { it.name = name.value; saveEdit(); });
      var dot = document.createElement('button'); dot.className = 'dot ' + (it.kind === 'normal' ? '' : it.kind);
      dot.title = (it.kind === 'alarm' ? 'Alarma: se salta con "Estación con Windows"' : 'Normal') + ' (clic para cambiar)';
      dot.addEventListener('click', function () { it.kind = KINDS[(KINDS.indexOf(it.kind) + 1) % KINDS.length]; saveEdit(); render(); });
      row.appendChild(name); row.appendChild(dot);
      var cmd = document.createElement('input'); cmd.className = 'cmd'; cmd.value = it.cmd; cmd.placeholder = 'COMANDO'; cmd.setAttribute('aria-label', 'Comando');
      cmd.addEventListener('input', function () { it.cmd = cmd.value; saveEdit(); });
      info.appendChild(row); info.appendChild(cmd);

      card.appendChild(media); card.appendChild(info);

      // Selección / intercambio / carga de imagen
      media.addEventListener('click', function (e) {
        if (e.target.closest('.actions') || e.target.closest('.handle')) return;
        if (swapMode && swapId && swapId !== it.id) { doSwap(swapId, it.id); return; }
        selectedId = it.id; markSelected();
      });
      media.addEventListener('dblclick', function (e) {
        if (e.target.closest('.actions') || e.target.closest('.handle')) return;
        $('filePick').dataset.id = it.id; $('filePick').click();
      });
      media.addEventListener('dragover', function (e) { e.preventDefault(); card.classList.add('over'); });
      media.addEventListener('dragleave', function () { card.classList.remove('over'); });
      media.addEventListener('drop', function (e) {
        e.preventDefault(); card.classList.remove('over');
        var f = e.dataTransfer.files && e.dataTransfer.files[0];
        if (f && f.type.indexOf('image') === 0) { setImage(it.id, f); return; }
        var from = e.dataTransfer.getData('text/x-card');
        if (from) { move(idx(from), idx(it.id)); saveEdit(); render(); }
      });
      handle.addEventListener('dragstart', function (e) {
        e.dataTransfer.setData('text/x-card', it.id); e.dataTransfer.effectAllowed = 'move';
        card.classList.add('dragging');
      });
      handle.addEventListener('dragend', function () { card.classList.remove('dragging'); });

      grid.appendChild(card);
    });

    var add = document.createElement('button'); add.className = 'add'; add.textContent = '+ Añadir código';
    add.addEventListener('click', function () {
      var it = newItem(); state.items.push(it); selectedId = it.id; saveEdit(); render();
    });
    grid.appendChild(add);

    $('count').textContent = playable().length + ' pasos en reproducción · ' + state.items.length + ' códigos · ' + (state.custom ? 'secuencia modificada en este navegador' : 'secuencia oficial');
    $('chipWin').setAttribute('aria-checked', String(!!state.windows));
    $('chipClean').setAttribute('aria-checked', String(!!state.clean));
    $('chipSwap').classList.toggle('is-active', swapMode);
  }
  function markSelected() {
    Array.prototype.forEach.call(document.querySelectorAll('.card'), function (c) {
      c.classList.toggle('selected', c.dataset.id === selectedId);
    });
  }
  function btn(txt, title, fn, on) {
    var b = document.createElement('button'); b.className = 'icon-btn sm' + (on ? ' on' : ''); b.textContent = txt; b.title = title;
    b.addEventListener('click', function (e) { e.stopPropagation(); fn(); });
    return b;
  }

  // ---------- Intercambio ----------
  function startSwap(id) {
    if (swapId === id) { swapId = null; swapMode = false; render(); return; }
    swapId = id; swapMode = true; render(); toast('Ahora pulsa la tarjeta con la que quieres intercambiar');
  }
  function doSwap(a, b) {
    var i = idx(a), j = idx(b);
    var t = state.items[i]; state.items[i] = state.items[j]; state.items[j] = t;
    swapId = null; swapMode = false; saveEdit(); render();
  }
  $('chipSwap').addEventListener('click', function () {
    swapMode = !swapMode; swapId = null; render();
    if (swapMode) toast('Pulsa ⇄ en una tarjeta y luego en la otra');
  });

  // ---------- Pegar / archivos ----------
  document.addEventListener('paste', function (e) {
    var tgt = e.target;
    if (tgt && tgt.tagName === 'INPUT') return;
    var items = (e.clipboardData && e.clipboardData.items) || [];
    for (var k = 0; k < items.length; k++) {
      if (items[k].type.indexOf('image') === 0) {
        if (!selectedId) { toast('Haz clic primero en la tarjeta donde va el código'); return; }
        setImage(selectedId, items[k].getAsFile());
        toast('Imagen añadida');
        e.preventDefault(); return;
      }
    }
  });
  $('filePick').addEventListener('change', function (e) {
    var f = e.target.files[0]; if (f) setImage(e.target.dataset.id, f); e.target.value = '';
  });

  // ---------- Opciones generales ----------
  $('chipClean').addEventListener('click', function () {
    state.clean = !state.clean; save(); render();
    toast(state.clean ? 'Reproducción con códigos limpios' : 'Reproducción con las imágenes originales');
  });
  $('chipWin').addEventListener('click', function () { state.windows = !state.windows; save(); render(); });

  $('btnReset').addEventListener('click', function () {
    if (confirm('Volver a la secuencia oficial descarta los cambios hechos en este navegador. ¿Continuar?')) {
      state = { items: template(), windows: false, clean: true, zoom: 0, savedAt: 0, custom: false }; selectedId = null; swapId = null; swapMode = false; save(); render(); analyzePending();
    }
  });
  $('btnExport').addEventListener('click', function () {
    save();
    var blob = new Blob(['window.SEQUENCE_DATA = ' + JSON.stringify(state) + ';\n'], { type: 'text/javascript' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'datos.js';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 500);
  });
  $('btnImport').addEventListener('click', function () { $('fileImport').click(); });
  $('fileImport').addEventListener('change', function (e) {
    var f = e.target.files[0]; if (!f) return;
    var r = new FileReader();
    r.onload = function () {
      try {
        var txt = String(r.result).trim().replace(/^window\.SEQUENCE_DATA\s*=\s*/, '').replace(/;\s*$/, '');
        var s = JSON.parse(txt);
        if (!s || !Array.isArray(s.items)) throw 0;
        state = Object.assign(state, s); saveEdit(); render(); analyzePending(); toast('Copia importada');
      } catch (x) { toast('Archivo no válido'); }
    };
    r.readAsText(f); e.target.value = '';
  });


  // ---------- Limpieza de códigos de barras (Code 128) ----------
  // Mide el ancho de cada barra y espacio del recorte y lo traduce a módulos enteros.
  // Solo se acepta si la estructura de Code 128 cuadra exactamente; si no (QR, fotos, ruido)
  // devuelve null y se usa la imagen original sin tocar.
  function measureBars(img) {
    var w = img.naturalWidth, h = img.naturalHeight;
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0);
    var d = x.getImageData(0, 0, w, h).data;
    function cov(px, py) { var o = (py * w + px) * 4; return 1 - (0.299 * d[o] + 0.587 * d[o + 1] + 0.114 * d[o + 2]) / 255; }
    // columna con la racha vertical oscura más larga = altura de las barras
    var best = 0, by0 = 0, by1 = 0;
    for (var px = 0; px < w; px++) {
      var run = 0, rs = 0;
      for (var py = 0; py <= h; py++) {
        var dark = py < h && cov(px, py) > 0.5;
        if (dark) { if (!run) rs = py; run++; }
        else if (run) { if (run > best) { best = run; by0 = rs; by1 = py - 1; } run = 0; }
      }
    }
    if (best < 15 || best < h * 0.25) return null;
    var ya = Math.round(by0 + best * 0.2), yb = Math.round(by1 - best * 0.2);
    if (yb <= ya) return null;
    var col = [];
    for (var cx = 0; cx < w; cx++) {
      var sum = 0; for (var cy = ya; cy <= yb; cy++) sum += cov(cx, cy);
      col.push(sum / (yb - ya + 1));
    }
    // fronteras con precisión de subpíxel
    // (cruce al 50 % interpolado entre píxeles vecinos; aguanta capturas suavizadas o reescaladas)
    var b = [];
    if (col[0] >= 0.5) b.push(0);
    for (var i = 0; i < w - 1; i++) {
      var a0 = col[i], a1 = col[i + 1];
      if ((a0 >= 0.5) !== (a1 >= 0.5)) b.push(i + 0.5 + (0.5 - a0) / (a1 - a0));
    }
    if (col[w - 1] >= 0.5) b.push(w);
    if (b.length < 14 || b.length % 2) return null; // inicio y fin de cada barra
    var widths = [];
    for (var k = 1; k < b.length; k++) widths.push(b[k] - b[k - 1]);
    if ((widths.length - 1) % 6) return null;
    var syms = (widths.length - 1) / 6;
    var T = 11 * syms + 2, mod = (b[b.length - 1] - b[0]) / T;
    if (mod < 0.5) return null;
    var q = widths.map(function (x_) { var m = x_ / mod; return { m: Math.round(m), e: Math.abs(m - Math.round(m)) }; });
    for (var z = 0; z < q.length; z++) if (q[z].m < 1 || q[z].m > 4 || q[z].e > 0.3) return null;
    var mods = q.map(function (o) { return o.m; });
    for (var g = 0; g < syms - 1; g++) {
      var t = 0; for (var e = 0; e < 6; e++) t += mods[g * 6 + e];
      if (t !== 11) return null;
    }
    var st = 0; for (var f = (syms - 1) * 6; f < mods.length; f++) st += mods[f];
    return st === 13 ? mods : null;
  }
  function analyzeItem(it, done) {
    if (!it.img) { it.bars = undefined; if (done) done(); return; }
    var im = new Image();
    im.onload = function () {
      var r = null; try { r = measureBars(im); } catch (e) {}
      it.bars = r; save(); render(); if (done) done();
    };
    im.onerror = function () { it.bars = null; if (done) done(); };
    im.src = it.img;
  }
  function analyzePending() {
    state.items.forEach(function (it) { if (it.img && it.bars === undefined) analyzeItem(it); });
  }
  // Dibuja las barras a un número entero de píxeles físicos por módulo, con zona de silencio de 10 módulos
  function drawBars(mods, f, dpr) {
    var T = 0; mods.forEach(function (m) { T += m; });
    var quiet = 10, W = (T + quiet * 2) * f, H = Math.max(Math.round(W * 0.28), 60);
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H); x.fillStyle = '#000';
    var pos = quiet;
    mods.forEach(function (m, n) { if (n % 2 === 0) x.fillRect(pos * f, 0, m * f, H); pos += m; });
    c.style.width = (W / dpr) + 'px'; c.style.height = (H / dpr) + 'px';
    return c;
  }

  // ---------- Reproductor ----------
  var seq = [], pos = 0, estacion = '', alTerminar = null;
  function playable() {
    // Se reproduce todo en el orden del editor; solo "Estación con Windows" quita los pasos de alarma
    return state.items.filter(function (i) {
      if (i.kind === 'alarm' && state.windows) return false;
      return true;
    });
  }
  function openPlayer() {
    seq = playable();
    if (!seq.length) { toast('No hay pasos que reproducir'); return; }
    pos = 0; $('player').classList.add('open'); showStep();
    try { if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(function () {}); } catch (e) {}
  }
  function closePlayer(completa) {
    $('player').classList.remove('open');
    try { if (document.fullscreenElement) document.exitFullscreen(); } catch (e) {}
    var fin = alTerminar; alTerminar = null; estacion = '';
    if (fin) fin(completa === true);
  }
  function showStep() {
    var it = seq[pos];
    $('pStep').textContent = (estacion ? estacion + ' · ' : '') + 'Paso ' + (pos + 1) + ' / ' + seq.length;
    $('pName').textContent = it.name + (it.cmd ? '  ·  ' + it.cmd : '');
    var st = $('pStage'); st.innerHTML = '';
    $('pAviso').hidden = !it.fisico;
    var cap = $('pCaption'); cap.textContent = it.name; cap.hidden = !state.clean;
    if (it.img && state.clean && it.bars) {
      var dpr0 = window.devicePixelRatio || 1, T0 = 20; it.bars.forEach(function (m) { T0 += m; });
      var pad0 = 2 * Math.min(window.innerWidth, window.innerHeight) * 0.06;
      var cap0 = Math.max(1, Math.floor(Math.min((st.clientWidth - pad0) * dpr0 / T0, (st.clientHeight - pad0) * dpr0 / (T0 * 0.28))));
      var auto0 = Math.max(1, Math.min(cap0, Math.round(TARGET_CSS_W * dpr0 / T0)));
      st.appendChild(drawBars(it.bars, Math.max(1, Math.min(cap0, auto0 + state.zoom)), dpr0));
    } else if (it.img) {
      var box = document.createElement('div'); box.className = 'quiet';
      var im = document.createElement('img'); im.alt = it.name;
      im.onload = function () { fit(im, st); };
      im.src = fuente(it); box.appendChild(im); st.appendChild(box);
    } else {
      var d = document.createElement('div'); d.className = 'noimg'; d.textContent = 'Este paso no tiene imagen'; st.appendChild(d);
    }
    var dots = $('pDots'); dots.innerHTML = '';
    seq.forEach(function (_, n) {
      var i = document.createElement('i'); i.className = n < pos ? 'done' : n === pos ? 'cur' : ''; dots.appendChild(i);
    });
  }
  function next() { if (pos < seq.length - 1) { pos++; showStep(); } else if (alTerminar) closePlayer(true); else toast('Fin de la secuencia · R para repetir'); }
  function prev() { if (pos > 0) { pos--; showStep(); } }
  // Granit 1911i: ángulo horizontal de 31,6°, así que a 15–20 cm ve ~8,5–11 cm de ancho.
  // El código debe caber entero en ese campo con su margen: objetivo ~8 cm (≈300 px CSS).
  var TARGET_CSS_W = 300;
  // Factor entero en píxeles físicos, el más cercano al objetivo sin salirse de la pantalla
  function fit(im, st) {
    var dpr = window.devicePixelRatio || 1;
    var nw = im.naturalWidth, nh = im.naturalHeight;
    var pad = 2 * Math.min(window.innerWidth, window.innerHeight) * 0.06;
    var maxW = (st.clientWidth - pad) * dpr, maxH = (st.clientHeight - pad) * dpr;
    var cap = Math.max(1, Math.floor(Math.min(maxW / nw, maxH / nh)));
    var auto = Math.max(1, Math.min(cap, Math.round(TARGET_CSS_W * dpr / nw)));
    var f = Math.max(1, Math.min(cap, auto + state.zoom));
    im.style.width = (nw * f / dpr) + 'px';
    im.style.height = (nh * f / dpr) + 'px';
  }
  function zoom(d) { state.zoom = Math.max(-20, Math.min(20, state.zoom + d)); save(); showStep(); }
  window.addEventListener('resize', function () { if ($('player').classList.contains('open')) showStep(); });

  $('btnPlay').addEventListener('click', openPlayer);
  $('pClose').addEventListener('click', function (e) { e.stopPropagation(); closePlayer(); });
  $('pPlus').addEventListener('click', function (e) { e.stopPropagation(); zoom(1); });
  $('pMinus').addEventListener('click', function (e) { e.stopPropagation(); zoom(-1); });
  $('player').addEventListener('click', next);

  document.addEventListener('keydown', function (e) {
    var playing = $('player').classList.contains('open');
    if (!playing) return;
    // Enter NO avanza a propósito: un escáner con auto-enter podría saltarse un paso
    if (e.key === ' ' || e.key === 'ArrowRight') { e.preventDefault(); next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); prev(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); zoom(1); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); zoom(-1); }
    else if (e.key === '+' || e.key === '=') zoom(1);
    else if (e.key === '-') zoom(-1);
    else if (e.key === 'r' || e.key === 'R') { pos = 0; showStep(); }
    else if (e.key === 'Escape') closePlayer();
  });
  // Evita que un Enter de un escáner pulse botones con foco
  $('player').addEventListener('keydown', function (e) { if (e.key === 'Enter') e.preventDefault(); }, true);

  // La ficha llama aquí para configurar el escáner de una estación
  window.Secuencia = {
    reproducir: function (st, fin) { estacion = st || ''; alTerminar = fin || null; openPlayer(); }
  };

  load();
  render();
  analyzePending();
})();
