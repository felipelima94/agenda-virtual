import { sync } from './api.js';
import { assets } from './assets.js';

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/sync') {
      return sync(request, env.DB, request.headers.get('oai-authenticated-user-id'));
    }
    const asset = assets[pathname];
    if (!asset) return new Response('Página inexistente', { status: 404 });
    const [mime, base64] = asset;
    return new Response(Uint8Array.from(atob(base64), char => char.charCodeAt(0)), {
      headers: { 'Content-Type': mime, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' },
    });
  },
};
