// Conversación con la API (apps/api). La sesión va en una cookie que el navegador gestiona solo.
async function pedir(ruta, cuerpo) {
  let res, datos;
  try {
    res = await fetch('/api/' + ruta, cuerpo === undefined ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(cuerpo), signal: AbortSignal.timeout(60000)
    });
    datos = await res.json();
  } catch (e) {
    throw Object.assign(new Error('no se puede llegar al servidor'), { status: 0 });
  }
  if (!res.ok) throw Object.assign(new Error(datos.error || 'error ' + res.status), { status: res.status });
  return datos;
}

export const entrar = (clave) => pedir('entrar', { clave });
export const salir = () => pedir('salir', {});
// Con rev, si nada ha cambiado solo vuelve { rev, flujo }
export const leer = (rev) => pedir('estado' + (rev == null ? '' : '?rev=' + rev));
export const mandar = (ops) => pedir('cambios', { ops });
export const reenviar = () => pedir('reenviar', {});
