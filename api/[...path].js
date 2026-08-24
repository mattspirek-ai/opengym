/* Vercel serverless entrypoint. A single catch-all function that dispatches every
   /api/* request through the shared routes table (lib/handlers.js). This keeps the
   backend logic in one place and identical in shape to the self-hosted server in
   api/server.js — which is left untouched so `docker compose up` still works.

   Nested routes (/api/register/options, /api/push/public-key, …) only reach this
   function because vercel.json rewrites /api/:path* here — plain (non-framework)
   Vercel functions don't auto-route nested paths to a [...path] catch-all. The
   original request path is preserved in req.url; req.query.path (the [...path]
   segments) is used as a belt-and-braces fallback. */
import { routes } from '../lib/handlers.js';
import { json } from '../lib/http.js';

export const config = { runtime: 'nodejs' };

function resolvePathname(req) {
  const pathname = new URL(req.url, 'http://x').pathname;
  if (routes[req.method + ' ' + pathname]) return pathname; // original path is concrete
  // Fallback: reconstruct from the catch-all param if the URL was rewritten away.
  const p = req.query?.path;
  if (p) return '/api/' + (Array.isArray(p) ? p.join('/') : p);
  return pathname;
}

export default async function handler(req, res) {
  const pathname = resolvePathname(req);
  const key = req.method + ' ' + pathname;
  const fn = routes[key];
  if (!fn) return json(res, 404, { error: 'not found' });
  try {
    await fn(req, res);
  } catch (e) {
    console.error(key, e);
    if (!res.headersSent) json(res, 500, { error: 'server error' });
  }
}
