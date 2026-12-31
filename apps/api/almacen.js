// El historial común, en un JSON dentro de DATA_DIR. Un solo proceso: se escribe a un temporal y se renombra.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PREGUNTAS = /^(etiquetado|anclada|brida|vsit|q\d{1,3})$/;
const TEXTOS = ['zona', 'lado', 'numero', 'serial', 'esperado', 'modelo', 'fecha', 'login', 'ticket1', 'ticket2', 'ticket3', 'comentario'];
const PROHIBIDAS = ['__proto__', 'constructor', 'prototype'];

const texto = (v, max = 1000) => (typeof v === 'string' ? v.slice(0, max) : '');
const planta = (v) => { const p = texto(v, 80); return p && !PROHIBIDAS.includes(p) ? p : ''; };
const lista = (v) => (Array.isArray(v) ? [...new Set(v.map((x) => texto(x, 80).trim()).filter(Boolean))].slice(0, 500) : []);

// Solo entran los campos conocidos de una revisión
function revision(r) {
  if (!r || typeof r !== 'object') return null;
  const out = { id: texto(r.id, 60), floor: planta(r.floor), estacion: texto(r.estacion, 60) };
  if (!out.id || !out.floor || !out.estacion) return null;
  for (const k of TEXTOS) out[k] = texto(r[k]);
  for (const k of Object.keys(r)) if (PREGUNTAS.test(k)) out[k] = texto(r[k], 20);
  out.coincide = typeof r.coincide === 'boolean' ? r.coincide : null;
  out.ts = Number.isFinite(r.ts) ? r.ts : Date.now();
  return out;
}

export function abrirAlmacen(dir) {
  mkdirSync(join(dir, 'copias'), { recursive: true });
  const archivo = join(dir, 'estado.json');
  const estado = { rev: 0, records: [], sheets: {}, lists: { logins: [], models: ['Antiguo', 'Nuevo'] } };
  // Si el archivo está roto no se arranca: mejor eso que pisarlo con uno vacío
  if (existsSync(archivo)) Object.assign(estado, JSON.parse(readFileSync(archivo, 'utf8')));

  function guardar() {
    const hoy = join(dir, 'copias', 'estado-' + new Date().toISOString().slice(0, 10) + '.json');
    if (existsSync(archivo) && !existsSync(hoy)) {
      copyFileSync(archivo, hoy);
      readdirSync(join(dir, 'copias')).sort().slice(0, -14).forEach((f) => unlinkSync(join(dir, 'copias', f)));
    }
    writeFileSync(archivo + '.tmp', JSON.stringify(estado), { mode: 0o600 });
    renameSync(archivo + '.tmp', archivo);
  }

  // Logins fijos: DATA_DIR/logins.json (["…"]). No van al repositorio ni al código del front
  function fijos() {
    try { return lista(JSON.parse(readFileSync(join(dir, 'logins.json'), 'utf8'))); } catch { return []; }
  }

  // Aplica los cambios de un navegador. conFlujo: las revisiones nuevas quedan pendientes de enviar al Excel
  function aplicar(ops, conFlujo) {
    let cambiado = false, rechazadas = 0;
    for (const op of ops) {
      if (op?.t === 'rec') {
        const r = revision(op.rec);
        if (!r) { rechazadas++; continue; }
        const i = estado.records.findIndex((x) => x.id === r.id);
        r.v = estado.rev + 1;
        // sinExcel: historial que se sube de golpe (copia restaurada o datos previos del navegador)
        if (conFlujo && !op.sinExcel) r.excel = 'pendiente';
        if (i < 0) estado.records.push(r);
        else if (!op.sinExcel) estado.records[i] = r;
        else continue;
      } else if (op?.t === 'del') {
        const antes = estado.records.length;
        estado.records = estado.records.filter((x) => x.id !== op.id);
        if (estado.records.length === antes) continue;
      } else if (op?.t === 'sheet') {
        const p = planta(op.floor), s = op.sheet;
        if (!p || !s || !Array.isArray(s.rows) || !Array.isArray(s.headers) || !Array.isArray(s.questions) || !s.map) { rechazadas++; continue; }
        if (op.soloSiFalta && estado.sheets[p]) continue;
        estado.sheets[p] = s;
      } else if (op?.t === 'lists') {
        estado.lists = { logins: lista(op.lists?.logins), models: lista(op.lists?.models) };
      } else { rechazadas++; continue; }
      cambiado = true;
    }
    if (cambiado) { estado.rev++; guardar(); }
    return { rechazadas };
  }

  // Marca como enviadas las que no hayan cambiado mientras se mandaban
  function enviadas(lote) {
    let n = 0;
    for (const { id, v } of lote) {
      const r = estado.records.find((x) => x.id === id);
      if (r && r.v === v) { r.excel = 'enviado'; n++; }
    }
    if (n) { estado.rev++; guardar(); }
  }

  return {
    estado, aplicar, enviadas, fijos,
    pendientes: () => estado.records.filter((r) => r.excel === 'pendiente').sort((a, b) => a.ts - b.ts)
  };
}
