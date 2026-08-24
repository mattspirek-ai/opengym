/* Web Push (VAPID) + the daily "workout planned" reminder logic.
   On Vercel the VAPID keys come from env vars (no persistent ./data/vapid.json),
   and the reminder loop runs from a cron endpoint instead of setInterval. */
import webpush from 'web-push';
import { ORIGIN, SECURE } from './config.js';
import { subsForUser, deleteSub } from './store.js';

const PUB = process.env.VAPID_PUBLIC_KEY || '';
const PRIV = process.env.VAPID_PRIVATE_KEY || '';
const SUBJECT = process.env.VAPID_SUBJECT || (SECURE ? ORIGIN : 'mailto:admin@localhost');

let ready = false;
function ensureVapid() {
  if (ready) return;
  if (PUB && PRIV) { webpush.setVapidDetails(SUBJECT, PUB, PRIV); ready = true; }
}
export const vapidPublicKey = () => PUB;

export async function sendPush(userId, payload) {
  if (!PUB || !PRIV) return;
  ensureVapid();
  const subs = await subsForUser(userId);
  if (!subs.length) return;
  const body = JSON.stringify(payload);
  await Promise.all(subs.map(async sub => {
    try {
      await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, body, { urgency: 'high' });
    } catch (e) {
      console.error('push send failed', userId, e.statusCode, e.body || e.message);
      if (e.statusCode === 404 || e.statusCode === 410) await deleteSub(sub.endpoint);
    }
  }));
}

// Duplicated from frontend/src/lib/history.js effectiveRoutineId — tiny pure helper.
export function effectiveRoutineId(S, iso) {
  const ov = S.dayPlan?.[iso];
  if (ov === 'rest') return null;
  if (ov && S.routines?.some(r => r.id === ov)) return ov;
  const wd = new Date(iso + 'T12:00:00').getDay();
  return S.week?.[wd] || null;
}

// "now" in an arbitrary IANA zone, so each user's reminder fires by their own clock.
export function userNow(tz) {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz, hour12: false,
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
    }).formatToParts(new Date());
    const g = t => parts.find(p => p.type === t)?.value;
    return { date: `${g('year')}-${g('month')}-${g('day')}`, hhmm: `${g('hour')}:${g('minute')}` };
  } catch { return null; }
}
