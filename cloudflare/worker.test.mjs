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
