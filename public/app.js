import { firebaseConfig } from './firebase-config.js';
import { webTools } from './web-tools.js';
import { appLink } from './apps.js';
import { putImage, getImage, dropImage, clearImages, toURL, shrink } from './images.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin espacio o bloqueado */ } },
};

// chats: { id: { title, updated, messages, pending? } }
// pending: { req, at, device } mientras el servidor prepara una respuesta.
let chats = store.get('kairoai.chats', {});
let currentId = store.get('kairoai.current', null);
// Cambios pendientes de subir a la cuenta: { id del chat o MEMORY: marca }
let dirty = store.get('kairoai.dirty', {});
const MEMORY = '$memory';
const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const titleOf = (list) => (list.find((m) => m.role === 'user')?.content || 'Foto').replace(/\s+/g, ' ').trim().slice(0, 60);

// Versión anterior: había un único chat.
const legacy = store.get('kairoai.chat', []);
if (legacy.length) {
  currentId = newId();
  chats[currentId] = { title: titleOf(legacy), updated: Date.now(), messages: legacy };
  dirty[currentId] = 1;
}
const device = store.get('kairoai.device', null) ?? newId();
store.set('kairoai.device', device);
const jobs = new Map();   // respuestas en marcha: id del chat -> { text, abort }
const unread = new Set(); // chats que han terminado sin estar a la vista
const working = () => jobs.has(currentId);
let memory = store.get('kairoai.memory', []);
let voiceOn = store.get('kairoai.voice', true);
let wakeOn = false;    // escuchando «Oye Kairo»
let handsFree = false; // tras hablar por el micro, vuelve a escuchar al responder
let cloud = null;      // conexión con la cuenta de Google, si está activada
let signedIn = false;
let accepted = false;  // ha aceptado las condiciones

function saveLocal() {
  store.set('kairoai.chats', chats);
  store.set('kairoai.current', currentId);
  store.set('kairoai.memory', memory);
  store.set('kairoai.dirty', dirty);
}

// Guarda en este dispositivo y, con sesión iniciada, también en la cuenta.
let saving = Promise.resolve();
const pending = () => Object.keys(dirty).length > 0;
function persist(...changed) {
  for (const key of changed) dirty[key] = (dirty[key] ?? 0) + 1;
  saveLocal();
  if (signedIn) saving = saving.then(flush);
}

async function flush() {
  if (!signedIn || !pending()) return;
  const sent = { ...dirty };
  const data = { chats: {} };
  for (const key of Object.keys(sent)) {
    if (key === MEMORY) data.memory = [...memory];
    else data.chats[key] = chats[key] ? { ...chats[key], messages: JSON.stringify(chats[key].messages) } : null;
  }
  try {
    if (new Blob([JSON.stringify(chats)]).size > 850_000 && Object.values(data.chats).some(Boolean)) {
      show('error', 'Tu cuenta está llena. Borra algún chat antiguo para seguir guardando.');
      return;
    }
    await cloud.save(data);
    for (const key of Object.keys(sent)) if (dirty[key] === sent[key]) delete dirty[key];
    saveLocal();
  } catch (e) {
    console.error(e);
    show('error', 'No he podido guardar en tu cuenta. Sigue guardado en este dispositivo y lo volveré a intentar.');
  }
}

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const idleText = () => (!Recognition ? 'Escríbeme abajo (este navegador no permite dictado)'
  : wakeOn ? 'Di «Oye Kairo» o toca el círculo' : 'Toca el círculo para hablar');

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
  return el;
}

/* ---------- Voz ---------- */
// Elige la voz española más natural que tenga el dispositivo.
function bestVoice(voices) {
  const score = (v) => {
    const id = `${v.name} ${v.voiceURI}`;
    return (/^es[-_]ES/i.test(v.lang) ? 4 : 0)
      + (/premium|natural|neural|online/i.test(id) ? 6 : 0)
      + (/enhanced|mejorada|siri|google/i.test(id) ? 4 : 0)
      + (/m[oó]nica|jorge|marisol|elvira|[aá]lvaro|paulina/i.test(id) ? 2 : 0)
      // Voces de broma o muy robóticas de Apple.
      - (/eddy|flo\b|grandma|grandpa|abuel|reed|rocko|sandy|shelley|eloquence|compact/i.test(id) ? 5 : 0);
  };
  return voices.filter((v) => /^es/i.test(v.lang)).sort((a, b) => score(b) - score(a))[0] ?? null;
}

// Quita lo que suena mal leído: emojis, símbolos y direcciones web.
const spoken = (text) => text
  .replace(/https?:\/\/\S+/g, 'el enlace')
  .replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}\u200D\uFE0F]/gu, '')
  .replace(/^\s*[-•#>]+\s*/gm, '')
  .replace(/[*_`~#]/g, '');

// Lee en voz alta frase a frase, mientras la respuesta se está escribiendo.
let speaker = null;
function startSpeaker() {
  stopSpeaker();
  let at = 0;
  let left = 0;
  let ended = false;
  let finish;
  const alive = []; // Chrome puede perder el evento "end" sin una referencia
  const finished = new Promise((r) => { finish = r; });
  const check = () => { if (ended && left <= 0) finish(); };
  const say = (raw) => {
    const text = spoken(raw);
    if (!voiceOn || !window.speechSynthesis || !/[\p{L}\p{N}]/u.test(text)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'es-ES';
    u.voice = bestVoice(speechSynthesis.getVoices());
    u.onend = u.onerror = () => { left--; check(); };
    alive.push(u);
    left++;
    stopWake();
    if (!rec) setState('speaking', 'Toca el círculo para interrumpir');
    speechSynthesis.speak(u);
  };
  const me = {
    finished,
    feed(full, end = false) {
      if (speaker !== me) return;
      for (;;) {
        const rest = full.slice(at);
        const code = rest.indexOf('```');
        if (code === 0) {
          const close = rest.indexOf('```', 3);
          if (close < 0 && !end) return;
          say('Te dejo el código en pantalla.');
          at = close < 0 ? full.length : at + close + 3;
          continue;
        }
        const text = code > 0 ? rest.slice(0, code) : rest;
        const cut = text.match(/^[\s\S]*?(?:[.!?…:](?=\s)|\n)/)?.[0] ?? (code > 0 || end ? text : '');
        if (!cut) break;
        say(cut);
        at += cut.length;
      }
      if (end) { ended = true; check(); }
    },
    stop() { ended = true; finish(); },
  };
  speaker = me;
  return me;
}
function stopSpeaker() {
  const old = speaker;
  speaker = null;
  window.speechSynthesis?.cancel();
  old?.stop();
}
function refresh() {
  $('send').disabled = working();
  $('chats').textContent = unread.size ? `Chats (${unread.size})` : 'Chats';
  if (rec || document.body.dataset.state === 'speaking' && speaker) return;
  if (working()) { stopWake(); setState('thinking', 'Pensando… Puedes salir, sigo yo'); return; }
  setState('idle', idleText());
  startWake();
}

/* «Oye Kairo»: escucha seguida mientras la app está abierta y en reposo. */
const WAKE = /(?:^|\s)(?:oye|hey|ey|eh|ei|hola|ok|okey)[\s,]+(?:kairo|cairo|kayro|kairos|cairos|kyro|kiro|jairo)(?=$|[\s,.!?¿¡])[\s,.!?]*/i;
let wake = null;
let afterWake = null; // qué hacer cuando el micrófono quede libre
let quickEnds = 0;
let screenLock = null;

function startWake() {
  if (!wakeOn || wake || rec || working() || speaker || document.hidden || document.body.dataset.login === 'out') return;
  const mine = wake = new Recognition();
  const began = Date.now();
  let timer;
  mine.lang = 'es-ES';
  mine.continuous = true;
  mine.interimResults = true;
  mine.onresult = (e) => {
    const heard = [...e.results].map((r) => r[0].transcript).join(' ').normalize('NFC');
    const hit = heard.match(WAKE);
    if (!hit || wake !== mine) return;
    const order = heard.slice(hit.index + hit[0].length).trim();
    setState('listening', order || 'Dime…');
    clearTimeout(timer);
    // Espera a que termine la frase.
    timer = setTimeout(() => stopWake(() => {
      handsFree = true;
      if (order) ask(order); else { beep([0]); listen(); }
    }), order ? 1300 : 700);
  };
  mine.onerror = (e) => {
    if (['not-allowed', 'service-not-allowed', 'audio-capture'].includes(e.error)) {
      setWake(false);
      show('error', 'Permite el micrófono en tu navegador para usar «Oye Kairo».');
    }
  };
  mine.onend = () => {
    clearTimeout(timer);
    wake = null;
    const next = afterWake;
    afterWake = null;
    if (next) return next();
    quickEnds = Date.now() - began < 1500 ? quickEnds + 1 : 0;
    if (quickEnds > 5) {
      quickEnds = 0;
      setWake(false);
      show('error', 'Tu móvil ha cortado la escucha de «Oye Kairo». Vuelve a activarla cuando quieras.');
      return;
    }
    setTimeout(refresh, 300);
  };
  try { mine.start(); } catch { wake = null; }
}
function stopWake(next = null) {
  if (!wake) return next?.();
  afterWake = next ?? (() => refresh());
  wake.abort();
}
async function setWake(on) {
  wakeOn = on;
  $('wake').setAttribute('aria-pressed', on);
  if (!on) stopWake();
  refresh();
  try {
    if (on) screenLock = await navigator.wakeLock?.request('screen');
    else { await screenLock?.release(); screenLock = null; }
  } catch { /* la pantalla se apagará como siempre */ }
}

let rec = null;
function listen() {
  if (!Recognition || rec || working()) return;
  stopSpeaker();
  if (wake) return stopWake(listen);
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
    if (problem === 'not-allowed') setState('idle', 'Permite el micrófono en tu navegador para hablar');
    else refresh();
  };
  setState('listening', 'Te escucho…');
  try { rec.start(); } catch { rec = null; handsFree = false; setState('idle', idleText()); }
}

$('orb').onclick = () => {
  if (rec) { handsFree = false; rec.abort(); return; }
  if (document.body.dataset.state === 'speaking') {
    handsFree = false;
    stopSpeaker();
    setState('idle', idleText());
    refresh();
    return;
  }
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
function beep(times = [0, 0.3, 0.6]) {
  try {
    const ctx = new AudioContext();
    for (const t of times) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = 880; g.gain.value = 0.15;
      o.connect(g).connect(ctx.destination);
      o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + 0.15);
    }
    setTimeout(() => ctx.close(), 1500);
  } catch { /* sin audio */ }
}

function safeLink(url) {
  try {
    const u = new URL(url);
    return ['https:', 'http:'].includes(u.protocol) ? u : null;
  } catch { return null; }
}

const tools = {
  ...webTools,
  set_timer({ seconds, label }) {
    const s = Number(seconds);
    if (!(s > 0 && s <= 86400)) return 'Duración no válida (máximo 24 horas).';
    const name = label || 'temporizador';
    setTimeout(() => {
      beep();
      show('note', `⏰ Se acabó el tiempo: ${name}`);
      if (!working() && !rec && document.body.dataset.state === 'idle') {
        const voice = startSpeaker();
        voice.feed(`Se acabó el tiempo: ${name}`, true);
        voice.finished.then(() => { if (speaker === voice) { speaker = null; refresh(); } });
      }
    }, s * 1000);
    show('note', `Temporizador en marcha: ${name}`);
    return 'Temporizador activado. Solo suena si la página sigue abierta.';
  },
  show_link({ url }) {
    return safeLink(url) ? 'Botón mostrado. El usuario debe tocarlo para abrirlo.' : 'Enlace no permitido.';
  },
  open_app(args) {
    const link = appLink(args, isIOS);
    if (!link) return 'No se puede abrir: falta algún dato o este dispositivo no lo permite.';
    if (link.auto && !document.hidden) setTimeout(() => { location.href = link.url; }, 300);
    return 'Botón mostrado y preparado. El usuario tiene que tocarlo si no se abre solo, y enviar o confirmar él.';
  },
  remember({ fact }) {
    if (!fact) return 'Nada que guardar.';
    if (memory.length >= 50) return 'Memoria llena: hay que borrar algún recuerdo antes.';
    memory.push(String(fact).slice(0, 300));
    persist(MEMORY);
    return 'Guardado.';
  },
  forget({ text }) {
    if (!text) return 'Falta el texto.';
    const before = memory.length;
    memory = memory.filter((m) => !m.toLowerCase().includes(String(text).toLowerCase()));
    persist(MEMORY);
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

// Para guardar: quita lo que solo hacía falta mientras se respondía.
function compact(list) {
  return list.map((m) => {
    if (m.role === 'tool') return { ...m, content: m.content.slice(0, 1500) };
    if (!m.tool_calls) return m;
    return { ...m, tool_calls: m.tool_calls.map(({ extra_content, ...c }) => c) };
  });
}

// Añade a los mensajes las fotos más recientes (las antiguas ya no se mandan).
async function withPhotos(list) {
  const recent = list.flatMap((m) => (m.role === 'user' ? m.images ?? [] : [])).slice(-4);
  return Promise.all(list.map(async ({ images, ...m }) => {
    if (m.role !== 'user' || !images) return m;
    const found = [];
    for (const id of images) {
      const image = recent.includes(id) && await getImage(id, signedIn && cloud).catch(() => null);
      if (image) found.push({ mime: image.mime, data: image.data });
    }
    const missing = images.length - found.length;
    return { ...m, content: m.content + (missing ? `\n[${missing} foto(s) anterior(es) que ya no ves]` : ''), ...(found.length ? { images: found } : {}) };
  }));
}

// Sube a la cuenta las imágenes que falten.
let unsynced = store.get('kairoai.images', []);
let warned = false;
async function syncImages() {
  if (!signedIn) return;
  for (const id of [...unsynced]) {
    try {
      const image = await getImage(id);
      if (image) await cloud.saveImage(id, image);
      unsynced = unsynced.filter((x) => x !== id);
      store.set('kairoai.images', unsynced);
    } catch (e) {
      console.error(e);
      if (!warned && e.code === 'permission-denied') {
        warned = true;
        show('error', 'Las imágenes se quedan solo en este dispositivo: falta actualizar las reglas de Firestore.');
      }
      return;
    }
  }
}
function needsSync(...ids) {
  unsynced.push(...ids);
  store.set('kairoai.images', unsynced);
  syncImages();
}

function showImage(id) {
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'msg picture';
  el.setAttribute('aria-label', 'Ampliar imagen');
  $('log').append(el);
  getImage(id, signedIn && cloud).catch(() => null).then((image) => {
    if (!image) { el.textContent = 'Imagen no disponible en este dispositivo'; el.disabled = true; return; }
    const img = new Image();
    const log = $('log');
    const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 120;
    img.alt = 'Imagen del chat';
    img.onload = () => { if (atEnd) log.scrollTop = log.scrollHeight; };
    img.src = toURL(image);
    el.append(img);
    el.onclick = () => { $('bigImage').src = img.src; $('imageBox').showModal(); };
  });
  return el;
}

const networkError = () => Object.assign(new Error('Sin conexión. Revisa tu internet.'), { network: true });

// Pide una respuesta y la va mostrando según llega.
async function stream(id, job, req, retry = true) {
  const access = cloud
    ? { authorization: `Bearer ${await cloud.token()}` }
    : { 'x-access-code': encodeURIComponent(store.get('kairoai.code', '')) };
  const messages = await withPhotos(trim(chats[id].messages));
  let r;
  try {
    r = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...access },
      body: JSON.stringify({
        chatId: id, req, memory, messages, accepted,
        now: new Date().toLocaleString('es-ES', { dateStyle: 'full', timeStyle: 'short' }),
      }),
      signal: job.abort.signal,
    });
  } catch { throw networkError(); }
  if (r.status === 401 && retry && !cloud) {
    const code = prompt('Código de acceso de KairoAI:');
    if (code) { store.set('kairoai.code', code.trim()); return stream(id, job, req, false); }
  }
  if (!r.ok) {
    const data = await r.json().catch(() => ({}));
    throw new Error(data.error || 'El servidor no responde. Inténtalo otra vez.');
  }
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    let part;
    try { part = await reader.read(); } catch { throw networkError(); }
    if (part.done) throw networkError();
    buffer += decoder.decode(part.value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      const event = JSON.parse(line);
      if (event.t === 'done') return event;
      if (event.t === 'status') { if (id === currentId) setState('thinking', event.d); continue; }
      if (event.t === 'unsaved') { needsSync(event.id); continue; }
      if (event.t === 'image') {
        await putImage(event.id, { mime: event.mime, data: event.data });
        job.pictures.push(event.id);
        if (id === currentId) job.shown.push(showImage(event.id));
        continue;
      }
      setLive(id, job, event.t === 'reset' ? '' : job.text + event.d);
    }
  }
}

// Texto a medio escribir.
function setLive(id, job, text) {
  job.text = text;
  if (id !== currentId) return;
  if (!text) {
    job.el?.remove();
    job.el = null;
    if (speaker === job.voice) { stopSpeaker(); job.voice = startSpeaker(); }
    setState('thinking', 'Trabajando en ello…');
    return;
  }
  const log = $('log');
  const atEnd = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  if (!job.el?.isConnected) job.el = show('bot', '');
  job.el.textContent = text;
  if (atEnd) log.scrollTop = log.scrollHeight;
  job.voice?.feed(text);
}

// Quita lo provisional: ahora se pinta el mensaje definitivo.
function clearLive(job) {
  job.el?.remove();
  job.shown.forEach((el) => el.remove());
  Object.assign(job, { el: null, text: '', pictures: [], shown: [] });
}

// La conexión se cortó (por ejemplo, al salir de la app): recoge lo que el
// servidor haya dejado en la cuenta.
async function recover(id, job, { req, at }) {
  clearLive(job);
  setLive(id, job, '');
  while (jobs.get(id) === job) {
    try {
      const reply = (await cloud.load())?.replies?.[id];
      if (reply?.req === req) return JSON.parse(reply.result);
    } catch (e) { console.error(e); }
    if (Date.now() - at > 70000) break;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error('Se cortó la conexión antes de terminar.');
}

function unresolved(list) {
  const done = new Set(list.filter((m) => m.role === 'tool').map((m) => m.tool_call_id));
  return (list.findLast((m) => m.role === 'assistant')?.tool_calls ?? []).filter((c) => !done.has(c.id));
}

function add(id, ...list) {
  chats[id].messages.push(...list);
  chats[id].updated = Date.now();
  if (id === currentId) list.forEach(paintMessage);
}

// Hace avanzar un chat hasta tener respuesta. Puede haber varios a la vez.
async function run(id, aloud = true) {
  if (jobs.has(id)) return;
  const job = { text: '', el: null, voice: null, abort: null, pictures: [], shown: [] };
  jobs.set(id, job);
  if (id === currentId) {
    $('log').querySelector('.retry')?.remove();
    if (aloud) job.voice = startSpeaker();
  }
  refresh();
  const alive = () => jobs.get(id) === job;
  let error = '';
  let text = '';
  try {
    for (let step = 0; step < 10; step++) {
      const list = chats[id].messages;
      const calls = unresolved(list);
      if (calls.length) {
        const results = await Promise.all(calls.map(runTool));
        if (!alive()) return;
        add(id, ...results);
        persist(id);
        continue;
      }
      if (list.at(-1).role === 'assistant') { text = list.at(-1).content; break; }

      let result;
      const waiting = chats[id].pending;
      if (waiting && signedIn) result = await recover(id, job, waiting);
      else {
        const pending = chats[id].pending = { req: newId(), at: Date.now(), device };
        persist(id);
        job.abort = new AbortController();
        try { result = await stream(id, job, pending.req); } catch (e) {
          if (!alive()) return;
          if (!e.network || !signedIn) throw e;
          result = await recover(id, job, pending);
        }
      }
      if (!alive()) return;
      delete chats[id].pending;
      if (result.error) throw new Error(result.error);
      clearLive(job);
      add(id, ...result.messages);
      persist(id);
    }
    if (!text) throw new Error('Me he liado con esa petición. Prueba a decirla de otra forma.');
    chats[id].messages = compact(chats[id].messages);
  } catch (e) {
    if (!alive()) return;
    console.error(e);
    error = e.message;
  }
  jobs.delete(id);
  clearLive(job);
  delete chats[id].pending;
  persist(id);

  if (id !== currentId || document.hidden) unread.add(id);
  if (id !== currentId) return refresh();
  if (error) {
    handsFree = false;
    if (speaker === job.voice) stopSpeaker();
    setState('idle', idleText());
    show('error', error);
    offerRetry();
    return refresh();
  }
  job.voice?.feed(text, true);
  refresh();
  if (!job.voice) return;
  await job.voice.finished;
  if (speaker !== job.voice) return;
  speaker = null;
  setState('idle', idleText());
  refresh();
  if (handsFree && !document.hidden) listen();
}

function ask(text) {
  const photos = attached.splice(0);
  paintAttached();
  if (working()) return;
  const id = currentId ??= newId();
  chats[id] ??= { title: titleOf([{ role: 'user', content: text }]), updated: Date.now(), messages: [] };
  delete chats[id].pending;
  const images = photos.map((image) => {
    const key = `i${newId()}`;
    putImage(key, image); // disponible en memoria al momento
    return key;
  });
  add(id, { role: 'user', content: text, ...(images.length ? { images } : {}) });
  if (images.length) needsSync(...images);
  run(id);
}

// Retoma lo que este dispositivo dejó a medias al cerrarse.
function resume() {
  for (const [id, c] of Object.entries(chats)) {
    if (c.pending?.device === device && !jobs.has(id)) run(id, false);
  }
}

function offerRetry() {
  const last = chats[currentId]?.messages.at(-1);
  const waiting = Date.now() - (chats[currentId]?.pending?.at ?? 0) < 70000;
  if (!last || working() || waiting || (last.role === 'assistant' && !last.tool_calls)) return;
  const b = document.createElement('button');
  b.className = 'retry';
  b.type = 'button';
  b.textContent = 'Reintentar';
  b.onclick = () => { unlockSpeech(); delete chats[currentId].pending; run(currentId); };
  $('log').append(b);
  $('log').scrollTop = $('log').scrollHeight;
}

/* ---------- Interfaz ---------- */
$('form').onsubmit = (e) => {
  e.preventDefault();
  const text = $('input').value.trim();
  if ((!text && !attached.length) || working()) return;
  handsFree = false;
  rec?.abort();
  stopSpeaker();
  unlockSpeech();
  $('input').value = '';
  $('input').style.height = '';
  ask(text);
};
$('input').onkeydown = (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('form').requestSubmit(); }
};
$('input').oninput = (e) => { e.target.style.height = ''; e.target.style.height = `${e.target.scrollHeight + 2}px`; };

/* Fotos adjuntas al mensaje que se está escribiendo */
const attached = [];
function paintAttached() {
  $('attached').replaceChildren(...attached.map((image, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', `Quitar foto ${i + 1}`);
    const img = new Image();
    img.src = toURL(image);
    img.alt = '';
    b.append(img, '×');
    b.onclick = () => { attached.splice(i, 1); paintAttached(); };
    return b;
  }));
}
$('photo').onclick = () => $('file').click();
$('file').onchange = async () => {
  const files = [...$('file').files];
  $('file').value = '';
  for (const file of files) {
    if (attached.length >= 3) { show('note', 'Máximo 3 fotos por mensaje.'); break; }
    try { attached.push(await shrink(file)); } catch (e) {
      console.error(e);
      show('error', `No he podido abrir ${file.name}.`);
    }
    paintAttached();
  }
};
$('imageBox').onclick = (e) => { if (e.target !== $('saveImage')) $('imageBox').close(); };
$('saveImage').onclick = async () => {
  const bytes = Uint8Array.from(atob($('bigImage').src.split(',')[1]), (c) => c.charCodeAt(0));
  const file = new File([bytes], 'kairoai.jpg', { type: 'image/jpeg' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch { /* cancelado */ }
    return;
  }
  const a = document.createElement('a');
  a.href = $('bigImage').src;
  a.download = file.name;
  a.click();
};

$('wake').hidden = !Recognition;
$('wake').onclick = () => { unlockSpeech(); setWake(!wakeOn); };

function paintVoice() { $('voice').setAttribute('aria-pressed', voiceOn); }
$('voice').onclick = () => {
  voiceOn = !voiceOn;
  store.set('kairoai.voice', voiceOn);
  if (!voiceOn && speaker) { stopSpeaker(); setState('idle', idleText()); refresh(); }
  paintVoice();
};

function paintMemory() {
  $('memoryList').replaceChildren(...memory.map((fact, i) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.textContent = 'Borrar';
    b.onclick = () => { memory.splice(i, 1); persist(MEMORY); paintMemory(); };
    li.append(fact, b);
    return li;
  }));
  if (!memory.length) $('memoryList').textContent = 'Todavía nada. Dime, por ejemplo: «recuerda que me gusta el baloncesto».';
}
$('memory').onclick = () => { paintMemory(); $('memoryBox').showModal(); };

function openChat(id) {
  handsFree = false;
  rec?.abort();
  stopSpeaker();
  setState('idle', idleText());
  currentId = id;
  unread.delete(id);
  saveLocal();
  paintChat();
  refresh();
}
$('reset').onclick = () => openChat(null);

function paintChats() {
  const list = Object.entries(chats).sort(([, a], [, b]) => b.updated - a.updated);
  $('chatList').replaceChildren(...list.map(([id, c]) => {
    const li = document.createElement('li');
    const open = document.createElement('button');
    open.className = 'open';
    if (id === currentId) open.setAttribute('aria-current', 'true');
    const date = document.createElement('small');
    date.textContent = (jobs.has(id) ? 'Pensando…' : unread.has(id) ? 'Respuesta nueva' : '') || new Date(c.updated).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    open.append(c.title, date);
    open.onclick = () => { $('chatsBox').close(); openChat(id); };
    const del = document.createElement('button');
    del.textContent = 'Borrar';
    del.setAttribute('aria-label', `Borrar ${c.title}`);
    del.onclick = () => {
      if (!confirm(`¿Borrar «${c.title}»? No se puede recuperar.`)) return;
      jobs.get(id)?.abort?.abort();
      jobs.delete(id);
      unread.delete(id);
      for (const image of chats[id].messages.flatMap((m) => m.images ?? [])) {
        dropImage(image);
        unsynced = unsynced.filter((x) => x !== image);
        if (signedIn) cloud.deleteImage(image).catch(console.error);
      }
      store.set('kairoai.images', unsynced);
      delete chats[id];
      persist(id);
      refresh();
      if (id === currentId) openChat(null);
      paintChats();
    };
    li.append(open, del);
    return li;
  }));
  if (!list.length) $('chatList').textContent = 'Todavía no hay chats guardados.';
}
$('chats').onclick = () => { paintChats(); $('chatsBox').showModal(); };

function showSources(list) {
  const el = show('note sources', 'Fuentes: ');
  for (const { url, title } of list) {
    const u = safeLink(url);
    if (!u) continue;
    const a = document.createElement('a');
    a.href = u.href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.title = title;
    a.textContent = u.hostname.replace(/^www\./, '');
    el.append(a, ' ');
  }
}

function paintMessage(m) {
  m.images?.forEach((id) => showImage(id).classList.toggle('mine', m.role === 'user'));
  if (m.role === 'tool') return;
  if (m.content) show(m.role === 'user' ? 'user' : 'bot', m.content);
  if (m.sources?.length) showSources(m.sources);
  for (const c of m.tool_calls ?? []) {
    if (!['show_link', 'open_app'].includes(c.function.name)) continue;
    let args = {};
    try { args = JSON.parse(c.function.arguments); } catch { /* enlace mal escrito */ }
    if (c.function.name === 'open_app') {
      const link = appLink(args, isIOS);
      if (link) show('link', link.label, link.url);
      continue;
    }
    const u = safeLink(args.url);
    if (u) show('link', `${args.title || 'Abrir'} (${u.hostname})`, u.href);
  }
}

function paintChat() {
  $('log').replaceChildren();
  const list = chats[currentId]?.messages ?? [];
  list.forEach(paintMessage);
  if (!list.length) show('bot', '¡Hola! ¿Qué tal? Cuéntame, ¿en qué te ayudo?');
  const job = jobs.get(currentId);
  if (job) job.shown = job.pictures.map(showImage);
  if (job?.text) setLive(currentId, job, job.text);
  offerRetry();
}

/* ---------- Cuenta de Google ---------- */
async function loadCloud() {
  await saving;
  const data = await cloud.load();
  if (!signedIn) return;
  const before = JSON.stringify(chats[currentId]?.messages);
  if (data) {
    // Manda lo que hay en la cuenta, salvo lo que aquí esté pendiente de subir.
    const merged = {};
    for (const [id, c] of Object.entries(data.chats ?? {})) {
      if (!(id in dirty) && !jobs.has(id)) merged[id] = { ...c, messages: JSON.parse(c.messages) };
    }
    for (const id of [...Object.keys(dirty), ...jobs.keys()]) if (chats[id]) merged[id] = chats[id];
    if (data.chat) { // formato antiguo: un solo chat
      const old = JSON.parse(data.chat);
      const same = Object.values(merged).some((c) => titleOf(c.messages) === titleOf(old) && c.messages.length >= old.length);
      if (old.length && !same) {
        const id = newId();
        merged[id] = { title: titleOf(old), updated: data.updated ?? Date.now(), messages: compact(old) };
        dirty[id] = 1;
      }
    }
    chats = merged;
    if (!(MEMORY in dirty)) memory = data.memory ?? [];
  } else { // primera vez: sube lo que hubiera en el dispositivo
    for (const key of [...Object.keys(chats), MEMORY]) dirty[key] ??= 1;
  }
  if (currentId && !chats[currentId]) currentId = null;
  persist();
  if (JSON.stringify(chats[currentId]?.messages) !== before) paintChat();
  resume();
  refresh();
  syncImages();
}

async function onUser(user) {
  if (!user) {
    if (!$('account').hidden) { // al cerrar sesión no se deja nada en el dispositivo
      signedIn = false;
      $('account').hidden = true;
      for (const job of jobs.values()) job.abort?.abort();
      jobs.clear();
      unread.clear();
      attached.length = 0;
      paintAttached();
      unsynced = [];
      store.set('kairoai.images', unsynced);
      clearImages();
      memory = [];
      chats = {};
      dirty = {};
      currentId = null;
      openChat(null);
    }
    document.body.dataset.login = 'out';
    return;
  }
  document.body.dataset.login = 'loading';
  $('loginError').textContent = '';
  $('accountEmail').textContent = user.email;
  $('account').hidden = false;
  try {
    const access = await myAccess();
    if (access.error) {
      await cloud.logout();
      $('loginError').textContent = access.error;
      return;
    }
    document.body.dataset.role = access.owner ? 'owner' : 'guest';
    $('limits').textContent = access.limits
      ? `Cada día tienes ${access.limits.chat} mensajes, ${access.limits.search} búsquedas y ${access.limits.image} imágenes.` : '';
    accepted = Boolean((await cloud.load())?.accepted);
    if (!accepted) {
      document.body.dataset.login = 'terms';
      if (!await askTerms()) return;
      await cloud.save({ chats: {}, accepted: new Date().toISOString() });
      accepted = true;
    }
    signedIn = true;
    await loadCloud();
  } catch (e) {
    console.error(e);
    signedIn = false; // sin leer la cuenta no se escribe, para no pisar nada
    show('error', 'No he podido leer tus chats guardados. Recarga la página para intentarlo otra vez.');
  }
  document.body.dataset.login = 'in';
}

async function myAccess() {
  const r = await fetch('/api/chat', { headers: { authorization: `Bearer ${await cloud.token()}` } });
  const data = await r.json().catch(() => ({}));
  if (r.ok) return data;
  if (r.status === 403) return { error: data.error };
  throw new Error(data.error || `error ${r.status}`);
}

// Espera a que acepte las condiciones o cancele.
function askTerms() {
  $('adult').checked = false;
  $('accept').disabled = true;
  $('adult').onchange = () => { $('accept').disabled = !$('adult').checked; };
  return new Promise((done) => {
    $('accept').onclick = () => done(true);
    $('decline').onclick = async () => { done(false); await cloud.logout(); };
  });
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
  if ((pending() || unsynced.length) && !confirm('Hay cambios sin guardar en tu cuenta y se perderán. ¿Salir igualmente?')) return;
  $('memoryBox').close();
  await cloud.logout();
};
$('removeAccount').onclick = async () => {
  if (!confirm('Se borrarán para siempre tu cuenta, tus chats, la memoria y las imágenes. Tendrás que confirmar con Google. ¿Seguir?')) return;
  const wasIn = signedIn;
  signedIn = false; // que nada se vuelva a guardar mientras se borra
  try {
    await cloud.removeAccount();
    $('memoryBox').close();
  } catch (e) {
    console.error(e);
    signedIn = wasIn;
    alert('No se ha podido borrar la cuenta. Inténtalo otra vez.');
  }
};
// Al volver a la app: el iPhone corta las conexiones en segundo plano, así que
// se dejan de esperar y se recoge la respuesta de la cuenta.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { hiddenAt = Date.now(); stopWake(); return; }
  if (wakeOn) setWake(true);
  if (!signedIn) return;
  if (hiddenAt && Date.now() - hiddenAt > 3000) for (const job of jobs.values()) job.abort?.abort();
  unread.delete(currentId);
  loadCloud().catch(console.error);
});

if (legacy.length) {
  saveLocal();
  localStorage.removeItem('kairoai.chat');
}
paintVoice();
setState('idle', idleText());
paintChat();
refresh();
if (firebaseConfig) startAccount();
