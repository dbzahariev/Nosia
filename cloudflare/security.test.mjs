import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { UsageLimiter, RequestGate } from './main.js';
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
  const edgeBuckets = new Map();
  const env = {
    EDGE_RATE_LIMITER: { limit: async ({ key }) => {
      const now = Date.now();
      const b = edgeBuckets.get(key);
      const current = b && b.until > now ? b : { count: 0, until: now + 60000 };
      edgeBuckets.set(key, current);
      return { success: ++current.count <= 5 };
    } },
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
    env, usage, gateStorage, calls: () => aiCalls,
    restartGate() { gate = new RequestGate({ storage: gateStorage }, env); },
    generate(token = 'dev-fixture', spoof = 'test_user_prod', fields = {}) {
      const body = new FormData(); body.set('prompt', 'fixture only'); body.set('userId', spoof);
      for (const [key, value] of Object.entries(fields)) body.set(key, value);
      return worker.fetch(new Request('https://worker/api/nosia/generate', {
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
    const request = new Request('https://worker/api/nosia/generate', { method: 'POST', headers: credential ? { Authorization: 'Bearer ' + credential } : {}, body: 'not multipart' });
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
  for (let i = 0; i < 5; i++) assert.equal((await f.generate('wrong')).status, 401);
  const blocked = await f.generate('wrong');
  assert.equal(blocked.status, 429); assert.ok(Number(blocked.headers.get('Retry-After')) > 0);
  assert.equal((await f.generate()).status, 200);
  now += 61000;
  assert.equal((await f.generate('wrong')).status, 401);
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
  const realNow = Date.now; let now = realNow(); Date.now = () => now;
  t.after(() => { Date.now = realNow; });
  const f = fixture(t, { MAX_CONCURRENT_GENERATIONS: 1 });
  let entered; const started = new Promise(resolve => { entered = resolve; });
  let finish; const held = new Promise(resolve => { finish = resolve; });
  f.env.AI.run = async () => { entered(); await held; return { image: 'aA==' }; };
  const first = f.generate(); await started;
  now += 86400000; // Age alone must never expire a still-running operation.
  f.restartGate();
  assert.equal((await f.generate()).status, 429);
  assert.equal((await f.generate('prod-fixture')).status, 429);
  finish(); assert.equal((await first).status, 200);
  assert.equal((await f.generate('prod-fixture')).status, 200);
});

test('request size is enforced without Content-Length and rejected bodies do not reach AI', async t => {
  const f = fixture(t, { MAX_REQUEST_BYTES: 32 });
  const stream = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(33)); c.close(); } });
  const request = new Request('https://worker/api/nosia/generate', {
    method: 'POST', headers: { Authorization: 'Bearer dev-fixture', 'Content-Type': 'multipart/form-data; boundary=fixture' }, body: stream, duplex: 'half'
  });
  assert.equal(request.headers.has('Content-Length'), false);
  assert.equal((await worker.fetch(request, f.env)).status, 413);
  assert.equal(f.calls(), 0);
});

test('absolute upload deadline rejects slow streams and releases concurrency', async t => {
  const f = fixture(t, { UPLOAD_TIMEOUT_MS: 15 });
  const request = new Request('https://worker/api/nosia/generate', {
    method: 'POST', headers: { Authorization: 'Bearer dev-fixture', 'Content-Type': 'multipart/form-data; boundary=fixture' },
    body: new ReadableStream({ start() {} }), duplex: 'half'
  });
  assert.equal((await worker.fetch(request, f.env)).status, 408);
  assert.equal((await f.generate()).status, 200);
});

test('authenticated global gate and native invalid-IP gate return 429 with Retry-After', async t => {
  const f = fixture(t, { RATE_GLOBAL_PER_WINDOW: 1 });
  assert.equal((await f.generate()).status, 200);
  const denied = await f.generate('prod-fixture');
  assert.equal(denied.status, 429); assert.ok(denied.headers.get('Retry-After'));
  f.env.EDGE_RATE_LIMITER = { limit: async () => ({ success: false }) };
  assert.equal((await f.generate('wrong')).status, 429);
});

test('IP addresses and hashes never reach RequestGate storage or its requests', async t => {
  const f = fixture(t);
  const ip = '192.0.2.1';
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip))).toString('hex');
  const old = { buckets: { ['ip:' + hash]: {count: 2, until: Date.now()+60000}, ['bad:' + hash]: {count: 1, until: Date.now()+60000} }, leases: {} };
  await f.gateStorage.put('gate', old);
  const nativeGet = f.env.REQUEST_GATE.getByName;
  f.env.REQUEST_GATE.getByName = name => ({ fetch(url, init) {
    assert.equal(init.body.includes(ip), false); assert.equal(init.body.includes(hash), false);
    return nativeGet(name).fetch(url, init);
  } });
  let key;
  f.env.EDGE_RATE_LIMITER = { limit: async input => { key = input.key; return {success:true}; } };
  assert.equal((await f.generate('wrong')).status,401);
  assert.equal(key, 'invalid:' + ip);
  assert.equal((await f.generate()).status,200);
  const persisted = JSON.stringify(await f.gateStorage.get('gate'));
  assert.equal(persisted.includes(ip),false); assert.equal(persisted.includes(hash),false);
  assert.equal((await f.stats()).total,1);
});

test('unauthorized/public floods and global generation cap do not block valid administrators', async t => {
  const f = fixture(t, { RATE_GLOBAL_PER_WINDOW: 1 });
  for (let i = 0; i < 140; i++) {
    const response = await f.generate('wrong');
    assert.equal(response.status, i < 5 ? 401 : 429);
  }
  assert.equal(await f.gateStorage.get('gate'), undefined);
  assert.equal((await f.generate()).status,200);
  assert.equal((await f.generate('prod-fixture')).status,429);
  f.env.EDGE_RATE_LIMITER = { limit: async () => ({success:false}) };
  assert.equal((await worker.fetch(new Request('https://worker/health'),f.env)).status,429);
  for (const [path, token] of [['limits','limits-fixture'],['stats','stats-fixture'],['slots','limits-fixture']]) {
    assert.equal((await worker.fetch(new Request('https://worker/admin/'+path, {headers:{Authorization:'Bearer '+token}}),f.env)).status,200);
  }
});

test('unknown paths, wrong methods and missing protection fail closed', async t => {
  const f = fixture(t);
  assert.equal((await worker.fetch(new Request('https://worker/api/nosia/unknown', {method:'POST'}), f.env)).status, 404);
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
  const request = new Request('https://worker/api/nosia/generate', { method: 'POST', headers: { 'Content-Length': '100' }, body: 'x' });
  await assert.rejects(readBody(request, 10, 100), error => error.status === 413);
  assert.equal(request.bodyUsed, false);
});

test('malformed authenticated multipart frees its slot without touching daily counters', async t => {
  const f = fixture(t);
  const request = new Request('https://worker/api/nosia/generate', { method:'POST', headers:{Authorization:'Bearer dev-fixture','Content-Type':'multipart/form-data; boundary=fixture'}, body:'broken' });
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


test('manual recovery requires limits administrator, exact slot and explicit stopped confirmation', async t => {
  const f = fixture(t);
  assert.equal((await f.generate()).status,200);
  const lease = crypto.randomUUID(); const startedAt = Date.now()-86400000;
  const before = await f.gateStorage.get('gate');
  before.leases[lease] = {role:'test_user_dev',group:'generation',startedAt};
  // Even stuck admin slots must not lock the recovery route.
  for (let i=0;i<2;i++) before.leases[crypto.randomUUID()] = {role:'limits-admin',group:'admin',startedAt};
  await f.gateStorage.put('gate',before); f.restartGate();
  async function admin(method='GET',body,token='limits-fixture') {
    return worker.fetch(new Request('https://worker/admin/slots',{method,headers:token?{Authorization:'Bearer '+token}:{},...(body===undefined?{}:{body:JSON.stringify(body)})}),f.env);
  }
  for (const token of [null,'wrong','dev-fixture','prod-fixture','stats-fixture']) assert.equal((await admin('GET',undefined,token)).status,401);
  assert.equal((await f.generate()).status,429);
  const listed = await (await admin()).json();
  assert.equal(listed.slots.length,3); assert.ok(listed.slots.some(slot=>slot.lease===lease && slot.startedAt===startedAt));
  assert.equal((await admin('DELETE',{lease,startedAt,confirmStopped:false})).status,400);
  assert.equal((await admin('DELETE',{lease,startedAt:startedAt+1,confirmStopped:true})).status,409);
  assert.equal((await admin('DELETE',{lease,startedAt,confirmStopped:true,ip:'192.0.2.9'})).status,400);
  assert.equal((await admin('DELETE',{lease,startedAt,confirmStopped:true})).status,200);
  assert.equal((await admin('DELETE',{lease,startedAt,confirmStopped:true})).status,409);
  assert.equal(Object.keys((await f.gateStorage.get('gate')).leases).length,2);
  assert.equal((await f.stats()).total,1);
  assert.equal((await f.generate()).status,200);
  assert.equal((await f.stats()).total,2);
});

test('native IP protection is required for anonymous traffic but cannot disable authenticated admin', async t => {
  const f = fixture(t); delete f.env.EDGE_RATE_LIMITER;
  assert.equal((await f.generate('wrong')).status,503);
  assert.equal((await worker.fetch(new Request('https://worker/health'),f.env)).status,503);
  assert.equal((await worker.fetch(new Request('https://worker/admin/slots',{headers:{Authorization:'Bearer limits-fixture'}}),f.env)).status,200);
});

test('recovery bodies are bounded and authenticated before reading; recovery has its own rate quota', async t => {
  const f = fixture(t,{UPLOAD_TIMEOUT_MS:15,RATE_ADMIN_PER_WINDOW:1});
  const request = body => new Request('https://worker/admin/slots',{method:'DELETE',headers:{Authorization:'Bearer limits-fixture'},body,duplex:'half'});
  assert.equal((await worker.fetch(request('x'.repeat(1025)),f.env)).status,413);
  assert.equal((await worker.fetch(request(new ReadableStream({start(){}})),f.env)).status,408);
  assert.equal((await worker.fetch(request('{'),f.env)).status,400);
  const read = () => worker.fetch(new Request('https://worker/admin/slots',{headers:{Authorization:'Bearer limits-fixture'}}),f.env);
  assert.equal((await read()).status,200);
  const denied=await read(); assert.equal(denied.status,429); assert.ok(denied.headers.get('Retry-After'));
});


test('upstream error text cannot introduce IP addresses or credentials into usage events or responses', async t => {
  const f = fixture(t);
  f.env.AI.run = async () => { throw new Error('Failure from 192.0.2.77 / 2001:db8::77 using dev-fixture'); };
  const response = await f.generate(); assert.equal(response.status,500);
  const serialized = (await response.text()) + JSON.stringify(await f.stats());
  for (const sensitive of ['192.0.2.77','2001:db8::77','dev-fixture']) assert.equal(serialized.includes(sensitive),false);
  assert.equal((await f.stats()).errors,1);
});
