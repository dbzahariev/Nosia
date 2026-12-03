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
      return null;
    }
  }
  return null;
}

export async function secureRequest(request, env, handler) {
  let gate; let lease;
  try {
    if (!env.REQUEST_GATE) return failure('Request protection is not configured', 503);
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip));
    const client = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
    if (env.EDGE_RATE_LIMITER && !(await env.EDGE_RATE_LIMITER.limit({ key: client })).success) {
      return failure('Too many requests', 429, { 'Retry-After': '60' });
    }
    gate = env.REQUEST_GATE.getByName('global');
    async function check(action, body = {}) {
      return gate.fetch('https://request-gate/' + action, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client, ...body })
      });
    }
    const entry = await check('entry');
    if (!entry.ok) return entry;
    const path = new URL(request.url).pathname;
    if (request.method === 'GET' && ['/', '/health'].includes(path)) return handler(request, env, null);
    const role = path === '/admin/limits' ? 'limits' : path === '/admin/stats' ? 'stats' : path === '/' ? 'generation' : null;
    if (!role) return failure('Not found', 404);
    const methods = role === 'limits' ? ['GET', 'PUT'] : role === 'stats' ? ['GET'] : ['POST'];
    if (!methods.includes(request.method)) return failure('Method not allowed', 405, { Allow: methods.join(', ') });
    const identity = await authenticate(request, env, role);
    if (identity === 'unconfigured') return failure('Distinct credentials must be configured for each role', 503);
    if (!identity) {
      const failed = await check('failed');
      return failed.ok ? failure('Unauthorized', 401) : failed;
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
    if (!['/entry', '/failed', '/acquire', '/release'].includes(action)) return failure('Not found', 404);
    const now = Date.now();
    const windowMs = positive(this.env.RATE_WINDOW_SECONDS, 60) * 1000;
    const result = await this.ctx.storage.transaction(async tx => {
      const state = await tx.get('gate') || { buckets: {}, leases: {} };
      for (const [key, bucket] of Object.entries(state.buckets)) if (bucket.until <= now) delete state.buckets[key];
      const bucket = key => state.buckets[key] || { count: 0, until: now + windowMs };
      const exceeded = (key, limit) => bucket(key).count >= limit;
      const retry = key => Math.max(1, Math.ceil((bucket(key).until - now) / 1000));
      const increment = key => { const b = bucket(key); b.count++; state.buckets[key] = b; };
      const reject = seconds => ({ status: 429, retry: seconds });
      let output = { status: 200 };
      if (action === '/entry') {
        const checks = [
          ['requests', positive(this.env.RATE_GLOBAL_PER_WINDOW, 120)],
          ['ip:' + input.client, positive(this.env.RATE_IP_PER_WINDOW, 30)],
          ['failures', positive(this.env.RATE_AUTH_GLOBAL_PER_WINDOW, 60)],
          ['bad:' + input.client, positive(this.env.RATE_AUTH_IP_PER_WINDOW, 5)]
        ];
        const blocked = checks.find(([key, limit]) => exceeded(key, limit));
        if (blocked) output = reject(retry(blocked[0]));
        else { increment('requests'); increment('ip:' + input.client); }
      } else if (action === '/failed') {
        increment('failures'); increment('bad:' + input.client);
        if (exceeded('failures', positive(this.env.RATE_AUTH_GLOBAL_PER_WINDOW, 60)) || exceeded('bad:' + input.client, positive(this.env.RATE_AUTH_IP_PER_WINDOW, 5))) output = reject(retry('bad:' + input.client));
      } else if (action === '/acquire') {
        if (!['test_user_dev', 'test_user_prod', 'limits-admin', 'stats-admin'].includes(input.role)) return { status: 400 };
        const generation = input.role.startsWith('test_user_');
        const rateKey = 'role:' + input.role;
        if (exceeded(rateKey, positive(generation ? this.env.RATE_GENERATION_PER_WINDOW : this.env.RATE_ADMIN_PER_WINDOW, generation ? 6 : 30))) output = reject(retry(rateKey));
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
            increment(rateKey); output.lease = lease;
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
