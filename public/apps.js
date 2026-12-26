// Apps que KairoAI sabe abrir. La IA solo elige de esta lista: nunca escribe
// ella la dirección. "ios" abre la app y "web" sirve para el resto.
const e = encodeURIComponent;
const digits = (t) => t.replace(/[^\d+]/g, '');
const APPS = {
  whatsapp: ['WhatsApp', (q, to) => `whatsapp://send?text=${e(q)}${to ? `&phone=${e(digits(to))}` : ''}`, (q, to) => `https://wa.me/${digits(to).replace('+', '')}?text=${e(q)}`],
  telegram: ['Telegram', (q) => (q ? `tg://msg?text=${e(q)}` : 'tg://'), () => 'https://web.telegram.org/'],
  spotify: ['Spotify', (q) => (q ? `spotify:search:${e(q)}` : 'spotify:'), (q) => `https://open.spotify.com/${q ? `search/${e(q)}` : ''}`],
  apple_music: ['Música', () => 'music://', (q) => `https://music.apple.com/es/search?term=${e(q)}`],
  youtube: ['YouTube', (q) => (q ? `youtube://www.youtube.com/results?search_query=${e(q)}` : 'youtube://'), (q) => (q ? `https://www.youtube.com/results?search_query=${e(q)}` : 'https://www.youtube.com/')],
  maps: ['Mapas', (q) => `maps://?q=${e(q)}`, (q) => `https://www.google.com/maps/search/?api=1&query=${e(q)}`],
  directions: ['Cómo llegar', (q) => `maps://?daddr=${e(q)}`, (q) => `https://www.google.com/maps/dir/?api=1&destination=${e(q)}`],
  instagram: ['Instagram', () => 'instagram://app', () => 'https://www.instagram.com/'],
  tiktok: ['TikTok', () => 'snssdk1233://', (q) => (q ? `https://www.tiktok.com/search?q=${e(q)}` : 'https://www.tiktok.com/')],
  x: ['X', () => 'twitter://', (q) => (q ? `https://x.com/search?q=${e(q)}` : 'https://x.com/')],
  facebook: ['Facebook', () => 'fb://', () => 'https://www.facebook.com/'],
  netflix: ['Netflix', () => 'nflx://', (q) => (q ? `https://www.netflix.com/search?q=${e(q)}` : 'https://www.netflix.com/')],
  mail: ['Correo', (q, to) => `mailto:${e(to)}?body=${e(q)}`, (q, to) => `mailto:${e(to)}?body=${e(q)}`],
  messages: ['Mensajes', (q, to) => `sms:${digits(to)}&body=${e(q)}`, (q, to) => `sms:${digits(to)}?body=${e(q)}`],
  phone: ['Llamar', (q, to) => (digits(to || q) ? `tel:${digits(to || q)}` : null), (q, to) => (digits(to || q) ? `tel:${digits(to || q)}` : null)],
  calendar: ['Calendario', () => 'calshow://', () => 'https://calendar.google.com/'],
  shortcut: ['Atajo', (q) => (q ? `shortcuts://run-shortcut?name=${e(q)}` : 'shortcuts://'), () => null],
  google: ['Google', (q) => `https://www.google.com/search?q=${e(q)}`, (q) => `https://www.google.com/search?q=${e(q)}`],
};
export const appNames = Object.keys(APPS);

export function appLink({ app, text, to } = {}, ios = false) {
  if (!Object.hasOwn(APPS, app)) return null;
  const [name, phone, web] = APPS[app];
  const q = String(text ?? '').slice(0, 1000);
  const url = (ios ? phone : web)(q, String(to ?? '').slice(0, 100));
  if (!url) return null;
  const label = app === 'phone' ? `Llamar al ${digits(String(to || q))}`
    : app === 'shortcut' ? `Ejecutar atajo${q ? `: ${q}` : ''}`
      : app === 'directions' ? `Cómo llegar a ${q}` : `Abrir ${name}`;
  // Llamadas y atajos esperan siempre a que la persona toque el botón.
  return { url, label, auto: ios && !url.startsWith('http') && !['phone', 'shortcut'].includes(app) };
}
