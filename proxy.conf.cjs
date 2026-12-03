// Local development only. Never bundle the secret into Angular.
const secret = process.env.NOSIA_TEST_SECRET;
module.exports = {
  '/api/nosia/generate': {
    target: 'https://nosia-ai-test-1141.dbzahariev.workers.dev',
    secure: true,
    changeOrigin: true,
    rewrite: () => '/',
    bypass(req, res) {
      if (!secret) { res.writeHead(503); res.end('NOSIA_TEST_SECRET is not set'); return true; }
      if (req.method !== 'POST' || req.headers['x-nosia-local'] !== '1') { res.writeHead(403); res.end('Forbidden'); return true; }
      const origin = req.headers.origin;
      if (origin && origin !== 'http://' + req.headers.host) { res.writeHead(403); res.end('Forbidden'); return true; }
      return false;
    },
    configure(proxy) {
      proxy.on('proxyReq', (out, req) => {
        out.removeHeader('authorization');
        out.setHeader('Authorization', 'Bearer ' + (secret || ''));
        out.setHeader('X-Nosia-User-Id', 'test-user');
      });
    }
  }
};
