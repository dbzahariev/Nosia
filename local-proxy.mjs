import http from 'node:http';

const HOST = '127.0.0.1';
const PORT = 4201;
const UPSTREAM = 'https://nosia-ai-test-1141.dbzahariev.workers.dev';
const SECRET = process.env.NOSIA_TEST_SECRET;
const ADMIN_SECRET = process.env.NOSIA_ADMIN_SECRET;
const MAX_BODY_BYTES = 24 * 1024 * 1024;
const ALLOWED_ORIGINS = new Set(['http://localhost:4200', 'http://127.0.0.1:4200']);

const server = http.createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  if (req.url === '/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'NOSIA local proxy' }));
    return;
  }

  if (!['127.0.0.1:4201', 'localhost:4201', '127.0.0.1:4200', 'localhost:4200'].includes(req.headers.host)) {
    res.writeHead(403); res.end('Host not allowed'); return;
  }

  const admin = req.url === '/api/nosia/admin/limits';
  if (!admin && req.url !== '/api/nosia/generate') {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  if ((!admin && req.method !== 'POST') || (admin && !['GET', 'PUT'].includes(req.method)) || req.headers['x-nosia-local'] !== '1') {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  const origin = req.headers.origin;
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    res.writeHead(403);
    res.end('Origin not allowed');
    return;
  }

  if (admin) {
    if (!ADMIN_SECRET) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'NOSIA_ADMIN_SECRET is not configured in the local proxy.' }));
      return;
    }
    try {
      let body = '';
      if (req.method === 'PUT') {
        for await (const chunk of req) {
          body += chunk;
          if (Buffer.byteLength(body) > 1024) {
            res.writeHead(413, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'Request too large' })); return;
          }
        }
      }
      const upstream = await fetch(UPSTREAM + '/admin/limits', {
        method: req.method,
        headers: { Authorization: 'Bearer ' + ADMIN_SECRET, 'Content-Type': 'application/json' },
        ...(req.method === 'PUT' ? { body } : {}),
        signal: AbortSignal.timeout(15000)
      });
      res.writeHead(upstream.status, { 'Content-Type': 'application/json' });
      res.end(await upstream.text());
    } catch {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Local proxy could not reach Worker administration.' }));
    }
    return;
  }

  if (!SECRET) {
    res.writeHead(503); res.end('NOSIA_TEST_SECRET is not set'); return;
  }

  const contentType = req.headers['content-type'];
  if (!contentType?.toLowerCase().startsWith('multipart/form-data;')) {
    res.writeHead(415);
    res.end('Expected multipart/form-data');
    return;
  }

  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        res.writeHead(413);
        res.end('Request body exceeds 24 MB');
        return;
      }
      chunks.push(chunk);
    }

    const upstream = await fetch(UPSTREAM + '/', {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
        'Authorization': 'Bearer ' + SECRET,
        'X-Nosia-User-Id': 'test_user_dev'
      },
      body: Buffer.concat(chunks),
      signal: AbortSignal.timeout(180000)
    });

    const responseHeaders = {};
    for (const name of ['content-type', 'content-disposition', 'x-nosia-filename', 'x-nosia-seed', 'x-nosia-width', 'x-nosia-height', 'x-nosia-request-id', 'cache-control']) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders[name] = value;
    }
    res.writeHead(upstream.status, responseHeaders);
    res.end(Buffer.from(await upstream.arrayBuffer()));
  } catch (error) {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Local proxy could not reach Cloudflare', detail: String(error?.message || error).slice(0, 200) }));
    } else {
      res.destroy();
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log('NOSIA local proxy listening on http://' + HOST + ':' + PORT);
});
