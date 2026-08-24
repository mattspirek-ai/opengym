/* Tiny HTTP helpers shared by the serverless entrypoint and the route handlers.
   Mirrors the helpers in api/server.js but tolerant of Vercel having already
   parsed the request body into req.body. */

export function json(res, code, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(extraHeaders || {}) });
  res.end(body);
}

const MAX_BODY = 5 * 1024 * 1024;

export function readBody(req) {
  // Vercel's Node runtime usually parses JSON bodies into req.body already.
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      if (!req.body) return Promise.resolve({});
      try { return Promise.resolve(JSON.parse(req.body)); }
      catch { return Promise.reject(new Error('bad json')); }
    }
    if (Buffer.isBuffer(req.body)) {
      const s = req.body.toString('utf8');
      try { return Promise.resolve(s ? JSON.parse(s) : {}); }
      catch { return Promise.reject(new Error('bad json')); }
    }
    return Promise.resolve(req.body);
  }
  // Fallback: read the raw stream (matches the self-hosted server).
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', d => {
      size += d.length;
      if (size > MAX_BODY) { reject(new Error('body too large')); req.destroy(); return; }
      chunks.push(d);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}

export const b64uToBuf = s => Buffer.from(s, 'base64url');
