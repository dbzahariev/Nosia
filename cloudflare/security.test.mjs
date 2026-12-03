import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { UsageLimiter, RequestGate } from './worker.js';
import { readBody } from './security.mjs';

function storage() {
  const records = new Map(); let queue = Promise.resolve();
  const db = {
    get: async key => structuredClone(records.get(key)),
    put: async (key, value) => records.set(key, structuredClone(value)),
    transaction(fn) { const result = queue.then(() => fn(db)); queue = result.catch(() => {}); return result; }
  };
  return db;
}
function fixture(t, options = {}) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    assert.equal(String(url), 'https://api.cloudflare.com/client/v4/graphql');
    return Response.json({ data: { viewer: { accounts: [{ aiInferenceAdaptiveGroups: [] }] } } });
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  let aiCalls = 0;
  const env = {
    TEST_SECRET: 'legacy-test-key',
    DEV_GENERATION_SECRET: 'dev-fixture', PROD_GENERATION_SECRET: 'prod-fixture',
    DEV_ADMIN_SECRET: 'limits-fixture', ADMIN_SECRET: 'stats-fixture',
    CF_ACCOUNT_ID: 'a'.repeat(32), CF_ANALYTICS_TOKEN: 'analytics-fixture',
    AI: { run: async () => { aiCalls++; return { image: 'aA==' }; } }, ...options
  };
  const gateStorage = storage(); let gate = new RequestGate({ storage: gateStorage }, env);
  const usage = new UsageLimiter({ storage: storage() }, env);
  env.REQUEST_GATE = { getByName: () => ({ fetch: (url, init) => gate.fetch(new Request(url, init)) }) };
  env.USAGE_LIMITER = { getByName: () => ({ fetch: (url, init) => usage.fetch(new Request(url, init)) }) };
  return {
    env, usage, calls: () => aiCalls,
    restartGate() { gate = new RequestGate({ storage: gateStorage }, env); },
    generate(token = 'dev-fixture', spoof = 'test_user_prod', fields = {}) {
      const body = new FormData(); body.set('prompt', 'fixture only'); body.set('userId', spoof);
      for (const [key, value] of Object.entries(fields)) body.set(key, value);
      return worker.fetch(new Request('https://worker/', {
        method: 'POST', headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), 'X-Nosia-User-Id': spoof, 'CF-Connecting-IP': '192.0.2.1' }, body
      }), env);
    },
    async stats() { return (await usage.fetch(new Request('https://internal/stats'))).json(); }
  };
}

test('DEV/PROD identity comes only from the generation credential, ignoring headers and fields', async t => {
  const f = fixture(t);
  assert.equal((await f.generate('dev-fixture', 'test_user_prod')).status, 200);
  assert.equal((await f.generate('prod-fixture', 'test_user_dev')).status, 200);
  assert.equal((await f.generate('dev-fixture', 'arbitrary-new-id')).status, 200);
  assert.deepEqual((await f.stats()).users, { 'u:test_user_dev': 2, 'u:test_user_prod': 1 });
});

test('missing, invalid, legacy and administrative generation credentials are rejected before multipart parsing', async t => {
  const f = fixture(t, { RATE_AUTH_IP_PER_WINDOW: 100 });
  for (const credential of [undefined, 'wrong', 'legacy-test-key', 'limits-fixture', 'stats-fixture']) {
    const request = new Request('https://worker/', { method: 'POST', headers: credential ? { Authorization: 'Bearer ' + credential } : {}, body: 'not multipart' });
    assert.equal((await worker.fetch(request, f.env)).status, 401);
  }
  assert.equal((await f.generate(null, 'test_user_dev', { secret: 'dev-fixture' })).status, 401);
  assert.equal(f.calls(), 0);
});

test('generation keys cannot call admin endpoints and reused credentials fail closed', async t => {
  const f = fixture(t);
  for (const token of ['dev-fixture', 'prod-fixture']) {
    for (const path of ['/admin/limits', '/admin/stats']) {
      assert.equal((await worker.fetch(new Request('https://worker' + path, { headers: { Authorization: 'Bearer ' + token } }), f.env)).status, 401);
    }
  }
  f.env.PROD_GENERATION_SECRET = f.env.DEV_GENERATION_SECRET;
  assert.equal((await f.generate()).status, 503);
  assert.equal(f.calls(), 0);
});

test('failed authentication is throttled and access recovers after the configured window', async t => {
  const realNow = Date.now; let now = realNow(); Date.now = () => now;
  t.after(() => { Date.now = realNow; });
  const f = fixture(t);
  for (let i = 0; i < 4; i++) assert.equal((await f.generate('wrong')).status, 401);
  const blocked = await f.generate('wrong');
  assert.equal(blocked.status, 429); assert.ok(Number(blocked.headers.get('Retry-After')) > 0);
  assert.equal((await f.generate()).status, 429);
  now += 61000;
  assert.equal((await f.generate()).status, 200);
});

test('profile throughput limits include successful requests and recover without resetting daily usage', async t => {
  const realNow = Date.now; let now = realNow(); Date.now = () => now;
  t.after(() => { Date.now = realNow; });
  const f = fixture(t, { RATE_GENERATION_PER_WINDOW: 2 });
  assert.equal((await f.generate()).status, 200);
  assert.equal((await f.generate()).status, 200);
  assert.equal((await f.generate()).status, 429);
  now += 61000;
  assert.equal((await f.generate()).status, 200);
  assert.equal((await f.stats()).total, 3);
});

test('strict concurrency survives gate restart and releases only when work finishes', async t => {
  const f = fixture(t, { MAX_CONCURRENT_GENERATIONS: 1 });
  let entered; const started = new Promise(resolve => { entered = resolve; });
  let finish; const held = new Promise(resolve => { finish = resolve; });
  f.env.AI.run = async () => { entered(); await held; return { image: 'aA==' }; };
  const first = f.generate(); await started;
  f.restartGate();
  assert.equal((await f.generate()).status, 429);
  assert.equal((await f.generate('prod-fixture')).status, 429);
  finish(); assert.equal((await first).status, 200);
  assert.equal((await f.generate('prod-fixture')).status, 200);
});

test('request size is enforced without Content-Length and rejected bodies do not reach AI', async t => {
  const f = fixture(t, { MAX_REQUEST_BYTES: 32 });
  const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(33)); c.close(); } });
  const request = new Request('https://worker/', {
    method: 'POST', headers: { Authorization: 'Bearer dev-fixture', 'Content-Type': 'multipart/form-data; boundary=fixture' }, body: stream, duplex: 'half'
  });
  assert.equal(request.headers.has('Content-Length'), false);
  assert.equal((await worker.fetch(request, f.env)).status, 413);
  assert.equal(f.calls(), 0);
});

test('absolute upload deadline rejects slow streams and releases concurrency', async t => {
  const f = fixture(t, { UPLOAD_TIMEOUT_MS: 15 });
  const request = new Request('https://worker/', {
    method: 'POST', headers: { Authorization: 'Bearer dev-fixture', 'Content-Type': 'multipart/form-data; boundary=fixture' },
    body: new ReadableStream({ start() {} }), duplex: 'half'
  });
  assert.equal((await worker.fetch(request, f.env)).status, 408);
  assert.equal((await f.generate()).status, 200);
});

test('global/IP gates and edge gate return 429 with Retry-After', async t => {
  const f = fixture(t, { RATE_GLOBAL_PER_WINDOW: 1 });
  assert.equal((await f.generate()).status, 200);
  const denied = await f.generate('prod-fixture');
  assert.equal(denied.status, 429); assert.ok(denied.headers.get('Retry-After'));
  f.env.EDGE_RATE_LIMITER = { limit: async () => ({ success: false }) };
  assert.equal((await f.generate()).status, 429);
});

test('IP quota cannot be evaded by switching roles or identity fields', async t => {
  const f = fixture(t, { RATE_IP_PER_WINDOW: 1 });
  assert.equal((await f.generate()).status, 200);
  const blocked = await f.generate('prod-fixture', 'different-id');
  assert.equal(blocked.status, 429); assert.ok(blocked.headers.get('Retry-After'));
});

test('global authentication failure throttle covers distinct client addresses', async t => {
  const f = fixture(t, { RATE_AUTH_GLOBAL_PER_WINDOW: 2 });
  async function attempt(ip, token) {
    return worker.fetch(new Request('https://worker/', { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'CF-Connecting-IP': ip } }), f.env);
  }
  assert.equal((await attempt('192.0.2.1', 'wrong')).status, 401);
  assert.equal((await attempt('192.0.2.2', 'wrong')).status, 429);
  assert.equal((await attempt('192.0.2.3', 'dev-fixture')).status, 429);
  assert.equal(f.calls(), 0);
});

test('unknown paths, wrong methods and missing protection fail closed', async t => {
  const f = fixture(t);
  assert.equal((await worker.fetch(new Request('https://worker/unknown', {method:'POST'}), f.env)).status, 404);
  assert.equal((await worker.fetch(new Request('https://worker/admin/limits', {method:'POST'}), f.env)).status, 405);
  delete f.env.REQUEST_GATE;
  assert.equal((await f.generate()).status, 503);
  assert.equal(f.calls(), 0);
});

test('generation failure frees concurrency and daily zero limits cannot be bypassed with a new ID', async t => {
  const f = fixture(t);
  f.env.AI.run = async () => { throw new Error('fixture failure'); };
  assert.equal((await f.generate()).status, 500);
  assert.equal((await f.generate()).status, 500);
  await f.usage.fetch(new Request('https://internal/limits', { method: 'PUT', body: JSON.stringify({ revision: 0, limits: { test_user_dev: 0, test_user_prod: 5 } }) }));
  assert.equal((await f.generate('dev-fixture', 'new-id')).status, 429);
  assert.equal((await f.stats()).total, 0);
});

test('declared oversize is rejected without consuming a stream', async () => {
  const request = new Request('https://worker/', { method: 'POST', headers: { 'Content-Length': '100' }, body: 'x' });
  await assert.rejects(readBody(request, 10, 100), error => error.status === 413);
  assert.equal(request.bodyUsed, false);
});

test('malformed authenticated multipart frees its slot without touching daily counters', async t => {
  const f = fixture(t);
  const request = new Request('https://worker/', { method:'POST', headers:{Authorization:'Bearer dev-fixture','Content-Type':'multipart/form-data; boundary=fixture'}, body:'broken' });
  assert.equal((await worker.fetch(request,f.env)).status,400);
  assert.equal((await f.stats()).total,0);
  assert.equal((await f.generate()).status,200);
});

test('administrative bodies have the same size/deadline protections after admin authentication', async t => {
  const f = fixture(t, {UPLOAD_TIMEOUT_MS:15});
  const oversized = new Request('https://worker/admin/limits',{method:'PUT',headers:{Authorization:'Bearer limits-fixture'},body:'x'.repeat(1025)});
  assert.equal((await worker.fetch(oversized,f.env)).status,413);
  const slow = new Request('https://worker/admin/limits',{method:'PUT',headers:{Authorization:'Bearer limits-fixture'},body:new ReadableStream({start(){}}),duplex:'half'});
  assert.equal((await worker.fetch(slow,f.env)).status,408);
  const read = new Request('https://worker/admin/limits',{headers:{Authorization:'Bearer limits-fixture'}});
  assert.equal((await worker.fetch(read,f.env)).status,200);
});
