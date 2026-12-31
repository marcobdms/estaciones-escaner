// Códigos de base Honeywell 1911i: imprime BT_ADR+MAC+"." como Code 128 con FNC3 al final,
// la marca que el lector toma como "código de programación". Ver instrucciones del creador:
// no cambiar esta función ni la tabla P por una librería.
const P = "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112".split(" ");

function barras(texto) {
  const cw = [104, ...[...texto].map(c => c.charCodeAt(0) - 32), 96];
  cw.push(cw.reduce((s, v, i) => s + v * (i || 1), 0) % 103, 106);
  let x = 10, r = "";
  for (const v of cw) [...P[v]].forEach((w, i) => { if (i % 2 === 0) r += `<rect x="${x}" width="${w}" height="10"/>`; x += +w; });
  return `<svg viewBox="0 0 ${x + 10} 10" preserveAspectRatio="none" shape-rendering="crispEdges">${r}</svg>`;
}

const $ = id => document.getElementById(id);

// Zoom: cada barra ocupa un número entero de píxeles reales, para que no se deforme
const MODULOS = 275;           // BT_ADR + MAC + "." con sus márgenes
const MIN = 1, MAX = 8;
let px = Math.max(2, Math.round(3 * devicePixelRatio));
function zoom(paso = 0) {
  px = Math.min(MAX, Math.max(MIN, px + paso));
  const ancho = MODULOS * px / devicePixelRatio;
  const raiz = document.documentElement.style;
  raiz.setProperty("--ancho", ancho + "px");
  raiz.setProperty("--alto", Math.max(60, Math.round(ancho * 150 / 825)) + "px");
  $("nivel").textContent = Math.round(ancho / 825 * 100) + " %";
  $("menos").disabled = px === MIN; $("mas").disabled = px === MAX;
}
$("menos").onclick = () => zoom(-1);
$("mas").onclick = () => zoom(1);
addEventListener("resize", () => zoom());
zoom();

function pinta() {
  let h = "", malas = [];
  $("lista").value.split(/\r?\n/).forEach((l, i) => {
    if (!l.trim()) return;
    // la MAC son los 12 caracteres hexadecimales del final de la línea
    const m = l.trim().match(/^(.*?)[\s;,]*((?:[0-9a-f]{2}[:\-]?){5}[0-9a-f]{2})$/i);
    if (!m) { malas.push(i + 1); return; }
    const mac = m[2].replace(/[:\-]/g, "").toUpperCase();
    const est = m[1].replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
    h += `<div class="etq">${est ? `<b>${est}</b>` : ""}${barras("BT_ADR" + mac + ".")}<div>${mac}</div></div>`;
  });
  $("hoja").innerHTML = h;
  $("aviso").textContent = malas.length ? `Línea(s) sin una MAC válida: ${malas.join(", ")}` : "";
}
$("lista").addEventListener("input", pinta);
$("imp").onclick = () => window.print();
