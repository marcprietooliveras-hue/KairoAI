// Topes diarios de los invitados. El contador está en Firestore y las reglas
// impiden bajarlo, así que no hace falta una clave de administrador.
const FIELDS = ['chat', 'image', 'search'];
const DEFAULTS = { chat: 50, image: 3, search: 10 };

export function limitOf(kind) {
  const n = Number.parseInt(process.env[`GUEST_DAILY_${kind.toUpperCase()}`] ?? '', 10);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULTS[kind];
}

// Gasta una unidad. Devuelve false si ya no quedan. Si no puede contar, falla:
// sin contador no hay servicio.
export async function spend({ projectId, uid, token }, kind) {
  const day = new Date().toISOString().slice(0, 10);
  const root = `projects/${projectId}/databases/(default)/documents`;
  const name = `${root}/usage/${uid}/days/${day}`;
  const api = 'https://firestore.googleapis.com/v1';
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${token}` };
  for (let attempt = 0; attempt < 4; attempt++) {
    const read = await fetch(`${api}/${name}`, { headers, signal: AbortSignal.timeout(6000) });
    if (!read.ok && read.status !== 404) throw new Error(`leer uso ${read.status}`);
    const current = read.ok ? await read.json() : null;
    const count = Object.fromEntries(FIELDS.map((f) => [f, Number(current?.fields?.[f]?.integerValue ?? 0)]));
    if (count[kind] >= limitOf(kind)) return false;
    count[kind]++;
    // Solo escribe si nadie lo ha cambiado entre medias.
    const write = await fetch(`${api}/${root}:commit`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ writes: [{
        update: { name, fields: Object.fromEntries(FIELDS.map((f) => [f, { integerValue: String(count[f]) }])) },
        currentDocument: current ? { updateTime: current.updateTime } : { exists: false },
      }] }),
      signal: AbortSignal.timeout(6000),
    });
    if (write.ok) return true;
    if (![400, 409, 412].includes(write.status)) throw new Error(`guardar uso ${write.status}`);
    await new Promise((r) => setTimeout(r, 50 + Math.random() * 150));
  }
  throw new Error('demasiadas peticiones a la vez');
}
