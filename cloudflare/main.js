import api from './worker.js';
import { dictionaryRequest } from './dictionary.mjs';
export { UsageLimiter, RequestGate } from './worker.js';

const API_PATHS = new Map([
  ['/api/nosia/generate', '/'],
  ['/api/nosia/health', '/health'],
  ['/api/nosia/admin/limits', '/admin/limits'],
  ['/api/nosia/admin/stats', '/admin/stats'],
  ['/api/nosia/admin/slots', '/admin/slots'],
  ['/ai-test', '/'],
]);

export default {
  async fetch(request, env) {
    const dictionary = await dictionaryRequest(request, env);
    if (dictionary) return dictionary;
    const url = new URL(request.url);
    const mapped = API_PATHS.get(url.pathname);
    if (mapped !== undefined) {
      const methods = url.pathname === '/api/nosia/generate' ? ['POST'] : url.pathname === '/ai-test' ? ['GET'] : null;
      if (methods && !methods.includes(request.method)) {
        return Response.json({ error: 'Непозволен метод.' }, { status: 405, headers: { Allow: methods.join(', '), 'Cache-Control': 'no-store' } });
      }
      // Reuse the complete authorization and request-limiting pipeline.
      url.pathname = mapped;
      return api.fetch(new Request(url, request), env);
    }
    // Keep existing backend clients working during the coordinated cutover.
    if (url.pathname === '/health' || url.pathname === '/admin' || url.pathname.startsWith('/admin/') ||
        (url.pathname === '/' && request.method === 'POST')) return api.fetch(request, env);
    // Unknown API paths must never become an HTML SPA response.
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      return Response.json({ error: 'Непознат API адрес.' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
    }
    if (!['GET', 'HEAD'].includes(request.method)) {
      return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
    }
    if (!env.ASSETS) return new Response('Статичните ресурси не са конфигурирани.', { status: 503 });
    return env.ASSETS.fetch(request);
  }
};
