import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';

test('local administration forwards only server-held credentials and rejects external callers', async () => {
  const nativeFetch = globalThis.fetch;
  const savedAdmin = process.env.NOSIA_ADMIN_SECRET;
  const savedGeneration = process.env.NOSIA_DEV_GENERATION_SECRET;
  const savedDictionary = process.env.NOSIA_DICTIONARY_ADMIN_SECRET;
  process.env.NOSIA_ADMIN_SECRET = 'test-admin-credential';
  process.env.NOSIA_DEV_GENERATION_SECRET = 'test-generation-credential';
  process.env.NOSIA_DICTIONARY_ADMIN_SECRET = 'test-dictionary-credential';
  let upstream;
  let upstreamStatus = 200;
  globalThis.fetch = async (url, options) => {
    upstream = { url, ...options };
    return Response.json({ accepted: true }, {status:upstreamStatus, headers:upstreamStatus===429?{'Retry-After':'17'}:{}});
  };
  const source = (await readFile(new URL('./local-proxy.mjs', import.meta.url), 'utf8'))
    .replace("'./proxy-security.mjs'", JSON.stringify(new URL('./proxy-security.mjs', import.meta.url).href))
    .replace('const PORT = 4201;', 'const PORT = 0;') + '\nexport { server };';
  const { server } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  if (!server.listening) await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  async function send(path, method = 'GET', body, headers = {}) {
    const request = new Request(base + path, {
      method, headers: { Host: '127.0.0.1:4201', 'X-Nosia-Local': '1', Origin: 'http://localhost:4200', ...headers },
      ...(body === undefined ? {} : { body })
    });
    const bytes = Buffer.from(await request.arrayBuffer());
    return new Promise((resolve, reject) => {
      const req = httpRequest(request.url, { method, headers: Object.fromEntries(request.headers) }, response => {
        const chunks = [];
        response.on('data', chunk => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode, text: Buffer.concat(chunks).toString(), retryAfter:response.headers['retry-after'] }));
      });
      req.on('error', reject);
      req.end(bytes);
    });
  }
  try {
    const read = await send('/api/nosia/admin/limits');
    assert.equal(read.status, 200);
    assert.equal(upstream.url, 'https://nosia.dbzahariev.workers.dev/api/nosia/admin/limits');
    assert.equal(upstream.headers.Authorization, 'Bearer test-admin-credential');
    assert.equal(read.text.includes('credential'), false);
    const input = JSON.stringify({ revision: 1, limits: { test_user_dev: 20, test_user_prod: 7 } });
    assert.equal((await send('/api/nosia/admin/limits', 'PUT', input)).status, 200);
    assert.equal(upstream.method, 'PUT');
    assert.equal(upstream.body.toString(), input);
    assert.equal((await send('/api/nosia/admin/limits', 'GET', undefined, { Origin: 'https://outside.example' })).status, 403);
    assert.equal((await send('/api/nosia/admin/limits', 'GET', undefined, { Host: 'outside.example' })).status, 403);
    assert.equal((await send('/api/nosia/admin/limits', 'GET', undefined, { 'X-Nosia-Local': '' })).status, 403);
    assert.equal((await send('/api/nosia/admin/limits', 'PUT', 'x'.repeat(1025))).status, 413);
    const form = new FormData(); form.set('prompt', 'test');
    assert.equal((await send('/api/nosia/generate', 'POST', form, {Authorization:'Bearer spoofed-prod-key', 'X-Nosia-User-Id':'test_user_prod'})).status, 200);
    assert.equal(upstream.url, 'https://nosia.dbzahariev.workers.dev/api/nosia/generate');
    assert.equal(upstream.headers.Authorization, 'Bearer test-generation-credential');
    assert.equal(upstream.headers['X-Nosia-User-Id'], undefined);
    assert.equal(upstream.headers['X-Nosia-Local-User-Limit'], undefined);
    for (const [path,method,body] of [
      ['/api/nosia/admin/dictionary','GET'],
      ['/api/nosia/admin/dictionary','PUT',JSON.stringify({revision:0,rows:[]})],
      ['/api/nosia/admin/dictionary/read','GET'],
      ['/api/nosia/admin/dictionary/preview','GET'],
      ['/api/nosia/admin/dictionary/publish','POST',JSON.stringify({devRevision:0,prodRevision:0,confirm:true})]
    ]) {
      const response=await send(path,method,body,{Authorization:'Bearer spoofed-key'});
      assert.equal(response.status,200);
      assert.equal(upstream.url,'https://nosia.dbzahariev.workers.dev'+path);
      assert.equal(upstream.headers.Authorization,'Bearer test-dictionary-credential');
      assert.equal(response.text.includes('credential'),false);
    }
    assert.equal((await send('/api/nosia/admin/dictionary/unknown')).status,404);
    const suggestions='/api/nosia/admin/dictionary/suggestions',suggestionBody=JSON.stringify({terms:['пелерина']});
    const suggestionResponse=await send(suggestions,'POST',suggestionBody,{'Content-Type':'application/json',Authorization:'Bearer forged-client-secret'});
    assert.equal(suggestionResponse.status,200);assert.equal(upstream.url,'https://nosia.dbzahariev.workers.dev'+suggestions);
    assert.equal(upstream.headers.Authorization,'Bearer test-dictionary-credential');assert.equal(upstream.body.toString(),suggestionBody);
    assert.equal(suggestionResponse.text.includes('credential'),false);
    assert.equal((await send(suggestions,'POST','x'.repeat(4097),{'Content-Type':'application/json'})).status,413);
    assert.equal((await send(suggestions,'POST',suggestionBody)).status,400);
    for(const headers of [{Origin:'https://outside.example'},{Host:'outside.example'},{'X-Nosia-Local':''}]){
      assert.ok([403,429].includes((await send(suggestions,'POST',suggestionBody,{'Content-Type':'application/json',...headers})).status));
    }
    assert.ok([403,429].includes((await send(suggestions,'GET')).status));
    assert.equal((await send('/api/nosia/admin/slots')).status,404);
    for(const headers of [{Origin:'https://outside.example'},{Host:'outside.example'},{'X-Nosia-Local':''}])
      assert.ok([403,429].includes((await send('/api/nosia/admin/dictionary','PUT','{}',headers)).status));
    assert.ok([403,429].includes((await send('/api/nosia/admin/dictionary/publish','GET')).status));
    assert.ok([403,429].includes((await send('/api/nosia/admin/dictionary/preview','POST','{}')).status));
    assert.equal((await send('/api/nosia/admin/dictionary','PUT','x'.repeat(262145))).status,413);
    // Exhaust both anonymous local quotas without consuming trusted admin capacity.
    for (let i=0;i<140;i++) await send('/health');
    for (let i=0;i<20;i++) await send('/api/nosia/admin/limits','GET',undefined,{Origin:'https://outside.example'});
    assert.equal((await send('/api/nosia/admin/limits')).status,200);
    assert.equal((await send('/api/nosia/admin/slots')).status,429); // never proxied
    upstreamStatus = 429;
    for (const [path,method,body] of [['/api/nosia/admin/limits','GET',undefined],['/api/nosia/generate','POST',form],[suggestions,'POST',suggestionBody]]) {
      const response = await send(path,method,body,path===suggestions?{'Content-Type':'application/json'}:{});
      assert.equal(response.status,429); assert.equal(response.retryAfter,'17');
    }
  } finally {
    globalThis.fetch = nativeFetch;
    if (savedAdmin === undefined) delete process.env.NOSIA_ADMIN_SECRET; else process.env.NOSIA_ADMIN_SECRET = savedAdmin;
    if (savedGeneration === undefined) delete process.env.NOSIA_DEV_GENERATION_SECRET; else process.env.NOSIA_DEV_GENERATION_SECRET = savedGeneration;
    if (savedDictionary === undefined) delete process.env.NOSIA_DICTIONARY_ADMIN_SECRET; else process.env.NOSIA_DICTIONARY_ADMIN_SECRET = savedDictionary;
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  }
});
