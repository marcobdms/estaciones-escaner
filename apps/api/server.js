// Back mínimo: de momento solo responde a /api/health.
// Aquí irá la conexión con el Excel compartido cuando se decida cómo acceder a él.
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT) || 3001;
const HOST = process.env.HOST || '127.0.0.1'; // en el VPS se publica a través del proxy (nginx, Caddy…)

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && pathname === '/api/health') return json(res, 200, { ok: true });
  json(res, 404, { error: 'No existe' });
}).listen(PORT, HOST, () => console.log(`API en http://${HOST}:${PORT}`));
