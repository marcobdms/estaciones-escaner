// Secuencia oficial de configuración del escáner. Es la única fuente: para cambiar el orden o un código,
// se edita esta lista (y su imagen en public/codigos) y le llega a todo el mundo.
//   tipo    normal | alarm (los de alarma se saltan con «Estación con Windows»)
//   fisico  el código se lee de la base real; la imagen solo enseña dónde está
// Versiones redibujadas de códigos 2D (misma rejilla que la foto, comprobada con su corrección de errores).
// Se usan con «Códigos limpios»; los de barras se limpian solos al vuelo (measureBars)
export const LIMPIOS = {
  '/codigos/01-qr-inicial.png': '/codigos/01-qr-inicial.svg'
};

export const PASOS = [
  { name: 'Borrado nueva', cmd: '', kind: 'normal', img: '12-borrado-nueva.png' },
  { name: 'Borrado 1911', cmd: '', kind: 'normal', img: '13-borrado-1911.png' },
  { name: 'QR inicial · Lead/Pack Non Sort / Prob. Solve', cmd: '', kind: 'normal', img: '01-qr-inicial.png' },
  { name: 'Código de la base', cmd: '', kind: 'normal', img: '02-base.png', fisico: true },
  { name: 'Duración de la alarma', cmd: 'BT_ORD.', kind: 'alarm', img: '03-alarma-duracion.png' },
  { name: 'Número 2', cmd: 'K2K', kind: 'alarm', img: '04-numero-2.png' },
  { name: 'Número 5', cmd: 'K5K', kind: 'alarm', img: '05-numero-5.png' },
  { name: 'Número 0', cmd: 'K0K', kind: 'alarm', img: '06-numero-0.png' },
  { name: 'Número 0', cmd: 'K0K', kind: 'alarm', img: '06-numero-0.png' },
  { name: 'Guardar', cmd: 'MNUSAV.', kind: 'alarm', img: '07-guardar.png' },
  { name: 'Tipo de alarma', cmd: 'BT_ORW.', kind: 'alarm', img: '08-alarma-tipo.png' },
  { name: 'Tono 2', cmd: 'K2K', kind: 'alarm', img: '04-numero-2.png' },
  { name: 'Guardar', cmd: 'MNUSAV.', kind: 'alarm', img: '07-guardar.png' },
  { name: 'Bajo alcance', cmd: 'BT_TXP1.', kind: 'normal', img: '09-bajo-alcance.png' },
  { name: 'Base solo carga', cmd: 'BASLNK0.', kind: 'normal', img: '10-solo-carga.png' },
  { name: 'Bloquear vínculo', cmd: 'BASCON0,DNG1.', kind: 'normal', img: '11-bloquear-vinculo.png' },
  { name: 'Reescanear código de la base', cmd: '', kind: 'normal', img: '02-base.png', fisico: true }
];
