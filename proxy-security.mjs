export function positive(value, fallback) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

export function readIncoming(req, maximum, timeoutMs) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    const cleanup = () => { clearTimeout(timer); req.off('data', data); req.off('end', end); req.off('error', error); req.off('aborted', aborted); };
    const error = cause => { cleanup(); req.pause(); reject(cause); };
    const aborted = () => error({ status: 400, message: 'Upload aborted' });
    const data = chunk => {
      size += chunk.length;
      if (size > maximum) return error({ status: 413, message: 'Request body exceeds the allowed size' });
      chunks.push(chunk);
    };
    const end = () => { cleanup(); resolve(Buffer.concat(chunks)); };
    const timer = setTimeout(() => error({ status: 408, message: 'Upload time limit exceeded' }), timeoutMs);
    const declared = req.headers['content-length'];
    if (declared !== undefined && (!/^\d+$/.test(declared) || Number(declared) > maximum)) {
      error({ status: 413, message: 'Request body exceeds the allowed size' }); return;
    }
    req.on('data', data); req.on('end', end); req.on('error', error); req.on('aborted', aborted);
  });
}

export function createLocalGate(env) {
  let until = 0; let requests = 0; let failures = 0;
  const roles = {}; const active = { generation: 0, admin: 0 };
  const windowMs = positive(env.RATE_WINDOW_SECONDS, 60) * 1000;
  function refresh() { if (Date.now() >= until) { until = Date.now() + windowMs; requests = 0; failures = 0; for (const key of Object.keys(roles)) delete roles[key]; } }
  const retry = () => Math.max(1, Math.ceil((until - Date.now()) / 1000));
  return {
    enter() {
      refresh();
      if (requests >= positive(env.RATE_IP_PER_WINDOW, 30) || failures >= positive(env.RATE_AUTH_IP_PER_WINDOW, 5)) return retry();
      requests++; return 0;
    },
    failed() { refresh(); failures++; return failures >= positive(env.RATE_AUTH_IP_PER_WINDOW, 5) ? retry() : 0; },
    acquire(role) {
      refresh();
      if ((roles[role] || 0) >= positive(role === 'generation' ? env.RATE_GENERATION_PER_WINDOW : env.RATE_ADMIN_PER_WINDOW, role === 'generation' ? 6 : 30)) return { retry: retry() };
      if (active[role] >= positive(role === 'generation' ? env.MAX_CONCURRENT_PER_PROFILE : env.MAX_CONCURRENT_ADMIN, role === 'generation' ? 1 : 2)) return { retry: 5 };
      active[role]++; roles[role] = (roles[role] || 0) + 1;
      let released = false;
      return { release() { if (!released) { active[role]--; released = true; } } };
    }
  };
}
