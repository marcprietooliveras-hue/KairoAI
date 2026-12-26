// Fotos e imágenes: se reducen, se guardan en el dispositivo y en la cuenta.
const cache = new Map();
let opening;
function database() {
  opening ??= new Promise((ok, fail) => {
    const r = indexedDB.open('kairoai', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('images');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
  return opening;
}
async function run(mode, action) {
  try {
    const store = (await database()).transaction('images', mode).objectStore('images');
    return await new Promise((ok, fail) => {
      const r = action(store);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => fail(r.error);
    });
  } catch (e) { console.error(e); return undefined; } // sin almacén: queda en memoria
}

export async function putImage(id, image) {
  cache.set(id, image);
  await run('readwrite', (s) => s.put(image, id));
}
export async function getImage(id, cloud) {
  if (cache.has(id)) return cache.get(id);
  let image = await run('readonly', (s) => s.get(id));
  if (!image && cloud) {
    image = await cloud.loadImage(id);
    if (image) run('readwrite', (s) => s.put(image, id));
  }
  if (image) cache.set(id, image);
  return image ?? null;
}
export function dropImage(id) { cache.delete(id); return run('readwrite', (s) => s.delete(id)); }
export function clearImages() { cache.clear(); return run('readwrite', (s) => s.clear()); }
export const toURL = ({ mime, data }) => `data:${mime};base64,${data}`;

// Reduce la foto para que suba rápido y quepa en la cuenta.
export async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    let side = 1280;
    for (const quality of [0.82, 0.7, 0.6, 0.5]) {
      const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const data = canvas.toDataURL('image/jpeg', quality).split(',')[1];
      if (data.length < 800_000) return { mime: 'image/jpeg', data };
      side *= 0.8;
    }
    throw new Error('demasiado grande');
  } finally { URL.revokeObjectURL(url); }
}
