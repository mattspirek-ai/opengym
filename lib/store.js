/* Data access — the Supabase-backed replacement for the JSON-file storage in
   api/server.js. Each function is one PostgREST call. Column names are snake_case
   in Postgres; the few app-facing camelCase fields (invitedBy, usedBy, …) are
   mapped in the handlers, not here. */
import { supa } from './db.js';

/* ---------- users ---------- */
export async function getUser(id) {
  const { data } = await supa.from('users').select('*').eq('id', id).maybeSingle();
  return data || null;
}
export async function userCount() {
  const { count } = await supa.from('users').select('*', { count: 'exact', head: true });
  return count || 0;
}
export async function insertUser(u) {
  const { error } = await supa.from('users').insert(u);
  if (error) throw new Error(error.message);
}
export async function updateUser(id, patch) {
  const { error } = await supa.from('users').update(patch).eq('id', id);
  if (error) throw new Error(error.message);
}
export async function listUsers() {
  const { data } = await supa.from('users').select('*').order('created', { ascending: true });
  return data || [];
}

/* ---------- credentials (passkeys) ---------- */
export async function getCred(id) {
  const { data } = await supa.from('creds').select('*').eq('id', id).maybeSingle();
  return data || null;
}
export async function insertCred(c) {
  const { error } = await supa.from('creds').insert(c);
  if (error) throw new Error(error.message);
}
export async function updateCredCounter(id, counter) {
  await supa.from('creds').update({ counter }).eq('id', id);
}

/* ---------- per-user state blob ---------- */
export async function getState(uid) {
  const { data } = await supa.from('states').select('state').eq('user_id', uid).maybeSingle();
  return data ? data.state : null;
}
export async function putState(uid, state, ts) {
  const { error } = await supa.from('states').upsert({ user_id: uid, state, ts });
  if (error) throw new Error(error.message);
}
// For the admin dashboard: every user's state in one round-trip.
export async function allStates() {
  const { data } = await supa.from('states').select('user_id, state, ts');
  return data || [];
}

/* ---------- push subscriptions ---------- */
export async function subsForUser(userId) {
  const { data } = await supa.from('subs').select('*').eq('user_id', userId);
  return data || [];
}
export async function upsertSub(row) {
  await supa.from('subs').upsert(row); // endpoint is PK
}
export async function deleteSub(endpoint) {
  await supa.from('subs').delete().eq('endpoint', endpoint);
}
export async function deleteUserSub(userId, endpoint) {
  await supa.from('subs').delete().eq('user_id', userId).eq('endpoint', endpoint);
}
export async function userHasSub(userId) {
  const { count } = await supa.from('subs').select('endpoint', { count: 'exact', head: true }).eq('user_id', userId);
  return (count || 0) > 0;
}
export async function subUserIds() {
  const { data } = await supa.from('subs').select('user_id');
  return new Set((data || []).map(r => r.user_id));
}

/* ---------- invites ---------- */
export async function listInvites() {
  const { data } = await supa.from('invites').select('*').order('created', { ascending: false });
  return data || [];
}
export async function validInvite(code) {
  const { data } = await supa.from('invites').select('*')
    .eq('code', code).is('used_by', null).eq('revoked', false).maybeSingle();
  return data || null;
}
export async function getInvite(code) {
  const { data } = await supa.from('invites').select('*').eq('code', code).maybeSingle();
  return data || null;
}
export async function insertInvite(i) {
  const { error } = await supa.from('invites').insert(i);
  if (error) throw new Error(error.message);
}
export async function updateInvite(code, patch) {
  await supa.from('invites').update(patch).eq('code', code);
}
export async function deleteInvite(code) {
  await supa.from('invites').delete().eq('code', code);
}
export async function inviteCodeExists(code) {
  const { count } = await supa.from('invites').select('code', { count: 'exact', head: true }).eq('code', code);
  return (count || 0) > 0;
}

/* ---------- WebAuthn challenges (was an in-memory Map, 5-min TTL) ---------- */
export async function putChallenge(row) {
  await supa.from('challenges').insert(row);
}
// Read-and-delete; returns null if missing or expired. Also sweeps stale rows.
export async function takeChallenge(cid) {
  const { data } = await supa.from('challenges').select('*').eq('cid', cid).maybeSingle();
  await supa.from('challenges').delete().eq('cid', cid);
  supa.from('challenges').delete().lt('exp', Date.now()).then(() => {}, () => {}); // best-effort sweep
  if (!data || data.exp < Date.now()) return null;
  return data;
}

/* ---------- live presence (was an in-memory Map) ---------- */
export async function setPresence(uid, data) {
  await supa.from('presence').upsert({ user_id: uid, data, updated_at: Date.now() });
}
export async function deletePresence(uid) {
  await supa.from('presence').delete().eq('user_id', uid);
}
export async function allPresence() {
  const { data } = await supa.from('presence').select('*');
  return data || [];
}
