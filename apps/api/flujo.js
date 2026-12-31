// Manda al flujo de Power Automate las revisiones pendientes; el flujo ejecuta flujo/escribir-revisiones.ts.
// La dirección del flujo es un secreto (quien la tenga puede escribir): solo vive en FLOW_URL.
// El flujo contesta «recibido», no «escrito»: lo que haga el script se ve en el historial de Power Automate.

const LOTE = 10; // el disparador no admite mensajes grandes
const PREGUNTAS = /^(etiquetado|anclada|brida|vsit|q\d{1,3})$/;

export function paraFlujo(r) {
  const comprobaciones = {};
  for (const k of Object.keys(r)) if (PREGUNTAS.test(k) && r[k]) comprobaciones[k] = r[k];
  return {
    id: r.id, planta: r.floor, estacion: r.estacion, fecha: r.fecha, modelo: r.modelo, serial: r.serial, login: r.login,
    comprobaciones, ticket1: r.ticket1, ticket2: r.ticket2, ticket3: r.ticket3, comentario: r.comentario
  };
}

export function crearFlujo(almacen, url) {
  let ocupado = false, error = '';

  async function enviar() {
    if (!url || ocupado) return;
    ocupado = true;
    try {
      let lote;
      while ((lote = almacen.pendientes().slice(0, LOTE).map((r) => ({ id: r.id, v: r.v, datos: paraFlujo(r) }))).length) {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ revisiones: lote.map((x) => x.datos) }),
          signal: AbortSignal.timeout(30000)
        });
        if (!res.ok) throw new Error('el flujo responde ' + res.status);
        error = '';
        almacen.enviadas(lote);
      }
    } catch (e) {
      // sin la dirección en el mensaje: se enseña en el navegador
      error = e.name === 'TimeoutError' ? 'el flujo no responde' : /^el flujo/.test(e.message) ? e.message : 'no se pudo llegar al flujo';
      console.warn('Envío al flujo:', error);
    } finally {
      ocupado = false;
    }
  }

  if (url) setInterval(enviar, 60000).unref();
  return {
    activo: !!url,
    enviar,
    estado: () => ({ activo: !!url, pendientes: url ? almacen.pendientes().length : 0, error })
  };
}
