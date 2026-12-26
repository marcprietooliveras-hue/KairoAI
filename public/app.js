import { firebaseConfig } from './firebase-config.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin espacio o bloqueado */ } },
};

let messages = store.get('kairoai.chat', []);
let memory = store.get('kairoai.memory', []);
let voiceOn = store.get('kairoai.voice', true);
let busy = false;
let handsFree = false; // tras hablar por el micro, vuelve a escuchar al responder
let cloud = null;      // conexión con la cuenta de Google, si está activada
let signedIn = false;
let session = 0;       // cambia al empezar otro chat, para descartar respuestas viejas

// Guarda en este dispositivo y, con sesión iniciada, también en la cuenta.
let saving = Promise.resolve();
let unsaved = false;
function persist() {
  store.set('kairoai.chat', messages);
  store.set('kairoai.memory', memory);
  if (!signedIn) return;
  unsaved = true;
  const data = { chat: JSON.stringify(messages), memory: [...memory], updated: Date.now() };
  saving = saving.then(() => cloud.save(data)).then(() => { unsaved = false; }, (e) => {
    console.error(e);
    show('error', 'No he podido guardar el chat en tu cuenta. Sigue guardado en este dispositivo.');
  });
}

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const IDLE = Recognition ? 'Toca el círculo para hablar' : 'Escríbeme abajo (este navegador no permite dictado)';

function setState(state, text) {
  document.body.dataset.state = state;
  $('status').textContent = text;
}

function show(kind, text, href) {
  const el = document.createElement(href ? 'a' : 'div');
  el.className = `msg ${kind}`;
  el.textContent = text;
  if (href) { el.href = href; el.target = '_blank'; el.rel = 'noopener noreferrer'; }
  $('log').append(el);
  $('log').scrollTop = $('log').scrollHeight;
}

/* ---------- Voz ---------- */
let currentUtterance; // referencia viva: Chrome puede perder el evento "end" sin ella
function speak(text) {
  return new Promise((done) => {
    if (!voiceOn || !window.speechSynthesis || !text) return done();
    speechSynthesis.cancel();
    const u = currentUtterance = new SpeechSynthesisUtterance(text.replace(/```[\s\S]*?```/g, ' (código en pantalla) '));
    u.lang = 'es-ES';
    const voices = speechSynthesis.getVoices().filter((v) => v.lang.startsWith('es'));
    u.voice = voices.find((v) => /jorge|álvaro|alvaro|pablo|diego/i.test(v.name)) || voices[0] || null;
    u.onend = u.onerror = () => done();
    setState('speaking', 'Toca el círculo para interrumpir');
    speechSynthesis.speak(u);
  });
}

let rec = null;
function listen() {
  if (!Recognition || rec || busy) return;
  handsFree = true;
  let heard = '';
  let problem = '';
  rec = new Recognition();
  rec.lang = 'es-ES';
  rec.interimResults = true;
  rec.onresult = (e) => {
    heard = [...e.results].map((r) => r[0].transcript).join('');
    $('status').textContent = heard;
  };
  rec.onerror = (e) => { problem = e.error; };
  rec.onend = () => {
    rec = null;
    if (heard.trim() && handsFree) return ask(heard.trim());
    handsFree = false;
    setState('idle', problem === 'not-allowed' ? 'Permite el micrófono en tu navegador para hablar' : IDLE);
  };
  setState('listening', 'Te escucho…');
  try { rec.start(); } catch { rec = null; handsFree = false; setState('idle', IDLE); }
}

$('orb').onclick = () => {
  if (rec) { handsFree = false; rec.abort(); return; }
  if (document.body.dataset.state === 'speaking') { handsFree = false; speechSynthesis.cancel(); return; }
  if (!Recognition) return $('input').focus();
  unlockSpeech();
  listen();
};

// iPhone solo deja hablar a la web si la primera vez es tras un toque.
let unlocked = false;
function unlockSpeech() {
  if (unlocked || !window.speechSynthesis) return;
  unlocked = true;
  speechSynthesis.speak(new SpeechSynthesisUtterance(''));
}

/* ---------- Herramientas ---------- */
async function getJSON(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`error ${r.status}`);
  return r.json();
}

function beep() {
  try {
    const ctx = new AudioContext();
    for (const t of [0, 0.3, 0.6]) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880; g.gain.value = 0.15;
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.15);
    }
    setTimeout(() => ctx.close(), 1500);
  } catch { /* sin audio */ }
}

const tools = {
  async get_weather({ city }) {
    const place = (await getJSON(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=es&name=${encodeURIComponent(city)}`)).results?.[0];
    if (!place) return 'Ciudad no encontrada.';
    const w = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,apparent_temperature,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=3&timezone=auto`);
    return { lugar: `${place.name}, ${place.country}`, nota: 'weather_code usa códigos WMO', actual: w.current, unidades: w.current_units, dias: w.daily };
  },
  set_timer({ seconds, label }) {
    const s = Number(seconds);
    if (!(s > 0 && s <= 86400)) return 'Duración no válida (máximo 24 horas).';
    const name = label || 'temporizador';
    setTimeout(() => {
      beep();
      show('note', `⏰ Se acabó el tiempo: ${name}`);
      if (!busy && !rec && document.body.dataset.state === 'idle') {
        speak(`Se acabó el tiempo: ${name}`).then(() => {
          if (!busy && !rec) setState('idle', IDLE);
        });
      }
    }, s * 1000);
    show('note', `Temporizador en marcha: ${name}`);
    return 'Temporizador activado. Solo suena si la página sigue abierta.';
  },
  show_link({ url, title }) {
    const u = new URL(url);
    if (!['https:', 'http:'].includes(u.protocol)) return 'Enlace no permitido.';
    show('link', `${title || 'Abrir'} (${u.hostname})`, u.href);
    return 'Botón mostrado. El usuario debe tocarlo para abrirlo.';
  },
  async search_wikipedia({ query }) {
    const d = await getJSON(`https://es.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrlimit=3&prop=extracts&exintro=1&explaintext=1&exlimit=3&gsrsearch=${encodeURIComponent(query)}`);
    const pages = Object.values(d.query?.pages ?? {}).map((p) => ({ titulo: p.title, texto: (p.extract ?? '').slice(0, 1500) }));
    return pages.length ? pages : 'Sin resultados.';
  },
  remember({ fact }) {
    if (!fact) return 'Nada que guardar.';
    if (memory.length >= 50) return 'Memoria llena: hay que borrar algún recuerdo antes.';
    memory.push(String(fact).slice(0, 300));
    persist();
    return 'Guardado.';
  },
  forget({ text }) {
    if (!text) return 'Falta el texto.';
    const before = memory.length;
    memory = memory.filter((m) => !m.toLowerCase().includes(String(text).toLowerCase()));
    persist();
    return `Recuerdos borrados: ${before - memory.length}.`;
  },
};

async function runTool(call) {
  let result;
  try {
    const name = call.function.name;
    if (!Object.hasOwn(tools, name)) throw new Error('herramienta desconocida');
    result = await tools[name](JSON.parse(call.function.arguments || '{}'));
  } catch (e) {
    result = `La herramienta ha fallado: ${e.message}`;
  }
  return { role: 'tool', tool_call_id: call.id, content: typeof result === 'string' ? result : JSON.stringify(result) };
}

/* ---------- Conversación ---------- */
// Recorta el historial empezando siempre en un mensaje del usuario.
function trim(list, max = 30, chars = 45000) {
  let start = 0;
  const size = (i) => JSON.stringify(list.slice(i)).length;
  while (list.length - start > max || size(start) > chars) {
    const next = list.findIndex((m, i) => i > start && m.role === 'user');
    if (next < 0) break;
    start = next;
  }
  return list.slice(start);
}

async function callAI(list, retry = true) {
  const access = cloud
    ? { authorization: `Bearer ${await cloud.token()}` }
    : { 'x-access-code': encodeURIComponent(store.get('kairoai.code', '')) };
  const r = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...access },
    body: JSON.stringify({ messages: list, memory, now: new Date().toLocaleString('es-ES', { dateStyle: 'full', timeStyle: 'short' }) }),
  });
  const data = await r.json().catch(() => ({}));
  if (r.status === 401 && retry && !cloud) {
    const code = prompt('Código de acceso de KairoAI:');
    if (code) { store.set('kairoai.code', code.trim()); return callAI(list, false); }
  }
  if (!r.ok) throw new Error(data.error || 'El servidor no responde. Inténtalo otra vez.');
  return data.message;
}

async function ask(text) {
  if (busy) return;
  busy = true;
  const mine = session;
  $('send').disabled = true;
  show('user', text);
  setState('thinking', 'Pensando…');
  // Se trabaja en una copia: si algo falla, el historial no queda a medias.
  const draft = trim([...messages, { role: 'user', content: text }]);
  let answer = '';
  try {
    for (let step = 0; step < 6; step++) {
      const reply = await callAI(draft);
      if (mine !== session) return;
      draft.push(reply);
      if (!reply.tool_calls?.length) { answer = reply.content; break; }
      setState('thinking', 'Trabajando en ello…');
      const results = await Promise.all(reply.tool_calls.map(runTool));
      if (mine !== session) return;
      draft.push(...results);
    }
    if (!answer) throw new Error('Me he liado con esa petición. Prueba a decirla de otra forma.');
    messages = draft;
    persist();
    show('bot', answer);
  } catch (e) {
    if (mine !== session) return;
    handsFree = false;
    show('error', e instanceof TypeError ? 'Sin conexión. Revisa tu internet.' : e.message);
  } finally {
    if (mine === session) { busy = false; $('send').disabled = false; }
  }
  await speak(answer);
  if (mine !== session || busy || rec) return;
  if (handsFree) listen(); else setState('idle', IDLE);
}

/* ---------- Interfaz ---------- */
$('form').onsubmit = (e) => {
  e.preventDefault();
  const text = $('input').value.trim();
  if (!text || busy) return;
  handsFree = false;
  rec?.abort();
  window.speechSynthesis?.cancel();
  unlockSpeech();
  $('input').value = '';
  $('input').style.height = '';
  ask(text);
};
$('input').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('form').requestSubmit(); }
};
$('input').oninput = (e) => { e.target.style.height = ''; e.target.style.height = `${e.target.scrollHeight + 2}px`; };

function paintVoice() { $('voice').setAttribute('aria-pressed', voiceOn); }
$('voice').onclick = () => {
  voiceOn = !voiceOn;
  store.set('kairoai.voice', voiceOn);
  if (!voiceOn) window.speechSynthesis?.cancel();
  paintVoice();
};

function paintMemory() {
  $('memoryList').replaceChildren(...memory.map((fact, i) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.textContent = 'Borrar';
    b.onclick = () => { memory.splice(i, 1); persist(); paintMemory(); };
    li.append(fact, b);
    return li;
  }));
  if (!memory.length) $('memoryList').textContent = 'Todavía nada. Dime, por ejemplo: «recuerda que me gusta el baloncesto».';
}
$('memory').onclick = () => { paintMemory(); $('memoryBox').showModal(); };

function stopAll() {
  session++;
  busy = false;
  handsFree = false;
  rec?.abort();
  window.speechSynthesis?.cancel();
  $('send').disabled = false;
  setState('idle', IDLE);
}

$('reset').onclick = () => {
  stopAll();
  messages = [];
  persist();
  paintChat();
};

function paintChat() {
  $('log').replaceChildren();
  for (const m of messages) if (m.role !== 'tool' && m.content) show(m.role === 'user' ? 'user' : 'bot', m.content);
  if (!messages.length) show('bot', 'A su servicio. ¿En qué puedo ayudarle hoy?');
}

/* ---------- Cuenta de Google ---------- */
async function loadCloud() {
  const mine = session;
  const data = await cloud.load();
  if (mine !== session || busy) return;
  if (!data) return persist(); // primera vez: sube lo que hubiera en el dispositivo
  if (data.chat === JSON.stringify(messages) && JSON.stringify(data.memory) === JSON.stringify(memory)) return;
  messages = JSON.parse(data.chat);
  memory = data.memory;
  store.set('kairoai.chat', messages);
  store.set('kairoai.memory', memory);
  paintChat();
}

async function onUser(user) {
  if (!user) {
    if (!$('account').hidden) { // al cerrar sesión no se deja nada en el dispositivo
      signedIn = false;
      $('account').hidden = true;
      stopAll();
      messages = [];
      memory = [];
      persist();
      paintChat();
    }
    document.body.dataset.login = 'out';
    return;
  }
  $('loginError').textContent = '';
  $('accountEmail').textContent = user.email;
  $('account').hidden = false;
  try {
    signedIn = true;
    await loadCloud();
  } catch (e) {
    console.error(e);
    signedIn = false; // sin leer la cuenta no se escribe, para no pisar nada
    show('error', 'No he podido leer tus chats guardados. Recarga la página para intentarlo otra vez.');
  }
  document.body.dataset.login = 'in';
}

async function startAccount() {
  document.body.dataset.login = 'loading';
  try {
    const { connect } = await import('./firebase.js');
    cloud = connect(firebaseConfig, onUser);
  } catch (e) {
    console.error(e);
    document.body.dataset.login = 'out';
    $('loginError').textContent = 'No se ha podido cargar el inicio de sesión. Recarga la página.';
  }
}

$('login').onclick = async () => {
  if (!cloud) return location.reload();
  $('loginError').textContent = '';
  try { await cloud.login(); } catch (e) {
    console.error(e);
    $('loginError').textContent = {
      'auth/popup-closed-by-user': 'Has cerrado la ventana antes de terminar.',
      'auth/cancelled-popup-request': '',
      'auth/popup-blocked': 'El navegador ha bloqueado la ventana. Permite las ventanas emergentes y prueba otra vez.',
      'auth/unauthorized-domain': 'Falta añadir esta web en Firebase: Authentication, Configuración, Dominios autorizados.',
    }[e.code] ?? `No se ha podido entrar (${e.code || e.message}).`;
  }
};
$('logout').onclick = async () => {
  await saving;
  if (unsaved && !confirm('Hay cambios sin guardar en tu cuenta y se perderán. ¿Salir igualmente?')) return;
  $('memoryBox').close();
  await cloud.logout();
};
// Al volver a la app, trae lo que se haya hablado en otro dispositivo.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && signedIn && !busy && !unsaved) loadCloud().catch(console.error);
});

paintVoice();
setState('idle', IDLE);
paintChat();
if (firebaseConfig) startAccount();
