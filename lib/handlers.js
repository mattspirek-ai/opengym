/* Route handlers — a faithful port of the routes table in api/server.js, but
   backed by Supabase (lib/store.js) instead of JSON files, and with the two
   background mechanisms adapted for serverless:
     - the daily reminder loop becomes GET /api/cron/reminders (Vercel Cron)
     - the rest-timer push (setTimeout) can't survive a function ending, so the
       endpoints are accepted no-ops; the on-screen rest timer still works.  */
import crypto from 'node:crypto';
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse
} from '@simplewebauthn/server';

import { RP_ID, ORIGIN, RP_NAME, INVITE_ONLY } from './config.js';
import { json, readBody, b64uToBuf } from './http.js';
import {
  readSession, requireAdmin, isAdmin, sessionVersion, sessionCookie, clearCookie
} from './session.js';
import {
  getUser, userCount, insertUser, updateUser, listUsers,
  getCred, insertCred, updateCredCounter,
  getState, putState, allStates,
  upsertSub, deleteUserSub, userHasSub, subUserIds,
  listInvites, validInvite, getInvite, insertInvite, updateInvite, deleteInvite, inviteCodeExists,
  putChallenge, takeChallenge,
  setPresence, deletePresence, allPresence
} from './store.js';
import { sendPush, vapidPublicKey, effectiveRoutineId, userNow } from './push.js';

const PRESENCE_TTL = 70000;

function newChallengeId() { return crypto.randomBytes(16).toString('base64url'); }
function putChallengeRow(data) {
  const cid = newChallengeId();
  return putChallenge({ cid, exp: Date.now() + 5 * 60000, ...data }).then(() => cid);
}
function livePresence(row) {
  if (!row) return null;
  if (Date.now() - row.updated_at > PRESENCE_TTL) return null;
  return row.data;
}
// app-facing shape of a user record
const pubUser = u => ({ id: u.id, name: u.name, admin: isAdmin(u) });

// Shape guard for a pushed state: it overwrites a profile's whole history, so a corrupt or
// non-openGym payload must not be stored. Not full schema validation — just that the object's
// log-shaped collections, when present, are arrays. (Mirrors validState in api/server.js.)
function validState(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return false;
  for (const k of ['workouts', 'bodyweight', 'routines', 'customEx']) {
    if (s[k] !== undefined && !Array.isArray(s[k])) return false;
  }
  return true;
}

export const routes = {
  'GET /api/health': async (req, res) => json(res, 200, { ok: true, users: await userCount() }),

  'GET /api/config': async (req, res) => json(res, 200, { invite_only: INVITE_ONLY }),

  'GET /api/me': async (req, res) => {
    const user = await readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    json(res, 200, { user: pubUser(user) });
  },

  'POST /api/register/options': async (req, res) => {
    const body = await readBody(req);
    const name = String(body.name || '').trim().slice(0, 40);
    if (!name) return json(res, 400, { error: 'name required' });
    const code = String(body.code || '').trim().toUpperCase();
    if (INVITE_ONLY && !(await validInvite(code)))
      return json(res, 403, { error: 'a valid invite code is required' });
    const uid = crypto.randomBytes(12).toString('base64url');
    const options = await generateRegistrationOptions({
      rpName: RP_NAME, rpID: RP_ID,
      userID: Buffer.from(uid), userName: name, userDisplayName: name,
      attestationType: 'none',
      authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' },
      excludeCredentials: []
    });
    const cid = await putChallengeRow({ challenge: options.challenge, name, uid, code });
    json(res, 200, { cid, options });
  },

  'POST /api/register/verify': async (req, res) => {
    const body = await readBody(req);
    const c = await takeChallenge(body.cid);
    if (!c || !c.uid) return json(res, 400, { error: 'challenge expired — try again' });
    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response: body.credential,
        expectedChallenge: c.challenge,
        expectedOrigin: ORIGIN,
        expectedRPID: RP_ID,
        requireUserVerification: false
      });
    } catch (e) { return json(res, 400, { error: 'verification failed: ' + e.message }); }
    if (!verification.verified) return json(res, 400, { error: 'not verified' });
    const { credential } = verification.registrationInfo;
    if (await getCred(credential.id)) return json(res, 409, { error: 'credential already registered' });
    // Re-check the invite at the last moment, then burn it.
    let invite = null;
    if (INVITE_ONLY) {
      invite = await validInvite(c.code);
      if (!invite) return json(res, 403, { error: 'invite code is no longer valid — ask for a new one' });
    }
    const created = new Date().toISOString();
    const user = { id: c.uid, name: c.name, created };
    if (invite) user.invited_by = invite.code;
    await insertUser(user);
    if (invite) await updateInvite(invite.code, { used_by: user.id, used_at: created });
    await insertCred({
      id: credential.id, user_id: user.id,
      public_key: Buffer.from(credential.publicKey).toString('base64url'),
      counter: credential.counter || 0,
      transports: body.credential?.response?.transports || []
    });
    json(res, 200, { user: pubUser(user) }, { 'Set-Cookie': sessionCookie(user) });
  },

  'POST /api/login/options': async (req, res) => {
    const options = await generateAuthenticationOptions({
      rpID: RP_ID, userVerification: 'preferred', allowCredentials: []
    });
    const cid = await putChallengeRow({ challenge: options.challenge });
    json(res, 200, { cid, options });
  },

  'POST /api/login/verify': async (req, res) => {
    const body = await readBody(req);
    const c = await takeChallenge(body.cid);
    if (!c) return json(res, 400, { error: 'challenge expired — try again' });
    const cred = await getCred(body.credential?.id);
    if (!cred) return json(res, 404, { error: 'unknown passkey — create a profile first' });
    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response: body.credential,
        expectedChallenge: c.challenge,
        expectedOrigin: ORIGIN,
        expectedRPID: RP_ID,
        requireUserVerification: false,
        credential: {
          id: cred.id,
          publicKey: b64uToBuf(cred.public_key),
          counter: Number(cred.counter),
          transports: cred.transports
        }
      });
    } catch (e) { return json(res, 400, { error: 'verification failed: ' + e.message }); }
    if (!verification.verified) return json(res, 400, { error: 'not verified' });
    await updateCredCounter(cred.id, verification.authenticationInfo.newCounter);
    const user = await getUser(cred.user_id);
    if (!user) return json(res, 500, { error: 'user missing' });
    if (user.disabled) return json(res, 403, { error: 'this account has been disabled' });
    json(res, 200, { user: pubUser(user) }, { 'Set-Cookie': sessionCookie(user) });
  },

  'POST /api/logout': async (req, res) => json(res, 200, { ok: true }, { 'Set-Cookie': clearCookie }),

  'POST /api/logout/all': async (req, res) => {
    const user = await readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    await updateUser(user.id, { sv: sessionVersion(user) + 1 });
    json(res, 200, { ok: true }, { 'Set-Cookie': clearCookie });
  },

  'GET /api/data': async (req, res) => {
    const user = await readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const state = await getState(user.id);
    json(res, 200, { state: state ?? null });
  },

  'PUT /api/data': async (req, res) => {
    const user = await readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const body = await readBody(req);
    if (!validState(body.state)) return json(res, 400, { error: 'invalid state' });
    delete body.state.active; // in-progress workouts stay device-local
    await putState(user.id, body.state, body.state._ts || null);
    json(res, 200, { ok: true, ts: body.state._ts || null });
  },

  'GET /api/push/public-key': async (req, res) => json(res, 200, { key: vapidPublicKey() }),

  'POST /api/push/subscribe': async (req, res) => {
    const user = await readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const body = await readBody(req);
    const sub = body.subscription;
    if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) return json(res, 400, { error: 'invalid subscription' });
    await upsertSub({ endpoint: sub.endpoint, user_id: user.id, keys: sub.keys, created: new Date().toISOString() });
    json(res, 200, { ok: true });
  },

  'POST /api/push/unsubscribe': async (req, res) => {
    const user = await readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const body = await readBody(req);
    await deleteUserSub(user.id, body.endpoint);
    json(res, 200, { ok: true });
  },

  'POST /api/push/test': async (req, res) => {
    const user = await readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    await sendPush(user.id, { title: 'openGym', body: 'Test notification ✅ — this is what alerts look like.', tag: 'test' });
    json(res, 200, { ok: true });
  },

  // Rest-timer background push relied on an in-process setTimeout, which cannot
  // survive a serverless function returning. The on-screen rest timer is unaffected;
  // these endpoints stay so the client's fire-and-forget calls succeed.
  'POST /api/push/rest-timer': async (req, res) => {
    const user = await readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    json(res, 200, { ok: true, scheduled: false });
  },
  'POST /api/push/rest-timer/cancel': async (req, res) => {
    const user = await readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    json(res, 200, { ok: true });
  },

  'POST /api/activity': async (req, res) => {
    const user = await readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    const body = await readBody(req);
    if (body.active) {
      await setPresence(user.id, {
        name: String(body.name || '').slice(0, 60),
        exIdx: +body.exIdx || 0, exTotal: +body.exTotal || 0,
        setsDone: +body.setsDone || 0, setsTotal: +body.setsTotal || 0,
        startedAt: +body.startedAt || Date.now()
      });
    } else await deletePresence(user.id);
    json(res, 200, { ok: true });
  },

  /* ---------- admin dashboard ---------- */
  'GET /api/admin/users': async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const [users, states, subIds, presence] = await Promise.all([
      listUsers(), allStates(), subUserIds(), allPresence()
    ]);
    const stateBy = new Map(states.map(s => [s.user_id, s.state || {}]));
    const presBy = new Map(presence.map(p => [p.user_id, p]));
    const out = users.map(u => {
      const S = stateBy.get(u.id) || {};
      const workouts = S.workouts || [];
      const last = workouts[workouts.length - 1];
      return {
        id: u.id, name: u.name, created: u.created || null,
        disabled: !!u.disabled, admin: isAdmin(u), invitedBy: u.invited_by || null,
        workouts: workouts.length,
        lastWorkout: last ? last.d : null,
        lastSync: S._ts || null,
        hasPush: subIds.has(u.id),
        live: livePresence(presBy.get(u.id))
      };
    });
    json(res, 200, { users: out, invite_only: INVITE_ONLY, now: Date.now() });
  },

  'GET /api/admin/user': async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const id = new URL(req.url, 'http://x').searchParams.get('id');
    const u = await getUser(id);
    if (!u) return json(res, 404, { error: 'no such user' });
    const S = (await getState(u.id)) || {};
    json(res, 200, {
      user: { id: u.id, name: u.name, created: u.created || null, disabled: !!u.disabled, admin: isAdmin(u), invitedBy: u.invited_by || null },
      unit: S.unit || 'kg',
      lastSync: S._ts || null,
      routines: (S.routines || []).map(r => ({ id: r.id, name: r.name, emoji: r.emoji, count: (r.ex || []).length })),
      bodyweight: S.bodyweight || [],
      workouts: (S.workouts || []).slice().reverse()
    });
  },

  'POST /api/admin/user/disable': async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const body = await readBody(req);
    const u = await getUser(body.id);
    if (!u) return json(res, 404, { error: 'no such user' });
    if (isAdmin(u)) return json(res, 400, { error: 'cannot disable an admin' });
    const disabled = !!body.disabled;
    await updateUser(u.id, { disabled });
    if (disabled) await deletePresence(u.id);
    json(res, 200, { ok: true, id: u.id, disabled });
  },

  'GET /api/admin/invites': async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const invites = await listInvites();
    const users = await listUsers();
    const nameBy = new Map(users.map(u => [u.id, u.name]));
    const out = invites.map(i => ({
      code: i.code, note: i.note, createdBy: i.created_by, created: i.created,
      usedBy: i.used_by, usedAt: i.used_at, revoked: i.revoked,
      usedByName: i.used_by ? (nameBy.get(i.used_by) || null) : null
    }));
    json(res, 200, { invites: out, invite_only: INVITE_ONLY });
  },

  'POST /api/admin/invites/new': async (req, res) => {
    const admin = await requireAdmin(req, res); if (!admin) return;
    const body = await readBody(req);
    let code;
    do { code = crypto.randomBytes(8).toString('hex').toUpperCase(); } while (await inviteCodeExists(code));
    const invite = { code, note: String(body.note || '').slice(0, 60), created_by: admin.id, created: new Date().toISOString() };
    await insertInvite(invite);
    json(res, 200, { invite: { code: invite.code, note: invite.note, createdBy: invite.created_by, created: invite.created } });
  },

  'POST /api/admin/invites/revoke': async (req, res) => {
    if (!(await requireAdmin(req, res))) return;
    const body = await readBody(req);
    const inv = await getInvite(String(body.code || '').toUpperCase());
    if (!inv) return json(res, 404, { error: 'no such code' });
    if (inv.used_by) return json(res, 400, { error: 'already used — cannot revoke' });
    await deleteInvite(inv.code);
    json(res, 200, { ok: true });
  },

  /* ---------- cron: daily "workout planned" reminder (Vercel Cron) ---------- */
  // Replaces the setInterval loop in the self-hosted server. Vercel sends
  // `Authorization: Bearer <CRON_SECRET>` when CRON_SECRET is set; we verify it.
  'GET /api/cron/reminders': async (req, res) => {
    const secret = process.env.CRON_SECRET;
    if (secret && req.headers.authorization !== 'Bearer ' + secret)
      return json(res, 401, { error: 'unauthorized' });
    const [users, subIds] = await Promise.all([listUsers(), subUserIds()]);
    let fired = 0;
    for (const user of users) {
      if (!subIds.has(user.id)) continue;
      const S = await getState(user.id);
      if (!S?.reminder?.on) continue;
      const now = userNow(S.reminder.tz || 'UTC');
      if (!now || S.reminder.time !== now.hhmm) continue;
      if (user.last_reminder === now.date) continue;
      if ((S.workouts || []).some(w => w.d === now.date)) continue;
      const rid = effectiveRoutineId(S, now.date);
      if (!rid) continue;
      const routine = (S.routines || []).find(r => r.id === rid);
      await updateUser(user.id, { last_reminder: now.date });
      await sendPush(user.id, {
        title: routine ? `${routine.emoji || '🏋️'} ${routine.name} today` : 'Workout planned today',
        body: "It's on your plan — let's go 💪",
        tag: 'day-reminder'
      });
      fired++;
    }
    json(res, 200, { ok: true, fired });
  }
};
