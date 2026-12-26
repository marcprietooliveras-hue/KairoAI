// Para los Atajos del iPhone: recibe una pregunta y devuelve texto para leer.
// Solo para el dueño, con la clave SHORTCUT_KEY.
import { createHash, timingSafeEqual } from 'node:crypto';
import { PERSONALITY, TOOLS, env, attempts, answer } from '../lib/engine.js';

const say = (text, status = 200) => new Response(text, {
  status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
});
const hash = (text) => createHash('sha256').update(text).digest();
const HERE = ['get_weather', 'search_wikipedia', 'web_search']; // las que no necesitan la app

export async function POST(request) {
  const key = env('SHORTCUT_KEY');
  if (key.length < 16) return say('Falta configurar SHORTCUT_KEY en Vercel, con 16 caracteres o más.', 503);
  if (!timingSafeEqual(hash(key), hash((request.headers.get('x-kairo-key') ?? '').trim()))) {
    return say('La clave del atajo no es correcta.', 401);
  }
  let q;
  try {
    const raw = await request.text();
    if (raw.length > 8000) return say('Eso es demasiado largo.', 413);
    q = JSON.parse(raw).q;
  } catch { /* se trata abajo */ }
  if (typeof q !== 'string' || !q.trim()) return say('No te he oído bien. Prueba otra vez.');

  const now = new Date().toLocaleString('es-ES', { dateStyle: 'full', timeStyle: 'short', timeZone: env('TIMEZONE') || 'Europe/Madrid' });
  const system = `${PERSONALITY}

Ahora hablas por voz a través de Siri: responde en una a tres frases, sin emojis, listas ni enlaces. No hay chat, así que no hagas preguntas de vuelta.
Aquí no puedes abrir apps, crear imágenes, poner temporizadores ni guardar recuerdos: si te lo piden, di que lo hagan desde la app de KairoAI.
Fecha y hora del usuario: ${now}`;
  try {
    const tools = TOOLS.filter((t) => HERE.includes(t.function.name));
    const added = await answer(attempts(true, tools), system, [{ role: 'user', content: q }], () => {}, null, true, 25_000);
    const text = added.at(-1).role === 'assistant' ? added.at(-1).content : '';
    return say(text || 'No he podido terminar la respuesta. Prueba otra vez.');
  } catch (e) {
    return say(e.message);
  }
}

export const maxDuration = 60;
