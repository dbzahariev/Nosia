import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';

const { default: worker, UsageLimiter, RequestGate } = await import('./worker.js');

function fixture() {
  const records = new Map();
  let queue = Promise.resolve();
  const storage = {
    get: async key => structuredClone(records.get(key)),
    put: async (key, value) => records.set(key, structuredClone(value)),
    transaction(callback) {
      const result = queue.then(() => callback(storage));
      queue = result.catch(() => {});
      return result;
    }
  };
  const env = { DAILY_GENERATION_LIMIT: '50', DEV_GENERATION_SECRET: 'generation-only', PROD_GENERATION_SECRET: 'prod-only', DEV_ADMIN_SECRET: 'admin-only' };
  env.EDGE_RATE_LIMITER = { limit: async () => ({ success: true }) };
  const gateRecords = new Map();
  const gateStorage = { get: async k => structuredClone(gateRecords.get(k)), put: async (k,v) => gateRecords.set(k,structuredClone(v)), transaction: fn => storage.transaction(() => fn(gateStorage)) };
  const gate = new RequestGate({storage:gateStorage},env);
  env.REQUEST_GATE = {getByName:()=>({fetch:(url,init)=>gate.fetch(new Request(url,init))})};
  const ctx = { storage };
  let limiter = new UsageLimiter(ctx, env);
  env.USAGE_LIMITER = { getByName: () => ({ fetch: (url, init) => limiter.fetch(new Request(url, init)) }) };
  return {
    env,
    seedUsage(usage) { records.set(`usage:${new Date().toISOString().slice(0, 10)}`, structuredClone(usage)); },
    restart() { limiter = new UsageLimiter(ctx, env); },
    limits: () => limiter.fetch(new Request('https://internal/limits')),
    save: (limits, revision = 0) => worker.fetch(new Request('https://worker/admin/limits', {
      method: 'PUT', headers: { Authorization: 'Bearer admin-only' }, body: JSON.stringify({ limits, revision })
    }), env),
    reserve: (userId, id = crypto.randomUUID(), dailyLimit = 50) => limiter.fetch(new Request('https://internal/reserve', {
      method: 'POST', body: JSON.stringify({ userId, requestId: id, dailyLimit, userDailyLimit: 999 })
    })),
    release: (userId, requestId) => limiter.fetch(new Request('https://internal/release', {
      method: 'POST', body: JSON.stringify({ userId, requestId, error: 'test failure' })
    }))
  };
}

test('only the separate admin credential can read or change limits', async () => {
  const f = fixture();
  for (const token of ['', 'generation-only']) {
    for (const method of ['GET', 'PUT']) {
      const response = await worker.fetch(new Request('https://worker/admin/limits', {
        method, headers: { Authorization: 'Bearer ' + token }
      }), f.env);
      assert.equal(response.status, 401);
    }
  }
  const read = await worker.fetch(new Request('https://worker/admin/limits', {
    headers: { Authorization: 'Bearer admin-only' }
  }), f.env);
  assert.equal(read.status, 200);
  assert.equal((await read.json()).users.length, 2);
});

test('both limits persist across object restarts and preserve existing usage', async () => {
  const f = fixture();
  await f.reserve('test_user_dev');
  await f.reserve('test_user_prod');
  assert.equal((await f.save({ test_user_dev: 20, test_user_prod: 7 })).status, 200);
  f.restart();
  const snapshot = await (await f.limits()).json();
  assert.equal(snapshot.total, 2);
  assert.deepEqual(snapshot.users, [
    { userId: 'test_user_dev', limit: 20, used: 1, remaining: 19 },
    { userId: 'test_user_prod', limit: 7, used: 1, remaining: 6 }
  ]);
});

test('lowering or pausing a profile blocks only that profile; raising resumes it', async () => {
  const f = fixture();
  await f.reserve('test_user_prod');
  await f.save({ test_user_dev: 0, test_user_prod: 1 });
  assert.equal((await f.reserve('test_user_dev')).status, 429);
  assert.equal((await f.reserve('test_user_prod')).status, 429);
  assert.equal((await f.save({ test_user_dev: 2, test_user_prod: 3 }, 1)).status, 200);
  assert.equal((await f.reserve('test_user_dev')).status, 200);
  assert.equal((await f.reserve('test_user_prod')).status, 200);
});

test('invalid input and stale edits never overwrite the applied settings', async () => {
  const f = fixture();
  for (const value of [-1, 51, 1.5, '10', null]) {
    assert.equal((await f.save({ test_user_dev: value, test_user_prod: 5 })).status, 400);
  }
  assert.equal((await f.save({ test_user_dev: 10 })).status, 400);
  assert.equal((await f.save({ test_user_dev: 10, test_user_prod: 10 })).status, 200);
  assert.equal((await f.save({ test_user_dev: 1, test_user_prod: 1 })).status, 409);
  assert.equal((await (await f.limits()).json()).users[0].limit, 10);
});

test('concurrent reservations respect limits, failed requests release usage, global cap still applies', async () => {
  const f = fixture();
  await f.save({ test_user_dev: 2, test_user_prod: 10 });
  const responses = await Promise.all(['one', 'two', 'three'].map(id => f.reserve('test_user_dev', id)));
  assert.deepEqual(responses.map(r => r.status), [200, 200, 429]);
  await f.release('test_user_dev', 'one');
  assert.equal((await f.reserve('test_user_dev', 'four')).status, 200);
  const global = await f.reserve('test_user_prod', 'five', 2);
  assert.equal(global.status, 429);
  assert.equal((await global.json()).code, 'daily_limit');
});

test('oversized administrative requests are rejected', async () => {
  const f = fixture();
  const response = await worker.fetch(new Request('https://worker/admin/limits', {
    method: 'PUT', headers: { Authorization: 'Bearer admin-only' }, body: 'x'.repeat(1025)
  }), f.env);
  assert.equal(response.status, 413);
});

test('legacy local usage is included in DEV without duplicating counters', async () => {
  const f = fixture();
  f.seedUsage({ total: 6, users: { 'u:test-user': 6 }, events: [], errors: 0 });
  for (let i = 0; i < 2; i++) {
    const snapshot = await (await f.limits()).json();
    assert.equal(snapshot.total, 6);
    assert.deepEqual(snapshot.users[0], { userId: 'test_user_dev', limit: 10, used: 6, remaining: 4 });
    assert.equal(snapshot.users[1].used, 0);
  }
  await f.reserve('test_user_dev', 'new-request');
  let snapshot = await (await f.limits()).json();
  assert.equal(snapshot.total, 7);
  assert.equal(snapshot.users[0].used, 7);
  await f.release('test_user_dev', 'new-request');
  snapshot = await (await f.limits()).json();
  assert.equal(snapshot.total, 6);
  assert.equal(snapshot.users[0].used, 6);
  await f.save({ test_user_dev: 6, test_user_prod: 5 });
  assert.equal((await f.reserve('test_user_dev')).status, 429);
  assert.equal((await f.reserve('test_user_prod')).status, 200);
});


test('unified entrypoint serves assets and SPA routes without AI bindings or API quotas', async () => {
  const { default: main } = await import('./main.js');
  const requests = [];
  const env = { ASSETS: { fetch: async request => {
    requests.push(request);
    return new Response(request.method === 'HEAD' ? null : 'asset', { headers: { 'Content-Type': 'text/html' } });
  } } };
  for (const path of ['/', '/main-ABC.js', '/templates/pose-01.json', '/album']) {
    const request = new Request('https://nosia.example' + path);
    assert.equal(await (await main.fetch(request, env)).text(), 'asset');
    assert.equal(requests.at(-1), request);
  }
  assert.equal((await main.fetch(new Request('https://nosia.example/', { method: 'HEAD' }), env)).status, 200);
  assert.equal((await main.fetch(new Request('https://nosia.example/'), {})).status, 503);
  for (const path of ['/api/unknown', '/api/nosia/missing']) {
    const response = await main.fetch(new Request('https://nosia.example' + path), env);
    assert.equal(response.status, 404);
    assert.match(response.headers.get('Content-Type'), /json/);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  }
  assert.equal(requests.length, 5);
});

test('unified API aliases preserve authorization, limits, health and recovery isolation', async () => {
  const { default: main } = await import('./main.js');
  const f = fixture();
  f.env.ASSETS = { fetch() { assert.fail('API must not fall through to assets'); } };
  const send = (path, method = 'GET', token) => main.fetch(new Request('https://nosia.example' + path, {
    method, headers: token ? { Authorization: 'Bearer ' + token } : {}
  }), f.env);
  assert.equal((await send('/api/nosia/admin/limits')).status, 401);
  const limits = await send('/api/nosia/admin/limits', 'GET', 'admin-only');
  assert.equal(limits.status, 200);
  assert.deepEqual(await limits.json(), await (await f.limits()).json());
  assert.equal((await send('/api/nosia/admin/slots', 'GET', 'admin-only')).status, 200);
  assert.equal((await send('/api/nosia/admin/stats', 'GET', 'generation-only')).status, 401);
  assert.equal((await send('/api/nosia/generate', 'POST')).status, 401);
  assert.equal((await send('/', 'POST')).status, 401);
  assert.equal((await send('/api/nosia/generate')).status, 405);
  assert.equal((await send('/ai-test', 'POST')).status, 405);
  assert.equal((await send('/main.js', 'POST')).status, 405);
  assert.equal((await send('/api/nosia/health')).status, 200);
  const form = await (await send('/ai-test')).text();
  assert.ok(form.includes("fetch('/api/nosia/generate'"));
  assert.ok(form.includes('Изтегли PNG'));
});

function normalizedDeploymentConfig(source) {
  let section='';const ids=[];
  const normalized=source.replace(/\r\n/g,'\n').split('\n').map(line=>{
    if(line.trim().startsWith('['))section=line.trim();
    if(section!=='[[d1_databases]]'||!/^\s*database_id\s*=/.test(line))return line;
    const match=/^(\s*database_id\s*=\s*")([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})("\s*)$/i.exec(line);
    assert.ok(match,'D1 database_id must be a UUID');
    ids.push(match[2].toLowerCase());
    return match[1]+'<D1_UUID>'+match[3];
  }).join('\n');
  assert.equal(ids.length,2,'Exactly two D1 database IDs are required');
  assert.notEqual(ids[0],ids[1],'DEV and PROD must use distinct D1 databases');
  return normalized;
}

test('deployment config comparison permits only distinct D1 UUID substitutions', async () => {
  const example=await readFile(new URL('./wrangler.example.toml',import.meta.url),'utf8');
  const configured=example.replace('00000000-0000-0000-0000-000000000001','11111111-1111-4111-8111-111111111111')
    .replace('00000000-0000-0000-0000-000000000002','22222222-2222-4222-8222-222222222222');
  assert.equal(normalizedDeploymentConfig(configured),normalizedDeploymentConfig(example));
  assert.throws(()=>normalizedDeploymentConfig(example.replace('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001')),/distinct/);
  assert.throws(()=>normalizedDeploymentConfig(example.replace('00000000-0000-0000-0000-000000000001','invalid-id')),/UUID/);
  for(const [before,after] of [['DICTIONARY_DEV','DICTIONARY_OTHER'],['nosia-dictionary-prod','nosia-dictionary-dev'],['migrations_dir = "migrations"','migrations_dir = "other"'],['run_worker_first = true','run_worker_first = false'],['main = "main.js"','main = "worker.js"']]) {
    assert.notEqual(normalizedDeploymentConfig(example.replace(before,after)),normalizedDeploymentConfig(example));
  }
});

test('deployment config transfers state and routes assets through the unified entrypoint', async () => {
  const config = await readFile(new URL('./wrangler.toml', import.meta.url), 'utf8');
  const example = await readFile(new URL('./wrangler.example.toml', import.meta.url), 'utf8');
  assert.equal(normalizedDeploymentConfig(example), normalizedDeploymentConfig(config));
  assert.match(config, /name = "nosia"/);
  assert.match(config, /main = "main.js"/);
  assert.match(config, /directory = "\.\.\/dist\/nosia-cloudflare\/browser"/);
  assert.match(config, /binding = "ASSETS"/);
  assert.match(config, /run_worker_first = true/);
  assert.match(config, /not_found_handling = "single-page-application"/);
  assert.doesNotMatch(config, /new_sqlite_classes|deleted_classes|script_name/);
  for (const name of ['UsageLimiter', 'RequestGate']) {
    assert.ok(config.includes(`{ from = "${name}", from_script = "nosia-ai-test-1141", to = "${name}" }`));
  }
});
