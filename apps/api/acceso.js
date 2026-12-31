// Una contraseña común. La sesión es una cookie firmada: no se guarda nada por usuario.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const DIAS = 7;
const INTENTOS = 8, VENTANA = 15 * 60 * 1000;
const hash = (s) => createHash('sha256').update(String(s)).digest();

// Lee DATA_DIR/nombre o lo crea con un valor aleatorio
function secreto(dir, nombre, bytes) {
  const f = join(dir, nombre);
  if (!existsSync(f)) writeFileSync(f, randomBytes(bytes).toString('base64url') + '\n', { mode: 0o600 });
  return readFileSync(f, 'utf8').trim();
}

export function crearAcceso(dir, { clave, proxy }) {
  // Sin APP_PASSWORD se genera una: la app nunca queda abierta
  const buena = hash(clave || secreto(dir, 'password.txt', 12));
  const firma = secreto(dir, 'secreto-sesion.txt', 32);
  const fallos = new Map();

  // Cambiar la contraseña invalida las sesiones abiertas
  const firmar = (exp) => createHmac('sha256', firma).update(exp + '.' + buena.toString('hex')).digest('base64url');
  const ip = (req) => (proxy && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress;
  const cookie = (req, valor, segundos) => {
    const https = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
    return 'sesion=' + valor + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + segundos + (https ? '; Secure' : '');
  };

  return {
    dentro(req) {
      const m = /(?:^|;\s*)sesion=(\d+)\.([\w-]+)/.exec(req.headers.cookie || '');
      return !!m && +m[1] > Date.now() && timingSafeEqual(hash(m[2]), hash(firmar(m[1])));
    },
    // Devuelve { cookie } o { estado, error }
    entrar(req, intento) {
      const quien = ip(req), ahora = Date.now();
      let f = fallos.get(quien);
      if (!f || f.hasta < ahora) f = { n: 0, hasta: ahora + VENTANA };
      if (f.n >= INTENTOS) return { estado: 429, error: 'Demasiados intentos. Espera unos minutos' };
      if (!timingSafeEqual(hash(intento), buena)) {
        f.n++; fallos.set(quien, f);
        if (fallos.size > 5000) fallos.clear();
        return { estado: 401, error: 'Contraseña incorrecta' };
      }
      fallos.delete(quien);
      const exp = String(ahora + DIAS * 86400000);
      return { cookie: cookie(req, exp + '.' + firmar(exp), DIAS * 86400) };
    },
    salir: (req) => cookie(req, '', 0)
  };
}
