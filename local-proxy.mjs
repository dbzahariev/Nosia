import http from 'node:http';
import { readIncoming, createLocalGate, positive } from './proxy-security.mjs';

const HOST = '127.0.0.1';
const PORT = 4201;
const UPSTREAM = 'https://nosia.dbzahariev.workers.dev';
const SECRET = process.env.NOSIA_DEV_GENERATION_SECRET;
const ADMIN_SECRET = process.env.NOSIA_ADMIN_SECRET;
const DICTIONARY_SECRET = process.env.NOSIA_DICTIONARY_ADMIN_SECRET;
const MAX_BODY_BYTES = positive(process.env.MAX_REQUEST_BYTES, 24 * 1024 * 1024);
const UPLOAD_TIMEOUT_MS = positive(process.env.UPLOAD_TIMEOUT_MS, 20000);
const gate = createLocalGate(process.env);
const ALLOWED_ORIGINS = new Set(['http://localhost:4200', 'http://127.0.0.1:4200']);

const server = http.createServer({ connectionsCheckingInterval: 1000 }, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const tooMany = seconds => { res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': String(seconds) }); res.end(JSON.stringify({error:'Too many requests'})); };
  // Anonymous counters never gate validated local administration or generation.
  let slot;
  try {

    if (req.url === '/health' && req.method === 'GET') {
      const blocked = gate.enter(); if (blocked) { tooMany(blocked); return; }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: 'NOSIA local proxy' }));
      return;
    }

    if (!['127.0.0.1:4201', 'localhost:4201', '127.0.0.1:4200', 'localhost:4200'].includes(req.headers.host)) {
      const retry = gate.failed(); if (retry) { tooMany(retry); return; }
      res.writeHead(403); res.end('Host not allowed'); return;
    }

    const suggestions = req.url === '/api/nosia/admin/dictionary/suggestions';
    const dictionary = suggestions || ['/api/nosia/admin/dictionary','/api/nosia/admin/dictionary/read','/api/nosia/admin/dictionary/preview','/api/nosia/admin/dictionary/publish'].includes(req.url);
    const admin = req.url === '/api/nosia/admin/limits' || dictionary;
    if (!admin && req.url !== '/api/nosia/generate') {
      const blocked = gate.enter(); if (blocked) { tooMany(blocked); return; }
      res.writeHead(404);
      res.end('Not found');
      return;
    }

    const methods = dictionary ? (suggestions || req.url.endsWith('/publish') ? ['POST'] : req.url.endsWith('/read') || req.url.endsWith('/preview') ? ['GET'] : ['GET','PUT']) : admin ? ['GET','PUT'] : ['POST'];
    if (!methods.includes(req.method) || req.headers['x-nosia-local'] !== '1') {
      const retry = gate.failed(); if (retry) { tooMany(retry); return; }
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    const origin = req.headers.origin;
    if (origin && !ALLOWED_ORIGINS.has(origin)) {
      const retry = gate.failed(); if (retry) { tooMany(retry); return; }
      res.writeHead(403);
      res.end('Origin not allowed');
      return;
    }

    if (dictionary) {
      if (!DICTIONARY_SECRET) { res.writeHead(503, {'Content-Type':'application/json'}); res.end(JSON.stringify({error:'Административният ключ за речника не е настроен в локалното прокси.'})); return; }
      try {
        slot = gate.acquire('admin');
        if (slot.retry) { tooMany(slot.retry); return; }
        if (suggestions && !/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
          res.writeHead(400,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'Нужни са JSON данни.'}));return;
        }
        const body = ['PUT','POST'].includes(req.method) ? await readIncoming(req,suggestions?4096:262144,UPLOAD_TIMEOUT_MS) : undefined;
        const upstream = await fetch(UPSTREAM + req.url, { method:req.method, headers:{Authorization:'Bearer '+DICTIONARY_SECRET,'Content-Type':'application/json'},
          ...(body===undefined?{}:{body}), signal:AbortSignal.timeout(15000) });
        res.writeHead(upstream.status, {'Content-Type':'application/json',...(upstream.headers.get('retry-after')?{'Retry-After':upstream.headers.get('retry-after')}:{})});
        res.end(await upstream.text());
      } catch(error) {
        res.writeHead(error.status || 502, {'Content-Type':'application/json'});
        res.end(JSON.stringify({error:error.status===413?'Речникът е твърде голям.':'Локалното прокси не може да зареди или запише речника.'}));
      }
      return;
    }

    if (admin) {
      if (!ADMIN_SECRET) {
        res.writeHead(503, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'NOSIA_ADMIN_SECRET is not configured in the local proxy.' }));
        return;
      }
      try {
        slot = gate.acquire('admin');
        if (slot.retry) { tooMany(slot.retry); return; }
        const body = req.method === 'PUT' ? await readIncoming(req, 1024, UPLOAD_TIMEOUT_MS) : undefined;
        const upstream = await fetch(UPSTREAM + '/api/nosia/admin/limits', {
          method: req.method,
          headers: { Authorization: 'Bearer ' + ADMIN_SECRET, 'Content-Type': 'application/json' },
          ...(req.method === 'PUT' ? { body } : {}),
          signal: AbortSignal.timeout(15000)
        });
        res.writeHead(upstream.status, { 'Content-Type': 'application/json', ...(upstream.headers.get('retry-after') ? {'Retry-After':upstream.headers.get('retry-after')} : {}) });
        res.end(await upstream.text());
      } catch (error) {
        if (error.status) { res.writeHead(error.status, {'Content-Type':'application/json','Connection':'close'}); res.end(JSON.stringify({error:error.message})); return; }
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Local proxy could not reach Worker administration.' }));
      }
      return;
    }

    if (!SECRET) {
      res.writeHead(503); res.end('NOSIA_DEV_GENERATION_SECRET is not set'); return;
    }

    const contentType = req.headers['content-type'];
    if (!contentType?.toLowerCase().startsWith('multipart/form-data;')) {
      res.writeHead(415);
      res.end('Expected multipart/form-data');
      return;
    }

    try {
      slot = gate.acquire('generation');
      if (slot.retry) { tooMany(slot.retry); return; }
      const body = await readIncoming(req, MAX_BODY_BYTES, UPLOAD_TIMEOUT_MS);
      const upstream = await fetch(UPSTREAM + '/api/nosia/generate', {
        method: 'POST',
        headers: {
          'Content-Type': contentType,
          'Authorization': 'Bearer ' + SECRET
        },
        body,
        signal: AbortSignal.timeout(180000)
      });

      const responseHeaders = {};
      for (const name of ['content-type', 'content-disposition', 'x-nosia-filename', 'x-nosia-seed', 'x-nosia-width', 'x-nosia-height', 'x-nosia-request-id', 'cache-control', 'retry-after']) {
        const value = upstream.headers.get(name);
        if (value) responseHeaders[name] = value;
      }
      res.writeHead(upstream.status, responseHeaders);
      res.end(Buffer.from(await upstream.arrayBuffer()));
    } catch (error) {
      if (error.status) { res.writeHead(error.status, {'Content-Type':'application/json','Connection':'close'}); res.end(JSON.stringify({error:error.message})); return; }
      if (!res.headersSent) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'Local proxy could not reach Cloudflare', detail: String(error?.message || error).slice(0, 200) }));
      } else {
        res.destroy();
      }
    }
  } catch {
    if (!res.headersSent) { res.writeHead(500, {'Content-Type':'application/json'}); res.end(JSON.stringify({error:'Local request failed'})); }
    else res.destroy();
  } finally { slot?.release?.(); }
});
server.headersTimeout = Math.min(positive(process.env.HEADERS_TIMEOUT_MS, 10000), 60000);
server.requestTimeout = Math.max(server.headersTimeout, UPLOAD_TIMEOUT_MS + 1000);

server.listen(PORT, HOST, () => {
  console.log('NOSIA local proxy listening on http://' + HOST + ':' + PORT);
});
