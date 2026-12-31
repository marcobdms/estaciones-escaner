// Historial común, acceso con contraseña y envío al flujo. En producción sirve además el front ya compilado.
import { createServer } from 'node:http';
import { createReadStream, mkdirSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { abrirAlmacen } from './almacen.js';
import { crearAcceso } from './acceso.js';
import { crearFlujo } from './flujo.js';

const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || '127.0.0.1'; // en el VPS se publica a través de un proxy con HTTPS (Caddy, nginx…)
const DATA = resolve(process.env.DATA_DIR || fileURLToPath(new URL('./data', import.meta.url)));
const WEB = fileURLToPath(new URL('../web/dist', import.meta.url));
const MAXIMO = 10 * 1024 * 1024;

mkdirSync(DATA, { recursive: true });
const almacen = abrirAlmacen(DATA);
const acceso = crearAcceso(DATA, { clave: process.env.APP_PASSWORD, proxy: process.env.TRUST_PROXY === '1' });
const flujo = crearFlujo(almacen, process.env.FLOW_URL);

const TIPOS = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.json': 'application/json' };

function json(res, status, body, headers) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

// Solo JSON: un formulario de otra web no puede mandarlo
function cuerpo(req) {
  return new Promise((ok, mal) => {
    if (!/^application\/json/i.test(req.headers['content-type'] || '')) return mal(Object.assign(new Error('Se espera JSON'), { status: 415 }));
    const trozos = [];
    let n = 0;
    req.on('data', (t) => {
      n += t.length;
      if (n <= MAXIMO) trozos.push(t);
    });
    req.on('end', () => {
      if (n > MAXIMO) return mal(Object.assign(new Error('Demasiado grande'), { status: 413 }));
      try { ok(JSON.parse(Buffer.concat(trozos).toString('utf8'))); }
      catch { mal(Object.assign(new Error('JSON no válido'), { status: 400 })); }
    });
    req.on('error', mal);
  });
}

// rev: la que ya tiene el navegador; si no ha cambiado no se manda todo otra vez
function estado(rev) {
  const e = almacen.estado, base = { rev: e.rev, flujo: flujo.estado() };
  return rev === e.rev ? base : { ...base, records: e.records, sheets: e.sheets, lists: e.lists, fijos: almacen.fijos() };
}

async function api(req, res, url) {
  const ruta = req.method + ' ' + url.pathname;
  if (ruta === 'GET /api/health') return json(res, 200, { ok: true });
  if (ruta === 'GET /api/sesion') return json(res, 200, { dentro: acceso.dentro(req) });
  if (ruta === 'POST /api/entrar') {
    const r = acceso.entrar(req, (await cuerpo(req))?.clave ?? '');
    return r.cookie ? json(res, 200, { dentro: true }, { 'set-cookie': r.cookie }) : json(res, r.estado, { error: r.error });
  }
  if (!acceso.dentro(req)) return json(res, 401, { error: 'Sin sesión' });

  if (ruta === 'POST /api/salir') { await cuerpo(req); return json(res, 200, { dentro: false }, { 'set-cookie': acceso.salir(req) }); }
  if (ruta === 'GET /api/estado') return json(res, 200, estado(url.searchParams.has('rev') ? Number(url.searchParams.get('rev')) : -1));
  if (ruta === 'POST /api/cambios') {
    const { ops } = (await cuerpo(req)) || {};
    if (!Array.isArray(ops)) return json(res, 400, { error: 'Faltan los cambios' });
    const { rechazadas } = almacen.aplicar(ops, flujo.activo);
    // se espera un momento al flujo para que la respuesta ya diga si ha salido
    await Promise.race([flujo.enviar(), new Promise((ok) => setTimeout(ok, 3000).unref())]);
    return json(res, 200, { ...estado(-1), rechazadas });
  }
  if (ruta === 'POST /api/reenviar') { await cuerpo(req); await flujo.enviar(); return json(res, 200, estado(-1)); }
  json(res, 404, { error: 'No existe' });
}

// El front compilado (npm run build). En desarrollo lo sirve Vite
function web(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'No permitido' });
  let archivo;
  try { archivo = join(WEB, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)); }
  catch { return json(res, 400, { error: 'Dirección no válida' }); }
  if (!archivo.startsWith(WEB + sep) || !statSync(archivo, { throwIfNoEntry: false })?.isFile()) return json(res, 404, { error: 'No existe' });
  res.writeHead(200, {
    'content-type': TIPOS[extname(archivo)] || 'application/octet-stream',
    'cache-control': url.pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(archivo).pipe(res);
}

createServer(async (req, res) => {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('x-frame-options', 'SAMEORIGIN'); // la secuencia va en un iframe propio
  res.setHeader('referrer-policy', 'no-referrer');
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else web(req, res, url);
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) json(res, e.status || 500, { error: e.status ? e.message : 'Error del servidor' });
  }
}).listen(PORT, HOST, () => {
  console.log(`API en http://${HOST}:${PORT}`);
  if (!process.env.APP_PASSWORD) console.log('Contraseña de acceso en ' + join(DATA, 'password.txt'));
  if (!flujo.activo) console.log('Sin FLOW_URL: las revisiones no se envían al Excel');
  flujo.enviar();
});
