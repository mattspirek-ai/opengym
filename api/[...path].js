/* Vercel serverless entrypoint. A single catch-all function that dispatches every
   /api/* request through the shared routes table (lib/handlers.js). This keeps the
   backend logic in one place and identical in shape to the self-hosted server in
   api/server.js — which is left untouched so `docker compose up` still works. */
import { routes } from '../lib/handlers.js';
import { json } from '../lib/http.js';

export const config = { runtime: 'nodejs' };

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  const key = req.method + ' ' + url.pathname;
  const fn = routes[key];
  if (!fn) return json(res, 404, { error: 'not found' });
  try {
    await fn(req, res);
  } catch (e) {
    console.error(key, e);
    if (!res.headersSent) json(res, 500, { error: 'server error' });
  }
}
