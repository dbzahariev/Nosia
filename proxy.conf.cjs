// Local development only. Never bundle the secret into Angular.
const secret = process.env.NOSIA_TEST_SECRET;
module.exports = {
  '/api/nosia/generate': {
    target: 'https://nosia-ai-test-1141.dbzahariev.workers.dev',
    secure: true,
    changeOrigin: true,
    rewrite: () => '/',
    bypass(req) {
      if (!secret) return 503;
      if (req.method !== 'POST' || req.headers['x-nosia-local'] !== '1') return 403;
      const origin = req.headers.origin;
      if (origin && origin !== 'http://' + req.headers.host) return 403;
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
