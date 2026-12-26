// El Excel sincronizado con OneDrive: el navegador recuerda qué archivo es (File System Access, Chrome y Edge).
// La app no usa cookies ni habla con SharePoint: escribe en el archivo local y OneDrive lo sube.

const DB = 'estaciones-excel', STORE = 'archivo';

export const compatible = () => typeof window.showOpenFilePicker === 'function';

function store(mode, fn) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction(STORE, mode), req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => { open.result.close(); resolve(req.result); };
      tx.onerror = () => { open.result.close(); reject(tx.error); };
    };
  });
}
export const recordar = (handle) => store('readwrite', (s) => s.put(handle, 'excel'));
export const recordado = () => store('readonly', (s) => s.get('excel'));

export async function elegir() {
  const [handle] = await window.showOpenFilePicker({
    types: [{ description: 'Excel', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } }]
  });
  return handle;
}
export const conPermiso = async (handle) => (await handle.queryPermission({ mode: 'readwrite' })) === 'granted';
// Solo se puede pedir después de un clic
export const pedirPermiso = async (handle) => (await conPermiso(handle)) || (await handle.requestPermission({ mode: 'readwrite' })) === 'granted';

export async function escribir(handle, bytes) {
  const w = await handle.createWritable();
  try { await w.write(bytes); await w.close(); }
  catch (e) { try { await w.abort(); } catch (x) {} throw e; }
}
