// Servidor para probar en tu PC: npm run local
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { GET, POST } from '../api/chat.js';

const port = process.env.PORT || 3000;
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', json: 'application/json' };
createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/api/chat' && req.method === 'POST') {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const r = await POST(new Request('http://x/api/chat', {
      method: 'POST', headers: req.headers, body: Buffer.concat(chunks),
    }));
    res.writeHead(r.status, { 'content-type': r.headers.get('content-type') });
    res.on('error', () => {});
    for await (const chunk of r.body) { if (res.destroyed) break; res.write(chunk); }
    res.end();
    return;
  }
  if (path === '/api/chat') {
    const r = await GET(new Request('http://x/api/chat', { headers: req.headers }));
    return res.writeHead(r.status, { 'content-type': 'application/json' }).end(await r.text());
  }
  const file = path === '/' ? 'index.html' : path === '/privacidad' ? 'privacidad.html' : path.slice(1);
  if (!/^[\w-]+\.(html|js|css|png|json)$/.test(file)) return res.writeHead(404).end();
  try {
    const data = await readFile(new URL(`../public/${file}`, import.meta.url));
    res.writeHead(200, { 'content-type': `${types[file.split('.').pop()]}; charset=utf-8` }).end(data);
  } catch { res.writeHead(404).end(); }
}).listen(port, '127.0.0.1', () => console.log(`KairoAI en http://localhost:${port}`));
