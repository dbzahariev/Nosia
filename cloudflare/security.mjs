export function positive(value, fallback) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

export function failure(message, status, headers = {}) {
  return Response.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
}

export async function readBody(request, maximum, timeoutMs) {
  const declared = request.headers.get('Content-Length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > maximum)) {
    throw { status: 413, message: 'Request body exceeds the allowed size' };
  }
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject({ status: 408, message: 'Upload time limit exceeded' }), timeoutMs);
  });
  try {
    const chunks = []; let size = 0;
    while (true) {
      const { done, value } = await Promise.race([reader.read(), expired]);
      if (done) break;
      size += value.byteLength;
      if (size > maximum) throw { status: 413, message: 'Request body exceeds the allowed size' };
      chunks.push(value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally { clearTimeout(timer); }
}

async function authenticate(request, env, role) {
  const match = /^Bearer ([^\s]+)$/i.exec(request.headers.get('Authorization') || '');
  if (!match) return null;
  const credentials = [env.DEV_GENERATION_SECRET, env.PROD_GENERATION_SECRET, env.DEV_ADMIN_SECRET, env.ADMIN_SECRET];
  // Missing generation configuration or reused secrets must not create ambiguous roles.
  if (role === 'generation' && (!credentials[0] || !credentials[1])) return 'unconfigured';
  const configured = credentials.filter(Boolean);
  if (new Set(configured).size !== configured.length) return 'unconfigured';
  const tokenHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(match[1])));
  for (const [index, value] of credentials.entries()) {
    if (!value) continue;
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
    let difference = 0;
    for (let i = 0; i < digest.length; i++) difference |= digest[i] ^ tokenHash[i];
    if (difference === 0) {
      if (role === 'generation' && index < 2) return index === 0 ? 'test_user_dev' : 'test_user_prod';
      if (role === 'limits' && index === 2) return 'limits-admin';
      if (role === 'stats' && index === 3) return 'stats-admin';
      if (role === 'recovery' && index === 2) return 'recovery-admin';
      return null;
    }
  }
  return null;
}

export async function secureRequest(request, env, handler) {
  let gate; let lease;
  try {
    if (!env.REQUEST_GATE) return failure('Request protection is not configured', 503);
    // IP data goes only to Cloudflare's native limiter, never to our Durable Object.
    async function edge(scope) {
      if (!env.EDGE_RATE_LIMITER) return failure('Edge protection is not configured', 503);
      const key = scope + ':' + (request.headers.get('CF-Connecting-IP') || 'unknown');
      return (await env.EDGE_RATE_LIMITER.limit({ key })).success ? null :
        failure('Too many requests', 429, { 'Retry-After': '60' });
    }
    gate = env.REQUEST_GATE.getByName('global');
    async function check(action, body = {}) {
      return gate.fetch('https://request-gate/' + action, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      });
    }
    const path = new URL(request.url).pathname;
    if (request.method === 'GET' && ['/', '/health'].includes(path)) return await edge('public') || handler(request, env, null);
    const role = path === '/admin/slots' ? 'recovery' : path === '/admin/limits' ? 'limits' : path === '/admin/stats' ? 'stats' : path === '/' ? 'generation' : null;
    if (!role) return await edge('invalid') || failure('Not found', 404);
    const methods = role === 'recovery' ? ['GET', 'DELETE'] : role === 'limits' ? ['GET', 'PUT'] : role === 'stats' ? ['GET'] : ['POST'];
    if (!methods.includes(request.method)) return await edge('invalid') || failure('Method not allowed', 405, { Allow: methods.join(', ') });
    const identity = await authenticate(request, env, role);
    if (identity === 'unconfigured') return failure('Distinct credentials must be configured for each role', 503);
    if (!identity) {
      return await edge('invalid') || failure('Unauthorized', 401);
    }
    // Valid credentials bypass anonymous/public quotas, including for administrators.
    if (role === 'recovery') {
      let body = {};
      if (request.method === 'DELETE') {
        try { body = JSON.parse(new TextDecoder().decode(await readBody(request, 1024, positive(env.UPLOAD_TIMEOUT_MS, 20000)))); }
        catch (error) { return failure('Invalid recovery request', error?.status || 400); }
        if (!body || Object.keys(body).sort().join(',') !== 'confirmStopped,lease,startedAt' ||
            body.confirmStopped !== true || typeof body.lease !== 'string' ||
            !/^[0-9a-f-]{36}$/.test(body.lease) || !Number.isSafeInteger(body.startedAt)) return failure('Explicit stopped-operation confirmation and exact slot are required', 400);
      }
      return await check(request.method === 'GET' ? 'inspect' : 'recover', body);
    }
    const admitted = await check('acquire', { role: identity });
    if (!admitted.ok) return admitted;
    lease = (await admitted.json()).lease;
    return await handler(request, env, identity);
  } catch (error) {
    return failure(error?.status === 408 ? 'Upload time limit exceeded' : 'Request protection unavailable', error?.status || 503);
  } finally {
    if (lease && gate) {
      try { await gate.fetch('https://request-gate/release', { method: 'POST', body: JSON.stringify({ lease }) }); }
      catch { /* Fail closed: a lost release keeps the slot reserved. Never expire running AI slots. */ }
    }
  }
}

export class RequestGate {
  constructor(ctx, env) { this.ctx = ctx; this.env = env; }
  async fetch(request) {
    const action = new URL(request.url).pathname;
    const input = await request.json();
    if (!['/inspect', '/recover', '/acquire', '/release'].includes(action)) return failure('Not found', 404);
    const now = Date.now();
    const windowMs = positive(this.env.RATE_WINDOW_SECONDS, 60) * 1000;
    const result = await this.ctx.storage.transaction(async tx => {
      const state = await tx.get('gate') || { buckets: {}, leases: {} };
      // Remove only obsolete IP buckets; preserve leases and unrelated/daily data.
      for (const [key, bucket] of Object.entries(state.buckets)) if (key.startsWith('ip:') || key.startsWith('bad:') || bucket.until <= now) delete state.buckets[key];
      const bucket = key => state.buckets[key] || { count: 0, until: now + windowMs };
      const exceeded = (key, limit) => bucket(key).count >= limit;
      const retry = key => Math.max(1, Math.ceil((bucket(key).until - now) / 1000));
      const increment = key => { const b = bucket(key); b.count++; state.buckets[key] = b; };
      const reject = seconds => ({ status: 429, retry: seconds });
      let output = { status: 200 };
      if (action === '/inspect' || action === '/recover') {
        const key = 'role:recovery-admin';
        if (exceeded(key, positive(this.env.RATE_ADMIN_PER_WINDOW, 30))) output = reject(retry(key));
        else {
          increment(key);
          if (action === '/inspect') output.slots = Object.entries(state.leases).map(([lease, { role, group, startedAt }]) => ({ lease, role, group, startedAt }));
          else if (input.confirmStopped !== true || !state.leases[input.lease] || state.leases[input.lease].startedAt !== input.startedAt) output = { status: 409 };
          else { delete state.leases[input.lease]; output.released = input.lease; }
        }
      } else if (action === '/acquire') {
        if (!['test_user_dev', 'test_user_prod', 'limits-admin', 'stats-admin'].includes(input.role)) return { status: 400 };
        const generation = input.role.startsWith('test_user_');
        const rateKey = 'role:' + input.role;
        if (generation && exceeded('requests', positive(this.env.RATE_GLOBAL_PER_WINDOW, 120))) output = reject(retry('requests'));
        else if (exceeded(rateKey, positive(generation ? this.env.RATE_GENERATION_PER_WINDOW : this.env.RATE_ADMIN_PER_WINDOW, generation ? 6 : 30))) output = reject(retry(rateKey));
        else {
          const active = Object.values(state.leases);
          const group = generation ? 'generation' : 'admin';
          const groupMaximum = positive(generation ? this.env.MAX_CONCURRENT_GENERATIONS : this.env.MAX_CONCURRENT_ADMIN, 2);
          const profileMaximum = positive(this.env.MAX_CONCURRENT_PER_PROFILE, 1);
          if (active.filter(item => item.group === group).length >= groupMaximum ||
              (generation && active.filter(item => item.role === input.role).length >= profileMaximum)) output = reject(5);
          else {
            const lease = crypto.randomUUID();
            state.leases[lease] = { role: input.role, group, startedAt: now };
            increment(rateKey); if (generation) increment('requests'); output.lease = lease;
          }
        }
      } else delete state.leases[input.lease];
      await tx.put('gate', state);
      return output;
    });
    if (result.status === 429) return failure('Too many requests', 429, { 'Retry-After': String(result.retry) });
    return Response.json(result, { status: result.status, headers: { 'Cache-Control': 'no-store' } });
  }
}
