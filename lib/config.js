/* Runtime config for the Vercel serverless backend.
   Everything comes from environment variables (there is no persistent disk on
   Vercel), unlike the self-hosted server which can generate secrets on first run. */

export const RP_ID = process.env.RP_ID || 'localhost';
export const ORIGIN = process.env.ORIGIN || 'http://localhost:8080';
export const RP_NAME = process.env.RP_NAME || 'openGym';

// Admins matched by uid; INVITE_ONLY gates new signups. Both default off.
export const ADMIN_UIDS = (process.env.ADMIN_UIDS || '').split(',').map(s => s.trim()).filter(Boolean);
export const INVITE_ONLY = /^(1|true|yes|on)$/i.test(process.env.INVITE_ONLY || '');

export const SESSION_DAYS = Math.max(1, +(process.env.SESSION_DAYS || 90) || 90);

// Secure cookies require HTTPS; on Vercel ORIGIN is always https.
export const SECURE = /^https:/i.test(ORIGIN) ? ' Secure;' : '';

// Signing key for session cookies. On the self-hosted server this lives in
// ./data/secret; here it MUST be provided as an env var so it is stable across
// serverless invocations and deployments (regenerating it would sign everyone out).
export const SESSION_SECRET = process.env.SESSION_SECRET || '';
if (!SESSION_SECRET) console.warn('SESSION_SECRET is not set — sessions will not work.');
